import type { VisualCause as Cause } from '../../../src/studioProtocol.ts'
import type { Page } from '@playwright/test'

type Finding = {
  element:string
  pixels:number
  tokens:Record<string,readonly [string | undefined,string | undefined]>
}
type Candidate = {element:string,property:string,cause:Cause}

function computed(page:Page, candidates:Candidate[]) {
  return page.evaluate(items => items.map(({element,property}) => {
    const node = document.querySelector(element)
    return node && getComputedStyle(node).getPropertyValue(property)
  }),candidates)
}

export async function attribute(page:Page, findings:Finding[], baseline:Buffer, current:Buffer,
  screenshot:()=>Promise<Buffer>) {
  const session = await page.context().newCDPSession(page)
  const sheets = new Map<string,{sourceURL:string,startLine:number,startColumn:number}>()
  session.on('CSS.styleSheetAdded',({header}) => sheets.set(header.styleSheetId,header))
  await session.send('DOM.enable')
  await session.send('CSS.enable')
  const {root} = await session.send('DOM.getDocument')
  const results = new Map<Finding,Cause[]>()
  const trials = new Map<string,{candidates:Candidate[],run:()=>Promise<void>}>()
  for (const finding of findings) {
    if (!Object.keys(finding.tokens).length) continue
    const {nodeId} = await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:finding.element})
    if (!nodeId) continue
    const matched = await session.send('CSS.getMatchedStylesForNode',{nodeId})
    const levels = [matched,...matched.inherited ?? []].map(entry => {
      const styles = (entry.matchedCSSRules ?? []).map(({rule}) => rule.style)
      if (entry.inlineStyle) styles.push(entry.inlineStyle)
      return styles.flatMap(style => style.cssProperties.flatMap(property => {
        const {range,name,value,disabled,parsedOk} = property
        if (!range || disabled || parsedOk === false) return []
        const sheetId = style === entry.inlineStyle ? undefined : style.styleSheetId
        const sheet = sheets.get(sheetId ?? '')
        const point = (line:number,column:number) =>
          ((sheet?.startLine ?? 0)+line+1)+':'+(column+1+(line ? 0 : sheet?.startColumn ?? 0))
        const location = sheet && (sheet.sourceURL || page.url())+':'+
          point(range.startLine,range.startColumn)+'–'+point(range.endLine,range.endColumn)
        return [{name,value,range,sheetId,location}]
      }))
    })
    for (const use of levels[0]) {
      if (!use.location || use.name.startsWith('--')) continue
      if (levels[0].filter(d => d.name === use.name).length !== 1) continue
      const path:string[] = []
      const ranges = [use.location]
      let declaration = use
      let level = 0
      // An inherited alias resolves at its defining ancestor.
      while (true) {
        const token = /^var\(\s*(--[\w-]+)\s*\)$/i.exec(declaration.value.trim())?.[1]
        if (!token || path.includes(token)) break
        while (level < levels.length && !levels[level].some(d => d.name === token)) level++
        const definitions = levels[level]?.filter(d => d.name === token)
        if (definitions?.length !== 1 || !definitions[0].location) break
        declaration = definitions[0]
        path.push(token)
        ranges.push(declaration.location!)
      }
      const pair = finding.tokens[path[0]]
      if (!pair || !path.length || /var\(/i.test(declaration.value)) continue
      const cause:Cause = {path,ranges,confidence:'probable'}
      const causes = results.get(finding) ?? []
      causes.push(cause)
      results.set(finding,causes)
      const [old,value] = pair
      const {range,sheetId,name} = declaration
      if (!finding.pixels || !sheetId || !old || !value || value !== declaration.value.trim()
          || !/^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d.,% /+-]+\))$/i.test(old)
          || range.startLine !== range.endLine) continue
      const key = JSON.stringify([sheetId,range,old])
      const candidate = {element:finding.element,property:use.name,cause}
      const existing = trials.get(key)
      if (existing) {
        existing.candidates.push(candidate)
        continue
      }
      const candidates = [candidate]
      trials.set(key,{candidates,run:async () => {
        const {text} = await session.send('CSS.getStyleSheetText',{styleSheetId:sheetId})
        const lines = text.split('\n')
        const line = lines[range.startLine]
        const authored = line.slice(range.startColumn,range.endColumn)
        if (!authored.startsWith(name+':')) return
        const index = authored.indexOf(value,name.length+1)
        if (index < 0 || authored.slice(name.length+1,index).trim()) return
        const start = range.startColumn+index
        lines[range.startLine] = line.slice(0,start)+old+line.slice(start+value.length)
        const set = (text:string) => session.send('CSS.setStyleSheetText',{styleSheetId:sheetId,text})
        const before = await computed(page,candidates)
        await set(lines.join('\n'))
        const restored = (await screenshot()).equals(baseline)
        const after = await computed(page,candidates)
        await set(text)
        if (!(await screenshot()).equals(current)) throw Error('Replay drift')
        if (restored) candidates.forEach(({cause},i) => {
          if (before[i] && after[i] && before[i] !== after[i]) cause.confidence = 'confirmed'
        })
      }})
    }
  }
  // Finish collecting evidence before modifying any stylesheet in the disposable visit.
  for (const trial of trials.values()) {
    try { await trial.run() } catch { break }
  }
  return findings.map(f => results.has(f) ? {...f,causes:results.get(f)} : f)
}
