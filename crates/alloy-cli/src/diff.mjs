import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { aliases } from './theme.mjs'
import { trace } from './trace.mjs'

function snapshot(executable, file) {
  const input = readFileSync(file)
  const rows = execFileSync(executable, ['__tokens','snapshot'], {input, encoding:'utf8', maxBuffer:64*1024*1024})
  const tokens = new Map()
  for (const row of rows.split('\n')) {
    if (!row) continue
    const [start,end,path,type,json] = row.split('\t')
    const token = JSON.parse(input.subarray(Number(start),Number(end)))
    tokens.set(path, {token,type,value:JSON.parse(json)})
  }
  return tokens
}

function wholeAlias(value) {
  if (typeof value !== 'string' && !value?.$ref?.endsWith('/$value')) return
  return aliases(value).next().value
}

function replacement(token) {
  return token.$extensions?.alloy?.replacement ?? wholeAlias(token.$value)
}

function compare(before, after, graph) {
  const changes = [], visualChanges = [], changelog = []
  const reasons = {major:[],minor:[],patch:[]}
  const impact = Object.create(null)
  const migration = {dryRun:true,steps:[]}
  const baseline = [...(graph?.edges ?? [])]
  const known = new Set(graph?.nodes)
  const links = new Set()
  for (const {from,to} of baseline) {
    known.add(from)
    known.add(to)
    links.add(JSON.stringify([from,to]))
  }
  for (const [path,{token}] of before) {
    for (const ref of new Set(aliases(token.$value))) {
      const from = 'token:' + ref, to = 'token:' + path
      if (!links.has(JSON.stringify([from,to]))) baseline.push({from,to})
    }
  }
  const candidate = [], references = new Map()
  for (const [name,{token}] of after) {
    for (const ref of new Set(aliases(token.$value))) {
      if (!references.has(ref)) references.set(ref,[])
      references.get(ref).push(name)
      candidate.push({from:'token:' + ref,to:'token:' + name})
    }
  }

  function downstream(path) {
    if (!impact[path]) {
      const start = 'token:' + path
      const source = before.has(path) ? {...graph,edges:baseline} : {edges:candidate}
      const {consumers,incomplete} = trace({...source,nodes:[start]},start,'forward')
      if (graph && before.has(path) && !known.has(start)) {
        incomplete.push({node:start,reason:'unknown token in baseline graph'})
      }
      impact[path] = {consumers,incomplete}
    }
    return impact[path].consumers
  }

  function record(path, level, message) {
    reasons[level].push(message)
    changelog.push(message)
    downstream(path)
  }

  const renames = new Map()
  for (const [path,{token}] of after) {
    const from = token.$extensions?.alloy?.renamedFrom
    if (before.has(path) || !before.has(from) || after.has(from)) continue
    if (renames.has(from)) throw new Error('Ambiguous rename of ' + from)
    renames.set(from,path)
  }
  const targets = new Set(renames.values())
  for (const [path,old] of before) {
    const next = after.get(renames.get(path) ?? path)
    if (renames.has(path)) {
      const to = renames.get(path)
      changes.push({kind:'renamed',path,to,aliasRetained:false})
      record(path,'major',`Renamed ${path} to ${to} without retaining an alias`)
    } else if (!next) {
      changes.push({kind:'removed',path})
      record(path,'major','Removed ' + path)
      continue
    }
    const to = wholeAlias(next.token.$value)
    if (old.type !== next.type) {
      changes.push({kind:'typeChanged',path,before:old.type,after:next.type})
      record(path,'major',`Changed type of ${path} from ${old.type} to ${next.type}`)
    }
    if (!renames.has(path) && to && !before.has(to)) {
      targets.add(to)
      changes.push({kind:'renamed',path,to,aliasRetained:true})
      record(path,'minor',`Renamed ${path} to ${to}, retained the old alias`)
    }
    if (!isDeepStrictEqual(old.value,next.value)) {
      visualChanges.push({path,before:old.value,after:next.value})
      record(path,'patch','Changed value of ' + path)
    }
  }

  for (const [path,{token,type,value}] of after) {
    if (!before.has(path) && !targets.has(path)) {
      changes.push({kind:'added',path})
      record(path,'minor','Added ' + path)
    }
    if (!token.$deprecated) continue
    const to = replacement(token)
    const target = after.get(to)
    const old = before.get(path)?.token
    const consumers = downstream(path)
    let reason
    if (!target) reason = 'Missing replacement'
    else if (type !== target.type) reason = 'Incompatible type'
    else if (target.token.$deprecated) reason = 'Deprecated replacement'
    else {
      // Rewriting even an indirect dependency of the replacement would create a cycle.
      const reached = new Set([path])
      for (const id of reached) {
        for (const ref of references.get(id) ?? []) reached.add(ref)
      }
      if (reached.has(to)) reason = 'Replacement depends on deprecated token'
    }
    if (!old?.$deprecated || replacement(old) !== to) {
      record(path,'minor',reason ? `Deprecated ${path}` : `Deprecated ${path}, use ${to}`)
    }
    if (reason) {
      (migration.skipped ??= []).push({from:path,to,reason})
    } else {
      const step = {from:path,to,references:references.get(path) ?? [],consumers}
      if (!isDeepStrictEqual(value,target.value)) step.visualChange = true
      migration.steps.push(step)
    }
  }
  const bump = Object.keys(reasons).find(level => reasons[level].length) ?? 'none'
  return {
    api:{compatibility:bump === 'major' ? 'breaking' : 'compatible',changes},
    version:{bump,reasons:reasons[bump] ?? []},
    visualChanges, impact, changelog, migration,
  }
}

try {
  const [executable,...args] = process.argv.slice(2)
  if (args.length !== 2 && !(args.length === 4 && args[2] === '--graph')) {
    throw new Error('usage: alloy diff BEFORE AFTER [--graph FILE]')
  }
  let graph
  if (args.length === 4) {
    graph = JSON.parse(readFileSync(args[3]))
    if (!Array.isArray(graph?.edges) || graph.edges.some(edge =>
      typeof edge?.from !== 'string' || typeof edge?.to !== 'string')) {
      throw new Error('Expected a dependency graph from analyze --graph')
    }
  }
  console.log(JSON.stringify(compare(snapshot(executable,args[0]),snapshot(executable,args[1]),graph)))
} catch (error) {
  console.error('alloy diff:',error.message)
  process.exitCode = 1
}
