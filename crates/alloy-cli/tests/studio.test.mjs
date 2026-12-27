import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdtempSync, watch, readFileSync, readdirSync, renameSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { basename, resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, errors } from '@playwright/test'
import { orbit } from '../src/inspect.ts'
import { cli, launch, listen, studioPage } from './launch.mjs'

test('default launch serves offline Studio and protects the selected workspace', {timeout:15000}, async t => {
  const {env,pause} = pausedScan(t)
  const {url, request,root} = await launch(t,{explicit:false,env})
  assert.match(await (await fetch(url)).text(), /Alloy · Token Studio/)
  assert.equal((await request(null,{authorization:''})).status,401)
  assert.equal((await request(null,{origin:'https://example.invalid'})).status,403)
  symlinkSync('..', join(root,'escape'))
  for (const path of ['..','escape',resolve('.')]) {
    assert.equal((await request({type:'index',path})).status,403)
  }
  assert.equal((await request()).status,200)
  pause()
  assert.equal((await request({type:'index'})).status,200)
  assert.equal((await (await request({type:'cancel'})).json()).status,'cancelled')
})

test('HTTP and WebSocket share cancellation, stale graphs and recovery', {timeout:20000}, async t => {
  const {env,pause,resume} = pausedScan(t)
  const {request,url,token,write,root} = await launch(t,{env})
  write('Button.tsx', "export function Button({tone}: {tone: 'quiet' | 'loud'}) { return <button>{tone}</button> }")
  const page = await studioPage(t)
  await page.goto(url.origin)
  await page.evaluate(async token => {
    const connect = key => new WebSocket('ws://'+location.host+'/events',key)
    await new Promise((resolve,reject) => {
      const bad = connect('wrong')
      bad.onopen = reject
      bad.onerror = resolve
    })
    window.events = []
    window.socket = connect(token)
    window.socket.onmessage = e => window.events.push(JSON.parse(e.data))
  },token)
  const next = async status => {
    await page.waitForFunction(() => window.events.length, null,{timeout:4000})
    const event = await page.evaluate(() => window.events.shift())
    assert.equal(event.status,status)
    return event
  }
  const send = type => page.evaluate(type => window.socket.send(JSON.stringify({type})),type)
  await next('idle')
  await page.evaluate(() => window.socket.send(JSON.stringify({type:'index',path:'../other'})))
  assert.match((await next('error')).error,/Outside/)
  assert.equal((await (await request()).json()).status,'idle')
  pause()
  assert.equal((await (await request({type:'index'})).json()).status,'indexing')
  await next('indexing')
  await next('linking')
  await send('cancel')
  await next('cancelled')
  resume()
  assert.equal((await (await request()).json()).status,'cancelled')
  await send('index')
  await next('indexing')
  const partial = await next('linking')
  assert.equal(partial.root,root)
  const [button,ink] = partial.registry
  assert.equal(button.name,'Button')
  assert.deepEqual(button.variants,{tone:['loud','quiet']})
  assert.equal(button.source.column,17)
  assert.equal(ink.name,'--ink')
  assert.deepEqual(ink.source,{file:'theme.css',line:1,column:9})
  const ready = await next('ready')
  assert.deepEqual(ready.registry,partial.registry)
  assert.ok(ready.snapshot.nodes.includes('--ink'))
  write('package.json','{')
  const start = await (await request({type:'index'})).json()
  assert.equal(start.stale,true)
  await next('indexing')
  const failed = await next('error')
  assert.ok(failed.error)
  assert.equal(failed.stale,true)
  assert.deepEqual(failed.snapshot,ready.snapshot)
  assert.deepEqual(await (await request()).json(),failed)
  write('package.json','{}')
  await send('index')
  await next('indexing')
  await next('linking')
  assert.equal((await next('ready')).stale,false)
})

test('embedded editor opens the chosen workspace and retries failed indexing offline', {timeout:15000}, async t => {
  const {url,root,write} = await launch(t)
  write('package.json','{')
  const page = await studioPage(t)
  page.setDefaultTimeout(4000)
  const external = []
  await page.route('**/*', route => {
    const target = new URL(route.request().url())
    if (target.origin === url.origin) return route.continue()
    external.push(target.origin)
    return route.abort()
  })
  await page.goto(url.href)
  await page.getByRole('heading',{name:'Alloy',exact:true}).waitFor()
  await page.getByRole('region',{name:'Local workspace'}).getByText(root.split('/').pop(), {exact:true}).waitFor()
  await page.getByText(/Indexing failed/).waitFor()
  write('package.json','{}')
  await page.getByRole('button',{name:'Retry indexing'}).click()
  await page.getByText(/1 node\b/).waitFor()
  await page.getByRole('button',{name:'Open project · '+root.split('/').pop()}).waitFor()
  await page.getByRole('button',{name:'Graph',exact:true}).click()
  await page.getByText('--ink',{exact:true}).waitFor()
  assert.equal(page.url(),url.origin+'/')
  assert.deepEqual(external,[])
})

test('replacing the selected directory cannot silently authorize another workspace', {timeout:10000}, async t => {
  const {root,request} = await launch(t)
  const original = root + '-original'
  renameSync(root,original)
  t.after(() => rmSync(original,{recursive:true,force:true}))
  mkdirSync(root)
  writeFileSync(join(root,'other.css'),':root { --other: red }')
  const event = await (await request({type:'index'})).json()
  assert.equal(event.status,'error')
  assert.equal(event.snapshot,undefined)
})

test('embedded palette opens indexed definitions at their source coordinates', {timeout:15000}, async t => {
  const {url,root,write} = await launch(t)
  write('Icon.tsx', "export function Icon({size}: {size: 'tiny' | 'large'}) { return <i>{size}</i> }")
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.route('https://**', route => route.abort())
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  for (const [query,location] of [['tiny','Icon.tsx:1:17'],['--ink','theme.css:1:9']]) {
    await page.keyboard.press('Control+k')
    const search = page.getByRole('combobox',{name:/Search commands/})
    await search.fill(query)
    await search.press('Enter')
    const link = page.getByRole('link',{name:'Open in VS Code'})
    assert.equal(await link.getAttribute('href'),'vscode://file'+encodeURI(root)+'/'+location)
  }
})

test('a renamed export opens at its new position', {timeout:20000}, async t => {
  const {url,root,write} = await launch(t)
  write('Icon.tsx','export function Icon() { return <i/> }')
  write('Page.tsx',"import {Icon} from './Icon'\nexport const Page = () => <Icon/>")
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  const open = async name => {
    await page.keyboard.press('Control+k')
    const search = page.getByRole('combobox',{name:/Search commands/})
    await search.fill(name)
    await page.getByRole('option',{name:new RegExp(name)}).first().waitFor()
    await search.press('Enter')
    return page.getByRole('link',{name:'Open in VS Code'}).getAttribute('href')
  }
  const target = 'vscode://file'+encodeURI(root)+'/Icon.tsx:'
  assert.equal(await open('Icon'),target+'1:17')
  await page.keyboard.press('Escape')
  write('Icon.tsx','// Moved\nexport function Glyph() { return <i/> }')
  write('Page.tsx',"import {Glyph} from './Icon'\nexport const Page = () => <Glyph/>")
  await page.getByRole('button',{name:'Reindex'}).click()
  assert.equal(await open('Glyph'),target+'2:17')
})

async function stories(t) {
  const requests = []
  const server = createServer((req,res) => {
    requests.push(req.url)
    if (req.url.startsWith('/fixture.html')) return res.end(readFileSync(new URL('./inspection.html',import.meta.url)))
    const story = new URL(req.url,'http://localhost').searchParams.get('id')
    res.setHeader('Content-Type','text/html')
    res.end(`<style>:root{--accent:#123456;--unused:#123456}
      button{color:var(--accent);--example:"var(--unused)";padding:0 /* var(--unused) */}</style>
      <div hidden><button>Set string</button></div>
      ${story === 'button--cancel' ? '' : '<div id="storybook-root"></div>'}
      <script>const previous = localStorage.getItem('story')
        localStorage.setItem('story','${story === 'button--save' ? 'Save':'Cancel'}')
        setTimeout(() => {
          if (!document.getElementById('storybook-root')) {
            document.body.appendChild(document.createElement('div')).id = 'storybook-root'
          }
          document.getElementById('storybook-root').innerHTML = '<button>' + (previous || localStorage.story) + '</button>'
        }, 80)</script>`)
  })
  const origin = await listen(t,server)
  return {requests,server,origin}
}

test('inspection needs fresh consent and a local target even with Studio credentials', async t => {
  const {request,url} = await launch(t)
  const {origin,requests} = await stories(t)
  const inspect = {type:'inspect',url:origin,selector:'button'}
  const bytes = Buffer.byteLength(JSON.stringify(inspect))
  const boundary = {...inspect,selector:inspect.selector+'入'+' '.repeat(1024-bytes-3)}
  assert.equal((await request(boundary)).status,403)
  assert.equal((await request({...boundary,selector:boundary.selector+'x'})).status,413)
  for (const authorized of [undefined,false,'true']) {
    assert.equal((await request({...inspect,authorized})).status,403)
  }
  for (const target of [url.origin,'file:///index.html','https://example.invalid','http://localhost@example.invalid']) {
    assert.equal((await request({...inspect,url:target,authorized:true})).status,403)
  }
  assert.deepEqual(requests,[])
})

test('two isolated stories expose rendered button and matching token evidence', async t => {
  const {request} = await launch(t)
  const {origin} = await stories(t)
  for (const label of ['Save','Cancel']) {
    const url = origin+'/iframe.html?id=button--'+label.toLowerCase()+'&viewMode=story'
    const response = await request({type:'inspect',authorized:true,url,selector:'button'})
    assert.equal(response.status,200)
    const capture = await response.json()
    assert.equal(capture.url,url)
    assert.equal(capture.selector,'button')
    assert.ok(Date.parse(capture.capturedAt))
    assert.deepEqual(capture.viewport,{width:1280,height:720})
    assert.equal(capture.dom,`<button>${label}</button>`)
    assert.equal(capture.computed.color,'rgb(18, 52, 86)')
    assert.deepEqual(capture.tokens,[{name:'--accent',value:'#123456',property:'color',
      declaration:'var(--accent)',rule:'button',source:url,line:2}])
  }
})

test('an iframe fixture without a Storybook canvas still supports inspection', async t => {
  const {request} = await launch(t)
  const origin = await listen(t,createServer((_req,res) => {
    res.setHeader('Content-Type','text/html')
    res.end('<div id="root"><button>Legacy</button></div>')
  }))
  const url = origin+'/iframe.html?id=legacy'
  const response = await request({type:'inspect',authorized:true,url,selector:'button'})
  assert.equal(response.status,200)
  assert.equal((await response.json()).dom,'<button>Legacy</button>')
})

test('missing Chromium explains recovery while static indexing stays available', async t => {
  const {request} = await launch(t,{env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:resolve('target/no-browsers')}})
  const {origin,requests} = await stories(t)
  const response = await request({type:'inspect',authorized:true,url:origin,selector:'button'})
  assert.equal(response.status,503)
  assert.match((await response.json()).error,/Playwright.*Chromium/)
  assert.equal((await (await request({type:'index'})).json()).status,'indexing')
  let state
  const deadline = Date.now()+5000
  do {
    await delay(50)
    state = await (await request()).json()
  } while (['indexing','linking'].includes(state.status) && Date.now() < deadline)
  assert.equal(state.status,'ready')
  assert.ok(state.snapshot.nodes.includes('--ink'))
  assert.ok(state.registry.some(item => item.name === '--ink'))
  const orbit = await request({type:'orbit',action:'open',authorized:true,url:origin,width:360,theme:'light'})
  assert.equal(orbit.status,503)
  assert.match((await orbit.json()).error,/Playwright.*Chromium/)
  assert.deepEqual(requests,[])
})

test('Studio preserves edits and previous evidence when a local server stops', {timeout:30000}, async t => {
  const {url} = await launch(t)
  const {origin,server,requests} = await stories(t)
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.goto(url.href)
  const button = name => page.getByRole('button',{name,exact:true})
  await button('Scene').click()
  await button('Login').click()
  await button('Edit primary.500').click()
  const hex = page.getByLabel('HEX',{exact:true})
  await hex.fill('#6754ee')
  await hex.press('Enter')
  await button('Inspect local page').click()
  await page.getByLabel('Page or story URL',{exact:true}).fill(origin+'/iframe.html?id=button--save')
  await page.getByLabel('CSS selector').fill('button')
  assert.deepEqual(requests,[])
  const run = button('Authorize and inspect')
  await run.click()
  await page.getByText('<button>Save</button>',{exact:true}).waitFor()
  await page.getByText('--accent',{exact:true}).waitFor()
  await new Promise(resolve => server.close(resolve))
  await run.click()
  await page.getByText(/Cannot load the local page/).waitFor()
  await page.getByText('<button>Save</button>',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await button('Login').evaluate(el => getComputedStyle(el).backgroundColor),'rgb(103, 84, 238)')
})

test('inspection evidence remains readable across fixture sizes', {timeout:45000}, async t => {
  const {url} = await launch(t)
  const {origin} = await stories(t)
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Inspect local page'}).click()
  const dialog = page.getByRole('dialog')
  for (const [data,count] of Object.entries({demo:2,worst:2,empty:0,one:1,huge:1000})) {
    const target = origin+'/fixture.html?data='+data
    await page.getByLabel('Page or story URL',{exact:true}).fill(target)
    await page.getByRole('button',{name:'Authorize and inspect'}).click()
    await dialog.getByText(target,{exact:false}).first().waitFor({timeout:8000})
    assert.equal(await dialog.locator('strong').count(),count)
    if (!count) await dialog.getByText('No token references found.').waitFor()
    for (const width of [1280,320,1920]) {
      await page.setViewportSize({width,height:900})
      await page.evaluate(narrow => {
        document.documentElement.style.fontSize = narrow ? '200%' : ''
        document.querySelector('.studio').dataset.studioTheme = narrow ? 'dark' : 'light'
      },width === 320)
      if (['demo','worst'].includes(data)) {
        await page.screenshot({path:`target/inspect-${width}-${data}.png`})
      }
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth),data+' at '+width)
    }
  }
})

test('inspection rejects redirects and blocks requests to other local servers', async t => {
  const {request} = await launch(t)
  const other = await stories(t)
  const server = createServer((req,res) => {
    if (req.url === '/redirect') return res.writeHead(302,{Location:other.origin}).end()
    if (req.url === '/app.js') return res.end("document.body.innerHTML='<button>Ready</button>'")
    res.setHeader('Content-Type','text/html')
    res.end(`<body><script src="${other.origin}/external.js"></script><script src="/app.js"></script>`)
  })
  const origin = await listen(t,server)
  const inspect = path => request({type:'inspect',authorized:true,selector:'button',
    url:origin+path})
  assert.equal((await inspect('/redirect')).status,502)
  assert.equal((await (await inspect('/')).json()).dom,'<button>Ready</button>')
  assert.deepEqual(other.requests,[])
})

test('inspection follows inherited color and excludes overridden and unused fallback tokens', async t => {
  const {request} = await launch(t)
  const server = createServer((req,res) => {
    res.setHeader('Content-Type','text/html')
    res.end(`<style>
      main { margin:var(--space); --space:10px; --accent: red; --fallback: green; color: var(--accent, var(--fallback)) }
      button { --accent: blue; color: var(--unused); background: var(--fallback) }
      button { color: inherit; background: white }
    </style><main><button>Save</button></main>`)
  })
  const url = await listen(t,server)
  const response = await request({type:'inspect',authorized:true,url,selector:'button'})
  const result = await response.json()
  assert.equal(result.computed.color,'rgb(255, 0, 0)')
  assert.deepEqual(result.tokens,[{name:'--accent',value:'red',property:'color',
    declaration:'var(--accent, var(--fallback))',rule:'main',source:url+'/',line:2,inheritedFrom:1}])
})

test('Studio traces a CSS token to the UTF-16 column of its alias reference', {timeout:15000}, async t => {
  const {url,root,write} = await launch(t)
  const alias = '  --action: /* 🎨 */ var(--ink);'
  write('theme.css', [':root { --ink: blue;',alias,'}'].join('\n'))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.route('https://**', route => route.abort())
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox',{name:/Search commands/})
  await search.fill('--ink')
  await search.press('Enter')
  const evidence = page.getByRole('region',{name:'Path evidence'})
  assert.match(await evidence.innerText(),/--ink → --action/)
  const href = 'vscode://file'+encodeURI(root)+'/theme.css:2:'+(alias.indexOf('var')+1)
  assert.equal(await evidence.getByRole('link').getAttribute('href'), href)
})

test('a project opens on its own app and suggests it again after a restart', {timeout:45000}, async t => {
  const first = await launch(t)
  const {root} = first
  const visits = []
  const app = await listen(t,createServer((req,res) => {
    visits.push(req.url)
    res.setHeader('content-type','text/html')
    res.end('<style>button{width:200px;height:80px}</style><button>Pay</button>')
  }))
  const page = await studioPage(t)
  page.setDefaultTimeout(8000)
  await page.goto(first.url.href)
  const frames = page.locator('.orbitFrame')
  const address = index => frames.nth(index).getByLabel('Local page or story URL')
  await address(1).waitFor()
  assert.equal(await frames.count(),2)
  assert.equal(await address(0).inputValue(),'')
  await address(0).fill(app+'/shop?token=secret#pay')
  await frames.first().getByText('Authorize preview').click()
  await frames.first().getByText('Preview rebuilt').waitFor()
  await page.waitForFunction(url => document.querySelectorAll('.orbitFrame')[1]
    .querySelector('input[type=url]')?.value === url,app+'/shop')
  assert.equal(readFileSync(join(root,'.cache/alloy/studio/page'),'utf8'),app+'/shop')
  assert.equal(readFileSync(join(root,'.cache/alloy/studio/.gitignore'),'utf8'),'*\n')
  // Refused and failed pages do not replace it.
  const open = {type:'orbit',action:'open',authorized:true,width:360,theme:'light'}
  assert.equal((await first.request({...open,url:'https://example.invalid/'})).status,403)
  assert.equal((await first.request({...open,authorized:undefined,url:app+'/other'})).status,403)
  assert.equal((await (await first.request()).json()).page,app+'/shop')

  first.child.kill()
  await page.goto('about:blank')
  const count = visits.length
  const second = await launch(t,{root})
  await page.goto(second.url.href)
  await address(0).waitFor()
  assert.equal(await address(0).inputValue(),app+'/shop')
  await delay(300)
  assert.equal(visits.length,count,'a suggestion must not contact the server')
  await frames.first().getByText('Use a demo scene').click()
  await frames.first().getByRole('button',{name:/Dashboard/}).first().waitFor()
  await frames.first().locator('.sample').waitFor()
  assert.equal(await address(1).count(),1)
})

test('Orbit isolates local frames, clicks, inspects and discards CSS without writing source', {timeout:45000}, async t => {
  const {url,request,root,write} = await launch(t)
  const source = `<style>:root{--accent:#123456}button{background:var(--accent);width:200px;height:80px}
    @media(prefers-color-scheme:dark){body{background:black}}</style>
    <button onclick="this.textContent='Saved'">Save</button>`
  write('demo.html',source)
  const target = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html')
    res.end(readFileSync(join(root,'demo.html')))
  }))
  const open = {type:'orbit',action:'open',url:target,width:360,theme:'light'}
  assert.equal((await request(open)).status,403)
  assert.equal((await request({...open,authorized:true,url:'https://example.invalid'})).status,403)
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  const frames = page.locator('.orbitFrame')
  for (const index of [0,1]) {
    await page.getByLabel('Frame list').selectOption(String(index))
    await page.getByLabel('Frame scene').selectOption('Local page')
    const frame = frames.nth(index)
    await frame.getByLabel('Local page or story URL').fill(target)
    await frame.getByText('Authorize preview').click()
    await frame.getByText('Preview rebuilt').waitFor()
  }
  const first = frames.first()
  const image = first.locator('img')
  assert.notEqual(await image.getAttribute('src'),await frames.last().locator('img').getAttribute('src'))
  await page.getByRole('button',{name:'Interact',exact:true}).click()
  await image.click({position:{x:50,y:40}})
  await first.getByText('Preview rebuilt').waitFor()
  await page.getByRole('button',{name:'Inspect',exact:true}).click()
  const inspect = async (frame,text) => {
    await frame.locator('img').click({position:{x:50,y:40}})
    await frame.getByRole('status').filter({hasText:text}).waitFor()
  }
  await inspect(first,'Saved ·')
  await inspect(frames.last(),'Save ·')
  await first.getByLabel('CSS variable').fill('--accent')
  await first.getByText('Apply CSS draft').click()
  await first.getByText('--accent #028470').waitFor()
  await inspect(first,'rgb(2, 132, 112)')
  assert.equal(readFileSync(join(root,'demo.html'),'utf8'),source)
  await first.getByText('Discard CSS draft').click()
  await first.getByText('Preview rebuilt').waitFor()
  await inspect(first,'rgb(18, 52, 86)')
  assert.equal(readFileSync(join(root,'demo.html'),'utf8'),source)
  for (const frame of [first,frames.last()]) await frame.getByText('Stop',{exact:true}).click()
})

test('indexing never runs project code or contacts a local page', {timeout:20000}, async t => {
  const {request,root,write} = await launch(t)
  const {origin,requests} = await stories(t)
  const effect = `require('node:fs').writeFileSync(${JSON.stringify(join(root,'ran'))},'');fetch('${origin}')`
  mkdirSync(join(root,'.storybook'))
  for (const file of ['vite.config.ts','.storybook/main.ts','Button.stories.tsx','index.html'])
    write(file,file.endsWith('html') ? `<script>${effect}</script>` : effect)
  write('package.json',JSON.stringify({name:'demo',scripts:{prepare:`node -e "${effect.replaceAll('"','\\"')}"`}}))
  await request({type:'index'})
  assert.equal((await until(request,'ready')).status,'ready')
  assert.throws(() => readFileSync(join(root,'ran')),/ENOENT/)
  assert.deepEqual(requests,[])
})

test('revoking one local session leaves the other origin working', {timeout:30000}, async t => {
  const {request} = await launch(t)
  const visits = {first:[],second:[]}
  const origins = {}
  for (const name of ['first','second']) origins[name] = await listen(t,createServer((req,res) => {
    visits[name].push(req.url)
    res.setHeader('content-type','text/html')
    if (req.url !== '/') return res.end()
    res.end(`<style>button{width:200px;height:80px}</style><button></button><script>
      const button = document.querySelector('button'), seen = document.cookie
      document.cookie = 'owner=${name}'
      for (const other of ${JSON.stringify(Object.values(origins))}) fetch(other+'/from-${name}',{mode:'no-cors'}).catch(() => {})
      const states = Promise.all(['geolocation','notifications','clipboard-read','camera'].map(async name =>
        (await navigator.permissions.query({name})).state))
      states.then(list => button.textContent = '${name} '+(seen || 'empty')+' '+list.includes('granted'))
      button.onclick = () => button.textContent = '${name} clicked'
      setInterval(() => fetch('/tick').catch(() => {}),50)</script>`)
  }))
  const act = async body => {
    const response = await request({type:'orbit',...body})
    return {status:response.status,...await response.json()}
  }
  const open = name => act({action:'open',authorized:true,url:origins[name],width:360,theme:'light'})
  const [first,second] = await Promise.all([open('first'),open('second')])
  const point = {x:50,y:40}
  // Cookies ignore ports, so only separate browsers keep these apart.
  assert.match((await act({action:'inspect',id:first.id,...point})).detail,/first empty false/)
  assert.match((await act({action:'inspect',id:second.id,...point})).detail,/second empty false/)
  const [, click] = await Promise.all([act({action:'close',id:first.id}),act({action:'click',id:second.id,...point})])
  assert.equal(click.status,200)
  assert.equal((await act({action:'refresh',id:first.id})).status,410)
  const count = visits.first.length
  const before = visits.second.length
  assert.match((await act({action:'inspect',id:second.id,...point})).detail,/second clicked/)
  await delay(300)
  assert.equal(visits.first.length,count)
  assert.ok(visits.second.length > before)
  assert.ok(visits.first.includes('/from-first') && !visits.first.includes('/from-second'))
  assert.ok(visits.second.includes('/from-second') && !visits.second.includes('/from-first'))
  await act({action:'close',id:second.id})
})

test('a hidden local frame pauses, resumes and recovers when its server restarts', {timeout:45000}, async t => {
  const {url} = await launch(t)
  const visits = []
  let label = 'Save'
  const serve = () => createServer((req,res) => {
    visits.push(req.url)
    res.setHeader('content-type','text/html')
    res.end(req.url === '/' ? `<style>button{width:200px;height:80px}</style>
      <button onclick="this.textContent='Saved'">${label}</button>
      <script>setInterval(() => fetch('/tick').catch(() => {}),50)</script>` : '')
  })
  const server = serve()
  const origin = await listen(t,server)
  const page = await studioPage(t)
  page.setDefaultTimeout(8000)
  await page.setViewportSize({width:500,height:900})
  await page.goto(url.href)
  await page.getByLabel('Frame scene').selectOption('Local page')
  const frame = page.locator('.orbitFrame').first()
  const status = text => frame.getByText(text).waitFor()
  await frame.getByLabel('Local page or story URL').fill(origin)
  await frame.getByText('Authorize preview').click()
  await status('Preview rebuilt')
  const point = {position:{x:50,y:40}}
  await page.getByRole('button',{name:'Interact',exact:true}).click()
  await frame.locator('img').click(point)
  await status('Preview rebuilt')
  const list = page.getByLabel('Frame list')
  await page.setViewportSize({width:360,height:900})
  await list.selectOption('1')
  await status('Suspended')
  await delay(300)
  const paused = visits.length
  await delay(400)
  assert.equal(visits.length,paused)
  await list.selectOption('0')
  await status('Preview rebuilt')
  await page.getByRole('button',{name:'Inspect',exact:true}).click()
  await frame.locator('img').click(point)
  await status(/^button · Saved ·/)
  assert.equal(visits.filter(path => path === '/').length,1)

  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await frame.getByText('Refresh',{exact:true}).click()
  await status(/local server stopped/)
  await frame.getByText('Reload page',{exact:true}).click()
  await status(/local server stopped/)
  assert.ok(await frame.locator('img').isVisible())
  label = 'Restarted'
  const again = serve()
  await new Promise(resolve => again.listen(new URL(origin).port,'127.0.0.1',resolve))
  t.after(() => again.close())
  await frame.getByText('Reload page',{exact:true}).click()
  await frame.getByText(/local server stopped/).waitFor({state:'detached'})
  await frame.locator('img').click(point)
  await status(/^button · Restarted ·/)
})

test('Orbit stops a local page that no longer responds', {timeout:30000}, async t => {
  const {url} = await launch(t)
  const origin = await listen(t,createServer((_req,res) => {
    res.setHeader('content-type','text/html')
    res.end('<style>button{width:200px;height:80px}</style><button onclick="for(;;);">Freeze</button>')
  }))
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  await page.getByLabel('Frame scene').selectOption('Local page')
  const frame = page.locator('.orbitFrame').first()
  await frame.getByLabel('Local page or story URL').fill(origin)
  await frame.getByText('Authorize preview').click()
  await frame.getByText('Preview rebuilt').waitFor()
  await page.getByRole('button',{name:'Interact',exact:true}).click()
  await frame.locator('img').click({position:{x:50,y:40}})
  await frame.getByText('Rebuilding preview…').waitFor()
  await frame.getByText('Stop',{exact:true}).click()
  await frame.getByText('Authorize preview').waitFor()
  assert.equal(await frame.getByLabel('Local page or story URL').inputValue(),origin)
})

test('Orbit inspects an element inside the authorized session', {timeout:30000}, async t => {
  const {url,origin} = await tracedButton(t)
  const page = await studioPage(t)
  page.setDefaultTimeout(8000)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  await page.getByLabel('Frame scene').selectOption('Local page')
  const frame = page.locator('.orbitFrame').first()
  await frame.getByLabel('Local page or story URL').fill(origin)
  await frame.getByText('Authorize preview').click()
  await frame.getByText('Preview rebuilt').waitFor()
  await page.getByRole('button',{name:'Inspect',exact:true}).click()
  await frame.locator('img').click({position:{x:20,y:18}})
  const evidence = frame.getByRole('region',{name:'Last successful inspection'})
  await evidence.waitFor()
  const text = await evidence.innerText()
  assert.match(text,/button:nth-child\(1\) · 360 × 640/)
  assert.match(text,/<button data-component="Button" data-tone="quiet">Save<\/button>/)
  assert.match(text,/Verified · color · rgb\(18, 52, 86\)/)
  assert.match(text,/--action → --ink/)
  await evidence.getByText('Computed styles').click()
  assert.match(await evidence.innerText(),/"color": "rgb\(18, 52, 86\)"/)
})

/** Authorize one local page in each Orbit frame, from left to right. */
async function localFrames(page, urls) {
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  const frames = page.locator('.orbitFrame')
  for (const [index,url] of urls.entries()) {
    if (index >= 2) await page.getByText('Add frame',{exact:true}).click()
    await page.getByLabel('Frame list').selectOption(String(index))
    await page.getByLabel('Frame scene').selectOption('Local page')
    await frames.nth(index).getByLabel('Local page or story URL').fill(url)
    await frames.nth(index).getByText('Authorize preview').click()
    await frames.nth(index).getByText('Preview rebuilt').waitFor()
  }
  return frames
}

test('one project role previews in two frames and discards without a late repaint', {timeout:60000}, async t => {
  const {url,root,write} = await launch(t)
  const css = ':root { --ink: #123456; --action: var(--ink) }\n.dark { --action: #abcdef }\n'
  write('theme.css',css)
  const box = 'div{width:200px;height:80px;'
  const pages = {
    '/first': box+'background:var(--action)}',
    '/second': box+'border:9px solid var(--action)}',
    '/fixed': box+'background:#123456}',
    '/scoped': box+'background:var(--action)}',
  }
  const origin = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html')
    const theme = req.url === '/fixed' ? '' : css
    res.end(`<style>${theme}${pages[req.url] ?? ''}</style><div class="${req.url === '/scoped' ? 'dark' : ''}"></div>`)
  }))
  const page = await studioPage(t)
  await page.setViewportSize({width:1700,height:1000})
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  const frames = await localFrames(page,Object.keys(pages).map(path => origin+path))
  await page.getByText('Align row',{exact:true}).click()
  await page.getByLabel('Zoom out').click()
  const canvas = page.getByRole('region',{name:'Orbit canvas'})
  await canvas.evaluate(el => el.scrollTo(30,20))
  const view = () => page.evaluate(() => [document.querySelector('.orbitWorld').style.zoom,
    ...[...document.querySelectorAll('.orbitFrame')].map(el => el.style.left+' '+el.style.top),
    document.querySelector('.orbitCanvas').scrollLeft,document.querySelector('.orbitCanvas').scrollTop])
  const arrangement = await view()
  const images = () => frames.locator('img').evaluateAll(all => all.map(img => img.src))
  const original = await images()
  const status = (index,text) => frames.nth(index).getByRole('status').filter({hasText:text}).waitFor()

  await page.getByLabel('Project role',{exact:true}).selectOption('--action')
  await page.getByText('--action → --ink',{exact:false}).waitFor()
  await page.getByText(/theme\.css:2 · \.dark/).waitFor()
  await page.getByLabel('Project role color').fill('#028470')
  await page.getByText('Preview in local frames').click()
  for (const index of [0,1]) await status(index,/#123456 → #028470$/)
  await status(2,/no --action at run time.*rebuild.*Reload page/)
  await status(3,/No visible change.*1 element keeps its own value/)
  const changed = await images()
  assert.deepEqual(changed.map((src,i) => src === original[i]),[false,false,true,true])
  await page.getByText('Discard project draft').click()
  for (const index of [0,1,2,3]) await frames.nth(index).getByText('Preview rebuilt').waitFor()
  assert.deepEqual(await images(),original)
  assert.deepEqual(await view(),arrangement)

  // Hold every update until the draft has been discarded.
  const held = []
  let release
  const discarded = new Promise(resolve => { release = resolve })
  await page.route('**/api',async route => {
    if (!route.request().postData()?.includes('#ff0000')) return route.continue()
    const response = await route.fetch()
    held.push('data:image/png;base64,'+(await response.json()).image)
    await discarded
    await route.fulfill({response})
  })
  await page.evaluate(() => {
    window.painted = []
    new MutationObserver(() => window.painted.push(...[...document.querySelectorAll('.orbitFrame img')].map(img => img.src)))
      .observe(document.querySelector('.orbitWorld'),{subtree:true,childList:true,attributes:true,attributeFilter:['src']})
  })
  await page.getByLabel('Project role color').fill('#ff0000')
  await page.getByText('Preview in local frames').click()
  while (held.length < 4) await delay(20)
  await page.getByText('Discard project draft').click()
  release()
  for (const index of [0,1,2,3]) await frames.nth(index).getByText('Preview rebuilt').waitFor()
  const drafted = held.filter(src => !original.includes(src))
  assert.equal(drafted.length,2)
  const painted = await page.evaluate(() => window.painted)
  assert.ok(drafted.every(src => !painted.includes(src)))
  assert.deepEqual(await images(),original)
  assert.equal(readFileSync(join(root,'theme.css'),'utf8'),css)
})

test('a saved Orbit layout restores its pan position', {timeout:20000}, async t => {
  const {url} = await launch(t)
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  const canvas = page.getByRole('region',{name:'Orbit canvas'})
  await canvas.evaluate(el => el.scrollTo(120,60))
  await page.getByText('Save layout').click()
  await page.getByText('Layout saved').waitFor()
  await page.goto('about:blank')
  await page.goto(url.href)
  await canvas.waitFor()
  assert.deepEqual(await canvas.evaluate(el => [el.scrollLeft,el.scrollTop]),[120,60])
})

test('a selected element survives a trip to the graph and reports when it changes', {timeout:60000}, async t => {
  const {url,write} = await launch(t)
  const css = ':root { --ink: #123456; --action: var(--ink); }\nbutton { color: var(--action); }'
  write('theme.css',css)
  const visits = []
  const origin = await listen(t,createServer((req,res) => {
    visits.push(req.url)
    if (req.url === '/theme.css') {
      res.setHeader('Content-Type','text/css')
      return res.end(css)
    }
    res.setHeader('Content-Type','text/html')
    res.end(`<link rel="stylesheet" href="/theme.css"><style>body{margin:0}button{display:block;width:200px;height:50px}</style>
      <button id="alias">Alias</button><button style="color:#123456">Inline</button>
      <button onclick="document.querySelector('#alias').style.color='red'">Override</button>
      <button onclick="const old = document.querySelector('#alias'); old.replaceWith(old.cloneNode(true))">Replace</button>`)
  }))
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  const frame = (await localFrames(page,[origin])).first()
  const button = name => page.getByRole('button',{name,exact:true})
  const click = row => frame.locator('img').click({position:{x:50,y:25+50*row}})
  const evidence = frame.getByRole('region',{name:'Last successful inspection'})
  await page.getByLabel('Zoom out').click()
  await page.getByLabel('Zoom in').click()
  await button('Inspect').click()
  await click(1)
  await evidence.getByText('Inline style #123456 overrides var(--action).').waitFor()
  await click(0)
  await evidence.getByText(/Verified · color/).waitFor()

  await evidence.getByText('Open token --action').click()
  await evidence.getByText('Show in graph').first().click()
  await page.getByRole('heading',{name:'Graph'}).waitFor()
  assert.equal(await page.getByLabel('Start node').inputValue(),'--action')
  assert.match(await page.getByRole('region',{name:'Selected source'}).getByRole('link').getAttribute('href'),/theme\.css:1:25$/)
  await button('Edit source').click()
  await page.getByLabel(/^--action in theme\.css/).waitFor()
  await page.keyboard.press('Escape')
  await button('Return to inspected element').click()
  await evidence.getByText(/Verified · color/).waitFor()
  assert.match(await evidence.innerText(),/<button id="alias">Alias<\/button>/)
  assert.equal(visits.filter(path => path === '/').length,1)

  await button('Interact').click()
  await click(2)
  await evidence.getByText('Inline style red overrides var(--action).').waitFor()
  await click(3)
  await evidence.getByText(/removed or replaced/).waitFor()
  assert.match(await evidence.innerText(),/Unknown provenance · color/)
  assert.doesNotMatch(await evidence.innerText(),/Verified/)

  await button('Inspect').click()
  await click(1)
  await evidence.getByText('Inline style #123456 overrides var(--action).').waitFor()
  await frame.getByText('Reload page',{exact:true}).click()
  await evidence.getByText(/removed or replaced/).waitFor()

  // Only the trip to the graph keeps the session. Other views still close it.
  await evidence.getByText('Show in graph').first().click()
  await page.locator('.destinations').getByText('Overview').click()
  await button('Studio').click()
  await frame.getByText('Suspended').waitFor({state:'hidden'})
  assert.equal(await frame.locator('img').count(),0)
})

test('the local page inspector returns from the graph with its capture', {timeout:30000}, async t => {
  const {url,origin} = await tracedButton(t)
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await page.getByRole('button',{name:'Inspect local page'}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Page or story URL',{exact:true}).fill(origin)
  await dialog.getByRole('button',{name:'Authorize and inspect'}).click()
  await dialog.getByText('Open token --ink').click()
  const captured = await dialog.getByRole('region',{name:'Last successful inspection'}).locator('p').first().innerText()
  await dialog.getByText('Show in graph').last().click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await page.getByLabel('Start node').inputValue(),'--ink')
  await page.getByRole('button',{name:'Return to inspected element'}).click()
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('region',{name:'Last successful inspection'}).locator('p').first().innerText(),captured)
})

test('reviewed CSS edits refuse stale revisions, rebase and undo both files byte-for-byte', {timeout:30000}, async t => {
  const {url,root,write} = await launch(t)
  const theme = '/* café */\r\n:root { --ink : /* keep */ blue /* note */ ; }\r\n'
  const other = ':root{--space:  2px;}'
  write('theme.css',theme)
  write('other.css',other)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  let dropServerMessages = false
  const delayedApply = Promise.withResolvers()
  await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', event => {
          if (JSON.parse(event.data).registry?.some(item => item.range?.value === 'red'))
            window.receivedApply = true
        })
      }
    }
  })
  await page.routeWebSocket('**/events', socket => {
    const server = socket.connectToServer()
    server.onMessage(message => {
      if (!dropServerMessages) socket.send(message)
      else if (JSON.parse(message).registry?.some(item => item.range?.value === 'red'))
        delayedApply.resolve(() => socket.send(message))
    })
  })
  await page.goto(url.href)
  const click = name => page.getByRole('button',{name,exact:true}).click()
  const ink = page.getByLabel('--ink in theme.css')
  await click('Edit source')
  await ink.fill('red')
  await click('Close')
  await click('Reindex')
  await click('Edit source')
  assert.equal(await ink.inputValue(),'red')
  await click('Discard draft')
  assert.equal(await ink.inputValue(),'blue')
  await ink.fill('red')
  await page.getByLabel('--space in other.css').fill('4px')
  await click('Preview changes')
  await page.getByText('- blue',{exact:true}).waitFor()
  await page.getByText('+ red',{exact:true}).waitFor()
  const external = '/* new */\r\n' + theme
  write('theme.css',external)
  const read = file => readFileSync(join(root,file),'utf8')
  const assertFileBytes = (file,expected) => assert.deepEqual(readFileSync(join(root,file)),Buffer.from(expected))
  await click('Apply reviewed changes')
  await page.getByText(/Source changed/).waitFor()
  assert.equal(read('other.css'),other)
  assert.equal(read('theme.css'),external)
  await click('Rebase draft')
  await page.getByText('+ red',{exact:true}).waitFor()
  dropServerMessages = true
  await click('Apply reviewed changes')
  await page.getByText('Changes verified').waitFor()
  await click('Load indexed values')
  assert.equal(await ink.inputValue(),'red')
  assertFileBytes('theme.css',external.replace('blue','red'))
  assertFileBytes('other.css',':root{--space:  4px;}')
  await click('Undo source changes')
  await page.getByText('Undo verified').waitFor()
  assertFileBytes('theme.css',external)
  assertFileBytes('other.css',other)

  const deliverApply = await delayedApply.promise
  deliverApply()
  await page.waitForFunction(() => window.receivedApply)
  await click('Load indexed values')
  assert.equal(await ink.inputValue(),'blue')
  dropServerMessages = false
  await ink.fill('red')
  await page.getByLabel('--space in other.css').fill('4px')
  await click('Rebase draft')
  await page.getByText('+ red',{exact:true}).waitFor()
  await ink.fill('purple')
  await click('Preview changes')
  await page.getByText('+ purple',{exact:true}).waitFor()
  await click('Apply reviewed changes')
  await page.getByText('Changes verified').waitFor()
  assert.equal(read('theme.css'),external.replace('blue','purple'))
  assert.equal(read('other.css'),':root{--space:  4px;}')
  await click('Undo source changes')
  await page.getByText('Undo verified').waitFor()
  assert.equal(read('theme.css'),external)
  assert.equal(read('other.css'),other)

  await click('Load indexed values')
  await ink.fill('red')
  const conflicting = external.replace('blue','orange')
  dropServerMessages = true
  write('theme.css',conflicting)
  await click('Rebase draft')
  await page.getByText(/Conflicting or missing declaration/).waitFor()
  assert.equal(await ink.inputValue(),'red')
  await click('Discard draft')
  assert.equal(await ink.inputValue(),'orange')
  assert.equal(read('theme.css'),conflicting)

  await ink.fill('purple')
  write('other.css',':root{--space:  8px;}')
  await click('Rebase draft')
  await page.getByText('+ purple',{exact:true}).waitFor()
  await click('Discard draft')
  assert.equal(await page.getByLabel('--space in other.css').inputValue(),'8px')
})

async function patchClient({url,token,request},value) {
  await request({type:'index'})
  let state
  do {
    await new Promise(resolve => setTimeout(resolve,30))
    state = await (await request()).json()
  } while (state.status !== 'ready' && state.status !== 'error')
  assert.equal(state.status,'ready')
  const edits = state.registry.map(({name,context,range,source}) => ({
    name,context,file:source.file,revision:range.revision,before:range.value,
    after:value(name),
  }))
  const post = async (body,status) => {
    const response = await fetch(url.origin+'/patch',{method:'POST',
      headers:{authorization:'Bearer '+token},body:JSON.stringify(body)})
    assert.equal(response.status,status)
    return response.json()
  }
  return {edits,post}
}
test('source batches reject conflicts and roll back every file on new graph errors', {timeout:15000}, async t => {
  const {root,write,url,token,request} = await launch(t)
  write('spacing.css',':root{--gap: 1px; --pad: 2px}')
  const {edits,post} = await patchClient({url,token,request},name => name === '--ink' ? 'var(--missing)' : '5px')
  await post({type:'preview',edits:[...edits,edits[0]]},409)
  await post({type:'preview',edits:[...edits,{...edits[0],file:'../outside.css'}]},409)
  const {id} = await post({type:'preview',edits},200)
  await post({type:'apply',id:'invalid'},409)
  const failed = await post({type:'apply',id},409)
  assert.match(failed.error,/verification failed/)
  const read = file => readFileSync(join(root,file),'utf8')
  assert.equal(read('theme.css'),':root { --ink: blue }')
  assert.equal(read('spacing.css'),':root{--gap: 1px; --pad: 2px}')
  write('theme.css',':root { --ink: orange }')
  await post({type:'rebase',edits},409)
  assert.equal(read('theme.css'),':root { --ink: orange }')
})

test('a review cannot be partially applied or undone over an external edit', {timeout:15000}, async t => {
  const {root,write,url,token,request} = await launch(t)
  write('other.css',':root{--accent: green}')
  const {edits,post} = await patchClient({url,token,request},() => 'red')
  const {id} = await post({type:'preview',edits},200)
  await post({type:'apply',id,edits:edits.slice(1)},409)
  const read = file => readFileSync(join(root,file),'utf8')
  assert.equal(read('other.css'),':root{--accent: green}')
  const undo = await post({type:'apply',id},200)
  write('theme.css',':root { --ink: purple }')
  await post({type:'undo',id:undo.id},409)
  assert.equal(read('theme.css'),':root { --ink: purple }')
  assert.equal(read('other.css'),':root{--accent: red}')
})

test('undo restores the original diagnostics after repairing a token', async t => {
  const local = await launch(t)
  const original = ':root { --ink: var(--missing) }'
  local.write('theme.css',original)
  const {edits,post} = await patchClient(local,() => 'blue')
  const review = await post({type:'preview',edits},200)
  const undo = await post({type:'apply',id:review.id},200)
  await post({type:'undo',id:undo.id},200)
  assert.equal(readFileSync(join(local.root,'theme.css'),'utf8'),original)
})

test('rollback preserves a concurrent save during project verification', async t => {
  const local = await launch(t)
  local.write('other.css',':root{--accent: green}')
  const {edits,post} = await patchClient(local,() => 'red')
  const review = await post({type:'preview',edits},200)
  const theme = join(local.root,'theme.css')
  const external = ':root { --ink: purple }'
  const watcher = watch(theme,() => {
    watcher.close()
    local.write('theme.css',external)
  })
  t.after(() => watcher.close())
  await post({type:'apply',id:review.id},409)
  assert.equal(readFileSync(theme,'utf8'),external)
  assert.equal(readFileSync(join(local.root,'other.css'),'utf8'),':root{--accent: green}')
})

test('existing unresolved references cannot hide a new broken alias', async t => {
  const local = await launch(t)
  const original = ':root { --ink: blue; --other: var(--missing) }'
  local.write('theme.css',original)
  const {edits,post} = await patchClient(local,() => 'var(--missing)')
  const review = await post({type:'preview',edits:edits.filter(edit => edit.name === '--ink')},200)
  await post({type:'apply',id:review.id},409)
  assert.equal(readFileSync(join(local.root,'theme.css'),'utf8'),original)
})

test('undo preserves unrelated external edits and their diagnostics', async t => {
  const local = await launch(t)
  const {edits,post} = await patchClient(local,() => 'red')
  const review = await post({type:'preview',edits},200)
  const undo = await post({type:'apply',id:review.id},200)
  const external = ':root { --other: var(--unresolved) }'
  local.write('other.css',external)
  await post({type:'undo',id:undo.id},200)
  assert.equal(readFileSync(join(local.root,'theme.css'),'utf8'),':root { --ink: blue }')
  assert.equal(readFileSync(join(local.root,'other.css'),'utf8'),external)
})

test('Audit distinguishes theoretical button colors and WCAG levels', async t => {
  const {url} = await launch(t)
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Audit',exact:true}).click()
  const audit = page.getByRole('region',{name:'Theoretical pair'})
  await audit.waitFor({timeout:3000})
  const level = audit.getByLabel('WCAG 2.2')
  assert.equal(await level.inputValue(),'AA')
  assert.match(await audit.innerText(),/minimum 4.5:1/)
  await level.selectOption('AAA')
  assert.match(await audit.innerText(),/minimum 7:1/)
  await level.selectOption('A')
  assert.match(await audit.innerText(),/No minimum/)
})

test('rendered contrast rechecks light and dark suggestions and flags uncertain paint', async t => {
  const {url} = await launch(t)
  const origin = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html')
    res.end(`<!doctype html><body style="background:${req.url === '/dark' ? 'black':'white'}">
      <button style="font:400 16px sans-serif;background:transparent;color:#777">Label</button>
      <span style="font:bold 19px sans-serif;background:#fff8;color:#0008">Large</span>
      <p style="background:linear-gradient(white,black)">Gradient</p>`)
  }))
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Inspect local page'}).click()
  const panel = page.getByRole('region',{name:'Rendered state'})
  async function inspect(path,selector) {
    await page.getByLabel('Page or story URL',{exact:true}).fill(origin+path)
    await page.getByLabel('CSS selector').fill(selector)
    await page.getByRole('button',{name:'Authorize and inspect'}).click()
    await page.getByText(origin+path,{exact:false}).first().waitFor({timeout:8000})
    await panel.waitFor({timeout:2000})
  }
  await inspect('/light','button')
  assert.match(await panel.innerText(),/4.478:1 · Fail/)
  assert.match(await panel.innerText(),/#767676 · 4.542:1/)
  for (const name of ['Red','Green','Blue']) await panel.getByLabel(name).check()
  assert.match(await panel.innerText(),/No feasible/)
  for (const name of ['Red','Green','Blue']) await panel.getByLabel(name).uncheck()
  await inspect('/dark','button')
  await panel.getByLabel('WCAG 2.2').selectOption('AAA')
  assert.match(await panel.innerText(),/#959595 · 7.011:1/)
  await inspect('/large','span')
  await panel.getByLabel('WCAG 2.2').selectOption('AA')
  assert.match(await panel.innerText(),/4.478:1 · Pass · minimum 3:1/)
  await inspect('/gradient','p')
  assert.match(await panel.innerText(),/Unknown contrast/)
  assert.doesNotMatch(await panel.innerText(),/Pass|Suggested/)
})

// Fills the inspector form and returns its contrast panel and evidence.
async function inspector(t) {
  const studio = await launch(t)
  const page = await studioPage(t)
  await page.goto(studio.url.href)
  await page.getByRole('button',{name:'Inspect local page'}).click()
  const evidence = page.getByRole('region',{name:'Last successful inspection'})
  const panel = page.getByRole('region',{name:'Rendered state'})
  async function inspect(url,theme = 'Light') {
    await page.getByLabel('Page or story URL',{exact:true}).fill(url)
    await page.getByLabel('Preferred color scheme').selectOption(theme)
    await page.getByRole('button',{name:'Authorize and inspect'}).click()
    await evidence.locator('p').filter({hasText:url}).filter({hasText:'· '+theme.toLowerCase()}).first().waitFor({timeout:8000})
    return evidence.innerText()
  }
  return {...studio,panel,inspect}
}

test('a locked correction passes in both color schemes after export', {timeout:30000}, async t => {
  const {root,write,panel,inspect} = await inspector(t)
  let label = '#777777'
  const origin = await listen(t,createServer((req,res) => {
    write('theme.json',JSON.stringify({format:'alloy/1',theme:{name:'Label',fontFamily:'Inter',
      primitives:{neutral:{500:label}},semantics:[{name:'label',value:'neutral.500',type:'color'}],typography:{},breakpoints:{}}}))
    const css = execFileSync(cli,['build',join(root,'theme.json')],{encoding:'utf8'})
    res.setHeader('content-type','text/html')
    res.end(`<!doctype html><style>${css} body { background:white }
      @media (prefers-color-scheme:dark) { body { background:black } }
      button { all:unset; font:400 16px sans-serif; color:var(--color-label) }</style><button>Label</button>`)
  }))
  assert.match(await inspect(origin+'/before'),/4\.478:1 · Fail/)
  await panel.getByLabel('Red').check()
  await panel.getByLabel('Green').check()
  const text = await panel.innerText()
  label = /Suggested text (#[\da-f]{6})/.exec(text)[1]
  assert.match(label,/^#7777(?!77)/)
  for (const [theme,background] of [['Light','#ffffff'],['Dark','#000000']]) {
    const evidence = await inspect(origin+'/after-'+theme,theme)
    assert.match(evidence,new RegExp(label+' on .*\\n+[\\d.]+:1 · Pass · minimum 4\\.5:1'))
    assert.ok(evidence.includes('Computed background · '+background),evidence)
    assert.ok(evidence.includes('Observed background · '+background),evidence)
  }
})

test('pixels behind the text overrule computed backgrounds', {timeout:30000}, async t => {
  const {request,panel,inspect} = await inspector(t)
  const label = (style = '') => `<button style="all:unset;position:relative;font:400 16px sans-serif;color:#777;${style}">Label</button>`
  const cover = color => `<div style="position:absolute;inset:0;background:${color};pointer-events:none"></div>`
  const pages = {
    behind:cover('black')+label(), scrim:label()+cover('#fff8'),
    split:cover('linear-gradient(90deg,white 20px,black 20px)')+label(),
    plain:label(), faint:label('color:#7773'),
  }
  const origin = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html')
    res.end('<!doctype html><body style="background:white">'+pages[req.url.slice(1)])
  }))
  for (const [name,observed] of [['behind','#000000'],['scrim','covered'],['split','mixed']]) {
    const evidence = await inspect(origin+'/'+name)
    assert.match(evidence,/Unknown contrast/)
    assert.doesNotMatch(evidence,/Pass|Fail|Suggested/)
    assert.ok(evidence.includes('Computed background · #ffffff'),evidence)
    assert.ok(evidence.includes('Observed background · '+observed),evidence)
  }
  await inspect(origin+'/plain')
  for (const name of ['Red','Green','Blue']) await panel.getByLabel(name).check()
  assert.match(await panel.innerText(),/No feasible.*Unlock Red or Green or Blue to reach 4\.5:1/)
  await inspect(origin+'/faint')
  assert.match(await panel.innerText(),/No feasible.*No color at this alpha reaches 4\.5:1/)
  assert.equal((await request({type:'inspect',authorized:true,url:origin,selector:'button',theme:'sepia'})).status,400)
})

test('Orbit overlays observed Tab stops and exposes semantics and axe findings', {timeout:30000}, async t => {
  const {url} = await launch(t)
  const target = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html')
    res.end(`<!doctype html><html lang="en"><title>Options</title>
      <button aria-pressed="false" aria-labelledby="label" aria-controls="panel"></button>
      <span id="label">Options</span><div id="panel"></div>
      <button tabindex="1" style="margin:30px;width:18px;height:18px"></button>
      <input disabled aria-label="Account">`)
  }))
  const page = await studioPage(t)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  await page.getByLabel('Frame scene').selectOption('Local page')
  const frame = page.locator('.orbitFrame').first()
  await frame.getByLabel('Local page or story URL').fill(target)
  await frame.getByText('Authorize preview').click()
  await frame.getByText('Preview rebuilt').waitFor()
  await frame.getByText('Check accessibility',{exact:true}).click({timeout:2000})
  const report = frame.getByRole('region',{name:'Accessibility findings'})
  await report.waitFor({timeout:8000})
  await frame.getByText('View findings').click()
  assert.ok(await report.evaluate(el => document.activeElement === el))
  await report.locator('summary').click()
  const findings = await report.innerText()
  assert.match(findings,/1\. button · Unnamed/)
  assert.match(findings,/2\. button · Options/)
  for (const text of ['pressed=false','aria-controls=panel','aria-labelledby=label','Account','disabled=true','button-name','Human review'])
    assert.ok(findings.includes(text), findings)
  assert.doesNotMatch(findings,/target-size/)
  const markers = frame.locator('.orbitMarker')
  assert.deepEqual(await markers.allTextContents(),['1','2'])
  const first = await markers.first().boundingBox()
  const second = await markers.last().boundingBox()
  assert.ok(first.x > second.x)
  assert.ok(first.y < second.y + 40)
  await frame.getByText('Check accessibility',{exact:true}).click()
  await frame.getByText('Preview rebuilt').waitFor()
  assert.deepEqual(await markers.allTextContents(),['1','2'])
})

async function localPreview(t,html) {
  const {request} = await launch(t)
  const url = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><html lang="en"><title>Fixture</title>'+html)
  }))
  const act = async body => {
    const response = await request({type:'orbit',...body})
    assert.equal(response.status,200)
    return response.json()
  }
  const {id} = await act({action:'open',authorized:true,url,width:768,theme:'light'})
  t.after(() => act({action:'close',id}).catch(() => {}))
  return (action,options) => act({id,action,...options})
}

test('Orbit flags trapped and obscured focus and checks dialog restoration', async t => {
  const run = await localPreview(t,`
    <button onclick="document.querySelector('dialog').showModal()">Open</button>
    <button id="other">Other</button>
    <dialog onclose="document.querySelector('#other').focus()">
      <button onkeydown="if(event.key==='Tab')event.preventDefault()">Close</button>
      <div style="position:absolute;inset:0;background:white"></div>
    </dialog>`)
  await run('click',{x:18,y:16})
  const {report} = await run('accessibility')
  assert.match(report.findings.join(' '),/Focus cycle/)
  assert.match(report.findings.join(' '),/obscured/)
  assert.match((await run('escape')).detail,/Focus did not return to the opener/)
})

test('Orbit measures narrow, zoom, long text and RTL reflow and restores the frame', async t => {
  const run = await localPreview(t,`<style>
    span { display:block; white-space:nowrap; overflow:hidden; width:100px }
    @media(max-width:400px) { main {width:500px} }
    [dir=rtl] #rtl {width:20px}
  </style><main><span id="translation">Kontoeinstellungen bearbeiten</span>
    <span id="long">Preferences</span><span id="rtl">Settings</span>
    <button style="width:12px;height:12px;padding:0">A</button><button style="width:12px;height:12px;padding:0">B</button>
    </main>`)
  const before = await run('refresh')
  const {report} = await run('accessibility')
  assert.ok(report.impact.some(row => row.rule === 'Reflow' && row.status === 'Manual review' && row.target === 'RTL'))
  assert.match(report.findings.join(' '),/Review · target-size/)
  assert.match(report.reflow.join('\n'),/320px.*horizontal overflow.*Kontoeinstellungen/)
  assert.match(report.reflow.join('\n'),/200%.*384px.*horizontal overflow/)
  assert.match(report.reflow.join('\n'),/Long text.*Preferences Preferences/)
  assert.match(report.reflow.join('\n'),/RTL.*Settings/)
  assert.equal((await run('refresh')).image,before.image)
})

test('Orbit distinguishes restored focus from an empty keyboard path', async t => {
  const run = await localPreview(t,`<button onclick="document.querySelector('dialog').showModal()">Open</button>
    <dialog><button>Dismiss</button></dialog>`)
  await run('click',{x:18,y:16})
  assert.equal((await run('escape')).detail,'Focus returned to the opener.')
  const empty = await localPreview(t,'<main>Jo</main>')
  assert.deepEqual((await empty('accessibility')).report.stops,[])
})

test('Orbit reports missing focus styles, names and containment in a faulty dialog', async t => {
  const run = await localPreview(t,`<style>button { transition:outline-color .2s,box-shadow .2s }
      .plain:focus { outline:none } .ring:focus { outline:none; box-shadow:0 0 0 3px blue }
      .wrap:focus-within { background:yellow }</style>
    <button onclick="document.querySelector('[role=dialog]').hidden=false">Open</button>
    <div role="dialog" aria-modal="true" hidden>
      <button class="plain">Silent</button><button class="ring">Ring</button>
      <span class="wrap"><button class="plain">Wrapped</button></span><input class="plain" aria-label="Name">
    </div><button>Behind</button>`)
  await run('click',{x:18,y:16})
  const {report} = await run('accessibility')
  const at = name => report.stops.findIndex(stop => stop.startsWith('button · '+name))+1
  const keyboard = report.impact.filter(row => row.rule === 'Keyboard')
  const styles = keyboard.filter(row => /ocus style/.test(row.help))
  assert.deepEqual(styles.map(row => [row.help,row.level,row.status]),
    [[`Review · No focus style change observed at stop ${at('Silent')}.`,'AA','Manual review']])
  assert.ok(keyboard.some(row => row.help === `Review · Stop ${at('Behind')} is outside the open modal dialog.` && row.level === 'A'))
  // axe lists this as a best practice, without a WCAG level.
  assert.ok(report.impact.some(row => row.rule === 'aria-dialog-name' && !row.level))
  const native = await localPreview(t,`<button onclick="document.querySelector('dialog').showModal()">Open</button>
    <dialog><button>Dismiss</button></dialog>`)
  await native('click',{x:18,y:16})
  const findings = (await native('accessibility')).report.findings.join('\n')
  assert.match(findings,/Open dialog has no accessible name/)
  assert.doesNotMatch(findings,/No focus style change|outside/)
})

test('Orbit compares spaced targets and measures long RTL text at more sizes', async t => {
  const run = await localPreview(t,`<style>button { all:unset; width:18px; height:18px; background:gray }
      p { white-space:nowrap; overflow:hidden; width:max-content; max-width:none }
      @media (min-width:481px) { #wide { width:60px } }
      @media (orientation:portrait) and (min-width:600px) { #turned { width:60px } }</style>
    <main><button aria-label="Spaced" style="margin:30px"></button><br>
      <button aria-label="First"></button><button aria-label="Second"></button>
      <p id="wide">إعدادات الحساب</p><p id="turned">تعديل</p></main>`)
  const before = await run('refresh')
  const {report} = await run('accessibility')
  assert.deepEqual(report.spaced,['button[aria-label="Spaced"] · 18 × 18px'])
  const failing = report.impact.filter(row => row.rule === 'target-size')
  assert.deepEqual(failing.map(row => row.target),['button[aria-label="First"]','button[aria-label="Second"]'])
  assert.ok(failing.every(row => row.level === 'AA' && row.help.endsWith('18 × 18px')))
  const line = start => report.reflow.find(item => item.startsWith(start))
  assert.doesNotMatch(line('Long RTL text · 480px'),/#wide/)
  assert.match(line('Long RTL text · 900px'),/#wide “إعدادات الحساب إعدادات الحساب”/)
  assert.match(line('Rotated long RTL text · 640px'),/#turned “تعديل تعديل”/)
  assert.doesNotMatch(line('Long RTL text · 900px'),/#turned/)
  assert.equal((await run('refresh')).image,before.image)
})

test('Orbit filters findings and manual checks by WCAG level', async t => {
  const {url} = await launch(t)
  const target = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html')
    res.end(`<!doctype html><html lang="en"><title>Levels</title><main style="background:white">
      <h1>Levels</h1><p style="color:#aaa">Low</p><p style="color:#767676">Middle</p><img src="data:,"></main>`)
  }))
  const page = await studioPage(t)
  page.setDefaultTimeout(8000)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  await page.getByLabel('Frame scene').selectOption('Local page')
  const frame = page.locator('.orbitFrame').first()
  await frame.getByLabel('Local page or story URL').fill(target)
  await frame.getByText('Authorize preview').click()
  await frame.getByText('Check accessibility',{exact:true}).click()
  const impact = frame.getByRole('region',{name:'Accessibility impact'})
  const level = impact.getByLabel('WCAG 2.2 level')
  await level.waitFor()
  assert.equal(await level.inputValue(),'AA')
  const rules = ['image-alt','color-contrast ·','color-contrast-enhanced','Pointer gestures','Dragging movements','Animation from interactions']
  for (const [value,hidden] of [['A',2],['AA',1],['AAA',0]]) {
    await level.selectOption(value)
    const text = await impact.innerText()
    const wanted = {A:['image-alt','Pointer gestures'],AA:rules.filter(rule => !/enhanced|Animation/.test(rule)),AAA:rules}[value]
    assert.deepEqual(rules.filter(rule => text.includes(rule)),wanted)
    assert.equal(text.includes(hidden+' above this level hidden'),hidden > 0)
  }
})

async function tracedButton(t) {
  const studio = await launch(t)
  const css = ':root { --ink: #123456; --action: var(--ink); }\nbutton { color: var(--action); }'
  studio.write('theme.css',css)
  studio.write('Button.tsx', "export function Button({tone}: {tone: 'quiet' | 'loud'}) { return <button>{tone}</button> }")
  const origin = await listen(t,createServer((req,res) => {
    if (req.url === '/theme.css') {
      res.setHeader('Content-Type','text/css')
      return res.end(css)
    }
    res.setHeader('Content-Type','text/html')
    res.end(`<link rel="stylesheet" href="/theme.css">
      <button data-component="Button" data-tone="quiet" ${req.url === '/override' ? 'style="color:#123456"' : ''}>Save</button>`)
  }))
  return {...studio,origin}
}

test('inspection distinguishes an alias from a same-color inline override', async t => {
  const {request,origin} = await tracedButton(t)
  for (const path of ['/','/override']) {
    const response = await request({type:'inspect',authorized:true,url:origin+path,selector:'button'})
    assert.equal(response.status,200)
    const capture = await response.json()
    assert.equal(capture.computed.color,'rgb(18, 52, 86)')
    const trace = capture.styles.find(style => style.property === 'color')
    assert.equal(trace.computedMatch,path === '/')
    assert.equal(trace.source,origin+'/theme.css')
    assert.equal(trace.line,2)
    if (path === '/') assert.deepEqual(trace.path,['--action','--ink'])
    else assert.equal(trace.inline,'#123456')
  }
})

test('Studio compares observed paths with the index and keeps the selected token open', async t => {
  const {url,root,origin,write} = await tracedButton(t)
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  const open = page.getByRole('button',{name:'Inspect local page'})
  await open.click()
  const dialog = page.getByRole('dialog')
  const inspect = async path => {
    await dialog.getByLabel('Page or story URL',{exact:true}).fill(origin+path)
    await dialog.getByRole('button',{name:'Authorize and inspect'}).click()
    await dialog.getByRole('region',{name:'Last successful inspection'}).getByText(origin+path,{exact:true}).waitFor()
  }
  await inspect('/')
  assert.match(await dialog.innerText(),/Verified.*color.*rgb\(18, 52, 86\)/)
  assert.match(await dialog.innerText(),/Button · tone: quiet/)
  await dialog.getByText('Open token --action').click()
  const token = dialog.getByRole('region',{name:'Selected source'})
  assert.equal(await token.getByRole('link').getAttribute('href'),'vscode://file'+encodeURI(root)+'/theme.css:1:25')
  assert.match(await dialog.innerText(),/--ink → --action.*theme.css.*34–44/)
  for (const width of [1440,1024,820,768,390,320]) {
    await page.setViewportSize({width,height:900})
    await page.evaluate(narrow => {
      document.documentElement.style.fontSize = narrow ? '200%' : ''
      document.querySelector('.studio').dataset.studioTheme = narrow ? 'dark' : 'light'
    },width === 320)
    await token.scrollIntoViewIfNeeded()
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth),'token at '+width)
    await dialog.screenshot({path:'target/trace-'+width+'.png'})
  }
  await page.keyboard.press('Escape')
  await open.click()
  await token.waitFor()
  await inspect('/override')
  assert.match(await dialog.innerText(),/Unknown provenance.*color/)
  assert.match(await dialog.innerText(),/Inline.*#123456.*overrides.*var\(--action\)/)
  assert.doesNotMatch(await dialog.innerText(),/Verified/)
  await page.keyboard.press('Escape')
  write('theme.css',':root { --other: #123456; --action: var(--other); }')
  await page.getByRole('button',{name:'Reindex'}).click()
  await page.getByText(/nodes indexed/).waitFor()
  await open.click()
  await inspect('/')
  assert.match(await dialog.innerText(),/Unknown provenance.*color/)
  assert.match(await dialog.innerText(),/Indexed.*--other.*observed.*--ink/)
})

test('matching token names cannot verify a different stylesheet', async t => {
  const {url,origin,write} = await tracedButton(t)
  write('theme.css',':root { --ink: #abcdef; --action: var(--ink); }\nbutton { color: var(--action); }')
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await page.getByRole('button',{name:'Inspect local page'}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Page or story URL',{exact:true}).fill(origin)
  await dialog.getByRole('button',{name:'Authorize and inspect'}).click()
  await dialog.getByText('Last successful inspection').waitFor()
  assert.match(await dialog.innerText(),/Unknown provenance.*color/)
  assert.match(await dialog.innerText(),/stylesheet.*differs/)
})

test('Studio checks a background alias and flags an inline custom property', async t => {
  const {url,write} = await launch(t)
  const css = ':root { --ink: rgb(18, 52, 86); --action: var(--ink); } button { background-color: var(--action); }'
  write('theme.css',css)
  const origin = await listen(t,createServer((_req,res) => {
    res.setHeader('Content-Type','text/html')
    res.end(`<style>${css}</style><style>.retry { --action: var(--ink); }</style>
      <button>Save</button><button class="retry" style="--action: #123456">Retry</button>
      <button style="--action: red">Delete</button>`)
  }))
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await page.getByRole('button',{name:'Inspect local page'}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Page or story URL',{exact:true}).fill(origin)
  const inspect = dialog.getByRole('button',{name:'Authorize and inspect'})
  await inspect.click()
  await dialog.getByText('<button>Save</button>').waitFor()
  assert.match(await dialog.innerText(),/Verified.*background-color.*rgb\(18, 52, 86\)/)
  await dialog.getByLabel('CSS selector').fill('button:last-of-type')
  await inspect.click()
  await dialog.getByText(/<button.*Delete/).waitFor()
  assert.match(await dialog.innerText(),/Unknown provenance.*background-color.*rgb\(255, 0, 0\)/)
  assert.match(await dialog.innerText(),/Inline.*--action.*red.*overrides.*var\(--ink\)/)
  await dialog.getByLabel('CSS selector').fill('button.retry')
  await inspect.click()
  await dialog.getByText(/<button.*Retry/).waitFor()
  assert.match(await dialog.innerText(),/Unknown provenance.*background-color.*rgb\(18, 52, 86\)/)
  assert.match(await dialog.innerText(),/Inline.*--action.*#123456.*overrides.*var\(--ink\)/)
  assert.doesNotMatch(await dialog.innerText(),/Verified/)
})

test('Orbit verifies a reviewed token draft across components and retains missing checks', async t => {
  const run = await localPreview(t,`
    <style>:root{--ink:#aaaaaa}body{background:white;color:var(--ink)}</style>
    <p data-component="Receipt">Receipt</p><p data-component="Banner">Banner</p>
    <button id="empty" style="width:60px;height:60px"></button>
    <p data-component="Badge" style="background:black">Badge</p>
    <p data-component="Independent" style="color:#999">Independent</p>
    <p id="removed">Removed</p><script>document.addEventListener('keydown',()=>document.querySelector('#removed')?.remove())</script>`)
  const baseline = (await run('accessibility')).report.impact
  assert.ok(baseline.some(row => row.component === 'Receipt' && row.rule === 'color-contrast'))
  const draft = await run('draft',{name:'--ink',value:'#111111'})
  assert.match(draft.detail,/--ink.*#aaaaaa.*#111111/)
  const rows = (await run('accessibility')).report.impact
  assert.deepEqual(rows.filter(row => row.status === 'Verified fixes' && row.rule === 'color-contrast').map(row => row.component).sort(),['Banner','Receipt'])
  assert.ok(rows.some(row => row.component === 'Badge' && row.change === 'New' && row.token === '--ink'))
  assert.ok(rows.some(row => row.component === 'Independent' && row.rule === 'color-contrast' && !row.token))
  assert.ok(rows.some(row => row.rule === 'button-name' && row.change === 'Existing' && !row.token))
  assert.ok(rows.some(row => row.target === '#removed' && row.status === 'Manual review' && row.coverage === 'Missing'))
})

test('Orbit keeps the second button open and never verifies a replaced element', async t => {
  const run = await localPreview(t,`<style>:root { --first:#aaaaaa } body { margin:0; background:white }
      button { background:white; color:#aaaaaa } #first { color:var(--first) }</style>
    <div id="swap" style="height:40px">Swap</div>
    <button id="first">Buy</button><button id="second">Buy</button><button id="empty"></button>
    <script>document.querySelector('#swap').onclick=()=>{
      const next=document.createElement('button')
      next.id='second'; next.textContent='Buy'; next.style.color='black'
      document.querySelector('#second').replaceWith(next)
      document.querySelector('#empty').textContent='x'
    }</script>`)
  const scan = async () => (await run('accessibility')).report.impact
  const find = (rows,rule,target) => rows.filter(row => row.rule === rule && row.target === target)
    .map(row => [row.status,row.change,row.coverage])
  const naming = (await scan()).find(row => row.rule === 'button-name')
  assert.equal(naming.status,'Manual review')
  assert.match(naming.help,/Choose the text yourself/)
  await run('draft',{name:'--first',value:'#111111'})
  let rows = await scan()
  assert.deepEqual(find(rows,'color-contrast','#first'),[['Verified fixes','Existing','Checked']])
  assert.deepEqual(find(rows,'color-contrast','#second'),[['Suggested changes','Existing','Checked']])
  await run('click',{x:10,y:10})
  rows = await scan()
  assert.deepEqual(find(rows,'color-contrast','#second'),[['Manual review','Existing','Missing']])
  const named = rows.find(row => row.rule === 'button-name')
  assert.equal(named.status,'Manual review')
  assert.match(named.help,/Confirm that it describes/)
})

test('Orbit keeps earlier findings open after navigation', async t => {
  const run = await localPreview(t,`<style>:root { --ink:#aaaaaa } body { margin:0; background:white; color:var(--ink) }</style>
    <div id="route" style="height:40px">Route</div><a href="/next" style="display:block;height:40px;color:black">Next</a><p id="note">Note</p>
    <script>document.querySelector('#route').onclick=()=>{
      history.pushState(null,'','/dark'); document.body.style.background='black'
    }</script>`)
  const note = async () => {
    const result = await run('accessibility')
    return {...result,rows:result.report.impact.filter(row => row.rule === 'color-contrast' && row.target === '#note')
      .map(row => [row.status,row.coverage])}
  }
  assert.deepEqual((await note()).rows,[['Suggested changes','Checked']])
  await run('click',{x:10,y:10})
  assert.deepEqual((await note()).rows,[['Manual review','Missing']])
  await run('draft',{name:'--ink',value:'#ffffff'})
  const click = await run('click',{x:10,y:60})
  await delay(500)
  const loaded = await note()
  assert.ok(click.draftLost || loaded.draftLost)
  assert.match((click.detail ?? '')+loaded.detail,/without the CSS draft/)
  assert.deepEqual(loaded.rows,[['Suggested changes','Checked'],['Manual review','Missing']])
})

test('Orbit captures the new page when documents switch during a capture', {timeout:30000}, async t => {
  const url = new URL(await listen(t,createServer((req,res) => {
    if (req.url === '/empty') return res.writeHead(204).end()
    res.setHeader('content-type','text/html')
    res.end(`<!doctype html><title>Page</title><body style="margin:0;background:${req.url === '/next' ? 'blue':'red'}">
      <a href="/empty" style="display:block;height:40px"></a>`)
  })))
  const {id,image} = (await orbit({action:'open',authorized:true,url:url.href,width:768,theme:'light'},url)).body
  t.after(() => orbit({action:'close',id}))
  // Chromium rejects only when the switch lands inside the capture, so force that order.
  const browser = await chromium.launch()
  const prototype = Object.getPrototypeOf(await browser.newPage())
  await browser.close()
  const {screenshot} = prototype
  t.after(() => { prototype.screenshot = screenshot })
  function interrupt(during) {
    prototype.screenshot = async function() {
      prototype.screenshot = screenshot
      await during(this)
      throw Error('Protocol error (Page.captureScreenshot): Unable to capture screenshot')
    }
  }
  interrupt(async page => {
    const loaded = page.waitForEvent('domcontentloaded')
    await page.evaluate(() => { location.href = '/next' })
    await loaded
  })
  const switched = await orbit({action:'refresh',id})
  assert.equal(switched.code,200)
  assert.notEqual(switched.body.image,image)
  assert.equal((await orbit({action:'refresh',id})).body.image,switched.body.image)
  // A link that loads no page must not leave later captures waiting.
  const start = Date.now()
  assert.equal((await orbit({action:'click',id,x:10,y:10})).code,200)
  assert.equal((await orbit({action:'refresh',id})).code,200)
  assert.ok(Date.now()-start < 5000)
  // A capture that never answers leaves time for another one.
  prototype.screenshot = async function({timeout}) {
    prototype.screenshot = screenshot
    await this.evaluate(() => { location.href = '/' })
    await delay(timeout ?? 8100)
    throw new errors.TimeoutError('page.screenshot: Timeout exceeded.')
  }
  const recovered = await orbit({action:'refresh',id})
  assert.equal(recovered.code,200)
  assert.equal(recovered.body.image,image)
  // Without a new page the failure is real and ends the session.
  interrupt(async () => {})
  assert.equal((await orbit({action:'refresh',id})).code,502)
})

test('Orbit previews media preferences and color vision and restores the frame', async t => {
  const run = await localPreview(t,`<style>body{background:#ff5511}
    @media (prefers-reduced-motion:reduce){body{background:#123456}}
    @media (forced-colors:active){body{forced-color-adjust:none;background:#456789}}</style>Preview`)
  const original = (await run('refresh')).image
  const images = new Set([original])
  for (const mode of ['forced','reduced','protanopia','deuteranopia','tritanopia']) {
    images.add((await run('simulate',{mode})).image)
    if (mode === 'forced' || mode === 'reduced')
      assert.match((await run('inspect',{x:10,y:12})).detail, mode === 'forced' ? /69, 103, 137/ : /18, 52, 86/)
  }
  assert.equal(images.size,6)
  assert.ok((await run('simulate',{mode:'none'})).image === original)
})

test('Orbit groups draft impact and keeps simulation limitations visible', {timeout:30000}, async t => {
  const {url} = await launch(t)
  const long = 'InternationalSubscriptionRenewalConfirmationBanner'
  const target = await listen(t,createServer((req,res) => {
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="en"><title>Orders</title>
      <style>:root{--ink:#aaaaaa}body{color:var(--ink);background:white}</style>
      <main><p data-component="${long}">Renewal</p><p data-component="注文">注文</p></main>`)
  }))
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.goto(url.href)
  await page.getByRole('button',{name:'Orbit',exact:true}).click()
  await page.getByLabel('Frame scene').selectOption('Local page')
  const frame = page.locator('.orbitFrame').first()
  await frame.getByLabel('Local page or story URL').fill(target)
  await frame.getByText('Authorize preview').click()
  const check = frame.getByText('Check accessibility',{exact:true})
  await check.click()
  const impact = frame.getByRole('region',{name:'Accessibility impact'})
  await impact.getByText('Suggested changes',{exact:true}).waitFor()
  await frame.getByLabel('CSS variable').fill('--ink')
  await frame.getByLabel('CSS color').fill('#111111')
  await frame.getByText('Apply CSS draft').click()
  await frame.getByText(/--ink · #aaaaaa → #111111/).first().waitFor()
  await check.click()
  await impact.getByText('Passed on rerun',{exact:false}).first().waitFor()
  for (const [key,label] of Object.entries({component:long,token:'--ink',severity:'serious',coverage:'Checked',change:'Existing'})) {
    await impact.getByLabel('Group by').selectOption(key)
    assert.ok((await impact.innerText()).includes(label))
  }
  await page.setViewportSize({width:320,height:844})
  await frame.evaluate(el => {el.dir='rtl'; document.documentElement.style.fontSize='200%'})
  assert.ok(await impact.evaluate(el => el.scrollWidth <= el.clientWidth))
  // The toolbars fill a small screen, which pauses the frame below them.
  await page.getByText('Locate',{exact:true}).click()
  const preview = frame.getByLabel('Preview simulation')
  await preview.selectOption('forced')
  await frame.getByText(/system palettes/).waitFor()
  assert.ok(await check.isDisabled())
  await frame.getByText(/^Previous scan without the simulation/).waitFor()
  for (const [mode,label] of [['forced','Emulated'],['reduced','Emulated'],['protanopia','Illustrative'],['deuteranopia','Illustrative'],['tritanopia','Illustrative']]) {
    await preview.selectOption(mode)
    await frame.getByText(label+' preview · not a verified result.').waitFor()
  }
  await preview.selectOption('none')
  await check.click()
  await impact.getByText(/Passed on rerun/).first().waitFor()
})

test('keyboard source journey traces, previews, verifies and undoes after reopening', {timeout:30000}, async t => {
  const {url,root,write} = await launch(t)
  const css = ':root { --ink: blue; --label: var(--ink); }'
  write('theme.css',css)
  const read = () => readFileSync(join(root,'theme.css'),'utf8')
  const page = await studioPage(t)
  await page.route('https://**', route => route.abort())
  page.setDefaultTimeout(5000)
  const button = name => page.getByRole('button',{name,exact:true})
  const press = key => page.keyboard.press(key)
  async function tabTo(target, key = 'Tab') {
    await target.waitFor()
    for (let i=0; i<40; i++) {
      if (await target.evaluate(el => el.matches(':focus-visible'))) {
        assert.notEqual(await target.evaluate(el => getComputedStyle(el).outlineStyle),'none')
        return
      }
      await press(key)
    }
    assert.fail('Cannot reach ' + target)
  }
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await press('Control+k')
  await page.getByRole('combobox',{name:/Search commands/}).waitFor()
  await page.keyboard.type('--ink')
  await press('Enter')
  await page.getByRole('region',{name:'Selected source'}).getByText(/theme.css/).waitFor()
  // Map and List share one tab stop. Arrow keys move between them.
  await tabTo(button('Map'))
  await tabTo(button('List'),'ArrowRight')
  await press('Enter')
  await page.getByRole('button',{name:/--label/}).first().waitFor()
  await tabTo(button('Edit source'),'Shift+Tab')
  await press('Enter')
  await tabTo(page.getByLabel('--ink in theme.css'))
  await press('Control+a')
  await page.keyboard.type('red')
  await tabTo(button('Preview changes'))
  await press('Enter')
  await page.getByText('+ red',{exact:true}).waitFor()
  assert.equal(read(),css)
  await tabTo(button('Apply reviewed changes'))
  await press('Enter')
  await page.getByText('Changes verified').waitFor()
  assert.equal(read(),css.replace('blue','red'))
  await press('Escape')
  await page.goto('about:blank')
  await page.goto(url.href)
  await tabTo(button('Edit source'))
  await press('Enter')
  assert.equal(await page.getByLabel('--ink in theme.css').inputValue(),'red')
  await tabTo(button('Undo source changes'))
  await press('Enter')
  await page.getByText('Undo verified').waitFor()
  assert.equal(read(),css)
})

// Leave PATH empty, so that nothing can start Node.js.
function withoutNode(t) {
  const bin = mkdtempSync(resolve('target/bin-'))
  t.after(() => rmSync(bin,{recursive:true,force:true}))
  return {...process.env,PATH:bin}
}

function twoPackages({root,write}) {
  const sentinel = join(root,'..','sentinel-'+basename(root))
  const run = 'touch '+JSON.stringify(sentinel)
  mkdirSync(join(root,'packages/shop'),{recursive:true})
  mkdirSync(join(root,'packages/theme'),{recursive:true})
  write('package.json',JSON.stringify({private:true,workspaces:['packages/*'],scripts:{preinstall:run,prepare:run}}))
  write('packages/theme/package.json',JSON.stringify({name:'@store/theme',scripts:{postinstall:run}}))
  write('packages/shop/package.json','{"name":"@store/shop"}')
  write('packages/theme/theme.css','/* é🎨 */ :root { --brand: #123456;\r\n  --action: var(--brand);\r\n}\r\n.dark { --action: var(--brand); --lost: var(--absent) }\n')
  write('packages/shop/shop.css','.pay { color: var(--action) }\n:root { --pay: calc(var(--action) + var(--action)) }\n')
  write('packages/shop/Pay.tsx','export function Pay() { return <button className="pay">Pay</button> }\n')
  const git = (...args) => execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',...args],{cwd:root,encoding:'utf8'}).trim()
  git('init','-q','-b','feature/brand')
  git('add','.')
  git('commit','-qm','first')
  const hook = join(root,'.git/hooks/monitor')
  writeFileSync(hook,'#!/bin/sh\n'+run+'\n',{mode:0o755})
  git('config','core.fsmonitor',hook)
  return {sentinel,revision:readFileSync(join(root,'.git/refs/heads/feature/brand'),'utf8').trim(),git}
}

async function indexed(request) {
  await request({type:'index'})
  for (;;) {
    const event = await (await request()).json()
    if (!['idle','indexing','linking'].includes(event.status)) return event
    await delay(50)
  }
}

test('Rust serves a two-package workspace without Node on PATH', {timeout:30000}, async t => {
  const studio = await launch(t,{env:withoutNode(t)})
  const {url,root,request,write} = studio
  const {sentinel,revision} = twoPackages(studio)
  t.after(() => rmSync(sentinel,{force:true}))
  const outside = mkdtempSync(resolve('target/sibling-'))
  t.after(() => rmSync(outside,{recursive:true,force:true}))
  writeFileSync(join(outside,'private.css'),':root { --private: red }')
  symlinkSync(join(outside,'private.css'),join(root,'packages/theme/link.css'))
  symlinkSync(outside,join(root,'packages/theme/escape'))

  for (const headers of [{authorization:''},{authorization:'Bearer '+'0'.repeat(64)}])
    assert.equal((await request({type:'index'},headers)).status,401)
  for (const path of ['../'+basename(outside),outside,'packages/theme/escape'])
    assert.equal((await request({type:'index',path})).status,403)

  const event = await indexed(request)
  assert.equal(event.status,'ready',event.error)
  assert.equal(event.version,1)
  assert.equal(event.root,root)
  assert.equal(event.branch,'feature/brand')
  assert.equal(event.revision,revision)
  assert.doesNotMatch(JSON.stringify(event),/private/)
  const pay = event.snapshot.nodes.find(node => node.startsWith('Pay@packages/shop/Pay.tsx'))
  assert.ok(event.snapshot.edges.some(edge => edge.from === '--action' && edge.to === pay && edge.type === 'uses'))
  assert.ok(event.registry.some(item => item.kind === 'component' && item.name === 'Pay'))

  const full = await launch(t)
  for (const file of ['package.json','packages']) cpSync(join(root,file),join(full.root,file),{recursive:true})
  rmSync(join(full.root,'theme.css'))
  rmSync(join(root,'theme.css'))
  const [alone,withNode] = [await indexed(request),await indexed(full.request)]
  assert.deepEqual(alone.registry,withNode.registry)
  assert.deepEqual(alone.snapshot,withNode.snapshot)
  const missing = alone.snapshot.incomplete.filter(item => item.reason === 'missing token definition')
  assert.equal(missing.length,1)

  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  await page.goto(url.href)
  const button = name => page.getByRole('button',{name,exact:true})
  const toolbar = page.getByRole('region',{name:'Local workspace'})
  await toolbar.getByText(/nodes indexed/).waitFor()
  for (const view of ['Overview','Studio','Components','Graph','Preview','Audit','Changes']) {
    await page.locator('.destinations').getByText(view).click()
    for (const text of [basename(root),'feature/brand',revision.slice(0,7)])
      assert.ok(await toolbar.getByText(text).first().isVisible(),view+' hides '+text)
  }
  write('packages/theme/theme.css',readFileSync(join(root,'packages/theme/theme.css')))
  await button('Edit source').click()
  await page.getByLabel('--brand in packages/theme/theme.css').fill('red')
  await button('Preview changes').click()
  await page.getByText('Editing source files needs Node.js 24 or newer. Install it, then try again.').waitFor()
  assert.throws(() => readFileSync(sentinel),{code:'ENOENT'})
})

test('a portable document opens separately and leaves the project unchanged', {timeout:30000}, async t => {
  const studio = await launch(t)
  const {url,root} = studio
  const {sentinel} = twoPackages(studio)
  t.after(() => rmSync(sentinel,{force:true}))
  const files = ['theme.css','package.json','packages/theme/theme.css','packages/shop/shop.css','packages/shop/Pay.tsx']
  const read = () => files.map(file => readFileSync(join(root,file),'utf8'))
  const before = read()
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  await page.goto(url.href)
  const button = name => page.getByRole('button',{name,exact:true})
  const toolbar = page.getByRole('region',{name:'Local workspace'})
  await toolbar.getByText(/nodes indexed/).waitFor()
  const indexedText = await toolbar.innerText()
  const project = page.getByRole('button',{name:/^Open project/})
  const name = await project.innerText()
  const hex = page.getByLabel('HEX',{exact:true})
  await button('primary.500').click()
  await hex.fill('#123456')
  await hex.press('Enter')

  await project.click()
  await button('Create design system').click()
  await page.getByLabel('Project name').fill('Portable')
  await button('Create design system').click()
  await button('Import').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type=file]').setInputFiles({name:'portable.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({format:'alloy/1',theme:{name:'Portable',fontFamily:'Inter',
      primitives:{primary:{500:'#abcdef'}},semantics:[],typography:{},breakpoints:{}}}))})
  await dialog.getByRole('button',{name:'Replace',exact:true}).click()
  await dialog.getByRole('button',{name:'Apply import',exact:true}).click()
  await button('primary.500').click()
  assert.equal((await hex.inputValue()).toLowerCase(),'#abcdef')
  assert.equal(await toolbar.innerText(),indexedText)

  await project.click()
  await page.getByRole('dialog').getByRole('button',{name,exact:true}).click()
  await button('primary.500').click()
  assert.equal((await hex.inputValue()).toLowerCase(),'#123456')
  assert.deepEqual(read(),before)
})

test('source edits stop when another branch is checked out', {timeout:20000}, async t => {
  const studio = await launch(t)
  const {git,sentinel} = twoPackages(studio)
  rmSync(join(studio.root,'packages/shop/Pay.tsx'))
  t.after(() => rmSync(sentinel,{force:true}))
  const {edits,post} = await patchClient(studio,name => name === '--brand' ? 'red' : undefined)
  const batch = edits.filter(edit => edit.after)
  const review = await post({type:'preview',edits:batch},200)
  git('symbolic-ref','HEAD','refs/heads/other')
  assert.match((await post({type:'apply',id:review.id},409)).error,/branch changed/)
  git('symbolic-ref','HEAD','refs/heads/feature/brand')
  await post({type:'apply',id:review.id},200)
})

test('an interrupted apply rolls back an edit it could not verify', {timeout:20000}, async t => {
  const studio = await launch(t,{detached:true})
  const css = ':root { --ink: blue; --label: var(--ink) }'
  studio.write('theme.css',css)
  const read = () => readFileSync(join(studio.root,'theme.css'),'utf8')
  const {edits,post} = await patchClient(studio,name => name === '--ink' ? 'var(--missing)' : undefined)
  const review = await post({type:'preview',edits:edits.filter(edit => edit.after)},200)
  const applied = post({type:'apply',id:review.id},200).catch(() => {})
  while (!read().includes('--missing')) await delay(1)
  process.kill(-studio.child.pid,'SIGINT')
  await applied
  while (read() !== css) await delay(20)
})

test('unusual text and later commits do not break source edits', {timeout:20000}, async t => {
  const studio = await launch(t)
  const {git,sentinel} = twoPackages(studio)
  t.after(() => rmSync(sentinel,{force:true}))
  studio.write('packages/shop/Pay.tsx',`import { cva } from 'class-variance-authority'
export const pay = cva('pay',{variants:{tone:{"\\ud83d":'pay'}}})
export function Pay() { return <button className={pay()}>Pay</button> }
`)
  studio.write('theme.css',':root { --quote: "a\u2028b"; --ink: blue }')
  await indexed(studio.request)
  const event = await (await studio.request()).json()
  assert.equal(event.status,'ready',event.error)
  const {name,context,source,range} = event.registry.find(item => item.name === '--ink')
  const edit = {name,context,file:source.file,revision:range.revision,before:range.value,after:'red'}
  const post = async body => {
    const response = await fetch(studio.url.origin+'/patch',{method:'POST',signal:AbortSignal.timeout(8000),
      headers:{authorization:'Bearer '+studio.token},body:JSON.stringify(body)})
    const result = await response.json()
    assert.equal(response.status,200,result.error)
    return result
  }
  const {id} = await post({type:'rebase',edits:[edit]})
  git('commit','--allow-empty','-qm','second')
  await post({type:'apply',id})
  const {revision} = await (await studio.request()).json()
  assert.notEqual(revision,event.revision)
  assert.equal(revision,readFileSync(join(studio.root,'.git/refs/heads/feature/brand'),'utf8').trim())
})

test('a crashed scan leaves a usable workspace', {timeout:20000}, async t => {
  const {env,pause,resume} = pausedScan(t)
  const {request,child} = await launch(t,{env})
  pause()
  await request({type:'index'})
  await until(request,'linking')
  const scan = execFileSync('pgrep',['-P',String(child.pid)],{encoding:'utf8'}).trim()
  assert.match(scan,/^\d+$/)
  process.kill(Number(scan),'SIGKILL')
  const failed = await until(request,'error')
  assert.equal(failed.snapshot,undefined)
  resume()
  const ready = await indexed(request)
  assert.equal(ready.status,'ready',ready.error)
  assert.ok(ready.snapshot.nodes.includes('--ink'))
})

test('an old Node.js does not affect indexing', {timeout:20000}, async t => {
  const env = withoutNode(t)
  writeFileSync(join(env.PATH,'node'),'#!/bin/sh\necho v18.0.0\n',{mode:0o755})
  const {request} = await launch(t,{env})
  const event = await indexed(request)
  assert.equal(event.status,'ready',event.error)
  assert.deepEqual(event.registry.map(item => item.name),['--ink'])
})

// Run the real analyzer, but keep its graph back while a file named `hold`
// exists. Studio then waits in the linking stage for as long as a test needs.
/** Hold every scan after its registry, before its graph. Debug builds only. */
function pausedScan(t) {
  const directory = mkdtempSync(resolve('target/hold-'))
  t.after(() => rmSync(directory,{recursive:true,force:true}))
  const hold = join(directory,'hold')
  return {
    env:{...process.env,ALLOY_TEST_HOLD:hold},
    pause:() => writeFileSync(hold,''),
    resume:() => rmSync(hold,{force:true}),
  }
}

async function until(request, ...statuses) {
  for (;;) {
    const event = await (await request()).json()
    if (statuses.includes(event.status)) return event
    await delay(20)
  }
}

const firstRevision = ':root { --ink: blue; --label: var(--ink) }\nbutton { color: var(--label) }\n'
const secondRevision = ':root { --brand: blue; --title: var(--brand) }\nbutton { color: var(--title) }\n'

test('an interrupted refresh keeps the last index and a retry matches the CLI', {timeout:30000}, async t => {
  const {env,pause,resume} = pausedScan(t)
  const {url,root,request,write} = await launch(t,{env})
  write('theme.css',firstRevision)
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  await page.goto(url.href)
  const button = name => page.getByRole('button',{name,exact:true})
  const toolbar = page.getByRole('region',{name:'Local workspace'})
  await toolbar.getByText(/nodes indexed/).waitFor()
  const first = await (await request()).json()

  // The new registry is visible while linking, but only as a stale, partial result.
  write('theme.css',secondRevision)
  pause()
  await button('Reindex').click()
  await toolbar.getByText('Linking dependencies… · Partial results · Previous index is stale').waitFor()
  const partial = await (await request()).json()
  assert.equal(partial.stale,true)
  assert.ok(partial.registry.some(item => item.name === '--brand'))

  await button('Cancel indexing').click()
  await toolbar.getByText('Indexing cancelled · Previous index is stale').waitFor()
  const check = async event => {
    assert.equal(event.stale,true)
    assert.deepEqual(event.registry,first.registry)
    assert.deepEqual(event.snapshot,first.snapshot)
  }
  const cancelled = await (await request()).json()
  assert.equal(cancelled.status,'cancelled')
  await check(cancelled)

  // A released scan must not reach a client that connects after the cancellation.
  resume()
  await page.goto('about:blank')
  await page.goto(url.href)
  await toolbar.getByText('Indexing cancelled · Previous index is stale').waitFor()
  await delay(500)
  assert.deepEqual(await (await request()).json(),cancelled)

  // Closing the page does not stop a refresh. Its result is there on return.
  pause()
  await button('Reindex').click()
  await until(request,'linking')
  await page.goto('about:blank')
  resume()
  const ready = await until(request,'ready')
  assert.equal(ready.stale,false)
  await page.goto(url.href)
  await toolbar.getByText(/nodes indexed$/).waitFor()

  const query = execFileSync(cli,['analyze',root,'--forward','--brand'],{encoding:'utf8',env})
  const {consumers} = JSON.parse(query)
  assert.ok(consumers.includes('--title'))
  await button('Graph').click()
  await page.getByLabel('Start node').selectOption('--brand')
  await page.locator('.impactNode[title="--title"]').first().waitFor()
  const shown = await page.locator('.impactNode').evaluateAll(nodes => nodes.map(node => node.title))
  assert.deepEqual([...new Set(shown)].filter(node => node !== '--brand').sort(),[...consumers].sort())

  // A failure during linking also restores the last index.
  pause()
  write('theme.css',firstRevision)
  await request({type:'index'})
  await until(request,'linking')
  write('package.json','{')
  resume()
  const failed = await until(request,'error')
  assert.equal(failed.stale,true)
  assert.deepEqual(failed.registry,ready.registry)
  assert.deepEqual(failed.snapshot,ready.snapshot)
})

test('files saved during a scan never produce a mixed index', {timeout:30000}, async t => {
  const {env,pause,resume} = pausedScan(t)
  const {request,write} = await launch(t,{env})
  write('theme.css',firstRevision)
  pause()
  await request({type:'index'})
  await until(request,'linking')
  write('theme.css',secondRevision)
  resume()
  const event = await until(request,'ready','error')
  assert.equal(event.status,'ready',event.error)
  assert.deepEqual(event.registry.map(item => item.name),['--brand','--title'])
  assert.ok(event.snapshot.nodes.includes('--brand'))
  assert.ok(!event.snapshot.nodes.includes('--ink'))

  // Every scan sees another save, so none of them can become current.
  const other = await launch(t,{env})
  const saves = setInterval(() => appendFileSync(join(other.root,'theme.css'),'/* */'),5)
  t.after(() => clearInterval(saves))
  const result = await indexed(other.request)
  clearInterval(saves)
  assert.equal(result.status,'error')
  assert.equal(result.error,'Files kept changing during indexing. Retry when edits settle.')
  assert.equal(result.snapshot,undefined)
})

test('a failed second write restores both files and leaves document history alone', {timeout:30000}, async t => {
  // Let the second file fill the disk after half of its bytes. Only the edit
  // helper calls writeSync on a file, and rollback has to work afterwards.
  const dir = mkdtempSync(resolve('target/fault-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const armed = join(dir,'armed')
  const preload = join(dir,'fault.mjs')
  writeFileSync(armed,'')
  writeFileSync(preload,`import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
const write = fs.writeSync
let calls = 0
fs.writeSync = (fd,data,offset,length,position) => {
  if (!fs.existsSync(${JSON.stringify(armed)})) return write(fd,data,offset,length,position)
  calls++
  if (calls === 2) return write(fd,data,offset,length >> 1,position)
  if (calls === 3) {
    fs.unlinkSync(${JSON.stringify(armed)})
    throw Object.assign(Error('ENOSPC: no space left on device'),{code:'ENOSPC'})
  }
  return write(fd,data,offset,length,position)
}
syncBuiltinESMExports()
`)
  const env = {...process.env,NODE_OPTIONS:'--import='+pathToFileURL(preload).href}
  const {url,root,request,write} = await launch(t,{project:'examples/shop',env})
  const brand = '\ufeff/* café */\r\n:root {\t--gap :  /* keep */ 4px ;  }\r\n\r\n'
  write('app/brand.css',brand)
  const read = file => readFileSync(join(root,file))
  const files = ['app/brand.css','app/theme.css']
  const before = files.map(read)
  const unchanged = () => assert.deepEqual(files.map(read),before)

  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  const click = name => page.getByRole('button',{name,exact:true}).click()
  const hex = page.getByLabel('HEX',{exact:true})
  await click('primary.500')
  await hex.fill('#123456')
  await hex.press('Enter')

  await click('Edit source')
  await page.getByLabel('--gap in app/brand.css').fill('12px')
  await page.getByLabel('--color-primary-500 in app/theme.css').fill('#b91c1c')
  await click('Preview changes')
  await click('Apply reviewed changes')
  await page.getByText(/ENOSPC/).waitFor()
  assert.throws(() => readFileSync(armed),{code:'ENOENT'})
  unchanged()

  // Changing only the second file refuses the whole batch.
  await click('Preview changes')
  await page.getByText('+ #b91c1c',{exact:true}).waitFor()
  const external = Buffer.concat([before[1],Buffer.from('/* external */\n')])
  write('app/theme.css',external)
  await click('Apply reviewed changes')
  await page.getByText(/Source changed/).waitFor()
  assert.deepEqual(files.map(read),[before[0],external])

  await click('Rebase draft')
  await click('Apply reviewed changes')
  await page.getByText('Changes verified').waitFor()
  assert.equal(read(files[0]).toString(),brand.replace('4px','12px'))
  assert.equal(read(files[1]).toString(),external.toString().replace('#2563eb','#b91c1c'))

  // Both routes that use the token resolve the new color. The other one does not.
  const routes = {'/':'app/page.tsx','/checkout':'app/checkout/page.tsx','/about':'app/about/page.tsx'}
  const sample = await studioPage(t)
  const colors = async () => {
    const elements = Object.values(routes).map(file => {
      const [,property,value] = read(file).toString().match(/\{\{ (\w+): "(.*?)" \}\}/)
      return `<p style="${property}:${value}">x</p>`
    })
    await sample.setContent(`<style>${read(files[1])}</style>`+elements.join(''))
    const found = await sample.locator('p').evaluateAll(all => all.map(el =>
      el.style.background ? getComputedStyle(el).backgroundColor : getComputedStyle(el).color))
    return Object.fromEntries(Object.keys(routes).map((route,i) => [route,found[i]]))
  }
  const inspect = async (token,color) => {
    const event = await (await request()).json()
    assert.equal(event.status,'ready')
    assert.equal(event.registry.find(item => item.name === '--color-primary-500').range.value,token)
    const query = execFileSync(cli,['analyze',root,'--forward','--color-primary-500'],{encoding:'utf8'})
    const {consumers} = JSON.parse(query)
    assert.deepEqual(consumers.filter(node => node.startsWith('route:')).sort(),['route:/','route:/checkout'])
    assert.deepEqual(await colors(),{'/':color,'/checkout':color,'/about':'rgb(51, 65, 85)'})
  }
  await inspect('#b91c1c','rgb(185, 28, 28)')
  await click('Undo source changes')
  await page.getByText('Undo verified').waitFor()
  assert.deepEqual(files.map(read),[before[0],external])
  await inspect('#2563eb','rgb(37, 99, 235)')

  // Source undo left the theme draft alone, and theme undo leaves the source alone.
  await page.getByRole('dialog',{name:'Edit CSS source'}).getByRole('button',{name:'Close'}).click()
  assert.equal((await hex.inputValue()).toLowerCase(),'#123456')
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => document.querySelector('[aria-label="HEX"]')?.value.toLowerCase() !== '#123456')
  assert.deepEqual(files.map(read),[before[0],external])
})

test('a source selection survives indexing, layouts and a revision conflict', {timeout:30000}, async t => {
  const {env,pause,resume} = pausedScan(t)
  const {url,root,request,write} = await launch(t,{env})
  const css = ':root { --ink: blue; --label: var(--ink) }\n'
  write('theme.css',css)
  pause()
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  // Record the editor link instead of handing it to the operating system.
  await page.addInitScript(() => addEventListener('click',e => {
    const link = e.target.closest?.('a[href^="vscode:"]')
    if (link) { e.preventDefault(); window.editorLink = link.href }
  }))
  await page.goto(url.href)
  await until(request,'linking')
  const toolbar = page.getByRole('region',{name:'Local workspace'}).first()
  const search = page.getByRole('combobox',{name:/Search commands/})
  const focused = locator => locator.evaluate(el => el === document.activeElement)
  // Colemak has K where QWERTY has N, so only the reported key identifies it.
  const press = (key,code,shiftKey = false) => page.evaluate(init =>
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',init)),
  {key,code,ctrlKey:true,shiftKey,bubbles:true,cancelable:true})
  const opener = page.getByRole('button',{name:'Graph',exact:true})
  await opener.focus()
  await press('e','KeyK')
  assert.equal(await search.count(),0)
  // Without any new frame, the search field must already have focus.
  await page.evaluate(() => {
    window.frames_ = window.requestAnimationFrame
    window.requestAnimationFrame = () => 0
  })
  await press('k','KeyN')
  await search.waitFor()
  assert.ok(await focused(search))
  await page.evaluate(() => { window.requestAnimationFrame = window.frames_ })
  await page.keyboard.press('Escape')
  await search.waitFor({state:'detached'})
  // The palette returns focus one frame after it closes.
  const returned = () => page.waitForFunction(() => document.activeElement?.textContent.includes('Graph'))
  await returned()

  // Open a partial result, and check that its position names the declaration.
  await press('k','KeyN')
  await search.fill('--label')
  await page.evaluate(() => {
    window.held = []
    window.requestAnimationFrame = frame => window.held.push(frame)
  })
  await search.press('Enter')
  const selected = page.getByRole('region',{name:'Selected source'})
  // The first index has no graph yet, but the selected source is already usable.
  const {registry} = await (await request()).json()
  const label = registry.find(item => item.name === '--label')
  const bytes = readFileSync(join(root,'theme.css'))
  assert.equal(bytes.toString('utf8',label.range.start,label.range.end).trim(),'var(--ink)')
  assert.equal(css.slice(label.source.column-1).startsWith('--label'),true)
  await selected.getByText('theme.css:1:22',{exact:true}).waitFor()
  const link = selected.getByRole('link',{name:'Open in VS Code'})
  // Focus that moves on before the next frame must stay there.
  await search.waitFor({state:'detached'})
  await link.focus()
  await page.evaluate(() => {
    window.requestAnimationFrame = window.frames_
    for (const frame of window.held) frame(performance.now())
  })
  assert.ok(await focused(link))
  await page.keyboard.press('Enter')
  await selected.getByText(/If nothing opened, install VS Code/).waitFor()
  assert.equal(await page.evaluate(() => window.editorLink),'vscode://file'+encodeURI(root)+'/theme.css:1:22')
  assert.ok(await focused(link))

  // Cancel and retry from the keyboard without moving focus.
  const scan = toolbar.getByRole('button',{name:/^(Cancel indexing|Reindex)$/})
  await scan.focus()
  await page.keyboard.press('Enter')
  await toolbar.getByText(/Indexing cancelled/).waitFor()
  assert.ok(await focused(scan))
  resume()
  await page.keyboard.press('Enter')
  await toolbar.getByText(/nodes indexed/).waitFor()
  assert.ok(await focused(scan))

  // New rows arriving above it must not change the highlighted result.
  await page.keyboard.press('Control+k')
  await search.fill('theme.css')
  const active = page.locator('[role=option][aria-selected=true]')
  while (!(await active.innerText()).startsWith('--label')) await search.press('ArrowDown')
  write('theme.css',':root { --before: red; --ink: blue; --label: var(--ink) }\n')
  await request({type:'index'})
  await page.locator('.results').getByRole('option',{name:/--before/}).waitFor()
  assert.match(await active.innerText(),/^--label/)
  assert.ok(await focused(search))

  // Remap the shortcut. The old one stops working.
  await page.locator('.shortcut select').selectOption('Shift+J')
  await page.keyboard.press('Escape')
  await search.waitFor({state:'detached'})
  await page.keyboard.press('Control+k')
  assert.equal(await search.count(),0)
  await press('J','KeyY',true)
  await search.fill('--label')
  await search.press('Enter')

  // Another editor moves the declaration after the review.
  await until(request,'ready')
  const button = name => page.getByRole('button',{name,exact:true})
  await button('Edit source').click()
  await page.getByLabel('--label in theme.css').fill('green')
  await button('Preview changes').click()
  await button('Apply reviewed changes').waitFor()
  const external = '/* moved */\n:root { --before: red; --ink: blue;\n  --label: var(--ink) }\n'
  write('theme.css',external)
  await button('Apply reviewed changes').click()
  const editor = page.getByRole('dialog',{name:'Edit CSS source'})
  await editor.getByText(/changed/i).first().waitFor()
  assert.equal(readFileSync(join(root,'theme.css'),'utf8'),external)
  await button('Rebase draft').click()
  await button('Apply reviewed changes').click()
  await editor.getByText('Changes verified').waitFor()
  await editor.getByRole('button',{name:'Close'}).click()
  assert.equal(readFileSync(join(root,'theme.css'),'utf8'),external.replace('var(--ink)','green'))
  await selected.getByText('theme.css:3:3',{exact:true}).waitFor()
})

test('repeated values become a token only for the selected uses', {timeout:45000}, async t => {
  const {url,root,write} = await launch(t)
  rmSync(join(root,'theme.css'))
  const base = '@import "./card.css";\n/* é */ .nav { background: #0a7; padding: 8px }\n'
  const card = '.card { background: rgb(0 170 119); padding: 8px }\n.promo { background: #00aa77 }\n.danger { background: #0a7 }\n.soft { background: #0a8 }\n'
  write('base.css',base)
  write('card.css',card)
  write('Save.tsx','export const Save = ({tone,label}) => <button><b>{label}</b></button>')
  write('Delete.tsx','export const Delete = ({tone,label}) => <button><b>{label}</b></button>')
  write('Page.tsx',`import {Save} from './Save'; import {Delete} from './Delete'
export const Page = () => <main style={{background:'#0a7'}}><Save tone="a" label="Save"/><Delete tone="b" label="Delete"/></main>`)
  const git = (...args) => execFileSync('git',['-C',root,'-c','user.name=t','-c','user.email=t@localhost',...args],{encoding:'utf8'})
  git('init','-q')
  git('add','-A')
  git('commit','-qm','start')
  const read = file => readFileSync(join(root,file),'utf8')
  const page = await studioPage(t)
  page.setDefaultTimeout(8000)
  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  const dialog = page.getByRole('dialog',{name:'Review token candidates'})
  const click = name => dialog.getByRole('button',{name,exact:true}).click()
  const open = async () => {
    await page.getByRole('button',{name:'Find candidates'}).click()
    await dialog.getByRole('region',{name:/^surface · /}).first().waitFor()
  }
  await open()
  const titles = await dialog.getByRole('heading',{level:3}).allInnerTexts()
  // Most used first. The same color stays separate for a danger surface.
  assert.match(titles[0],/^surface · /)
  assert.ok(titles.includes('surface.danger · #0a7'),titles.join())
  const surface = dialog.getByRole('region',{name:titles[0],exact:true})
  assert.match(await surface.innerText(),/4 uses in 4 contexts/)
  assert.match(await surface.innerText(),/Similar: surface\.danger · #0a7 \(ΔEOK 0\.000\), surface · #0a8/)
  assert.equal(await surface.getByRole('link',{name:'base.css:2'}).getAttribute('href'),
    'vscode://file'+encodeURI(root)+'/base.css:2:28')
  // The inline style is evidence, but only stylesheets can be edited.
  assert.equal(await surface.getByRole('link',{name:/^Page\.tsx:/}).count(),1)
  assert.equal(await surface.getByRole('checkbox').count(),3)
  const similar = dialog.getByRole('region',{name:'Similar components'})
  assert.match(await similar.innerText(),/(Save \/ Delete|Delete \/ Save) · 2 uses/)
  assert.equal(await similar.getByRole('checkbox').count(),0)

  const select = async () => {
    await surface.getByRole('checkbox',{name:/^\.nav /}).check()
    await surface.getByRole('checkbox',{name:/^\.card /}).check()
    await surface.getByLabel(/^Token name/).fill('--brand')
    await click('Preview changes')
    await dialog.getByRole('region',{name:'Change --brand in base.css'}).waitFor()
  }
  await select()
  await click('Cancel')
  assert.equal(git('status','--porcelain'),'')
  await open()
  assert.equal(await surface.getByRole('checkbox',{checked:true}).count(),0)

  // A file that changed after the preview is never overwritten.
  await select()
  write('card.css',card+'.new {}\n')
  await click('Apply reviewed changes')
  await dialog.getByText(/Source changed/).waitFor()
  assert.equal(read('card.css'),card+'.new {}\n')
  assert.equal(read('base.css'),base)
  write('card.css',card)
  await click('Cancel')

  await open()
  await select()
  await click('Apply reviewed changes')
  await dialog.getByText(/Changes verified/).waitFor()
  const literal = read('base.css').match(/--brand: (.*);/)[1]
  assert.ok(['#0a7','rgb(0 170 119)'].includes(literal))
  assert.equal(read('base.css'),base.replace('#0a7','var(--brand)')+`\n:root {\n  --brand: ${literal};\n}\n`)
  assert.equal(read('card.css'),card.replace('rgb(0 170 119)','var(--brand)'))
  await click('Cancel')
  await page.getByRole('button',{name:'Edit source'}).click()
  await page.getByRole('button',{name:'Undo source changes'}).click()
  await page.getByText('Undo verified').waitFor()
  assert.equal(git('status','--porcelain'),'')
})

test('candidate requests cannot add names, files or uses that were not offered', {timeout:15000}, async t => {
  const local = await launch(t)
  local.write('a.css','.a { color: #123 }\n.b { color: #123 }\n.a, .b { gap: 8px !important }\n.c { gap: 8px !important }\nh1, h2 { font-size: 2rem; line-height: 1 }\nh3 { font-size: 2rem; line-height: 1 }\n')
  local.write('b.module.css','.c { color: #123 }\n')
  const {post} = await patchClient(local,() => 'red')
  const {id,candidates,files} = await post({type:'candidates'},200)
  assert.deepEqual(files,['a.css'])
  assert.equal(candidates[0].uses.length,3)
  const important = candidates.findIndex(({kind}) => kind === 'spacing')
  assert.deepEqual(candidates[important].uses.map(use => use.editable),[false,false])
  const type = candidates.findIndex(({kind}) => kind === 'typography')
  assert.equal(candidates[type].value,'font-size: 2rem; line-height: 1')
  assert.deepEqual(candidates[type].uses.map(use => [use.line,use.editable]),[[5,false],[6,false]])
  const pick = {candidate:0,name:'--text',uses:[0,1]}
  const extract = (change,status,request) =>
    post({type:'extract',id,file:'a.css',picks:[{...pick,...change}],...request},status)
  for (const change of [{name:'--ink'},{name:'--x: red; --y'},{name:'x'},{uses:[]},{uses:[0,0]},{uses:[9]},{candidate:7},{candidate:important},{candidate:type}])
    await extract(change,409)
  await extract({},409,{file:'../a.css'})
  await extract({},409,{file:'b.module.css'})
  await extract({},409,{id:'other'})
  await extract({},409,{picks:[pick,pick]})
  assert.equal((await extract({},200)).edits.length,3)
  assert.deepEqual(readdirSync(local.root).sort(),['a.css','b.module.css','theme.css'])
})
