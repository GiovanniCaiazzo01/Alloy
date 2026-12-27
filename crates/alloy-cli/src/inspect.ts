/// <reference lib="dom" />
import { realpath } from 'node:fs/promises'
import { connect } from 'node:net'
import { join, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { type CDPSession, type Browser, type BrowserContext, type ElementHandle, chromium, errors, type Page } from '@playwright/test'
import type { Inspection } from '../../../src/studioProtocol.ts'

import {accessibility, type AuditHistory} from './accessibility.ts'

const viewport = {width:1280,height:720}

export async function inspect(target: URL, selector: string, theme: 'light' | 'dark' = 'light') {
  const browser = await chromium.launch()
  try {
    const page = await isolatedPage(browser,target,viewport,theme)
    try {
      const response = await page.goto(target.href,{waitUntil:'domcontentloaded'})
      if (!response?.ok()) throw Error()
    } catch {
      return {code:502,body:{error:'Cannot load the local page. Check the server and URL, then retry.'}}
    }
    try {
      // The canvas can mount after DOMContentLoaded, alongside unrelated controls.
      let useStoryCanvas = target.pathname.endsWith('/iframe.html') && target.searchParams.has('id')
      const canvas = page.locator('#storybook-root')
      const scope = useStoryCanvas ? canvas : page
      try {
        await scope.locator('css='+selector).first().waitFor({state:'attached'})
      } catch (error) {
        // Plain HTML fixtures can share the same URL shape. Only fall back
        // after waiting for the canvas, never when a story has no match.
        if (!useStoryCanvas || !(error instanceof errors.TimeoutError) || await canvas.count()) throw error
        useStoryCanvas = false
      }
      const evidence = await capture(page,selector,useStoryCanvas)
      const observedBackground = await observe(page,selector,useStoryCanvas).catch(() => undefined)
      const body: Inspection = {...evidence,theme,computedBackground:flatten(evidence.backgrounds),observedBackground}
      return {code:200,body}
    } catch {
      return {code:422,body:{error:'Cannot inspect this element. Check the CSS selector and story, then retry.'}}
    }
  } finally {
    await browser.close()
  }
}

function flatten(layers?: string[]) {
  const colors = layers?.map(css => /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css)?.slice(1))
  if (!colors?.length || !colors.every(c => !!c) || colors.at(-1)![3] !== undefined) return
  const mixed = colors.reduceRight((under,color) => {
    const alpha = Number(color[3] ?? 1)
    return under.map((channel,i) => Number(color[i])*alpha+channel*(1-alpha))
  },[0,0,0])
  return '#'+mixed.map(n => Math.round(n).toString(16).padStart(2,'0')).join('')
}

// Computed styles miss overlapping siblings and pseudo-elements. Hide the text to
// read the pixels behind it, then paint the element's own background to see
// whether anything else is drawn between that background and the text.
async function observe(page: Page, selector: string, useStoryCanvas: boolean) {
  const probe = [255,0,255]
  const element = await page.evaluateHandle(({selector,useStoryCanvas}) =>
    (useStoryCanvas ? document.querySelector('#storybook-root')! : document).querySelector<HTMLElement>(selector)!,
  {selector,useStoryCanvas})
  const areas = await element.evaluate(root => {
    root.scrollIntoView({block:'center',inline:'center',behavior:'instant'})
    for (const el of [root,...root.querySelectorAll<HTMLElement>('*')]) {
      for (const [name,value] of [['transition','none'],['color','transparent'],
        ['-webkit-text-fill-color','transparent'],['-webkit-text-stroke-color','transparent'],['text-shadow','none']])
        el.style.setProperty(name,value,'important')
    }
    const range = document.createRange()
    const areas = []
    const text = document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
    while (text.nextNode()) {
      if (!text.currentNode.textContent?.trim()) continue
      range.selectNodeContents(text.currentNode)
      for (const box of range.getClientRects()) {
        const x = Math.max(0,Math.ceil(box.left)), y = Math.max(0,Math.ceil(box.top))
        const width = Math.min(innerWidth,Math.floor(box.right))-x, height = Math.min(innerHeight,Math.floor(box.bottom))-y
        if (width > 0 && height > 0) areas.push({x,y,width,height})
      }
    }
    return areas
  })
  if (!areas.length) return
  const before = await page.screenshot()
  await element.evaluate((root,color) => {
    root.style.setProperty('background','rgb('+color+')','important')
  },probe.join())
  const after = await page.screenshot()
  const context = await page.context().browser()!.newContext()
  try {
    const reader = await context.newPage()
    const [behind,painted] = await reader.evaluate(async ({images,areas}) => Promise.all(images.map(async image => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(image),c => c.charCodeAt(0))]))
      const canvas = new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d')!
      canvas.drawImage(bitmap,0,0)
      let color:number[]|undefined
      for (const {x,y,width,height} of areas) {
        const {data} = canvas.getImageData(x,y,width,height)
        color ??= [...data.slice(0,3)]
        for (let i=0;i<data.length;i+=4)
          if (data[i] !== color[0] || data[i+1] !== color[1] || data[i+2] !== color[2]) return
      }
      return color
    })),{images:[before,after].map(b => b.toString('base64')),areas})
    if (!behind) return 'mixed'
    if (painted?.join() !== probe.join()) return 'covered'
    return '#'+behind.map(n => n.toString(16).padStart(2,'0')).join('')
  } finally {
    await context.close()
  }
}

type Evidence = Omit<Inspection,'theme'|'computedBackground'|'observedBackground'>

async function capture(page: Page, selector: string, useStoryCanvas: boolean): Promise<Evidence> {
  const session = await page.context().newCDPSession(page)
  const sheets = new Map<string,{sourceURL:string,startLine:number}>()
  session.on('CSS.styleSheetAdded',({header}) => sheets.set(header.styleSheetId,header))
  await session.send('DOM.enable')
  await session.send('CSS.enable')
  const parents = new Map<number,number>()
  session.on('DOM.setChildNodes',({parentId,nodes}) => {
    for (const node of nodes) parents.set(node.nodeId,parentId)
  })
  const {root} = await session.send('DOM.getDocument',{depth:0})
  const scope = useStoryCanvas
    ? await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#storybook-root'})
    : root
  const {nodeId} = await session.send('DOM.querySelector',{nodeId:scope.nodeId,selector})
  const [{outerHTML}, {computedStyle}, matched, attributesResult] = await Promise.all([
    session.send('DOM.getOuterHTML',{nodeId}),
    session.send('CSS.getComputedStyleForNode',{nodeId}),
    session.send('CSS.getMatchedStylesForNode',{nodeId}),
    session.send('DOM.getAttributes',{nodeId}),
  ])
  const computed = Object.fromEntries(computedStyle.map(({name,value}) => [name,value]))
  const attributes: Record<string,string> = Object.create(null)
  const attrs = attributesResult.attributes
  for (let i=0; i<attrs.length; i+=2) {
    if (attrs[i].startsWith('data-')) attributes[attrs[i]] = attrs[i+1]
  }
  const levels = [matched,...matched.inherited ?? []].map(winningDeclarations)
  const styles: Inspection['styles'] = []
  const direct = (value:string) => /^var\(\s*(--[\w-]+)\s*\)$/i.exec(value.trim())?.[1]
  const digests = new Map<string,Promise<string>>()
  async function digest(sheetId?:string) {
    if (!sheetId) return ''
    if (!digests.has(sheetId)) {
      digests.set(sheetId,session.send('CSS.getStyleSheetText',{styleSheetId:sheetId})
        .then(({text}) => createHash('sha256').update(text).digest('hex')).catch(() => ''))
    }
    return digests.get(sheetId)!
  }
  const local = levels[0]
  for (const [name,items] of local.authored) {
    if (name.startsWith('--')) continue
    const winner = local.winners.get(name)!
    const inline = winner.rule === 'element.style' ? winner.property.value : undefined
    const candidate = items.find(item => /var\(/i.test(item.property.value))
    if (!candidate && !inline) continue
    const {property,sheetId,rule} = candidate ?? winner
    const sheet = rule === 'element.style' ? undefined : sheets.get(sheetId ?? '')
    const range = property.range
    const path: string[] = []
    const sheetsUsed: (string | undefined)[] = []
    let inlineToken: string | undefined
    let overriddenTokenValue: string | undefined
    let value = property.value
    let level = 0
    // An inherited alias resolves on its defining ancestor, before child overrides.
    while (direct(value)) {
      const token = direct(value)!
      if (path.includes(token)) break
      path.push(token)
      while (level < levels.length && !levels[level].authored.has(token)) level++
      const definitions = levels[level]?.authored.get(token)
      const winningToken = levels[level]?.winners.get(token)
      if (winningToken?.rule === 'element.style') {
        inlineToken = token + ': ' + winningToken.property.value
        const competing = definitions?.filter(item => item.rule !== 'element.style') ?? []
        if (competing.length === 1) overriddenTokenValue = competing[0].property.value
        // Without a local alternative, an unregistered custom property inherits
        // from the closest ancestor that defines it. Keep ambiguous cases unknown.
        else if (!competing.length &&
            !matched.cssPropertyRegistrations?.some(item => item.propertyName === token) &&
            !matched.cssPropertyRules?.some(item => item.propertyName.text === token)) {
          const ancestor = levels.slice(level + 1).find(entry => entry.authored.has(token))
          const inherited = ancestor?.authored.get(token)
          if (inherited?.length === 1) overriddenTokenValue = inherited[0].property.value
        }
        break
      }
      if (definitions?.length !== 1) break
      sheetsUsed.push(definitions[0].sheetId)
      value = definitions[0].property.value
    }
    let computedMatch = false
    const literal = /^(?:#[a-f0-9]{3,8}|(?:rgb|hsl)a?\([0-9.,% +/-]+\)|[a-z]+)$/i
    if (path.length && items.length === 1 && !inline && !local.authored.has('all') &&
        (name === 'color' || (name === 'background-color' && !local.authored.has('background'))) &&
        literal.test(value.trim()) && !/^currentcolor$/i.test(value.trim()) && computed[path[0]]?.trim() === value.trim()) {
      const resolved = await session.send('CSS.resolveValues',{nodeId,propertyName:name,values:[value]})
        .catch(() => null)
      computedMatch = !!computed[name] && resolved?.results[0] === computed[name]
    }
    const stylesheets = computedMatch ? await Promise.all(sheetsUsed.map(digest)) : []
    styles.push({stylesheets,property:name,declaration:property.value,source:sheet?.sourceURL || page.url(),
      line:sheet && range && sheet.startLine + range.startLine + 1,
      column:sheet && range && range.startColumn + 1,path,inline,inlineToken,overriddenTokenValue,computedMatch})
  }
  const tokens: Inspection['tokens'] = []
  // Follow common inherited design properties and explicit inheritance.
  const inherited = new Set([
    'color','cursor','fill','stroke','font','font-family','font-size','font-weight','font-style',
    'line-height','letter-spacing','word-spacing','text-align','text-transform','text-shadow','visibility',
  ])
  const settled = new Set<string>()
  const backgrounds: string[] = []
  let uncertain = false
  let opaque = false
  let current = nodeId
  for (const [depth,entry] of levels.entries()) {
    if (depth) {
      const parent = parents.get(current)
      if (!parent) break
      current = parent
    }
    const declarations = entry.winners
    const values = depth ? Object.fromEntries(
      (await session.send('CSS.getComputedStyleForNode',{nodeId:current})).computedStyle.map(({name,value}) => [name,value])
    ) : computed
    // Opacity and filters on ancestors affect even an opaque child.
    if (values.opacity !== '1' || values.filter !== 'none' || values['mix-blend-mode'] !== 'normal'
      || values.visibility !== 'visible' || values.display === 'none') uncertain = true
    if (!opaque) {
      if (values['background-image'] !== 'none' || values['box-shadow']?.includes('inset')) uncertain = true
      const background = values['background-color']
      backgrounds.push(background)
      opaque = background?.startsWith('rgb(')
    }
    for (const {property,rule,sheetId} of declarations.values()) {
      const {name,value} = property
      if (settled.has(name) || (depth && !inherited.has(name))) continue
      if (value === 'inherit') {
        inherited.add(name)
        continue
      }
      settled.add(name)
      if (!/var\(/i.test(value) || !property.range) continue
      const sheet = sheets.get(sheetId ?? '')
      for (const token of references(value,values)) {
        tokens.push({name:token,value:values[token],property:name,declaration:value,
          rule,source:sheet?.sourceURL || page.url(),inheritedFrom:depth || undefined,
          line:sheet && sheet.startLine + property.range.startLine + 1})
      }
    }
  }
  await session.detach()
  return {url:page.url(),selector,capturedAt:new Date().toISOString(),viewport:page.viewportSize() ?? viewport,dom:outerHTML,computed,tokens,styles,attributes,
    backgrounds:uncertain ? undefined : backgrounds}

  function winningDeclarations(entry: typeof matched) {
    type Style = NonNullable<typeof matched.inlineStyle>
    type Declaration = {property:Style['cssProperties'][number],rule:string,sheetId?:string}
    const winners = new Map<string,Declaration>()
    const authored = new Map<string,Declaration[]>()
    function collect(style: Style, rule: string) {
      for (const property of style.cssProperties) {
        if (style.range && !property.range) continue
        if (property.disabled || property.parsedOk === false) continue
        const declaration = {property,rule,sheetId:style.styleSheetId}
        if (property.range) {
          const items = authored.get(property.name) ?? []
          items.push(declaration)
          authored.set(property.name,items)
        }
        if (!property.important && winners.get(property.name)?.property.important) continue
        winners.set(property.name,declaration)
      }
    }
    // Chromium supplies matches in cascade order, followed here by inline styles.
    for (const {rule} of entry.matchedCSSRules ?? []) collect(rule.style,rule.selectorList.text)
    if (entry.inlineStyle) collect(entry.inlineStyle,'element.style')
    return {winners,authored}
  }
}

function* references(declaration: string, values: Record<string,string>) {
  const value = declaration.replace(/\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gs,' ')
  const calls = /(?<![\w-])var\(\s*(--[^\s,)]+)/gi
  let match
  while ((match = calls.exec(value))) {
    const name = match[1]
    yield name
    // A defined custom property skips its entire fallback, including nested calls.
    if (!Object.hasOwn(values,name)) continue
    let depth = 1
    while (depth && calls.lastIndex < value.length) {
      const char = value[calls.lastIndex++]
      if (char === '(') depth++
      if (char === ')') depth--
    }
  }
}

async function isolatedPage(browser: Browser, target: URL, size: typeof viewport, colorScheme?: "light" | "dark") {
  const context = await browser.newContext({viewport: size, colorScheme,serviceWorkers:'block',acceptDownloads:false})
  await restrictToOrigin(context,target)
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  return page
}

export async function restrictToOrigin(context: BrowserContext, target: URL, data: Record<string,unknown> = {}, root?:string) {
  await context.routeWebSocket('**/*', socket => socket.close())
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== target.origin) return route.abort()
    const path = url.pathname + url.search
    if (['fetch','xhr'].includes(request.resourceType()) && Object.hasOwn(data,path)) {
      return route.fulfill({contentType:'application/json',body:JSON.stringify(data[path])})
    }
    // Chromium can follow a redirect without another route callback.
    try {
      if (root) {
        const pathname = decodeURIComponent(url.pathname)
        const file = await realpath(join(root,pathname,pathname.endsWith('/') ? 'index.html' : ''))
        if (!file.startsWith(root+sep) || file.slice(root.length).split(sep).includes('.git')) return route.abort()
        return await route.fulfill({path:file})
      }
      const response = await route.fetch({maxRedirects:0,timeout:6000})
      if (response.status() >= 300 && response.status() < 400) return route.abort()
      await route.fulfill({response})
    } catch {
      await route.abort()
    }
  })
}

// A capability lives only while its frame is mounted. Expire abandoned tabs.
type Session = {target:URL, paused?:CDPSession, simulation?:CDPSession, history:AuditHistory, token?:string, browser:Browser, page:Page, timer:NodeJS.Timeout, busy:boolean, draftLost?:boolean, loading?:Promise<unknown>, draft?:ElementHandle<Node>, opener?:ElementHandle<Element>, selected?:ElementHandle<Element>}
const sessions = new Map<string,Session>()
let opening = 0

async function closeFrame(id:string) {
  const session = sessions.get(id)
  if (!session) return
  sessions.delete(id)
  clearTimeout(session.timer)
  await session.browser.close()
}

/** Undefined when the element left the page or its document closed. */
function locate(element:ElementHandle<Element>) {
  return element.evaluate(element => {
    if (!element.isConnected) return
    const css = getComputedStyle(element)
    let selector = ''
    for (let node:Element|null = element; node; node = node.parentElement) {
      const place = node.parentElement ? ':nth-child('+(Array.from(node.parentElement.children).indexOf(node)+1)+')' : ''
      selector = CSS.escape(node.localName)+place+(selector && ' > '+selector)
    }
    return {selector,detail:[element.localName,element.textContent?.trim().slice(0,80),
      css.color,css.backgroundColor,css.fontSize].join(' · ')}
  }).catch(() => undefined)
}

// Chromium cannot capture a page while it switches documents: the capture fails
// or never answers. Give the first one a short limit, so that there is always
// time for another. Any other failure, or a page that never settles, still ends
// the session.
async function screenshot(session:Session) {
  await session.loading
  const deadline = Date.now()+8000
  let timeout = 3000
  for (;;) {
    const {loading} = session
    try {
      return await session.page.screenshot({animations:'disabled',timeout})
    } catch (error) {
      const switched = session.loading !== loading
      if (!switched && !(error instanceof errors.TimeoutError) || Date.now() > deadline) throw error
      await session.loading
      timeout = Math.max(3000,deadline-Date.now())
    }
  }
}

async function load(page:Page, target:URL) {
  const response = await page.goto(target.href,{waitUntil:'load'})
  if (!response?.ok()) throw Error()
  if (target.pathname.endsWith('/iframe.html') && target.searchParams.has('id'))
    await page.locator('#storybook-root > *').first().waitFor({state:'attached'})
}

/** Connect without sending a request, which could have side effects. */
function reachable({hostname,port}:URL) {
  return new Promise<boolean>(resolve => {
    const socket = connect(Number(port) || 80,hostname.replace(/[[\]]/g,''))
    socket.setTimeout(2000,() => socket.destroy())
    socket.on('connect',() => {resolve(true); socket.destroy()}).on('error',() => {}).on('close',() => resolve(false))
  })
}

export async function orbit(request:import('../../../src/studioProtocol.ts').OrbitAction, target?:URL) {
  const failure = (code:number,error:string) => ({code,body:{error}})
  const id = request.action === 'open' ? crypto.randomUUID() : request.id
  if (request.action === 'close') {
    await closeFrame(id)
    return {code:200,body:{}}
  }
  if (request.action === 'open') {
    if (!target || ![360,768,1280].includes(request.width) || !['light','dark'].includes(request.theme))
      return failure(400,'Invalid frame settings.')
    if (opening + sessions.size >= 6) return failure(429,'Close a local preview first.')
    opening++
    let browser:Browser|undefined
    try {
      browser = await chromium.launch()
      const page = await isolatedPage(browser,target,{width:request.width,height:640},request.theme)
      await load(page,target)
      const session:Session = {target,history:{documents:0},browser,page,busy:false,timer:setTimeout(() => closeFrame(id),300000)}
      // Handles die with their document. Keep the earlier findings for review.
      page.on('domcontentloaded',() => {
        session.history.documents++
        session.history.identity = undefined
        session.opener = undefined
        if (session.draft) session.draftLost = true
        session.draft = session.token = undefined
      })
      page.on('request',document => {
        if (!document.isNavigationRequest() || document.frame() !== page.mainFrame()) return
        session.loading = Promise.race([
          page.waitForEvent('domcontentloaded'),
          // Links to downloads or empty responses leave the current page in place.
          page.waitForEvent('requestfailed',request => request === document),
        ]).catch(() => {})
      })
      sessions.set(id,session)
    } catch {
      // The caller explains how to install a missing browser.
      if (!browser) throw Error('Chromium did not start')
      await browser.close()
      return failure(502,'Cannot load the local page. Check the server and URL, then retry.')
    } finally {
      opening--
    }
  }
  const session = sessions.get(id)
  if (!session) return failure(410,'Preview expired. Authorize again.')
  if (session.busy) return failure(409,'Wait for the current update.')
  session.busy = true
  session.timer.refresh()
  const {page} = session
  const shoot = async () => (await screenshot(session)).toString('base64')
  const dialogs = page.locator('dialog[open]:visible, [role=dialog]:visible, [role=alertdialog]:visible')
  try {
    if (request.action === 'suspend') {
      if (!session.paused) {
        // Stop scripts and timers but keep the page as the user left it.
        session.paused = await page.context().newCDPSession(page)
        await session.paused.send('Debugger.enable')
        await session.paused.send('Debugger.pause')
      }
      return {code:200,body:{id}}
    }
    if (session.paused) {
      await session.paused.send('Debugger.disable')
      await session.paused.detach()
      session.paused = undefined
    }
    await session.loading
    let detail, report, inspection, selectionLost
    const stopped = !await reachable(session.target)
    switch (request.action) {
      case 'open': case 'refresh': break
      case 'reload':
        // Keep the last page while the server is down. Open the authorized URL
        // again, since reloading the current page could repeat a submission.
        if (stopped) break
        await load(page,session.target)
        break
      case 'simulate': {
        const {mode} = request
        if (!['none','forced','reduced','protanopia','deuteranopia','tritanopia'].includes(mode))
          return failure(400,'Unknown simulation.')
        await session.simulation?.detach()
        session.simulation = undefined
        await page.emulateMedia({
          forcedColors:mode === 'forced' ? 'active' : 'none',
          reducedMotion:mode === 'reduced' ? 'reduce' : 'no-preference',
        })
        if (mode !== 'none') {
          session.simulation = await page.context().newCDPSession(page)
          if (mode !== 'forced' && mode !== 'reduced')
            await session.simulation.send('Emulation.setEmulatedVisionDeficiency',{type:mode})
        }
        break
      }
      case 'accessibility':
        if (session.simulation) return failure(400,'Reset the simulation before comparing checks.')
        report = await accessibility(page,session.history,
        session.draft && session.token ? {name:session.token,style:session.draft} : undefined); break
      case 'escape': {
        if (!await dialogs.count()) {
          detail = 'No visible dialog to check.'
          break
        }
        await page.keyboard.press('Escape')
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        if (await dialogs.count()) detail = 'Human review · Dialog still visible after Escape.'
        else if (!session.opener) detail = 'Human review · Dialog closed without a recorded opener.'
        else {
          const restored = await session.opener.evaluate(el => document.activeElement === el)
          detail = restored ? 'Focus returned to the opener.' : 'Human review · Focus did not return to the opener.'
          await session.opener.dispose()
          session.opener = undefined
        }
        break
      }
      case 'click': case 'inspect': {
        const {x,y} = request
        if (!Number.isFinite(x) || !Number.isFinite(y) || x<0 || y<0 || x>=page.viewportSize()!.width || y>=640)
          return failure(400,'Invalid point.')
        if (request.action === 'click') {
          if (!await dialogs.count()) {
            await session.opener?.dispose()
            const handle = await page.evaluateHandle(({x,y}) =>
              document.elementFromPoint(x,y)?.closest('button,a,input,select,textarea,[tabindex],[role=button]') ?? null,{x,y})
            session.opener = handle.asElement() ?? undefined
          }
          await page.mouse.click(x,y)
        } else {
          await session.selected?.dispose()
          const handle = await page.evaluateHandle(({x,y}) => document.elementFromPoint(x,y),{x,y})
          session.selected = handle.asElement() ?? undefined
          detail = session.selected ? (await locate(session.selected))?.detail : 'No element'
        }
        break
      }
      case 'draft': {
        const {name,value} = request
        if (typeof name !== 'string' || typeof value !== 'string' || !/^--[\w-]+$/.test(name) ||
          (value !== '' && !/^#[\da-f]{6}$/i.test(value))) return failure(400,'Use a CSS variable and hex color.')
        if (session.draft) {
          await session.draft.evaluate(style => style.parentNode?.removeChild(style))
          await session.draft.dispose()
          session.draft = undefined
        }
        session.token = value ? name : undefined
        if (value) {
          const original = await shoot()
          const before = await page.evaluate(key => getComputedStyle(document.documentElement).getPropertyValue(key).trim(),name)
          detail = name+' · '+(before || 'unset')+' → '+value
          session.draft = await page.addStyleTag({content:':root { '+name+': '+value+' !important }'})
          if (!await session.draft.evaluate(style => style instanceof HTMLStyleElement && Boolean(style.sheet)))
            throw Error('Page blocked the draft style.')
          const scoped = await page.evaluate(name => {
            const read = (el:Element) => getComputedStyle(el).getPropertyValue(name)
            const root = read(document.documentElement)
            return Array.from(document.querySelectorAll('body, body *')).filter(el => read(el) !== root).length
          },name)
          if (await shoot() === original) detail += before ? ' · No visible change in this viewport.'
            : ` · This page has no ${name} at run time. Its CSS may hold a value fixed at build time. Edit the source, rebuild, then select Reload page.`
          if (scoped) detail += ` · ${scoped} ${scoped === 1 ? 'element keeps its' : 'elements keep their'} own value from a narrower scope.`
        }
        break
      }
      default: return failure(400,'Unknown preview action.')
    }
    if (session.selected) {
      // Read the same node again, since any action can restyle or replace it.
      const found = await locate(session.selected)
      // A page can also replace the node or its document during this capture.
      if (found) inspection = await capture(page,found.selector,false).catch(() => undefined)
      if (!inspection) {
        selectionLost = true
        session.selected = undefined
      }
    }
    const image = await shoot()
    const {draftLost} = session
    session.draftLost = undefined
    if (draftLost) detail = ['The page loaded again without the CSS draft. Apply it again to keep comparing.',detail].filter(Boolean).join(' ')
    return {code:200,body:{id,image,detail,report,inspection,selectionLost,stopped,draftLost}}
  } catch {
    await closeFrame(id)
    return failure(502,'Preview stopped. Authorize again.')
  } finally {
    session.busy = false
  }
}
