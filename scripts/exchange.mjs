import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const modes = ['light', 'dark']
const pathPattern = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/
const object = value => value && typeof value === 'object' && !Array.isArray(value)
const channels = color => [...color.components, color.alpha ?? 1]
const alias = value => typeof value === 'string' && value.startsWith('{') && value.endsWith('}')
const pairs = (keys, fn) => Object.fromEntries(keys.map(key => [key, fn(key)]))

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function flatten(group, mode, warn) {
  const tokens = new Map()
  function visit(node, path) {
    const location = mode + '.' + path
    check(object(node), location + ': expected group or token')
    if (!Object.hasOwn(node, '$value')) {
      check(Object.keys(node).length, location + ': empty group')
      for (const [key, child] of Object.entries(node)) {
        check(pathPattern.test(key) && !key.includes('.'), location + ': unsupported key ' + key)
        visit(child, path ? path + '.' + key : key)
      }
      return
    }
    const { $type: type, $value: value } = node
    check(path && ['number', 'dimension', 'color'].includes(type), location + ': unsupported type ' + type)
    for (const key of Object.keys(node)) {
      if (!['$type', '$value'].includes(key)) warn(location, 'dropped ' + key)
    }
    if (!alias(value)) {
      let valid = Number.isFinite(value)
      if (type === 'dimension') {
        valid = value?.unit === 'px' && Number.isFinite(value.value) && Object.keys(value).length === 2
      } else if (type === 'color') {
        valid = value?.colorSpace === 'srgb' && Array.isArray(value.components) &&
          value.components.length === 3 && value.alpha !== null &&
          channels(value).every(n => Number.isFinite(n) && n >= 0 && n <= 1) &&
          Object.keys(value).every(k => ['components', 'alpha', 'colorSpace'].includes(k))
      }
      check(valid, location + ': invalid ' + type)
    }
    tokens.set(path, { type, value })
  }
  visit(group, '')
  const done = new Set()
  function validate(path, stack) {
    if (done.has(path)) return
    const { type, value } = tokens.get(path)
    if (alias(value)) {
      const target = value.slice(1, -1)
      check(!stack.has(path), mode + '.' + path + ': cycle')
      check(tokens.get(target)?.type === type, mode + '.' + path + ': invalid alias ' + value)
      validate(target, stack.add(path))
    }
    done.add(path)
  }
  for (const path of tokens.keys()) validate(path, new Set())
  return tokens
}

function figma(paths, themes, warn) {
  const collection = { id: 'alloy', name: 'Alloy', defaultModeId: 'light',
    modes: modes.map(name => ({ name, modeId: name })), variableIds: paths }
  const variables = pairs(paths, id => {
    const { type } = themes.light.get(id)
    if (type === 'dimension') warn(id, 'px becomes unitless FLOAT')
    const valuesByMode = pairs(modes, mode => {
      const { value } = themes[mode].get(id)
      if (alias(value)) return { type: 'VARIABLE_ALIAS', id: value.slice(1, -1) }
      if (type === 'number') return value
      if (type === 'dimension') return value.value
      const [r, g, b, a] = channels(value)
      return { r, g, b, a }
    })
    return { id, name: id.replaceAll('.', '/'), variableCollectionId: 'alloy',
      resolvedType: type === 'color' ? 'COLOR' : 'FLOAT', valuesByMode }
  })
  return { meta: { variableCollections: { alloy: collection }, variables } }
}

function penpot(paths, themes, warn) {
  const sets = pairs(modes, mode => pairs(paths, path => {
    const { type, value } = themes[mode].get(path)
    if (alias(value) || type === 'number') return { type, value }
    if (type === 'dimension') return { type, value: value.value + 'px' }
    const rgba = channels(value)
    const bytes = rgba.map(n => Math.round(n * 255))
    if (bytes.some((b, i) => b / 255 !== rgba[i])) warn(mode + '.' + path, 'rounded to RGBA8')
    return { type, value: '#' + bytes.map(b => b.toString(16).padStart(2, '0')).join('') }
  }))
  return { ...sets, $themes: modes.map(name => ({ name, selectedTokenSets: { [name]: 'enabled' } })) }
}

function decode(tool, token, mode) {
  const fig = tool === 'figma'
  const type = fig ? (token.resolvedType === 'COLOR' ? 'color' : 'number') : token.type
  let value = fig ? token.valuesByMode[mode] : token.value
  if (fig && value?.type === 'VARIABLE_ALIAS') value = '{' + value.id + '}'
  if (!alias(value) && type === 'color') {
    const [r, g, b, alpha] = fig ? [value.r, value.g, value.b, value.a]
      : value.slice(1).match(/../g).map(byte => parseInt(byte, 16) / 255)
    value = { colorSpace: 'srgb', components: [r, g, b], alpha }
  } else if (!alias(value) && type === 'dimension') {
    value = { value: Number(value.slice(0, -2)), unit: 'px' }
  }
  return { $type: type, $value: value }
}

// Only accept our own snapshot subset. Re-encoding catches unknown metadata,
// inconsistent IDs, mode changes and noncanonical values before returning data.
function restore(tool, input) {
  const result = pairs(modes, mode => {
    const group = Object.create(null)
    const records = tool === 'figma' ? input.meta.variables : input[mode]
    for (const [path, token] of Object.entries(records)) {
      check(pathPattern.test(path), 'invalid path ' + path)
      const parts = path.split('.')
      const leaf = parts.pop()
      let parent = group
      for (const part of parts) {
        parent[part] ??= Object.create(null)
        parent = parent[part]
        check(!Object.hasOwn(parent, '$value'), 'path conflict ' + path)
      }
      check(!Object.hasOwn(parent, leaf), 'path conflict ' + path)
      parent[leaf] = decode(tool, token, mode)
    }
    return group
  })
  check(isDeepStrictEqual(exchange(tool, result).output, input), 'unsupported ' + tool + ' snapshot')
  return result
}

const symbol = path => 't_' + path.replaceAll('_', '_u').replaceAll('.', '_d').replaceAll('-', '_h')
const decimal = n => Number.isInteger(n) && Math.abs(n) < 1e21 ? n.toFixed(1) : String(n)

function native(language, paths, themes) {
  const swift = language === 'swift'
  const lines = swift ? ['enum Tokens {', '  struct RGBA { let r, g, b, a: Double }',
    '  struct Pixels { let value: Double }'] : ['object Tokens {',
    '  data class RGBA(val r: Double, val g: Double, val b: Double, val a: Double)',
    '  data class Pixels(val value: Double)']
  for (const mode of modes) {
    lines.push('  ' + (swift ? 'enum ' : 'object ') + (mode === 'light' ? 'Light' : 'Dark') + ' {')
    for (const path of paths) {
      const { type, value } = themes[mode].get(path)
      const name = symbol(path)
      const kind = { color: 'RGBA', number: 'Double', dimension: 'Pixels' }[type]
      let expr
      if (alias(value)) expr = symbol(value.slice(1, -1))
      else if (type === 'number') expr = decimal(value)
      else if (type === 'dimension') expr = 'Pixels(' + (swift ? 'value: ' : '') + decimal(value.value) + ')'
      else {
        const args = channels(value).map((n, i) => (swift ? 'rgba'[i] + ': ' : '') + decimal(n))
        expr = 'RGBA(' + args.join(', ') + ')'
      }
      lines.push(swift ? `    static var ${name}: ${kind} { ${expr} }`
        : `    val ${name}: ${kind} get() = ${expr}`)
    }
    lines.push('  }')
  }
  return [...lines, '}'].join('\n')
}

export function exchange(adapter, input) {
  const losses = []
  const warn = (path, reason) => losses.push({ adapter, path, reason })
  if (['from-figma', 'from-penpot'].includes(adapter)) {
    return { output: restore(adapter.slice(5), input), losses }
  }
  check(object(input) && Object.keys(input).length === 2, 'expected light and dark')
  const themes = pairs(modes, mode => flatten(input[mode], mode, warn))
  const paths = [...themes.light.keys()].sort()
  check(paths.length && paths.length === themes.dark.size &&
    paths.every(path => themes.light.get(path).type === themes.dark.get(path)?.type),
    'themes must have matching paths and types')
  if (adapter === 'figma') return { output: figma(paths, themes, warn), losses }
  if (adapter === 'penpot') return { output: penpot(paths, themes, warn), losses }
  check(['swift', 'kotlin'].includes(adapter), 'unknown adapter')
  return { output: native(adapter, paths, themes), losses }
}

if (import.meta.main) {
  try {
    const [adapter, file] = process.argv.slice(2)
    const { output, losses } = exchange(adapter, JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8')))
    console.error(JSON.stringify({ adapter, losses }))
    console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
