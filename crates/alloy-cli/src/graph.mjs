import { dirname } from 'node:path'
import { resolve } from './modules.mjs'
import { kind } from './coverage.mjs'

// Keep physical directories for layout ancestry, even for URL-less groups.
export function fileRoute(file) {
  const nested = file.match(/^((?:.*?\/)?app)\/((?:.*\/)?)(page|layout)\.[jt]sx?$/)
    ?? file.match(/^((?:.*?\/)?src\/routes)\/((?:.*\/)?)\+(page|layout)\.svelte$/)
  if (nested) {
    const [,root,folders,role] = nested
    const path = folders.split('/').filter(part => part && !/^\(.+\)$/.test(part)).join('/')
    return {root,dir:dirname(file),path,layout:role === 'layout'}
  }
  const legacy = file.match(/^((?:.*?\/)?pages)\/(.+)\.[jt]sx?$/)
  if (!legacy || /^(api\/|_document$|_error$)/.test(legacy[2])) return
  const [,root,name] = legacy
  return {root,dir:root,path:name.replace(/(^|\/)index$/,''),layout:name === '_app'}
}

export function dependencyGraph(files, registry, tokens, skipped, owner, location, theme) {
  const edges = [], nodes = new Set(), seen = new Map()
  const incomplete = [...tokens.incomplete]
  for (const file of skipped) incomplete.push({source:{file},reason:'incomplete analysis'})
  function link(from,to,type,source,evidence='confirmed') {
    nodes.add(from)
    nodes.add(to)
    const key = JSON.stringify([from,to,type,evidence])
    const existing = seen.get(key)
    if (existing) {
      (existing.additionalSources ??= []).push(source)
      return
    }
    const edge = {from,to,type,source,evidence}
    seen.set(key,edge)
    edges.push(edge)
  }

  for (const [path,{source,refs}] of theme.values) {
    const id = 'token:' + path
    nodes.add(id)
    for (const ref of refs) {
      if (ref === null) incomplete.push({node:id,source,reason:'unsupported token pointer'})
      else {
        link('token:' + ref,id,'alias',source)
        if (!theme.values.has(ref)) incomplete.push({node:id,source,reason:'missing token ' + ref})
      }
    }
  }
  for (const [property,path] of theme.bindings) {
    const binding = theme.values.get(path)
    if (!binding) {
      incomplete.push({node:property,source:{file:theme.file},reason:'missing binding target ' + path})
      continue
    }
    const scoped = `context:${theme.context}:token:${path}`
    link('token:' + path,scoped,'context',binding.source)
    link(scoped,property,'binds',binding.source,'configured')
  }

  const references = new Map()
  for (const {name,context,source,refs} of tokens.bindings) {
    nodes.add(name)
    // Keep context nodes local to each binding. Sharing one "dark" vertex
    // would connect every primitive to every alias declared in dark mode.
    const scoped = context && context !== ':root'
    const binding = scoped ? `context:${context}:${name}@${source.file}:${source.byteStart}` : name
    for (const ref of refs) {
      link(ref.name,binding,'alias',ref.source)
      references.set(ref.name,ref.source)
    }
    if (scoped) link(binding,name,'context',source)
  }

  const ids = new Map()
  for (const [node,entry] of registry) {
    const source = entry.confirmed.definition
    if (kind(source.file)) continue
    const id = `${entry.name}@${source.file}:${source.line}:${source.column}`
    ids.set(node,id)
    nodes.add(id)
    for (const evidence of ['confirmed','inferred']) {
      for (const use of entry[evidence].tokens) {
        const {attribute,css} = tokens.uses.get(use)
        const site = location(attribute)
        if (css) site.selectorReference = css
        if (use.name.startsWith('$')) {
          const [definition] = use.definitions
          const variable = `${use.name}@${definition.file}:${definition.byteStart}`
          link(variable,id,'uses',site,evidence)
          continue
        }
        link(use.name,id,'uses',site,evidence)
        references.set(use.name,site)
      }
    }
    for (const reason of entry.unknown) {
      if (/^dynamic (style|className|class)$/.test(reason)) incomplete.push({node:id,source,reason})
    }
  }
  for (const [node,source] of references) {
    if (!tokens.definitions.has(node) && !theme.bindings.has(node)) incomplete.push({node,source,reason:'missing token definition'})
  }

  const layouts = new Map(), pages = []
  for (const mod of files.values()) {
    if (kind(mod.file)) continue
    for (const element of mod.elements) {
      if (!element.name) continue
      const parent = ids.get(mod.blocks ? mod : owner(element))
      const child = ids.get(resolve(element.name))
      if (parent && child) link(child,parent,'renders',location(element.name))
      else if (parent && (/^\p{Lu}/u.test(element.name.name) || element.name.type === 'JSXMemberExpression')) {
        incomplete.push({node:parent,source:location(element.name),reason:'unresolved component'})
      } else if (child && !parent) {
        incomplete.push({node:child,source:location(element.name),reason:'unknown consumer'})
      }
    }

    if (!mod.route) continue
    const {layout,root,path,dir} = mod.route
    const node = resolve(mod.exports.get('default'))
    let id = ids.get(node)
    const source = {file:mod.file}
    if (!id) {
      incomplete.push({source,reason:'unresolved route export'})
      continue
    }
    let definition = registry.get(node).confirmed.definition
    // A re-export mounts the same component in a different layout tree.
    // Keep layout edges on this file's mount, never on the shared export.
    if (definition.file !== mod.file) {
      const mount = 'mount:' + mod.file
      link(id,mount,'mount',source)
      id = mount
      definition = source
    }
    if (layout) layouts.set(dir,{id,source:definition})
    else pages.push({id,source:definition,root,path,dir})
  }
  for (const {id,source,root,path,dir} of pages) {
    let target = id
    for (let folder = dir; ; folder = dirname(folder)) {
      const layout = layouts.get(folder)
      if (layout) {
        link(layout.id,target,'layout',layout.source,'inferred')
        target = layout.id
      }
      if (folder === root) break
    }
    const route = 'route:/' + path
    link(id,route,'route',source,'inferred')
    if (/\[[^/]+\]/.test(path)) incomplete.push({node:route,source,reason:'unresolved dynamic route'})
  }
  return {nodes:[...nodes],edges,incomplete}
}
