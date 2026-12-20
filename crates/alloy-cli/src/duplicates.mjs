// Include depth so siblings and nested tags have different signatures.
export function recordTag(shapes, entry, element, source) {
  if (!shapes.has(entry)) shapes.set(entry,[])
  let depth = 0
  for (let parent = element.parent; parent; parent = parent.parent) {
    if (parent.type === 'JSXElement') depth++
  }
  const {start,end} = element.name
  const role = element.attributes.find(a => a.name?.name === 'role')?.value?.value
  shapes.get(entry).push(JSON.stringify([depth,source.slice(start,end),role]))
}

function overlap(left,right) {
  const shared = [...left].filter(key => right.has(key))
  return {shared,ratio:shared.length / (left.size + right.size - shared.length || 1)}
}

function profile(entry, tags) {
  const {definition,consumers,props} = entry.confirmed
  const counts = new Map()
  const shape = new Set()
  for (const tag of tags) {
    const n = (counts.get(tag) ?? 0) + 1
    counts.set(tag,n)
    shape.add(tag + n)
  }
  return {
    component:{name:entry.name,definition,example:consumers[0],uses:consumers.length},
    props:new Set([...props,...Object.keys(entry.observed.props)]),
    usage:new Set(consumers.map(use => JSON.stringify([use.file,use.component]))),
    shape,
  }
}

export function duplicates(components, shapes) {
  const buckets = new Map()
  const pairs = []
  for (const entry of components) {
    const tags = shapes.get(entry)
    const b = profile(entry,tags)
    if (!buckets.has(tags[0])) buckets.set(tags[0],[])
    const peers = buckets.get(tags[0])
    for (const a of peers) {
      const props = overlap(a.props,b.props)
      const usage = overlap(a.usage,b.usage).ratio
      if (!props.shared.length && (a.props.size || b.props.size || !usage)) continue
      const structure = overlap(a.shape,b.shape).ratio
      if (structure < .5) continue
      const similarity = .5 * structure + .3 * props.ratio + .2 * usage
      if (similarity < .65) continue
      pairs.push({
        components:[a.component,b.component],sharedProps:props.shared.sort(),
        structure,usage,propOverlap:props.ratio,similarity,
        frequency:a.component.uses+b.component.uses,
      })
    }
    peers.push(b)
  }
  return pairs.sort((a,b) => b.similarity-a.similarity || b.frequency-a.frequency)
}
