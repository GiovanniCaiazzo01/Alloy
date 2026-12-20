import { basename } from 'node:path'
import { parseSync } from 'oxc-parser'

// Parse only the expression inside the quotes. Never look up script bindings.
function binding(text, attribute, bound) {
  if (!bound && attribute === 'class') return {type:'Literal', value:text}
  if (!bound) {
    const properties = []
    for (const part of text.split(';')) {
      if (!part.trim()) continue
      const pair = /^\s*([\w-]+)\s*:\s*([^;]+)$/.exec(part)
      if (!pair) return
      properties.push({key:{name:pair[1]}, value:{type:'Literal', value:pair[2].trim()}})
    }
    return {type:'ObjectExpression', properties}
  }
  const {program, errors} = parseSync('binding.js', '(' + text + ')')
  if (errors.length || program.body.length !== 1) return
  const expr = program.body[0].expression?.expression
  if (expr?.type === 'Literal' && typeof expr.value === 'string') return expr
  if (attribute !== 'style' || expr?.type !== 'ObjectExpression') return
  for (const prop of expr.properties) {
    if (prop.type !== 'Property' || prop.computed) return
    if (prop.value.type !== 'Literal') prop.value = {type:'Dynamic'}
  }
  return expr
}

const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/dg

function attributes(file, tag, svelte) {
  const result = []
  for (const match of tag[2].matchAll(pattern)) {
    const directive = svelte && /^(class|style):/.exec(match[1])
    const key = /^(:|v-bind:)?(class|style)$/.exec(directive ? directive[1] : match[1])
    if (!key || (svelte && key[1])) continue
    const [, prefix, attribute] = key
    const quoted = match[2] != null || match[3] != null
    const text = match[2] ?? match[3] ?? match[4]
    const pad = quoted && !prefix ? 1 : 0
    const end = tag.indices[2][0] + match.indices[0][1] - Number(quoted) + pad
    const start = end - (text?.length ?? match[1].length) - 2*pad
    const dynamic = directive || text == null || (svelte && text.includes('{')) || /&(?:#\w+|\w+);/.test(text)
    const expr = !dynamic && binding(text, attribute, prefix)
    result.push({name:{name:attribute}, value:{...(expr || {type:'Dynamic'}), file, start, end}})
  }
  return result
}

export function template(file, source, skipped) {
  const svelte = file.endsWith('.svelte')
  const component = basename(file, svelte ? '.svelte' : '.vue')
  const elements = [], blocks = [], imports = []
  const tags = /<!--[\s\S]*?(?:-->|$)|<([a-zA-Z][\w:.-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>|<\/(template)\s*>/dg
  let depth = 0, id
  for (let tag; (tag = tags.exec(source));) {
    const name = tag[1]
    if (!svelte && tag[3]) {
      depth = Math.max(0,depth-1)
    } else if (!svelte && name === 'template') {
      id ??= {file, name:component, start:tag.index+1, end:tag.index+9}
      if (!tag[2].endsWith('/')) depth++
    } else if (name === 'script' || name === 'style') {
      if (tag[2].endsWith('/')) continue
      const start = tags.lastIndex
      const close = new RegExp('</' + name + '\\s*>','g')
      close.lastIndex = start
      const end = close.exec(source)?.index ?? source.length
      if (end === source.length) skipped?.add(file)
      tags.lastIndex = close.lastIndex || end
      if (svelte && name === 'script') {
        const {program,errors} = parseSync('script.ts',source.slice(start,end))
        if (errors.length) skipped?.add(file)
        else imports.push(...program.body.filter(stmt => stmt.type === 'ImportDeclaration'))
      }
      if (name === 'style') {
        const attrs = new Map()
        for (const [,key,double,single,bare] of tag[2].matchAll(pattern)) {
          attrs.set(key,double ?? single ?? bare ?? '')
        }
        if (svelte) attrs.set('scoped','')
        blocks.push({start,end,attrs})
      }
    } else if (name && (svelte || depth)) {
      id ??= {file, name:component, start:tag.index+1, end:tag.index+1+name.length}
      const element = {component, attributes:attributes(file,tag,svelte)}
      if (svelte && /^\p{Lu}/u.test(name)) {
        element.name = {type:'JSXIdentifier',file,name,start:tag.index+1,end:tag.index+1+name.length}
      }
      elements.push(element)
    }
  }
  // Text-only pages and layouts containing just {@render children()} are valid.
  if (svelte) id ??= {file, name:component, start:0, end:0}
  if (depth || !id) skipped?.add(file)
  return {file, source, id, elements, blocks, imports}
}
