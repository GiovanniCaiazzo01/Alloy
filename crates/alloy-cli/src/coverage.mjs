import { basename } from 'node:path'
import { resolve } from './modules.mjs'

export function kind(file) {
  if (/\.(story|stories)\.[^.]+$/.test(file)) return 'stories'
  if (/\.(test|spec)\.[^.]+$|(^|\/)__tests__\//.test(file)) return 'tests'
}

export function storyComponent(mod) {
  let meta = resolve(mod.exports.get('default'))
  if (meta?.type === 'ObjectExpression') {
    return meta.properties.find(prop => !prop.computed && prop.key?.name === 'component')?.value
  }
}

export function coverage(entry, candidates, skipped) {
  for (const type of ['stories','tests']) {
    const direct = new Set(entry.confirmed[type].map(loc => loc.file))
    entry.inferred[type] = candidates.filter(file =>
      kind(file) === type && !direct.has(file) &&
      basename(file).split('.')[0].toLowerCase() === entry.name.toLowerCase())
    const uncertain = entry.inferred[type].length || [...skipped].some(file => kind(file) === type)
    entry.coverage[type] = direct.size ? 'present' : uncertain ? 'unknown' : 'missing'
    if (entry.coverage[type] === 'unknown') entry.unknown.push(type)
  }
}

export function addChoice(map, key, value) {
  if (!Object.hasOwn(map,key)) map[key] = []
  if (!map[key].includes(value)) map[key].push(value)
}

export function props(node, mod, entry) {
  const param = node.params?.[0]
  const names = new Set()
  for (const prop of param?.properties ?? []) {
    if (prop.key && !prop.computed) names.add(prop.key.name ?? prop.key.value)
    else entry.unknown.push('spread props')
  }
  let type = param?.typeAnnotation?.typeAnnotation
  if (type?.type === 'TSTypeReference') {
    const decl = mod.program.body.map(stmt => stmt.declaration ?? stmt)
      .find(stmt => ['TSInterfaceDeclaration','TSTypeAliasDeclaration'].includes(stmt.type) &&
        stmt.id.name === type.typeName.name)
    type = decl?.typeAnnotation ?? decl?.body
  }
  for (const field of type?.members ?? type?.body ?? []) {
    if (field.type !== 'TSPropertySignature' || field.computed) continue
    const key = field.key.name ?? field.key.value
    names.add(key)
    const union = field.typeAnnotation?.typeAnnotation
    if (union?.type === 'TSUnionType' && union.types.every(t => typeof t.literal?.value === 'string')) {
      for (const item of union.types) addChoice(entry.confirmed.variants,key,item.literal.value)
    }
  }
  entry.confirmed.props = [...names].sort()
  if (param && !names.size) entry.unknown.push('props')
}
