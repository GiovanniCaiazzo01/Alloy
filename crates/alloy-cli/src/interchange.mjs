import { checkPrecision, dictionary } from './dictionary.mjs'
import { readFileSync } from 'node:fs'
import { parseSync } from 'oxc-parser'

// Only construct data from syntax. No module loading, calls or property access.
function literal(node, path) {
  switch (node?.type) {
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'ParenthesizedExpression':
      return literal(node.expression, path)
    case 'Literal':
      checkPrecision(node.value, path)
      if (node.value === null || ['string', 'boolean'].includes(typeof node.value) || Number.isFinite(node.value)) return node.value
      break
    case 'UnaryExpression':
      if (node.operator === '-' && Number.isFinite(node.argument.value)) {
        checkPrecision(node.argument.value, path)
        return -node.argument.value
      }
      break
    case 'ArrayExpression':
      return node.elements.map((item, i) => literal(item, path + '[' + i + ']'))
    case 'ObjectExpression': {
      const result = Object.create(null)
      for (const prop of node.properties) {
        const key = prop.key?.name ?? prop.key?.value
        if (prop.kind !== 'init' || prop.computed || prop.method || key == null || key === '__proto__' || Object.hasOwn(result, key)) {
          throw new Error(path + ': unresolved property ' + (key ?? prop.type))
        }
        result[key] = literal(prop.value, path + '.' + key)
      }
      return result
    }
  }
  throw new Error(path + ': unresolved ' + (node?.type ?? 'array hole'))
}

function moduleData(source, mode) {
  const { program, errors } = parseSync('tokens.' + mode, source)
  if (errors.length) throw new Error('unresolved syntax: ' + errors[0].message)
  const statements = program.body.filter(s => !['TSTypeAliasDeclaration', 'TSInterfaceDeclaration'].includes(s.type) &&
    !(s.type === 'ImportDeclaration' && s.importKind === 'type'))
  const [first, second] = statements
  if (statements.length === 1 && first.type === 'ExportDefaultDeclaration') return literal(first.declaration, 'tokens')
  const named = first?.type === 'ExportNamedDeclaration'
  const declaration = named ? first.declaration : first
  if (declaration?.kind === 'const' && declaration.declarations.length === 1) {
    const binding = declaration.declarations[0]
    if (binding.id.type === 'Identifier' && ((named && !second) ||
        (statements.length === 2 && second.type === 'ExportDefaultDeclaration' &&
          second.declaration.type === 'Identifier' && second.declaration.name === binding.id.name))) {
      return literal(binding.init, binding.id.name)
    }
  }
  throw new Error('unresolved module: expected a single default or const data export')
}

try {
  const input = readFileSync(0, 'utf8')
  const mode = process.argv[2]
  if (mode === 'to-js' || mode === 'to-ts') {
    const source = 'export default ' + input.trimEnd() + (mode === 'to-ts' ? ' as const;' : ';')
    // JSON keys such as __proto__ can change meaning in an object literal.
    moduleData(source, mode.slice(3))
    console.log(source)
  } else if (mode === 'js' || mode === 'ts') {
    console.log(JSON.stringify(moduleData(input, mode)))
  } else {
    console.log(JSON.stringify(dictionary(JSON.parse(input), mode === 'style-dictionary')))
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
