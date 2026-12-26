/// <reference lib="esnext.typedarrays" />
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from '@playwright/test'

type Box = [number,number,number,number]
type Sample = {box:Box, paint:string, tokens:Record<string,string>}
type Evidence = Record<string,Sample>
export type Masked = {selector:string,boxes:number[][]}[]

export async function evidence(page: Page, masks:string[]): Promise<Evidence> {
  const hidden = await Promise.all(masks.map(selector => page.locator('css='+selector).elementHandles()))
  return page.evaluate(masked => {
    const rules: CSSStyleRule[] = []
    function collect(list: CSSRuleList) {
      for (const rule of list) {
        if (rule instanceof CSSStyleRule && rule.style.cssText.includes('var(')) rules.push(rule)
        if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue
        if (rule instanceof CSSGroupingRule) collect(rule.cssRules)
      }
    }
    for (const sheet of document.styleSheets) {
      if (!sheet.disabled) collect(sheet.cssRules)
    }
    function key(el:Element):string {
      if (el.id) return '#'+CSS.escape(el.id)
      const parent = el.parentElement
      return parent ? key(parent)+' > '+el.localName+':nth-child('+
        (Array.prototype.indexOf.call(parent.children,el)+1)+')' : el.localName
    }
    const result: Evidence = {}
    for (const el of document.querySelectorAll('body *')) {
      if (masked.some(root => root.contains(el))) continue
      const {x,y,width,height} = el.getBoundingClientRect()
      if (!width || !height || x>=innerWidth || y>=innerHeight || x+width<=0 || y+height<=0) continue
      const style = getComputedStyle(el)
      if (style.visibility !== 'visible') continue
      const declarations = [el.getAttribute('style') ?? '',
        ...rules.filter(rule => el.matches(rule.selectorText)).map(rule => rule.style.cssText)]
      const tokens: Record<string,string> = {}
      for (const [,name] of declarations.join(' ').matchAll(/var\(\s*(--[\w-]+)/g)) {
        const value = style.getPropertyValue(name).trim()
        if (value && !/url\(/i.test(value)) tokens[name] = value
      }
      result[key(el)] = {box:[x,y,width,height],tokens,
        paint:[style.backgroundColor,style.color,style.borderColor,style.opacity].join(' / ')}
    }
    return result
  },hidden.flat())
}

async function difference(frames:Buffer[],signal?:AbortSignal) {
  const child = spawn('cargo',['run','--quiet','--locked','--bin','alloy-pixels'],{
    signal,cwd:fileURLToPath(new URL('../../../',import.meta.url)),stdio:['pipe','pipe','inherit'],
  })
  const output:Buffer[] = []
  child.stdout.on('data', chunk => output.push(chunk))
  await new Promise<void>((resolve,reject) => {
    child.on('error',reject)
    child.stdin.on('error',reject)
    child.on('close',code => code === 0 ? resolve() : reject(Error('Pixel comparison failed')))
    child.stdin.end(Buffer.concat(frames))
  })
  return Buffer.concat(output)
}

function bounds(heat:Buffer,width:number):Box {
  let left = width, top = Infinity, right = 0, bottom = 0
  heat.forEach((n,i) => {
    if (!n) return
    const x = i%width, y = Math.floor(i/width)
    left = Math.min(left,x)
    right = Math.max(right,x+1)
    top = Math.min(top,y)
    bottom = Math.max(bottom,y+1)
  })
  return [left,top,right-left,bottom-top]
}

export async function compare(browser:Browser, viewport:{width:number,height:number},
  original:Buffer, current:Buffer, start:Evidence, end:Evidence, signal?:AbortSignal) {
  const {width,height} = viewport
  // Decode in a blank context so fixture scripts never receive baseline bytes.
  const page = await browser.newPage()
  const images = [original,current].map(png => 'data:image/png;base64,'+png.toString('base64'))
  const frames: Buffer[] = []
  for (const src of images) {
    const rgb = await page.evaluate(async ({src,width,height}) => {
      const img = new Image()
      img.src = src
      await img.decode()
      if (img.width !== width || img.height !== height) throw Error('Unexpected image dimensions')
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img,0,0)
      const data = ctx.getImageData(0,0,width,height).data
      const bytes = new Uint8Array(width*height*3)
      for (let i=0,j=0;i<data.length;i++) if (i%4 !== 3) bytes[j++] = data[i]
      return bytes.toBase64()
    },{src,width,height})
    frames.push(Buffer.from(rgb,'base64'))
  }
  const heat = await difference(frames,signal)
  if (heat.length !== width*height) throw Error('Invalid heatmap')
  const heatmap = await page.evaluate(({data,width,height}) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    const frame = ctx.createImageData(width,height)
    const bytes = atob(data)
    for (let i=0;i<bytes.length;i++) {
      const intensity = bytes.charCodeAt(i)
      if (intensity) frame.data.set([255,215-intensity*0.8,32,255],i*4)
    }
    ctx.putImageData(frame,0,0)
    return canvas.toDataURL()
  },{data:heat.toString('base64'),width,height})
  await page.close()

  const pixels = heat.reduce((count,n) => count + Number(n>0),0)
  const remaining = heat.slice()
  const findings = []
  for (const element of new Set([...Object.keys(start),...Object.keys(end)])) {
    const a = start[element], b = end[element]
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    const before = a?.box, after = b?.box
    const tokens = Object.fromEntries([...new Set([...Object.keys(a?.tokens ?? {}),...Object.keys(b?.tokens ?? {})])]
      .filter(k => a?.tokens[k] !== b?.tokens[k]).map(k => [k,[a?.tokens[k],b?.tokens[k]] as const]))
    let count = 0
    for (const box of [before,after]) {
      if (!box) continue
      const [x,y,w,h] = box
      for (let row=Math.max(0,Math.floor(y));row<Math.min(height,y+h);row++) {
        for (let col=Math.max(0,Math.floor(x));col<Math.min(width,x+w);col++) {
          const i = row*width+col
          if (heat[i] && (box === before || !before || col<Math.floor(before[0]) || row<Math.floor(before[1])
            || col>=before[0]+before[2] || row>=before[1]+before[3])) count++
          remaining[i] = 0
        }
      }
    }
    findings.push({element,before,after,tokens,pixels:count,paint:[a?.paint,b?.paint]})
  }
  const rest = remaining.reduce((count,n) => count + Number(n>0),0)
  if (rest) {
    const box = bounds(remaining,width)
    // Antialiased glyphs can paint one pixel outside their element's box.
    const holder = Object.entries(end).filter(([,{box:[x,y,w,h]}]) =>
      x-1<=box[0] && y-1<=box[1] && x+w+1>=box[0]+box[2] && y+h+1>=box[1]+box[3])
      .sort(([,a],[,b]) => a.box[2]*a.box[3]-b.box[2]*b.box[3])[0]
    findings.push({element:holder ? 'Pixels in '+holder[0] : 'Pixels',before:box,after:box,tokens:{},pixels:rest})
  }
  return {version:1,width,height,original:images[0],current:images[1],heatmap,pixels,findings}
}
