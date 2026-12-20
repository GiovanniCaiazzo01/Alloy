import { parseSheetSource } from './incremental.mjs'
import { basename, dirname, join } from 'node:path'
import { readWorkspaceFile } from './workspace-file.mjs'

// Mask non-code without changing UTF-16 offsets. Keep interpolation visible
// as a dynamic marker without treating its braces as a nested rule.
function mask(source) {
  return source.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|#\{[^}]*\}?/g,
    text => (text.startsWith('/') ? '' : text.startsWith('#') ? '##' : '?').padEnd(text.length))
}

const canonical = name => name.replaceAll('_','-')

function sheet(file, source, start, end, scoped, sass, skipped) {
  const clean = mask(source.slice(start,end))
  const vars = new Map(), imports = new Map(), rules = []
  let depth = 0, cursor = 0, selector
  for (const delimiter of clean.matchAll(/[{};]/g)) {
    const text = clean.slice(cursor,delimiter.index).trim()
    const offset = start + cursor + clean.slice(cursor,delimiter.index).search(/\S/)
    cursor = delimiter.index+1
    if (delimiter[0] === '{') {
      if (depth++ !== 0) continue
      const global = file.endsWith('.svelte') && /^:global\(\.([\w-]+)\)$/.exec(text)
      if (global || /^\.[\w-]+$/.test(text)) {
        selector = {start:offset, end:offset+text.length}
        rules.push({cls:global ? global[1] : text.slice(1),scoped:scoped && !global,selector,start:start+cursor})
      }
    } else if (delimiter[0] === '}') {
      if (!depth) skipped?.add(file)
      else if (--depth === 0 && selector) {
        rules.at(-1).end = start + delimiter.index
        selector = undefined
      }
    } else if (!depth && sass) {
      const variable = /^(\$[\w-]+)\s*:\s*\S/.exec(text)
      if (variable) {
        const name = canonical(variable[1])
        const byteStart = Buffer.byteLength(source.slice(0,offset))
        vars.set(name, vars.has(name) ? null : {offset,definition:{file,byteStart,byteEnd:byteStart+name.length}})
      } else if (/^@(use|import)\s/.test(text)) {
        const use = /^@(use|import)\s+(['"])([.\w/-]+)\2(?:\s+as\s+([\w-]+|\*))?\s*$/.exec(source.slice(offset,start+delimiter.index))
        const ns = !use || use[1] === 'import' ? '*' : use[4] ?? basename(use[3],'.scss').replace(/^_/,'')
        if (!imports.has(ns)) imports.set(ns,[])
        imports.get(ns).push({path:use?.[3],legacy:use?.[1] === 'import',offset})
      } else if (text.startsWith('$')) skipped?.add(file)
    }
  }
  if (depth || clean.slice(cursor).trim()) skipped?.add(file)
  if (selector) rules.at(-1).end = end
  return {file,clean,start,scoped,sass,vars,imports,rules}
}

function resolveVariable(modules, mod, ns, name, before) {
  name = canonical(name)
  const candidates = []
  if (ns !== '*' && mod.imports.get(ns)?.length !== 1) return
  if (ns === '*' && mod.vars.has(name)) {
    const local = mod.vars.get(name)
    if (!local || local.offset >= before) return
    candidates.push(local.definition)
  }
  for (const {path,legacy,offset} of mod.imports.get(ns) ?? []) {
    if (!path || offset >= before || path.startsWith('/') || (!legacy && /^\$-/.test(name))) return
    const base = join(dirname(mod.file), path.replace(/\.scss$/, ''))
    const partial = join(dirname(base), '_' + basename(base))
    const hits = [base,partial].map(key => modules.get(key+'.scss')).filter(Boolean)
    if (hits.length !== 1) return
    if (hits[0].vars.has(name)) candidates.push(hits[0].vars.get(name)?.definition)
  }
  if (candidates.length === 1) return candidates[0]
}

function indexRules(index, modules, mod) {
  const {file} = mod
  for (const {cls,scoped,selector,start,end} of mod.rules) {
    const body = mod.clean.slice(start-mod.start,end-mod.start)
    if (!index.has(cls)) index.set(cls,[])
    const list = index.get(cls)
    const base = {file,scoped,selector}
    if (/##|v-bind\(|[{}]/.test(body)) list.push({reference:base})
    if (/[{}]/.test(body)) continue
    const shadows = new Set(Array.from(body.matchAll(/(?:^|;)\s*(\$[\w-]+)\s*:/g), m => canonical(m[1])))
    for (const declaration of body.matchAll(/(?:^|;)\s*(?!--)[\w-]+\s*:\s*([^;]+)/dg)) {
      const value = declaration[1].trim()
      const offset = start + declaration.indices[1][0]
      const sass = mod.sass && /^(?:([\w-]+)\.)?(\$[\w-]+)$/.exec(value)
      const css = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value)
      const reference = {...base,start:offset,end:offset+value.length}
      if (sass) {
        const definition = !sass[1] && shadows.has(canonical(sass[2])) ? undefined
          : resolveVariable(modules,mod,sass[1] ?? '*',sass[2],selector.start)
        list.push({name:sass[2],definition,reference})
      } else if (css) list.push({name:css[1],reference})
      else if (value.includes('$')) list.push({reference})
    }
  }
}

export function stylesheetIndex(root, packages, files, skipped, memo) {
  const modules = new Map()
  for (const file of packages.flatMap(pkg => pkg.styleSources).filter(f => f.endsWith('.scss'))) {
    const source = readWorkspaceFile(root,file,'utf8')
    modules.set(file,parseSheetSource(memo,file,source,skipped,
      issues => sheet(file,source,0,source.length,false,true,issues)))
  }
  const index = new Map()
  for (const mod of modules.values()) indexRules(index,modules,mod)
  for (const {file,source,blocks} of files.values()) {
    for (const {start,end,attrs} of blocks ?? []) {
      const scoped = attrs.has('scoped')
      const lang = attrs.get('lang') ?? 'css'
      if (!['css','scss'].includes(lang) || attrs.has('module') || attrs.has('src')) continue
      indexRules(index,modules,sheet(file,source,start,end,scoped,lang === 'scss',skipped))
    }
  }
  return index
}
