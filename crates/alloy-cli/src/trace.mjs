// Edges always point from dependency to consumer, even in a reverse report.
// Path indices refer only to the reachable subset of the input graph.
export function trace({edges, nodes = [], incomplete = []}, start, direction) {
  if (!['forward','reverse'].includes(direction)) throw new TypeError('Expected forward or reverse')
  const [origin, destination] = direction === 'forward' ? ['from','to'] : ['to','from']
  const adjacent = new Map()
  for (const edge of edges) {
    const key = edge[origin]
    if (!adjacent.has(key)) adjacent.set(key, [])
    adjacent.get(key).push(edge)
  }

  const reached = new Set([start])
  for (const id of reached) {
    for (const edge of adjacent.get(id) ?? []) reached.add(edge[destination])
  }
  const subset = edges.filter(edge => reached.has(edge[origin]))
  const indices = new Map(subset.map((edge,i) => [edge,i]))
  const issues = incomplete.filter(issue => !issue.node || reached.has(issue.node))
  if (!nodes.includes(start) && !edges.some(edge => edge.from === start || edge.to === start)) {
    issues.push({node:start,reason:'unknown starting node'})
  }

  // Keep the reachable graph complete even when a diamond chain would
  // produce exponentially many paths. Only the current ancestry is cyclic.
  const paths = [], cycles = [], path = []
  const active = new Set([start])
  const stack = [{id:start,index:0}]
  let budget = 100000
  while (stack.length) {
    const frame = stack.at(-1)
    const next = adjacent.get(frame.id)
    if (!next && path.length) paths.push([...path])
    if (!next || frame.index === next.length) {
      active.delete(stack.pop().id)
      path.pop()
      continue
    }
    const edge = next[frame.index++]
    const id = edge[destination]
    budget -= 1 + (active.has(id) || !adjacent.has(id) ? path.length : 0)
    if (budget < 0) {
      issues.push({node:start,reason:'path enumeration limit reached'})
      break
    }
    if (active.has(id)) cycles.push([...path,indices.get(edge)])
    else {
      path.push(indices.get(edge))
      active.add(id)
      stack.push({id,index:0})
    }
  }
  reached.delete(start)
  return {start,direction,consumers:[...reached],edges:subset,paths,cycles,incomplete:issues}
}
