import { chromium, firefox, webkit, type Browser } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compareRevisions, type CaptureOptions } from './revisions.ts'
import { compare, evidence } from './review.ts'
import { restrictToOrigin } from './inspect.ts'
import { attribute } from './attribution.ts'
import { trace } from './trace.mjs'
import type { Snapshot } from '../../../src/studioProtocol.ts'

function selection({graph,story,changed}:{graph:Snapshot,story:string,changed:string[]}) {
  if (!Array.isArray(changed) || !changed.length || changed.some(id => !graph.nodes.includes(id))) {
    return {reason:'Unknown change · full coverage'}
  }
  const dependencies = trace(graph,story,'reverse')
  if (changed.includes(story)) return {reason:story+' changed'}
  for (const path of dependencies.paths) {
    const ids = path.map(i => dependencies.edges[i].from)
    const index = ids.findIndex(id => changed.includes(id))
    if (index >= 0) return {reason:[...ids.slice(0,index+1).reverse(),story].join(' → ')}
  }
  // A page file names its own route. Layouts stay uncertain because their
  // global CSS can reach a page without an edge in the graph.
  const uncertain = dependencies.edges.find(edge =>
    !['confirmed','configured'].includes(edge.evidence) && edge.type !== 'route')
  const [issue] = dependencies.incomplete
  const uncertainty = issue ? [issue.node ?? issue.source?.file,issue.reason]
    : dependencies.cycles.length ? ['dependency cycle']
    : uncertain && [`${uncertain.from} → ${uncertain.to}`,'uncertain '+uncertain.type]
  if (uncertainty) return {reason:[story,...uncertainty.filter(part => part && part !== story)].join(' · ')}
  return {status:'skipped',reason:story+' · no affected dependency'}
}

const controls = {
  locale:'en-US', timezoneId:'UTC', deviceScaleFactor:1, reducedMotion:'reduce',
  time:'2025-01-01T00:00:00Z', seed:42, animations:'disabled',
} as const

type Settings = {
  viewport: {width:number,height:number}
  theme: 'light' | 'dark'
  masks: string[]
  environment: string
}

function digest(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex')
}

async function screenshot(browser: Browser, target: URL, settings: Settings, data: Record<string,unknown>, requiredCSS: string[], root?:string) {
  const {locale,timezoneId,deviceScaleFactor,reducedMotion,time,seed,animations} = controls
  const context = await browser.newContext({
    viewport:settings.viewport, colorScheme:settings.theme, deviceScaleFactor,
    locale, timezoneId, reducedMotion,
    serviceWorkers:'block', acceptDownloads:false,
  })
  try {
    await restrictToOrigin(context,target,data,root)
    const page = await context.newPage()
    if (requiredCSS.length) {
      const unsupported = await page.evaluate(features =>
        features.filter(feature => !CSS.supports(feature)), requiredCSS)
      if (unsupported.length) return {status:'unsupported',unsupported}
    }
    let failed = false
    page.on('requestfailed', () => { failed = true })
    page.on('response', response => { if (!response.ok()) failed = true })
    page.setDefaultTimeout(8000)
    await page.clock.setFixedTime(new Date(time))
    await page.addInitScript((initial: number) => {
      let state = initial
      Math.random = () => (state = state * 16807 % 2147483647) / 2147483647
    },seed)
    const response = await page.goto(target.href)
    if (!response?.ok()) throw Error('Cannot load fixture')
    await page.waitForLoadState('networkidle')
    await page.waitForFunction(async () => {
      if (Array.from(document.fonts).some(font => font.status === 'error')) throw Error('Font failed')
      await Promise.all(Array.from(document.images, image => image.decode()))
      await document.fonts.ready
      return true
    })
    const mask = settings.masks.map(selector => page.locator('css='+selector))
    for (const locator of mask) await locator.first().waitFor({state:'visible'})
    // Playwright resumes infinite animations after a screenshot. Keep the
    // same unanimated geometry for element evidence and isolated replay.
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        if (animation.effect?.getComputedTiming().endTime === Infinity) animation.cancel()
      }
    })
    const capture = () => page.screenshot({animations,mask})
    const png = await capture()
    if (failed) throw Error('Asset failed')
    const masked = await Promise.all(mask.map(async (locator,i) => ({selector:settings.masks[i],
      boxes:await locator.evaluateAll(nodes => nodes.map(node => {
        const {x,y,width,height} = node.getBoundingClientRect()
        return [x,y,width,height]
      }).filter(([,,width,height]) => width && height))})))
    return {png,page,capture,masked,samples:await evidence(page,settings.masks)}
  } catch {
    await context.close()
    return undefined
  }
}

function missingFile(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT') throw error
  return undefined
}

async function run() {
  const [mode,file,directory] = process.argv.slice(2)
  if (mode === 'compare') {
    const controller = new AbortController()
    const {signal} = controller
    const cancel = (name:string) => controller.abort(name)
    const signals = {SIGINT:130,SIGTERM:143,SIGHUP:129}
    for (const name of Object.keys(signals)) process.on(name,cancel)
    try {
      const result = await compareRevisions(process.argv.slice(3),capture,signal)
      if (!signal.aborted) return result
    } catch (error) {
      if (!signal.aborted || error instanceof AggregateError) throw error
    } finally {
      for (const name of Object.keys(signals)) process.off(name,cancel)
    }
    process.exitCode = signals[signal.reason as keyof typeof signals]
    return {status:'cancelled'}
  }
  if ((mode !== 'record' && mode !== 'check') || !file || !directory) {
    throw Error('Usage: visual record|check fixture.json directory')
  }
  return capture({mode,file,directory})
}

async function capture({mode,file,directory,root,signal}:CaptureOptions) {
  const input = JSON.parse(await readFile(file,'utf8'))
  if (typeof input.exclude === 'string' && input.exclude.trim()) {
    return {status:'excluded',reason:input.exclude}
  }
  const target = new URL(input.url)
  if (target.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(target.hostname)
      || target.username || target.password) throw Error('Expected a local HTTP fixture')
  const {viewport = {width:1280,height:720},theme = 'light',masks = [],requiredCSS = [],environment,data = {}} = input
  if (![viewport.width,viewport.height].every(n => Number.isInteger(n) && n > 0 && n <= 4096)
      || !['light','dark'].includes(theme) || typeof environment !== 'string' || !environment.trim()
      || !data || typeof data !== 'object' || Array.isArray(data)
      || !Object.keys(data).every(path => path.startsWith('/'))
      || !Array.isArray(requiredCSS) || !requiredCSS.every(s => typeof s === 'string' && s.trim())
      || !Array.isArray(masks) || !masks.every(s => typeof s === 'string' && s.trim())) {
    throw Error('Invalid visual settings')
  }
  const decision = !root && mode === 'check' && input.impact ? selection(input.impact) : undefined
  if (decision?.status) return decision
  const reason = decision?.reason
  const {engine = 'chromium'}: {engine?:unknown} = input
  const engines = {chromium,firefox,webkit}
  if (engine !== 'chromium' && engine !== 'firefox' && engine !== 'webkit') {
    throw Error('Expected engine chromium, firefox or webkit')
  }
  let browser: Browser
  try {
    browser = await engines[engine].launch(signal ? {
      handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false,
    } : {})
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes("Executable doesn't exist")) {
      return {status:'missing',engine,reason:'browser executable',setup:'npx playwright install '+engine}
    }
    if (message.includes('Host system is missing dependencies')) {
      return {status:'missing',engine,reason:'system libraries',setup:'npx playwright install-deps '+engine}
    }
    throw error
  }
  const close = () => { void browser.close().catch(() => {}) }
  signal?.addEventListener('abort',close)
  try {
    signal?.throwIfAborted()
    const settings = {viewport:{width:viewport.width,height:viewport.height},theme,masks,environment}
    const metadata = {version:1,url:target.href,...settings,browser:engine+' '+browser.version(),
      platform:process.platform,arch:process.arch,...controls,
      dataHash:digest(JSON.stringify(data))}
    const key = digest(JSON.stringify(metadata))
    const baseline = join(directory,key)
    const take = () => screenshot(browser,target,settings,data,requiredCSS,root)
    const first = await take()
    const failed = {status:'missing',engine,baseline,inclusion:reason,reason:'page, asset or mask unavailable'}
    if (!first) return failed
    if (first.unsupported) return {...first,engine,baseline}
    const {png,samples} = first
    await first.page.context().close()
    const repeat = await take()
    if (!repeat) return failed
    if (repeat.unsupported) return {...repeat,engine,baseline}
    const elements = JSON.stringify(samples)
    const save = async (content:object) => {
      const text = JSON.stringify({baseline:key,browser:metadata.browser,reason,masked:repeat.masked,...content})
      const report = baseline+'.'+digest(text)+'.changes.json'
      await mkdir(directory,{recursive:true})
      await writeFile(report,text)
      return report
    }
    if (!png.equals(repeat.png) || elements !== JSON.stringify(repeat.samples)) {
      const result = await compare(browser,settings.viewport,png,repeat.png,samples,repeat.samples,signal)
      return {status:'unstable',engine,baseline,inclusion:reason,reason:'two visits disagree',
        elements:result.findings.map(f => f.element),report:await save({unstable:true,...result})}
    }
    if (mode === 'record') {
      await mkdir(directory,{recursive:true})
      await writeFile(baseline+'.png',png,{flag:'wx'})
      await writeFile(baseline+'.elements.json',elements,{flag:'wx'})
      await writeFile(baseline+'.json',JSON.stringify({...metadata,sha256:digest(png),elementsHash:digest(elements)},null,2),{flag:'wx'})
      return {status:'recorded',engine,baseline}
    }
    const original = await readFile(baseline+'.png').catch(missingFile)
    const manifest = await readFile(baseline+'.json','utf8').catch(missingFile)
    if (!original || !manifest) return {status:'missing',engine,baseline,inclusion:reason,reason:'baseline'}
    const saved = await readFile(baseline+'.elements.json','utf8').catch(missingFile)
    const expected = {...metadata,sha256:digest(original),elementsHash:saved === undefined ? undefined : digest(saved)}
    if (manifest !== JSON.stringify(expected,null,2)) {
      return {status:'missing',engine,baseline,inclusion:reason,reason:'invalid baseline'}
    }
    // Original PNG-only baselines have no geometry to compare.
    if (original.equals(png) && (!saved || elements === saved)) return {status:'passed',engine,baseline,reason}
    const result = await compare(browser,settings.viewport,original,png,
      saved ? JSON.parse(saved) : {},saved ? samples : {},signal)
    // Attribution reads matched rules through a protocol only Chromium offers.
    const unavailable = engine === 'chromium' ? undefined : ['cause attribution']
    const findings = unavailable ? result.findings
      : await attribute(repeat.page,result.findings,original,png,repeat.capture).catch(() => result.findings)
    return {status:'changed',engine,browser:metadata.browser,unavailable,baseline,
      report:await save({unavailable,...result,findings}),reason}
  } finally {
    signal?.removeEventListener('abort',close)
    await browser.close()
  }
}

run().then(result => {
  console.log(JSON.stringify(result))
  if (!process.exitCode && !['recorded','passed','skipped'].includes(result.status)) process.exitCode = 1
}).catch(error => {
  if (process.argv[2] === 'compare') console.log(JSON.stringify({status:'error'}))
  console.error(error.message)
  process.exitCode = 2
})
