import { parseSheetSource, uncached } from './incremental.mjs'
import { template } from './templates.mjs'
import { readWorkspaceFile } from './workspace-file.mjs'
import { join, dirname, normalize } from 'node:path'
import { parseSync } from 'oxc-parser'

// Resolve against the discovery inventory only. Never load a target as a Node module.
function locate(files, from, specifier, aliases) {
  function find(path) {
    for (const suffix of ['', '.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts', '/index.jsx', '/index.js']) {
      if (files.has(path + suffix)) return files.get(path + suffix)
    }
    if (path.endsWith('.js')) return files.get(path.slice(0, -3) + '.ts') ?? files.get(path.slice(0, -3) + '.tsx')
  }
  if (specifier.startsWith('.')) return find(normalize(join(dirname(from), specifier)))
  for (const {config, baseUrl, paths} of aliases) {
    const dir = dirname(config)
    if (dir !== '.' && !from.startsWith(dir + '/')) continue
    for (const [pattern, targets] of Object.entries(paths)) {
      const [prefix, suffix] = pattern.split('*')
      if (suffix === undefined ? pattern !== specifier : !specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue
      const part = specifier.slice(prefix.length, specifier.length - (suffix?.length ?? 0))
      for (const target of targets) {
        const match = find(join(dir, baseUrl, target.replace('*', () => part)))
        if (match) return match
      }
    }
  }
  if (from.endsWith('.svelte') && specifier.startsWith('$lib/')) {
    const src = from.match(/^((?:.*\/)?src)\//)?.[1]
    if (src) return find(join(src,'lib',specifier.slice(5)))
  }
}

function bind(pattern, scope) {
  if (!pattern) return
  switch (pattern.type) {
    case 'Identifier': scope[pattern.name] = null; break
    case 'ObjectPattern':
      for (const prop of pattern.properties) bind(prop.value ?? prop.argument, scope)
      break
    case 'ArrayPattern': for (const item of pattern.elements) bind(item, scope); break
    case 'RestElement': bind(pattern.argument, scope); break
    case 'AssignmentPattern': bind(pattern.left, scope); break
  }
}

// Defer lookup until every file is indexed, including declarations after a use.
function index(node, mod, scope, component, parent) {
  if (!node?.type) return
  if (node.type === 'VariableDeclarator') {
    bind(node.id, scope)
    if (node.id.type === 'Identifier' && parent.kind === 'const') {
      scope[node.id.name] = node.init
      if (/^[A-Z]/.test(node.id.name)) component = node.id.name
    }
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
    if (node.id) scope[node.id.name] = node
  }
  if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ClassDeclaration'].includes(node.type)) {
    component = node.id?.name ?? component
    scope = Object.create(scope)
    for (const param of node.params ?? []) bind(param, scope)
  }
  if (node.type === 'BlockStatement') scope = Object.create(scope)
  if (node.type === 'JSXOpeningElement') mod.elements.push(node)
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const item of child) index(item, mod, scope, component, node)
    } else index(child, mod, scope, component, node)
  }
  Object.assign(node, {file: mod.file, scope, component, parent})
}

const nameOf = node => node.name ?? node.value

function link(mod, files, aliases) {
  const {scope, exports, stars} = mod
  for (const stmt of mod.imports ?? mod.program.body) {
    if (stmt.importKind === 'type' || stmt.exportKind === 'type') continue
    const source = stmt.source?.value
    const target = source && locate(files, mod.file, source, aliases)
    const reference = name => ({type: 'Reference', target, source, name, importer:mod.file})
    if (stmt.type === 'ImportDeclaration') {
      for (const spec of stmt.specifiers) {
        if (spec.importKind === 'type') continue
        const name = spec.imported ? nameOf(spec.imported) : spec.type === 'ImportDefaultSpecifier' ? 'default' : '*'
        scope[spec.local.name] = reference(name)
      }
    } else if (stmt.type === 'ExportDefaultDeclaration') {
      exports.set('default', stmt.declaration)
    } else if (stmt.type === 'ExportAllDeclaration') {
      if (target) stars.push(target)
    } else if (stmt.type === 'ExportNamedDeclaration') {
      for (const spec of stmt.specifiers) {
        if (spec.exportKind !== 'type') exports.set(nameOf(spec.exported), source ? reference(nameOf(spec.local)) : spec.local)
      }
      const decl = stmt.declaration
      for (const item of decl?.declarations ?? [decl]) {
        if (item?.id?.name) exports.set(item.id.name, scope[item.id.name])
      }
    }
  }
}

function exported(mod, name, visited = new Set()) {
  if (visited.has(mod)) return
  visited.add(mod)
  if (mod.exports.has(name)) return mod.exports.get(name)
  if (name === 'default') return
  const hits = mod.stars.map(star => exported(star, name, visited)).filter(Boolean)
  if (hits.length === 1) return hits[0]
}

export function resolve(node, seen = new Set()) {
  while (node && !seen.has(node)) {
    seen.add(node)
    switch (node.type) {
      case 'JSXIdentifier':
      case 'Identifier': node = node.scope[node.name]; break
      case 'Reference':
        if (!node.target || node.name === '*') return node
        node = exported(node.target, node.name)
        break
      case 'JSXMemberExpression':
      case 'MemberExpression': {
        const object = resolve(node.object, seen)
        if (object?.name !== '*' || node.computed) return node
        node = object.target ? exported(object.target, node.property.name)
          : {...object, name: node.property.name}
        break
      }
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'TSSatisfiesExpression':
      case 'ParenthesizedExpression': node = node.expression; break
      default: return node
    }
  }
}

export function modules(root, discovery, skipped, memo = uncached) {
  const files = new Map()
  const packages = [discovery.workspace, ...discovery.packages].filter(Boolean)
  const aliases = packages.flatMap(pkg => pkg.aliases).sort((a,b) => dirname(b.config).length - dirname(a.config).length)
  for (const file of packages.flatMap(pkg => pkg.sources)) {
    const source = readWorkspaceFile(root,file, 'utf8')
    const { program, errors } = memo(file,source,() => {
      const {program,errors} = parseSync(file, source, {lang: file.endsWith('.js') ? 'jsx' : undefined})
      return {program,errors}
    })
    if (errors.length && skipped) {
      skipped.add(file)
      continue
    }
    if (errors.length) throw new Error(file + ': ' + errors[0].message)
    const mod = {file, source, program, scope: Object.create(null), elements: [], exports: new Map(), stars: []}
    index(program, mod, mod.scope, null)
    files.set(file, mod)
  }
  for (const file of packages.flatMap(pkg => pkg.styleSources).filter(f => /\.(vue|svelte)$/.test(f))) {
    const source = readWorkspaceFile(root,file,'utf8')
    const mod = parseSheetSource(memo,file,source,skipped,issues => template(file,source,issues))
    mod.scope = Object.create(null)
    for (const element of mod.elements) if (element.name) element.name.scope = mod.scope
    mod.exports = new Map([['default', mod]])
    mod.stars = []
    files.set(file, mod)
  }
  for (const mod of files.values()) link(mod, files, aliases)
  return files
}

export function elements(root, discovery) {
  return Array.from(modules(root, discovery).values()).flatMap(mod => mod.elements)
}
