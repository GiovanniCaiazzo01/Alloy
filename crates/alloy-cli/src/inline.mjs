import { resolve } from './modules.mjs'

export function inline(expr, result, seen = new Set()) {
  const node = resolve(expr)
  if (node?.type !== 'ObjectExpression' || seen.has(node)) {
    result.unknown = true
    result.properties = Object.create(null)
    return
  }
  seen.add(node)
  for (const prop of node.properties) {
    if (prop.type === 'SpreadElement') {
      inline(prop.argument, result, seen)
    } else if (prop.computed) {
      result.properties = Object.create(null)
      result.unknown = true
    } else {
      const key = prop.key.name ?? prop.key.value
      const value = resolve(prop.value)
      if (value?.type === 'Literal' && ['string', 'number'].includes(typeof value.value)) {
        result.properties[key] = value.value
      } else {
        delete result.properties[key]
        result.unknown = true
      }
    }
  }
  seen.delete(node)
}
