import { createHash } from 'node:crypto'
import { uncached } from './incremental.mjs'
import { stylesheetIndex } from './scss.mjs'
import { execFileSync } from 'node:child_process'
import { readWorkspaceFile } from './workspace-file.mjs'
import { resolve } from './modules.mjs'
import { dirname, join } from 'node:path'
import { classes } from './classes.mjs'
import { inline } from './inline.mjs'
import { addChoice } from './coverage.mjs'

export function tokenIndex(root, executable, packages, files, skipped, styles, memo = uncached) {
  const css = cssIndex(executable,packages,file => readWorkspaceFile(root,file),styles,memo)
  return {...css,uses:new WeakMap(), rules:stylesheetIndex(root,packages,files,skipped,memo)}
}

export function cssIndex(executable, packages, read, styles, memo = uncached) {
  const studioScan = process.env.ALLOY_STUDIO_SCAN === '1'
  const bindings = [], incomplete = [], references = []
  const definitions = new Map()
  const selectors = new Map(), cssModules = new Map()
  for (const file of packages.flatMap(pkg => pkg.styleSources).filter(f => f.endsWith('.css')).sort()) {
    const matches = file.endsWith('.module.css') ? new Map() : selectors
    if (matches !== selectors) cssModules.set(file,matches)
    const input = read(file)
    const revision = studioScan && createHash('sha256').update(input).digest('hex')
    const rows = memo(file,input,() => execFileSync(executable, [styles || studioScan ? '__styles' : '__css'], {input, encoding:'utf8', maxBuffer:64*1024*1024}))
    const local = []
    let lastStyleRange
    let cursor = 0
    const sites = []
    for (const row of rows.split('\n')) {
      const [kind, start, end, name, selector, block, from, to] = row.split('\t')
      const source = {file, byteStart:Number(start), byteEnd:Number(end)}
      if (process.env.ALLOY_STUDIO_SCAN === '1' && kind) sites.push(source)
      if (kind === 'error') incomplete.push({source,reason:name})
      if (kind === 'style') {
        const value = input.subarray(Number(from),Number(to)).toString()
        lastStyleRange = {value, revision, start:Number(from), end:Number(to)}
        styles?.push({file, block, byteStart:Number(start), byteEnd:Number(end), context:selector, property:name, value})
      } else if (kind === 'def') {
        const binding = {name,context:selector,source,refs:[]}
        if (studioScan) binding.range = lastStyleRange
        local.push(binding)
        bindings.push(binding)
        if (!definitions.has(name)) definitions.set(name, [])
        definitions.get(name).push(source)
      } else if (kind === 'ref') {
        references.push({name,source,context:selector,fallback:block === 'true',nameStart:Number(from)})
        // Both streams are in source order. A reference inside a custom
        // property belongs to the alias, not directly to its selector.
        while (cursor < local.length && local[cursor].source.byteEnd <= source.byteStart) cursor++
        if (local[cursor]?.source.byteStart <= source.byteStart) {
          local[cursor].refs.push({name,source})
          continue
        }
        // In ".nav :global(.label)" only nav is a local module export.
        const localSelector = matches === selectors ? selector : selector.replace(/:global\([^)]*\)/g, ' ')
        for (const match of localSelector.matchAll(/\.([\w-]+)/g)) {
          const key = match[1]
          if (!matches.has(key)) matches.set(key,new Map())
          matches.get(key).set(name,source)
        }
      }
    }
    // Reference and definition streams can interleave. Convert UTF-8 byte
    // offsets to editor columns in one ordered pass, including alias uses.
    let offset = 0, line = 1, column = 1
    for (const site of sites.sort((a,b) => a.byteStart - b.byteStart)) {
      const segment = input.toString('utf8',offset,site.byteStart).split(/\r\n?|\n/)
      line += segment.length - 1
      column = (segment.length > 1 ? 1 : column) + segment.at(-1).length
      Object.assign(site,{line,column})
      offset = site.byteStart
    }
    const stylesheet = sites.length ? createHash('sha256').update(input).digest('hex') : undefined
    for (const binding of local) {
      if (stylesheet) binding.stylesheet = stylesheet
      const {line,column} = binding.source
      if (line) binding.position = {file,line,column}
    }
  }
  return {definitions,selectors,cssModules,bindings,incomplete,references}
}

export function linkStyles(entry, element, index) {
  let attribute
  function token(group, name, {reference, definition, css} = {}) {
    let item = group.tokens.find(t => t.name === name && (!definition || t.definitions.includes(definition)))
    if (!item) {
      const definitions = definition ? [definition] : index.definitions.get(name) ?? []
      item = {name, definitions}
      group.tokens.push(item)
      index.uses.set(item,{attribute,css:css ?? reference})
      if (!definitions.length) entry.unknown.push('definition of ' + name)
    }
    if (reference) {
      item.references ??= []
      if (!item.references.includes(reference)) item.references.push(reference)
    }
  }
  function ruleTokens(cls, file) {
    for (const {name,definition,reference} of index.rules.get(cls) ?? []) {
      if (reference.scoped && reference.file !== file) continue
      if (!name) entry.unknown.push('dynamic style')
      else if (name.startsWith('$') && !definition) entry.unknown.push('definition of ' + name)
      else token(entry.inferred,name,{reference,definition})
    }
  }
  function references(value) {
    if (typeof value !== 'string') return
    for (const match of value.matchAll(/(?:var\(\s*|[-:]\()(--[\w-]+)/g)) token(entry.confirmed,match[1])
  }
  for (const attr of element.attributes) {
    attribute = attr.file ? attr : attr.value
    const key = attr.name?.name
    if (!['class','className','style'].includes(key)) continue
    const expr = attr.value?.expression ?? attr.value
    const result = {origins:[],properties:Object.create(null)}
    if (key === 'style') {
      inline(expr,result)
      Object.values(result.properties).forEach(references)
    } else {
      // A CSS Module export represents a generated local class. Never
      // match the source spelling against ordinary document selectors.
      if (expr?.type === 'MemberExpression') {
        const ref = resolve(expr.object)
        const key = expr.computed ? resolve(expr.property)?.value : expr.property.name
        if (ref?.type === 'Reference' && ref.name === 'default' && ref.source?.startsWith('.') &&
            ref.source.endsWith('.module.css') && typeof key === 'string') {
          const sheet = index.cssModules.get(join(dirname(ref.importer),ref.source))
          if (sheet) {
            for (const [name,css] of sheet.get(key) ?? []) token(entry.inferred,name,{css})
            continue
          }
        }
      }
      result.onChoice = (axis, choice) => addChoice(entry.confirmed.variants, axis, choice)
      result.onClassMap = (axis, choices) => {
        for (const value of choices) addChoice(entry.inferred.variants, axis, value)
      }
      classes(expr,result)
      for (const origin of result.origins) {
        for (const cls of origin.tokens) {
          references(cls)
          ruleTokens(cls, expr?.file)
          for (const [name,css] of index.selectors.get(cls) ?? []) token(entry.inferred,name,{css})
        }
      }
    }
    if (result.unknown) entry.unknown.push('dynamic ' + key)
  }
}
