import { classes } from './classes.mjs'
import { kind } from './coverage.mjs'
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

function projectFile(root,file) {
  if (!/^[\w.-]+\.json$/.test(file)) throw new Error('Expected a root JSON filename')
  return join(root,file)
}

function read(path) {
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular file')
  return JSON.parse(readFileSync(path,'utf8'))
}

// Keep a multiset so an extra identical violation still fails. Ignore offsets
// so inserting lines before existing debt does not turn it into new debt.
function baseline(root,options,findings) {
  const init = options['init-baseline']
  if (init === undefined && options.baseline === undefined) return 0
  if (init !== undefined && options.baseline !== undefined) throw new Error('Choose one baseline operation')
  const path = projectFile(root,init ?? options.baseline)
  const counts = new Map()
  let previous
  if (init === undefined) {
    previous = read(path)
    if (previous.kind !== 'alloy-lint' || previous.version !== 1 || !Array.isArray(previous.entries) ||
        !previous.entries.every(key => typeof key === 'string')) throw new Error('Invalid lint baseline')
    for (const key of previous.entries) counts.set(key,(counts.get(key) ?? 0)+1)
  }
  const entries = []
  for (const finding of findings) {
    if (finding.severity !== 'error') continue
    const key = JSON.stringify([finding.rule,finding.source.file,finding.context,finding.detail])
    if (previous && !counts.get(key)) continue
    if (previous) counts.set(key,counts.get(key)-1)
    finding.baseline = true
    entries.push(key)
  }
  if (previous?.entries.length === entries.length) return 0
  const data = JSON.stringify({kind:'alloy-lint',version:1,entries:entries.sort()},null,2)+'\n'
  if (!previous) writeFileSync(path,data,{flag:'wx'})
  else {
    const temp = path+'.'+randomUUID()
    writeFileSync(temp,data,{flag:'wx'})
    renameSync(temp,path)
  }
  return previous ? previous.entries.length - entries.length : 0
}

const rules = new Set(['hardcoded-value','arbitrary-spacing','naming','alias-layer',
  'missing-reference','duplicate-token','unused-token','story-coverage'])

function validate(config) {
  const object = value => value && typeof value === 'object' && !Array.isArray(value)
  if (!object(config) || Object.keys(config).some(k => !['rules','exclude','naming','layers'].includes(k)) ||
      ('rules' in config && !object(config.rules)) ||
      ('exclude' in config && !Array.isArray(config.exclude)) ||
      ('naming' in config && (typeof config.naming !== 'string' || !config.naming)) ||
      ('layers' in config && (!object(config.layers) || Object.entries(config.layers).some(
        ([prefix,target]) => !prefix.startsWith('--') || typeof target !== 'string' || !target.startsWith('--'))))) throw new Error('Invalid lint config')
  for (const [rule,level] of Object.entries(config.rules ?? {})) {
    if (!rules.has(rule) || !['off','warn','error'].includes(level)) throw new Error('Invalid rule: '+rule)
  }
  for (const entry of config.exclude ?? []) {
    if (!object(entry) || Object.keys(entry).some(k => !['rule','file','reason'].includes(k)) ||
        !rules.has(entry.rule) || typeof entry.file !== 'string' || !entry.file ||
        typeof entry.reason !== 'string' || !entry.reason.trim()) throw new Error('Invalid scoped exclusion')
  }
}

export function lint(root,options,styles,tokens,components,skipped,files) {
  const config = options.config === undefined ? {} : read(projectFile(root,options.config))
  validate(config)
  const findings = [], excluded = []
  const incomplete = [...tokens.incomplete,...[...skipped].sort().map(file => ({file}))]
  function report(rule,source,context,detail,uncertain = false) {
    const level = config.rules?.[rule] ?? 'warn'
    if (level === 'off') return
    const severity = uncertain ? 'warn' : level
    const finding = {rule,source,context,detail,severity,certainty:uncertain?'uncertain':'confirmed',baseline:false}
    const match = config.exclude?.find(e => e.rule === rule && e.file === source.file)
    if (match) excluded.push({...finding,reason:match.reason})
    else findings.push(finding)
  }

  const used = new Set(components.flatMap(c => c.confirmed.tokens.map(t => t.name)))
  function reference({name,source,context,fallback}) {
    used.add(name)
    if (!fallback && !tokens.definitions.has(name)) {
      report('missing-reference',source,context,name,tokens.incomplete.length > 0)
    }
  }
  tokens.references.forEach(reference)
  function jsxReferences(value,source,context) {
    if (typeof value !== 'string') return
    for (const match of value.matchAll(/(?:var\(|[-:]\()\s*(--[\w-]+)\s*([,)])/g)) {
      reference({name:match[1],source,context,fallback:match[2] === ','})
    }
  }
  for (const entry of components) {
    const source = entry.confirmed.definition
    const status = entry.coverage.stories
    if (!kind(source.file) && status !== 'present') {
      report('story-coverage',source,entry.name,status,status === 'unknown')
    }
  }
  const origins = new Set()
  for (const mod of files.values()) {
    for (const element of mod.elements) {
      for (const attr of element.attributes) {
        if (!['class','className'].includes(attr.name?.name)) continue
        const result = {origins:[]}
        classes(attr.value?.expression ?? attr.value,result)
        for (const {file,start,end,tokens:utilities} of result.origins) {
          const key = JSON.stringify([file,start,end])
          if (origins.has(key)) continue
          origins.add(key)
          for (const utility of utilities) {
            jsxReferences(utility,{file,start,end},'class')
            if (/(?:^|:)-?(?:[mp][xytrblse]?|gap(?:-[xy])?|space-[xy])-\[-?[.\d]/.test(utility)) {
              report('arbitrary-spacing',{file,start,end},'class',utility)
            }
          }
        }
      }
    }
  }
  for (const {block,context,property,value,...source} of styles) {
    if (source.start !== undefined) jsxReferences(value,source,context)
    if (property.startsWith('--')) continue
    if (/^(?:#[\da-f]{3,8}$|(?:rgba?|hsla?|oklch)\()/i.test(value)) {
      report('hardcoded-value',source,context,[property,value])
    }
    if (/^(?:(?:margin|padding)(?:-|$)|(?:row-|column-)?gap$)/.test(property) &&
        (typeof value === 'number' ? value !== 0 : /(?:^|\s)-?[\d.]+(?:px|rem|em|%)(?:\s|$)/.test(value))) {
      report('arbitrary-spacing',source,context,[property,value])
    }
  }
  const seen = new Set()
  const naming = new RegExp(config.naming ?? '^--[a-z][a-z0-9]*(?:-[a-z0-9]+)*$')
  const layers = config.layers ?? {'--semantic-':'--base-','--component-':'--semantic-'}
  for (const {name,source,context,refs} of tokens.bindings) {
    if (!naming.test(name)) report('naming',source,context,name)
    const key = JSON.stringify([source.file,context,name])
    if (seen.has(key)) report('duplicate-token',source,context,name)
    seen.add(key)
    if (!used.has(name)) report('unused-token',source,context,name,true)
    for (const [prefix,target] of Object.entries(layers)) {
      if (name.startsWith(prefix) && (!refs.length || refs.some(ref => !ref.name.startsWith(target)))) {
        report('alias-layer',source,context,[name,target,refs.map(ref => ref.name)])
      }
    }
  }
  const retired = baseline(root,options,findings)
  return {version:1,findings,excluded,incomplete,retired}
}
