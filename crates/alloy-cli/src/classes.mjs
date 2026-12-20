import { resolve } from './modules.mjs'

const wrappers = new Map([
  ['clsx', ['default', 'clsx']],
  ['classnames', ['default', 'classNames']],
  ['tailwind-merge', ['twMerge']],
])

function helper(call) {
  const ref = resolve(call.callee)
  if (ref?.type !== 'Reference' || ref.target) return
  if (ref.source === 'class-variance-authority' && ['cva', 'cx'].includes(ref.name)) return ref.name
  if (wrappers.get(ref.source)?.includes(ref.name)) return ref.source
}

// Only accept transparent rest-argument wrappers around known class helpers.
function forwardsClasses(fn) {
  if (fn?.params?.length !== 1 || fn.params[0].type !== 'RestElement') return false
  let body = fn.body
  if (body.type === 'BlockStatement') {
    if (body.body.length !== 1 || body.body[0].type !== 'ReturnStatement') return false
    body = body.body[0].argument
  }
  if (body?.type !== 'CallExpression') return false
  while (body?.type === 'CallExpression') {
    const kind = helper(body)
    if (!kind || kind === 'cva' || body.arguments.length !== 1) return false
    body = body.arguments[0]
    if (body.type === 'SpreadElement') body = body.argument
  }
  return body?.type === 'Identifier' && body.name === fn.params[0].argument.name
}

export function classes(expr, result) {
  const seen = new Set()
  function unknown() {
    result.unknown = true
  }
  function record({file, start, end}, text, variant) {
    const tokens = text.split(/\s+/).filter(Boolean)
    if (tokens.length) result.origins.push({file, start, end, tokens, variant})
  }
  function fields(expr) {
    const object = resolve(expr)
    const entries = new Map()
    if (object?.type !== 'ObjectExpression') unknown()
    else for (const prop of object.properties) {
      if (!prop.key || prop.computed) {
        unknown()
        entries.clear()
      } else entries.set(String(prop.key.name ?? prop.key.value), prop)
    }
    return entries
  }

  function recipe(factory, call) {
    const [base, config] = factory.arguments
    if (base) visit(base, undefined, true)
    const options = call.arguments.length ? fields(call.arguments[0]) : new Map()
    const settings = config ? fields(config) : new Map()
    const defaults = settings.has('defaultVariants') ? fields(settings.get('defaultVariants').value) : new Map()
    const input = resolve(call.arguments[0])
    const open = call.arguments.length && (input?.type !== 'ObjectExpression' ||
      input.properties.some(prop => !prop.key || prop.computed))
    function selected(key) {
      if (options.has(key)) return resolve(options.get(key).value)
      if (open) return
      if (defaults.has(key)) return resolve(defaults.get(key).value)
      return {type: 'Literal', value: undefined}
    }
    const variants = settings.get('variants')
    if (variants) {
      for (const [axis, group] of fields(variants.value)) {
        const selection = selected(axis)
        if (selection?.type === 'Literal' && selection.value == null) continue
        for (const [choice, prop] of fields(group.value)) {
          if (selection?.type === 'Literal' && String(selection.value) !== choice) continue
          result.onChoice?.(axis, choice)
          visit(prop.value, {[axis]: choice}, true)
        }
      }
    }
    const compounds = resolve(settings.get('compoundVariants')?.value)
    if (compounds?.type === 'ArrayExpression') {
      for (const item of compounds.elements) {
        const props = fields(item)
        const conditions = Object.create(null)
        let possible = true
        for (const [key, prop] of props) {
          if (key === 'class' || key === 'className') continue
          const condition = resolve(prop.value)
          if (condition?.type !== 'Literal') { unknown(); continue }
          conditions[key] = condition.value
          const selection = selected(key)
          if (selection?.type === 'Literal' && selection.value !== condition.value) possible = false
        }
        if (possible) extras(props, conditions)
      }
    } else if (settings.has('compoundVariants')) unknown()
    extras(options)
  }

  function extras(props, variant) {
    for (const key of ['class', 'className']) {
      if (props.has(key)) visit(props.get(key).value, variant, true)
    }
  }

  function visit(expr, variant, wrapped = false) {
    const node = resolve(expr)
    if (!node || seen.has(node)) return unknown()
    seen.add(node)
    const next = value => visit(value, variant, wrapped)
    switch (node.type) {
      case 'Literal':
        if (typeof node.value === 'string') record(node, node.value, variant)
        else if (node.value !== null && typeof node.value !== 'boolean') unknown()
        break
      case 'TemplateLiteral':
        if (node.expressions.length) unknown()
        else record(node, node.quasis[0].value.cooked, variant)
        break
      case 'ConditionalExpression': {
        const test = resolve(node.test)
        if (test?.type === 'Literal') next(test.value ? node.consequent : node.alternate)
        else {
          next(node.consequent)
          next(node.alternate)
        }
        break
      }
      case 'LogicalExpression': {
        const left = resolve(node.left)
        if (left?.type === 'Literal') {
          const useRight = node.operator === '&&' ? left.value
            : node.operator === '||' ? !left.value : left.value == null
          next(useRight ? node.right : left)
        } else {
          if (node.operator !== '&&') next(node.left)
          next(node.right)
        }
        break
      }
      case 'ArrayExpression':
        if (wrapped) node.elements.forEach(next)
        else unknown()
        break
      case 'ObjectExpression':
        if (wrapped) {
          for (const [key, prop] of fields(node)) {
            const flag = resolve(prop.value)
            if (flag?.type !== 'Literal' || flag.value) record(prop.key, key, variant)
          }
        } else unknown()
        break
      case 'MemberExpression': {
        const map = fields(node.object)
        const key = node.computed ? resolve(node.property)?.value : node.property.name
        if (key == null) {
          if (node.computed && node.property.type === 'Identifier') {
            result.onClassMap?.(node.property.name, map.keys())
          }
          for (const prop of map.values()) next(prop.value)
        } else if (map.has(String(key))) next(map.get(String(key)).value)
        else unknown()
        break
      }
      case 'CallExpression': {
        const factory = resolve(node.callee)
        const kind = helper(node)
        if (factory?.type === 'CallExpression' && helper(factory) === 'cva') recipe(factory, node)
        else if ((kind && kind !== 'cva') || forwardsClasses(factory)) {
          for (const arg of node.arguments) visit(arg, variant, true)
        } else unknown()
        break
      }
      default: unknown()
    }
    seen.delete(node)
  }
  visit(expr)
}
