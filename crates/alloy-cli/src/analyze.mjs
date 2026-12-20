import { conventions } from './conventions.mjs'
import { lint } from './lint.mjs'
import { localIndex } from './incremental.mjs'
import { dependencyGraph, fileRoute } from './graph.mjs'
import { trace } from './trace.mjs'
import { themeIndex } from './theme.mjs'
import { duplicates, recordTag } from './duplicates.mjs'
import { inline } from './inline.mjs'
import { suggest, printReport } from './suggest.mjs'
import { linkStyles, tokenIndex } from './tokens.mjs'
import { kind, storyComponent, props, coverage, addChoice } from './coverage.mjs'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { modules, resolve } from './modules.mjs'

// A CSS custom property starts with "--", which parseArgs would treat as a flag.
const exportMode = process.argv[4] === 'conventions'
const lintMode = process.argv[4] === 'lint'
const args = process.argv.slice(5)
for (let i = 0; i + 1 < args.length; i++) {
  if (['--forward','--reverse'].includes(args[i])) args.splice(i,2,args[i] + '=' + args[i+1])
}
const {values: options} = parseArgs({args, options: exportMode ? {
  target:{type:'string'}, apply:{type:'string'},
} : {
  tokens:{type:'string'}, bind:{type:'string',multiple:true}, context:{type:'string',multiple:true},
  snapshot:{type:'boolean'},
  watch:{type:'boolean'}, incremental:{type:'boolean'}, graph:{type:'boolean'}, forward:{type:'string'}, reverse:{type:'string'},
  json: {type:'boolean'}, name: {type:'string'}, usage: {type:'string'},
  suggest: {type:'boolean'}, config:{type:'string'},
  baseline:{type:'string'}, 'init-baseline':{type:'string'},
}})
const modes = ['graph','forward','reverse'].filter(key => Object.hasOwn(options,key))
if (modes.length > 1 || (modes.length && (options.suggest || options.name || options.usage))) {
  throw new Error('Choose one graph query or registry/suggestion analysis')
}
for (const key of Object.keys(options)) {
  const lintOption = ['config','baseline','init-baseline'].includes(key)
  if (key !== 'json' && lintOption !== lintMode) {
    throw new Error('Incompatible option --' + key)
  }
}
if (options.watch) options.incremental = true
if (options.incremental && !modes.length) throw new Error('Incremental scans require a graph query')
const discovery = JSON.parse(readFileSync(0,'utf8'))
const skipped = new Set()
const packages = [discovery.workspace, ...discovery.packages].filter(Boolean)
const memo = options.incremental ? localIndex(process.argv[2],process.argv[3],packages,options) : undefined
const files = modules(process.argv[2], discovery, skipped, memo)
const styles = options.suggest || options.snapshot || lintMode ? [] : undefined
const tokens = tokenIndex(process.argv[2], process.argv[3], packages, files, skipped, styles, memo)
for (const pkg of packages) {
  for (const file of pkg.storybook) if (kind(file) && !files.has(file)) skipped.add(file)
}
const candidates = [...files.keys(), ...skipped].filter(kind).sort()
const shapes = new Map()
const registry = new Map()
const address = loc => `${loc.file}:${loc.line}:${loc.column}`
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0

function location({file, start, end}) {
  const mod = files.get(file)
  mod.lines ??= [0, ...Array.from(mod.source.matchAll(/\r\n?|[\n\u2028\u2029]/g), m => m.index + m[0].length)]
  let lo = 0, hi = mod.lines.length
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (mod.lines[mid] <= start) lo = mid
    else hi = mid
  }
  return {file, start, end, line:lo + 1, column:start - mod.lines[lo] + 1}
}

function owner(element) {
  for (let node = element.parent; node; node = node.parent) {
    if (node.routeId) return node
    if (node.type === 'VariableDeclarator' && /^\p{Lu}/u.test(node.id.name)) {
      if (['ArrowFunctionExpression','FunctionExpression','CallExpression'].includes(node.init?.type)) return node.init
    }
    if (['FunctionDeclaration','ClassDeclaration'].includes(node.type) && /^\p{Lu}/u.test(node.id?.name)) return node
  }
}

function componentEntry(id) {
  return {
    name:id.name, coverage:{},
    confirmed:{definition:location(id), consumers:[], stories:[], tests:[], tokens:[], variants:Object.create(null)},
    inferred:{tokens:[], variants:Object.create(null)}, observed:{props:Object.create(null)}, unknown:[],
  }
}

for (const mod of files.values()) {
  mod.route = fileRoute(mod.file)
  if (mod.blocks) {
    if (mod.id) {
      const entry = componentEntry(mod.id)
      for (const element of mod.elements) linkStyles(entry, element, tokens)
      registry.set(mod, entry)
    }
    continue
  }
  // Default route functions can be anonymous or pass children through without JSX.
  if (mod.route) {
    const node = resolve(mod.exports.get('default'))
    if (node?.file === mod.file && ['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type)) {
      const {file,start} = node
      node.routeId = node.id ?? node.parent.id ?? {file,start,end:start,name:mod.route.layout ? 'Layout' : 'Page'}
      const entry = componentEntry(node.routeId)
      props(node,mod,entry)
      registry.set(node,entry)
    }
  }
  for (const element of mod.elements) {
    if (options.suggest || lintMode) {
      for (const attr of element.attributes) {
        if (attr.name?.name !== 'style') continue
        const result = {properties:Object.create(null)}
        inline(attr.value?.expression, result)
        const labels = element.attributes.filter(a => ['class','className','role'].includes(a.name?.name))
          .map(a => resolve(a.value?.expression ?? a.value)?.value).filter(v => typeof v === 'string')
        const context = [element.component ?? mod.source.slice(element.name.start,element.name.end),...labels].join(' ')
        for (const [key,value] of Object.entries(result.properties)) {
          const property = key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
          styles.push({...location(attr),block:attr.start,context,property,value})
        }
      }
    }
    const node = owner(element)
    if (!node) continue
    if (registry.has(node)) {
      if (options.suggest) recordTag(shapes,registry.get(node),element,mod.source)
      linkStyles(registry.get(node), element, tokens)
      continue
    }
    const id = node.parent.type === 'VariableDeclarator' ? node.parent.id : node.id
    const entry = componentEntry(id)
    props(node, mod, entry)
    linkStyles(entry, element, tokens)
    registry.set(node, entry)
    if (options.suggest) recordTag(shapes,entry,element,mod.source)
  }
}

for (const mod of files.values()) {
  const type = kind(mod.file)
  if (type === 'stories') {
    const meta = storyComponent(mod)
    const subject = registry.get(resolve(meta))
    if (subject) subject.confirmed.stories.push(location(meta))
    else if (meta) skipped.add(mod.file)
  }
  for (const {name, component, attributes} of mod.elements) {
    if (!name) continue
    if (name.type !== 'JSXMemberExpression' && !/^\p{Lu}/u.test(name.name)) continue
    const entry = registry.get(resolve(name))
    if (!entry) {
      if (type) skipped.add(mod.file)
      continue
    }
    const use = {...location(name), component, name:mod.source.slice(name.start,name.end)}
    entry.confirmed.consumers.push(use)
    if (type) entry.confirmed[type].push(use)
    for (const attr of attributes) {
      const key = attr.name?.name
      const value = resolve(attr.value?.expression ?? attr.value)
      if (!key || (attr.value && value?.type !== 'Literal')) {
        entry.unknown.push('dynamic prop at ' + address(location(attr)))
      } else if (!attr.value || ['string','boolean','number'].includes(typeof value.value)) {
        addChoice(entry.observed.props, key, attr.value ? value.value : true)
      }
    }
  }
}

for (const entry of registry.values()) {
  coverage(entry, candidates, skipped)
  for (const key of ['consumers','stories','tests']) {
    entry.confirmed[key].sort((a,b) => compare(a.file,b.file) || a.start - b.start)
  }
  entry.unknown = [...new Set(entry.unknown)]
  for (const map of [entry.confirmed.variants, entry.inferred.variants, entry.observed.props]) {
    for (const values of Object.values(map)) values.sort()
  }
}

function matches(use) {
  const query = options.usage
  if (query.includes(':')) return [address(use), `${use.file}:${use.line}`].includes(query)
  return [use.file, use.component, use.name].some(value => value?.toLowerCase().includes(query.toLowerCase()))
}
const components = [...registry.values()].filter(entry =>
  (!options.name || entry.name.toLowerCase().includes(options.name.toLowerCase())) &&
  (!options.usage || entry.confirmed.consumers.some(matches))
).sort((a,b) => compare(a.name,b.name) || compare(address(a.confirmed.definition),address(b.confirmed.definition)))

function formatGroup(label, group) {
  console.log('  ' + label)
  for (const [key, items] of Object.entries(group)) {
    if (key === 'definition') continue
    if (key === 'tokens') {
      for (const {name, definitions} of items) {
        const paths = definitions.map(d => d.file + '@' + d.byteStart)
        console.log('    token', name, paths.join(', '))
      }
    } else if (Array.isArray(items)) {
      for (const item of items) {
        const value = typeof item === 'string' ? item : [address(item), item.name].filter(Boolean).join(' ')
        console.log('    ' + key, value)
      }
    } else {
      for (const [axis, values] of Object.entries(items)) {
        console.log('    ' + key, axis, values.map(v => JSON.stringify(v)).join(', '))
      }
    }
  }
}

if (exportMode) {
  conventions(process.argv[2], options, packages, components, tokens, skipped)
} else if (options.snapshot) {
  const rules = styles.map(
    ({file,byteStart,byteEnd,context,property,value}) =>
      ({context,property,value,source:{file,byteStart,byteEnd}}))
  const definitions = rules.filter(rule => rule.property.startsWith('--')).map(
    ({property:id,context,value,source}) => ({id,context,value,source}))
  const reusable = components.filter(entry => !kind(entry.confirmed.definition.file)).map(entry => {
    const {name,confirmed,inferred,observed,coverage,unknown} = entry
    const source = confirmed.definition
    const id = name + '@' + address(source)
    const facts = [{kind:'definition',id,name,source,coverage}]
    for (const prop of confirmed.props ?? []) facts.push({kind:'prop',name:prop,evidence:'confirmed',source})
    for (const prop of Object.keys(observed.props)) {
      facts.push({kind:'prop',name:prop,evidence:'observed',source})
    }
    for (const [evidence,group] of Object.entries({confirmed,inferred})) {
      for (const token of group.tokens) {
        const definition = token.definitions[0]
        const id = token.name.startsWith('$') && definition
          ? token.name + '@' + definition.file + ':' + definition.byteStart : token.name
        facts.push({kind:'token',id,name:token.name,evidence,source:definition ?? source})
      }
      for (const [axis,values] of Object.entries(group.variants)) {
        for (const value of values) facts.push({kind:'variant',axis,value,evidence,source})
      }
    }
    for (const site of confirmed.consumers) facts.push({kind:'consumer',source:site,evidence:'confirmed'})
    for (const reason of unknown) facts.push({kind:'unknown',reason,source})
    return {id,name,source,facts}
  })
  const graph = dependencyGraph(files, registry, tokens, skipped, owner, location,
    themeIndex(process.argv[2], process.argv[3], packages, options))
  const summary = {packages:packages.length,incomplete:graph.incomplete.length,components:reusable.length,rules:rules.length,tokens:definitions.length}
  console.log(JSON.stringify({project_summary:[summary],design_rules:rules,tokens:definitions,reusable,graph}))
} else if (lintMode) {
  const report = lint(process.argv[2], options, styles, tokens, components, skipped, files)
  console.log(JSON.stringify(report, null, 2))
  if (report.findings.some(f => f.severity === 'error' && !f.baseline)) process.exitCode = 1
} else if (modes.length) {
  const theme = themeIndex(process.argv[2], process.argv[3], packages, options, memo)
  if (process.env.ALLOY_STUDIO_SCAN === '1') {
    // Surface definitions before dependency linking completes.
    const entries = [
      ...components.map(({name,confirmed,inferred}) => ({
        kind:'component', name, source:confirmed.definition,
        variants:confirmed.variants, inferred:inferred.variants,
      })),
      ...tokens.bindings.map(({name,context,position,range,refs,stylesheet}) => ({
        kind:'token', name, context, range, stylesheet, source:position, references:refs.map(ref => ref.name),
      })),
    ]
    console.error('studio:linking ' + JSON.stringify(entries))
  }
  const graph = dependencyGraph(files, registry, tokens, skipped, owner, location, theme)
  const [mode] = modes
  console.log(JSON.stringify(mode === 'graph' ? graph : trace(graph, options[mode], mode), null, options.watch ? 0 : 2))
} else if (options.suggest) {
  const report = suggest(styles, process.argv[3])
  report.duplicates = duplicates(components.filter(entry => shapes.has(entry)),shapes)
  report.incomplete = [...skipped].sort()
  if (options.json) console.log(JSON.stringify(report, null, 2))
  else printReport(report)
} else if (options.json) {
  console.log(JSON.stringify({version:1, components, incomplete:[...skipped].sort()}, null, 2))
} else {
  if (!components.length) console.log('No matching components')
  for (const entry of components) {
    console.log(entry.name, address(entry.confirmed.definition))
    console.log('  coverage', 'stories', entry.coverage.stories, 'tests', entry.coverage.tests)
    for (const label of ['confirmed','inferred','observed']) formatGroup(label, entry[label])
    console.log('  unknown', entry.unknown.join(', ') || 'none')
  }
  for (const file of [...skipped].sort()) console.log('Incomplete analysis', file)
}
