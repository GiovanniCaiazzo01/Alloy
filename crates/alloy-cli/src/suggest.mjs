import { execFileSync } from 'node:child_process'

// Studio links every use. The public report shows three.
const shown = process.env.ALLOY_STUDIO_SCAN === '1' ? Infinity : 3

const colorRoles = new Map([
  ['color','text'], ['background','surface'], ['background-color','surface'],
  ['border-color','border'], ['outline-color','outline'], ['fill','fill'], ['stroke','stroke'],
])

function roleFor(role, context) {
  const cues = context.replace(/([a-z])([A-Z])/g,'$1-$2').toLowerCase().split(/[^a-z]+/)
    .filter(word => /^(danger|error|warning|success|info|primary|secondary|disabled|muted|focus|hover|active|selected|dark|light|brand|accent|critical|destructive|alert|positive|negative|invalid|valid|dangerous|link|heading|body|caption|label|placeholder|inverse|subtle|highlight|visited|pressed|checked|inactive|notification)$/.test(word))
  return [role,...new Set(cues)].join('.')
}

function colorInput(value) {
  const css = value.toLowerCase()
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.test(css)) return css
  const match = /^(rgba?|hsla?|oklab)\(([^()]*)\)$/.exec(css)
  if (!match) return
  const model = match[1].replace(/a$/,'')
  const body = match[2].trim()
  const legacy = body.includes(',')
  if (legacy && model === 'oklab') return
  const [values,opacity,...extra] = legacy ? [body] : body.split('/')
  const parts = legacy ? values.split(',').map(p => p.trim()) : values.trim().split(/\s+/)
  if (extra.length || (!legacy && parts.length !== 3)) return
  if (opacity !== undefined) parts.push(opacity.trim())
  if (![3,4].includes(parts.length)) return
  if (model === 'hsl') {
    parts[0] = parts[0].replace(/deg$/,'')
    if (parts[0].endsWith('%') || !parts[1].endsWith('%') || !parts[2].endsWith('%')) return
  }
  if (!parts.every(p => /^[+-]?(?:\d*\.)?\d+%?$/.test(p))) return
  const channels = parts.map((p,i) => {
    const n = parseFloat(p)
    if (p.endsWith('%')) {
      // CSS Color 4 maps 100% on the OKLab a and b axes to 0.4.
      return n / (model === 'oklab' && (i === 1 || i === 2) ? 250 : 100)
    }
    return model === 'rgb' && i < 3 ? n / 255 : n
  })
  if (channels.length === 3) channels.push(1)
  if (!channels.every(Number.isFinite)) return
  const bounded = model === 'hsl' ? channels.slice(1) : model === 'oklab' ? [channels[0],channels[3]] : channels
  if (bounded.some(v => v < 0 || v > 1)) return
  return model + ' ' + channels.join(' ')
}

function colors(executable, inputs) {
  const table = new Map()
  const keys = [...new Set(inputs)]
  if (!keys.length) return table
  const output = execFileSync(executable,['__colors'],{input:keys.join('\n'),encoding:'utf8',maxBuffer:64*1024*1024})
  output.trim().split('\n').forEach((line,i) => table.set(keys[i],line.split(' ').map(Number)))
  return table
}

export function suggest(records, executable) {
  const samples = []
  const typography = new Map()
  for (const {block,...example} of records) {
    const {file,context,property, value:raw} = example
    const unit = typeof raw === 'number' && raw && !['line-height','font-weight'].includes(property) ? 'px' : ''
    const value = String(raw).trim() + unit
    const role = colorRoles.get(property)
    if (role) {
      const input = colorInput(value)
      if (input) samples.push({kind:'color',role:roleFor(role,context),input,example})
      continue
    }
    if (!value || /^(none|inherit|initial|unset|revert)$|var\(/i.test(value)) continue
    if (/^(font|font-(size|family|weight|style|stretch)|line-height|letter-spacing|text-transform)$/.test(property)) {
      const key = JSON.stringify([file,block])
      if (!typography.has(key)) {
        const sample = {kind:'typography',role:roleFor('type',context),value:{},example:{...example,property:'type'}}
        typography.set(key,sample)
        samples.push(sample)
      }
      const sample = typography.get(key)
      sample.value[property] = value
      if (example.byteEnd != null) sample.example.byteEnd = example.byteEnd
      continue
    }
    let kind
    if (/^(?:(?:margin|padding)(?:-(?:top|right|bottom|left|(?:block|inline)(?:-start|-end)?))?|(?:row-|column-)?gap)$/.test(property)) kind = 'spacing'
    if (/^border(?:-(?:top|bottom)-(?:left|right))?-radius$/.test(property)) kind = 'radius'
    if (/^(box|text)-shadow$/.test(property)) kind = 'shadow'
    if (kind) samples.push({kind,role:roleFor(property,context),value,example})
  }
  for (const sample of typography.values()) {
    sample.value = Object.fromEntries(Object.entries(sample.value).sort())
    sample.example.value = sample.value
  }
  const palette = colors(executable,samples.filter(s => s.input).map(s => s.input))
  const groups = new Map()
  for (const {kind,role,input,example,value:literal} of samples) {
    const value = input ? palette.get(input) : literal
    const key = JSON.stringify([kind,role,value])
    if (!groups.has(key)) groups.set(key,{kind,role,value,examples:[],contexts:new Set()})
    const group = groups.get(key)
    group.examples.push(example)
    group.contexts.add(JSON.stringify([example.file,example.context]))
  }
  const styles = [...groups.values()].map(({contexts,examples,...group}) => ({
    ...group,suggestion:examples.length > 1 ? 'extract' : 'inspect',frequency:examples.length,contexts:contexts.size,examples:examples.slice(0,shown),
  })).sort((a,b) => b.frequency-a.frequency || b.contexts-a.contexts)
  const comparisons = []
  for (const [left,style] of styles.entries()) {
    if (style.kind !== 'color') continue
    const [l,a,b,alpha] = style.value
    for (let right = left+1; right < styles.length; right++) {
      if (styles[right].kind !== 'color') continue
      const [x,y,z,opacity] = styles[right].value
      if (alpha !== opacity || Math.abs(l-x) > .05) continue
      const deltaEOK = Math.hypot(l-x,a-y,b-z)
      if (deltaEOK <= .05) comparisons.push({left,right,deltaEOK})
    }
  }
  return {version:1,styles,comparisons}
}

export function printReport({styles,comparisons,duplicates,incomplete}) {
  if (!styles.length && !duplicates.length) console.log('No candidates')
  for (const [i,s] of styles.entries()) {
    console.log(i,s.suggestion,s.kind,s.role,'uses:',s.frequency,'contexts:',s.contexts)
    for (const e of s.examples) console.log(' ',e.file+(e.line ? ':'+e.line+':'+e.column : '@'+e.byteStart),e.context,e.property,e.value)
  }
  for (const c of comparisons) console.log(c.left,c.right,'ΔEOK',c.deltaEOK)
  for (const pair of duplicates) {
    const names = pair.components.map(c => c.name+' '+c.definition.file+':'+c.definition.line)
    console.log('Review',names.join(' / '),pair.frequency,'uses', 'structure',pair.structure,'usage',pair.usage,'shared props',pair.sharedProps.join(', '))
  }
  for (const file of incomplete) console.log('Incomplete analysis',file)
}
