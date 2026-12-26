import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { copyFile, mkdir, readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { firefox } from '@playwright/test'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'alloy-visual-'))
  const font = await readFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')
  let color = 'red'
  let requests = 0
  const server = createServer((req,res) => {
    if (req.url.startsWith('/story/')) {
      requests++
      const dynamic = req.url.endsWith('Dynamic')
      const token = /(Other|Icon|about)$/.test(req.url) ? '--other' : '--accent'
      return res.writeHead(200,{'Content-Type':'text/html'}).end(`<style>
        :root {--brand:${color};--accent:var(--brand);--other:black}
        #tile {background:${dynamic ? "none" : "var("+token+")"};height:20px}
        ${req.url.endsWith('Override') ? '#tile {color:var(--accent); color:black}' : ''}
      </style><div id=tile></div>
        ${dynamic ? '<script>document.getElementById("tile").style.background = "var(--" + "accent)"</script>' : ''}`)
    }
    if (req.url === '/edge') return res.writeHead(200,{'Content-Type':'text/html'}).end(`<style>
      div {position:absolute;left:50px;top:20px;width:40px;height:20px;box-shadow:0 0 0 1px rgb(${++requests*40},0,0)}
    </style><div id=edge></div>`)
    if (req.url.startsWith('/card')) return res.writeHead(200,{'Content-Type':'text/html'}).end(`<style>
      :root {--accent:${color}} div {position:absolute;top:20px;width:20px;height:20px}
      #move {left:${color === 'blue' ? 60 : 10}px;background:black}
      #paint {left:120px;background:var(--accent)}
      #clock {left:200px;width:120px;text-indent:8px}
    </style><div id=move></div><div id=paint></div>
    ${req.url.endsWith('clock') ? '<div id=clock></div><script>clock.textContent = performance.now().toFixed(1)</script>' : ''}`)
    if (req.url === '/data') return res.end(JSON.stringify(++requests))
    if (req.url === '/font') {
      if (color === 'broken') return res.writeHead(404).end()
      res.setHeader('Content-Type','font/woff2')
      return setTimeout(() => res.end(font), 180)
    }
    res.setHeader('Content-Type','text/html')
    res.end(`<style>
      @font-face {font-family:Fixture; src:url(/font)}
      @keyframes slide { to {transform:translateX(100px)} }
      body {font:24px Fixture}
      main {background:${color};animation:slide 1s infinite}
      aside {width:160px}
    </style>
    <main>Loading</main><aside>${++requests}</aside>
    <script>
      if (location.search) fetch('/data').then(r => r.json()).then(value => {
        document.querySelector('aside').textContent = value
      })
      const main = document.querySelector('main')
      document.fonts.load('24px Fixture').then(() => {
        main.textContent = Date.now() + ' ' + Math.random()
      })
    </script>`)
  })
  t.after(async () => {
    server.close()
    await rm(dir,{recursive:true,force:true})
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const config = {url:'http://127.0.0.1:'+server.address().port+'/', masks:['aside'],
    viewport:{width:480,height:240}, theme:'dark', environment:'linux-ci'}
  async function run(mode,expected,options={},env={}) {
    const file = join(dir,'fixture.json')
    await writeFile(file, JSON.stringify({...config,...options}))
    const child = spawn(process.execPath,['crates/alloy-cli/src/visual.ts',mode,file,dir],{env:{...process.env,...env}})
    let output = '', errors = ''
    child.stdout.on('data', chunk => output += chunk)
    child.stderr.on('data', chunk => errors += chunk)
    const code = await new Promise(resolve => child.on('close',resolve))
    assert.equal(code,['recorded','passed','skipped'].includes(expected) ? 0 : 1,errors+output)
    const result = JSON.parse(output)
    assert.equal(result.status,expected,output)
    return result
  }
  return {dir,run,url:config.url, breakFont: () => color = 'broken', change: (value = 'blue') => color = value, requests: () => requests}
}

test('repeat a masked clock with delayed font and detect a stable change', async t => {
  const {run,change} = await fixture(t)
  const {baseline} = await run('record','recorded')
  const metadata = JSON.parse(await readFile(baseline+'.json','utf8'))
  const samples = JSON.parse(await readFile(baseline+'.elements.json','utf8'))
  assert.equal(Object.values(samples)[0].box[0],8)
  assert.equal(metadata.theme,'dark')
  assert.equal(metadata.environment,'linux-ci')
  assert.match(metadata.browser,/chromium .+\d/)
  assert.deepEqual(metadata.masks,['aside'])
  const png = await readFile(baseline+'.png')
  assert.equal(png.readUInt32BE(16),480)
  assert.equal(png.readUInt32BE(20),240)
  await run('check','passed')
  change()
  await run('check','changed')
  assert.deepEqual(await readFile(baseline+'.png'),png)
})

test('unmasked changing data prevents recording and names the region that moved', async t => {
  const {run} = await fixture(t)
  const {baseline,reason,elements,report} = await run('record','unstable',{masks:[]})
  await assert.rejects(readFile(baseline+'.png'),{code:'ENOENT'})
  assert.equal(reason,'two visits disagree')
  assert.deepEqual(elements,['Pixels in html > body:nth-child(2) > aside:nth-child(2)'])
  const review = JSON.parse(await readFile(report,'utf8'))
  assert.equal(review.unstable,true)
  const [x,y,width,height] = review.findings[0].before
  assert.ok(x >= 8 && y > 30 && x+width <= 168 && height < 40,JSON.stringify(review.findings))
})

test('paint one pixel outside a box still names its element', async t => {
  const {run,url} = await fixture(t)
  const {elements,report} = await run('record','unstable',{url:url+'edge',masks:[]})
  assert.deepEqual(elements,['Pixels in #edge'])
  assert.deepEqual(JSON.parse(await readFile(report,'utf8')).findings[0].before,[49,19,42,22])
})

test('a report lists the masked clock and the bounds of an unmasked move', async t => {
  const {run,change,url} = await fixture(t)
  const options = {url:url+'card?clock',masks:['#clock']}
  await run('record','recorded',options)
  await run('check','passed',options)
  change()
  const {report} = await run('check','changed',options)
  const review = JSON.parse(await readFile(report,'utf8'))
  assert.deepEqual(review.masked,[{selector:'#clock',boxes:[[200,20,120,20]]}])
  assert.deepEqual(review.findings.map(f => f.element),['#move','#paint'])
  assert.deepEqual([review.findings[0].before,review.findings[0].after],[[10,20,20,20],[60,20,20,20]])
})

test('environment, theme and viewport changes need separate baselines and both artifacts', async t => {
  const {run} = await fixture(t)
  const {baseline} = await run('record','recorded')
  for (const options of [{environment:'mac'}, {theme:'light'}, {viewport:{width:320,height:480}}]) {
    const result = await run('check','missing',options)
    assert.notEqual(result.baseline,baseline)
  }
  await rm(baseline+'.json')
  await run('check','missing')
})

test('explicit exclusion skips navigation and reports why', async t => {
  const {run,requests} = await fixture(t)
  const {reason} = await run('check','excluded',{exclude:'No deterministic source yet'})
  assert.equal(reason,'No deterministic source yet')
  assert.equal(requests(),0)
})

test('a failed font cannot become a passing fallback capture', async t => {
  const {run,breakFont} = await fixture(t)
  breakFont()
  const result = await run('record','missing')
  assert.match(result.reason,/asset/)
})

test('pin same-origin JSON data without saving the payload', async t => {
  const {run,url,requests} = await fixture(t)
  const options = {url:url+'?dynamic',masks:[],data:{'/data':'fixture value'}}
  const {baseline} = await run('record','recorded',options)
  assert.equal(requests(),2)
  assert.doesNotMatch(await readFile(baseline+'.json','utf8'),/fixture value/)
  await run('check','passed',options)
})

test('absent engines give specific setup instructions without visiting the fixture', async t => {
  const {run,dir,requests} = await fixture(t)
  for (const engine of ['firefox','webkit','chromium']) {
    const result = await run('record','missing',{engine},{PLAYWRIGHT_BROWSERS_PATH:join(dir,'empty')})
    assert.equal(result.engine,engine)
    assert.equal(result.setup,'npx playwright install '+engine)
    assert.equal(result.reason,'browser executable')
  }
  assert.equal(requests(),0)
})

test('an engine without its system libraries gives the command that installs them', {skip:process.platform !== 'linux'}, async t => {
  const {run,dir,requests} = await fixture(t)
  // Stand in for the browser with a program linked to a library nobody has.
  const file = join(dir,'browsers',relative(join(firefox.executablePath(),'../../..'),firefox.executablePath()))
  await mkdir(dirname(file),{recursive:true})
  const program = (await readFile('/bin/true')).toString('latin1').replaceAll('libc.so.6','libq.so.6')
  await writeFile(file,Buffer.from(program,'latin1'),{mode:0o755})
  const result = await run('record','missing',{engine:'firefox'},{PLAYWRIGHT_BROWSERS_PATH:join(dir,'browsers')})
  assert.equal(result.reason,'system libraries')
  assert.equal(result.setup,'npx playwright install-deps firefox')
  assert.equal(requests(),0)
})

test('one fixture keeps separate baselines across installed engines', async t => {
  const {run,url,change} = await fixture(t)
  const card = {url:url+'card',masks:[]}
  const {baseline} = await run('record','recorded')
  const explicit = await run('check','passed',{engine:'chromium'})
  assert.equal(explicit.baseline,baseline)
  const seen = new Set([baseline])
  for (const engine of ['firefox','webkit']) {
    const result = await run('check','missing',{engine})
    if (result.reason === 'browser executable') {
      t.diagnostic(result.setup)
      continue
    }
    assert.equal(result.reason,'baseline')
    assert.ok(!seen.has(result.baseline))
    const saved = await run('record','recorded',{engine})
    assert.equal(saved.engine,engine)
    assert.equal(saved.baseline,result.baseline)
    seen.add(saved.baseline)
    const metadata = JSON.parse(await readFile(saved.baseline+'.json','utf8'))
    assert.ok(metadata.browser.startsWith(engine+' '))
    assert.equal((await run('check','passed',{engine})).baseline,saved.baseline)

    // A Chromium reference under this engine's name is refused, not compared.
    const copy = {...card,engine,environment:'copied-'+engine}
    const chrome = await run('record','recorded',{...card,environment:'copied-'+engine})
    const target = await run('check','missing',copy)
    for (const part of ['.png','.json','.elements.json']) await copyFile(chrome.baseline+part,target.baseline+part)
    assert.equal((await run('check','missing',copy)).reason,'invalid baseline')

    // The same edit is reviewed against this engine's own reference.
    await run('record','recorded',{...card,engine})
    change()
    const changed = await run('check','changed',{...card,engine})
    change('red')
    const review = JSON.parse(await readFile(changed.report,'utf8'))
    assert.equal(review.browser,metadata.browser)
    assert.equal(changed.browser,metadata.browser)
    assert.deepEqual(review.unavailable,['cause attribution'])
    const [move,paint] = review.findings
    assert.deepEqual([move.element,move.before,move.after],['#move',[10,20,20,20],[60,20,20,20]])
    assert.deepEqual([paint.tokens,paint.causes],[{'--accent':['red','blue']},undefined])
  }
  assert.ok(seen.size >= 2,'Install Playwright Firefox or WebKit alongside Chromium')
  assert.equal((await run('check','passed')).baseline,baseline)
})

test('report unsupported CSS requirements instead of recording a fallback rendering', async t => {
  const {run} = await fixture(t)
  const requiredCSS = ['display: grid','display: alloy-unknown']
  const result = await run('record','unsupported',{requiredCSS})
  assert.equal(result.engine,'chromium')
  assert.deepEqual(result.unsupported,['display: alloy-unknown'])
  await assert.rejects(readFile(result.baseline+'.png'),{code:'ENOENT'})
  await run('record','recorded',{requiredCSS:['display: grid']})
  await run('check','unsupported',{requiredCSS})
})

test('Changes pairs pixel evidence with separate layout and semantic findings', async t => {
  const {run,change,url} = await fixture(t)
  const options = {url:url+'card',masks:[]}
  await run('record','recorded',options)
  change()
  const {report} = await run('check','changed',options)
  const review = JSON.parse(await readFile(report,'utf8'))
  assert.equal(review.pixels,1200)
  assert.equal(review.findings.length,2)
  const [move,paint] = review.findings
  assert.equal(move.element,'#move')
  assert.deepEqual(move.before,[10,20,20,20])
  assert.deepEqual(move.after,[60,20,20,20])
  assert.equal(move.pixels,800)
  assert.equal(paint.element,'#paint')
  assert.equal(paint.pixels,400)
  assert.deepEqual(paint.tokens,{'--accent':['red','blue']})
  assert.equal(paint.causes[0].confidence,'probable')
  assert.deepEqual(paint.causes[0].path,['--accent'])
  for (const key of ['original','current','heatmap']) assert.match(review[key],/^data:image\/png;base64,/)
})

test('a semantic change can require review without changing pixel color', async t => {
  const {run,change,url} = await fixture(t)
  const options = {url:url+'card',masks:[]}
  await run('record','recorded',options)
  change('#ff0000')
  const {report} = await run('check','changed',options)
  const review = JSON.parse(await readFile(report,'utf8'))
  assert.equal(review.pixels,0)
  assert.equal(review.findings.length,1)
  assert.deepEqual(review.findings[0].tokens,{'--accent':['red','#ff0000']})
})

test('selective checks match a full run with two uncertain stories and an unrelated route', async t => {
  const {dir,run,url,change,requests} = await fixture(t)
  const stories = ['Other','Card','Badge','Dynamic','Icon','about','nested']
  const unrelated = ['Other','about']
  await writeFile(join(dir,'package.json'),'{"name":"fixture"}')
  await writeFile(join(dir,'theme.css'),':root {--brand:blue;--accent:var(--brand);--other:black}')
  await writeFile(join(dir,'index.tsx'), `
    export function Card() {return <div style={{background:'var(--accent)'}}/>}
    export function Badge() {return <div style={{background:'var(--accent)'}}/>}
    export function Other() {return <div style={{background:'var(--other)'}}/>}
    export function Dynamic({style}) {return <div style={style}/>}
    export function Icon() {return <Remote/>}
  `)
  await mkdir(join(dir,'pages'))
  await writeFile(join(dir,'pages/about.tsx'),
    `export default function About() {return <div style={{background:'var(--other)'}}/>}`)
  // The same page below a layout, whose global CSS the graph cannot see.
  await mkdir(join(dir,'app/nested'),{recursive:true})
  await writeFile(join(dir,'app/layout.tsx'),`export default function Layout({children}) {return <main>{children}</main>}`)
  await writeFile(join(dir,'app/nested/page.tsx'),
    `export default function Nested() {return <div style={{background:'var(--other)'}}/>}`)
  const graph = JSON.parse(execFileSync('cargo',['run','--quiet','--locked','--bin','alloy-studio',
    '--','analyze',dir,'--graph'],{encoding:'utf8'}))
  const node = story => graph.nodes.find(id => id.startsWith(story+'@') || id === 'route:/'+story)
  assert.ok(graph.incomplete.some(issue => issue.node === node('Dynamic') && issue.reason === 'dynamic style'),
    JSON.stringify(graph))
  const fixtureFor = story => ({url:url+'story/'+story,masks:[]})
  for (const story of stories) await run('record','recorded',fixtureFor(story))
  change()
  const reasons = {Card:/^--brand → --accent → Card@/,Badge:/^--brand → --accent → Badge@/,
    Dynamic:/^Dynamic@\S+ · dynamic style$/,Icon:/^Icon@\S+ · unresolved component$/,
    nested:/^route:\/nested · Layout@\S+ → Nested@\S+ · uncertain layout$/}
  for (const story of stories) {
    const options = fixtureFor(story)
    const impact = {graph,story:node(story),changed:['--brand']}
    const before = requests()
    const expected = unrelated.includes(story) ? 'skipped' : story === 'Icon' ? 'passed' : 'changed'
    const selected = await run('check',expected,{...options,impact})
    if (unrelated.includes(story)) {
      assert.equal(requests(),before)
      await run('check','passed',options)
      continue
    }
    assert.match(selected.reason,reasons[story])
    const full = await run('check',expected,options)
    if (expected === 'passed') continue
    const findings = async result => JSON.parse(await readFile(result.report,'utf8')).findings
    const actual = await findings(selected)
    assert.deepEqual(actual[0].tokens,{'--accent':['red','blue']})
    assert.deepEqual(actual,await findings(full))
    if (story !== 'Card') continue
    const [{confidence,path,ranges}] = actual[0].causes
    assert.deepEqual([confidence,path,ranges.length],['confirmed',['--accent','--brand'],3])
    assert.equal(JSON.parse(await readFile(selected.report,'utf8')).reason,selected.reason)
  }
})

test('reverting only the shared token confirms the alias and shows authored ranges', async t => {
  const {run,url,change} = await fixture(t)
  const options = {url:url+'story/Card',masks:[]}
  await run('record','recorded',options)
  change()
  const {report} = await run('check','changed',options)
  const [tile] = JSON.parse(await readFile(report,'utf8')).findings
  assert.deepEqual(tile.causes,[{
    confidence:'confirmed',path:['--accent','--brand'],
    ranges:[options.url+':3:16–3:41',options.url+':2:29–2:51',options.url+':2:16–2:29'],
  }])
})

test('an overridden use cannot claim confirmation from another use of the same token', async t => {
  const {run,url,change} = await fixture(t)
  const options = {url:url+'story/Override',masks:[]}
  await run('record','recorded',options)
  change()
  const {report} = await run('check','changed',options)
  const [tile] = JSON.parse(await readFile(report,'utf8')).findings
  assert.deepEqual(tile.causes.filter(c => c.confidence === 'confirmed').map(c => c.ranges[0]),
    [options.url+':3:16–3:41'])
})
