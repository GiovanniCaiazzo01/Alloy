import { inline } from './inline.mjs'
import { readFileSync } from 'node:fs'
import { elements, resolve } from './modules.mjs'
import { classes } from './classes.mjs'

const discovery = JSON.parse(readFileSync(0, 'utf8'))
const styles = []
const span = ({file, start, end}) => ({file, start, end})

const composition = []
for (const element of elements(process.argv[2], discovery)) {
  const {component, name} = element
  if (name && (name.type === 'JSXMemberExpression' || /^[A-Z]/.test(name.name))) {
    const decl = resolve(name)
    const id = decl?.id ?? decl?.parent?.id ?? decl
    const target = id?.file ? span(id) : null
    composition.push({...span(name), component, name: name.name ?? name.property.name, target})
  }
  for (const attr of element.attributes) {
    const attribute = attr.name?.name
    if (!['className', 'class', 'style'].includes(attribute)) continue
    const expr = attr.value?.expression ?? attr.value ?? attr
    const result = {...span(expr), component, attribute, unknown: false}
    if (attribute === 'style') {
      result.properties = Object.create(null)
      inline(expr, result)
    } else {
      result.origins = []
      classes(expr, result)
      result.variants = [...new Set(result.origins.flatMap(origin => origin.tokens))]
    }
    styles.push(result)
  }
}
console.log(JSON.stringify({styles, composition}, null, 2))
