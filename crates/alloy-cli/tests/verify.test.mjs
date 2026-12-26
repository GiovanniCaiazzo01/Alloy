import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { verification } from '../src/verify.mjs'

const original = ':root{--ink:#123} main{color:#123}'
const migrated = ':root{--ink:#123} main{color:var(--ink)}'
const hash = text => createHash('sha256').update(text).digest('hex')
const patch = {operation:'apply',revision:hash(original),css:migrated}

function fixture(t) {
  mkdirSync('target',{recursive:true})
  const root = mkdtempSync('target/verification-')
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const write = (file,text) => writeFileSync(root+'/'+file,text)
  write('theme.css',original)
  function run(policy,...calls) {
    const input = calls.map((args,id) => JSON.stringify({jsonrpc:'2.0',id,
      ...(args === 'list' ? {method:'tools/list'} :
        {method:'tools/call',params:{name:'verify_css',arguments:args}})})).join('\n')+'\n'
    const result = spawnSync('cargo',['run','--quiet','--frozen','--bin','alloy-studio','--','mcp',root],{
      input,encoding:'utf8',timeout:30000,
      env:{...process.env,ALLOY_MCP_VERIFY:JSON.stringify({file:'theme.css',...policy})},
    })
    assert.ifError(result.error)
    assert.equal(result.status,0,result.stderr)
    return result.stdout.trim().split('\n').map(line => JSON.parse(line)).sort((a,b) => a.id-b.id)
      .map(({result,error}) => {
        assert.ok(result,JSON.stringify(error))
        if (result.tools) return result.tools.at(-1)
        assert.deepEqual(result.structuredContent,JSON.parse(result.content[0].text))
        return result.structuredContent
      })
  }
  return {root,write,run,read:() => readFileSync(root+'/theme.css','utf8')}
}

test('read cannot grant itself editing, suggestions or browser execution', t => {
  const {run,read} = fixture(t)
  const [tool,check,apply,suggest,browser,override] = run({mode:'read',write:true,execute:true},
    'list',{operation:'check'},patch,{operation:'suggest'},{operation:'check',browser:true},{...patch,write:true})
  assert.equal(tool.name,'verify_css')
  assert.equal(tool.annotations.readOnlyHint,true)
  assert.equal(check.revision,patch.revision)
  assert.equal(check.findings[0].rule,'hardcoded-value')
  assert.equal(check.findings[0].source.file,'theme.css')
  assert.deepEqual([apply,suggest,browser,override].map(r => r.stop),
    ['write-denied','suggest-denied','execution-denied','invalid-arguments'])
  assert.equal(read(),original)
})

test('suggest previews a migration and assisted approval binds the root, revision and candidate', t => {
  const {root,run,read} = fixture(t)
  const [suggest,denied] = run({mode:'suggest',write:true},{operation:'suggest'},patch)
  assert.equal(suggest.findings[0].replacement,'var(--ink)')
  assert.equal(denied.stop,'write-denied')
  const [preview] = run({mode:'suggest'},{...patch,operation:'suggest'})
  assert.equal(preview.approval,hash(JSON.stringify([realpathSync(root),'theme.css',patch.revision,migrated])))
  const policy = {mode:'assisted',write:true,approval:preview.approval}
  assert.equal(run({...policy,write:false,execute:true},patch)[0].stop,'write-denied')
  assert.equal(run(policy,{...patch,browser:true})[0].stop,'execution-denied')
  assert.equal(run(policy,{...patch,css:migrated+' '})[0].stop,'approval-required')
  assert.equal(read(),original)
  const copy = fixture(t)
  assert.equal(copy.run(policy,patch)[0].stop,'approval-required')
  assert.equal(copy.read(),original)
  const [result] = run(policy,patch)
  assert.equal(result.applied,true)
  assert.equal(result.revision,hash(migrated))
  assert.equal(read(),migrated)
  const [stale,check] = run(policy,patch,{operation:'check'})
  assert.equal(stale.stop,'stale-revision')
  assert.deepEqual(stale.conflict,{file:'theme.css',expected:patch.revision,actual:result.revision})
  assert.equal(check.stop,null)
  assert.deepEqual(check.findings,[])
  assert.equal(check.revision,result.revision)
})

test('every mode keeps its rights and answers with a documented stop reason', t => {
  const {run,read,write} = fixture(t)
  const requests = [patch,{...patch,operation:'suggest'},{operation:'check',browser:true},
    {operation:'apply'},{operation:'apply',css:migrated},{operation:'suggest',revision:patch.revision},{}]
  const incomplete = Array(4).fill('invalid-arguments')
  // Without an HTML fixture, permitted execution stops before Chromium starts.
  for (const [mode,granted,withheld] of [
    ['read',['write-denied','suggest-denied','execution-denied']],
    ['suggest',['write-denied',null,'execution-denied']],
    ['assisted',['approval-required',null,'fixture-required'],['write-denied',null,'execution-denied']],
    ['autonomous',[null,null,'fixture-required'],['write-denied',null,'execution-denied']],
    ['ci',['write-denied','suggest-denied','fixture-required'],['write-denied','suggest-denied','execution-denied']],
  ]) {
    for (const [grants,expected] of [[{},withheld ?? granted],[{write:true,execute:true},granted]]) {
      write('theme.css',original)
      const [tool,...replies] = run({mode,...grants},'list',...requests.slice(1),patch)
      const [apply] = replies.splice(-1)
      assert.deepEqual([apply,...replies].map(r => r.stop),[...expected,...incomplete],mode)
      for (const {stop} of replies) assert.ok(tool.outputSchema.properties.stop.enum.includes(stop))
      assert.equal(read(),apply.applied ? migrated : original)
    }
    // Neither grant implies the other.
    write('theme.css',original)
    const single = grant => run({mode,...grant},{operation:'check',browser:true},patch).map(r => r.stop)
    assert.equal(single({write:true})[0],'execution-denied')
    write('theme.css',original)
    assert.equal(single({execute:true})[1],'write-denied')
  }
})

test('one real project separates passed, failed, unavailable and denied checks', t => {
  const {root,run,read,write} = fixture(t)
  const shop = readFileSync('examples/shop/app/theme.css','utf8')
  write('theme.css',shop)
  // The example's home link and checkout button. A script that ran would remove both.
  write('shop.html',`<!doctype html><html lang="en"><title>Shop</title><main>
<a href="/checkout" style="color:var(--color-action)">Go to checkout</a>
<button style="background:var(--color-primary-500)">Pay now</button></main>
<script>document.body.innerHTML='<img src="x">'</script></html>`)
  const policy = {mode:'ci',execute:true,html:'shop.html'}
  const check = {operation:'check',browser:true}
  const statuses = report => report.results.map(r => [r.check,r.status,r.reason])
  const [report] = run(policy,check)
  assert.deepEqual(statuses(report),[['validation','passed',undefined],['lint','failed',undefined],
    ['accessibility','failed',undefined],['responsive','passed',undefined],['screenshot','unavailable','baseline-required']])
  assert.deepEqual([...new Set(report.findings.map(f => [f.check,f.rule,f.source.file].join()))],
    ['lint,unused-token,theme.css','accessibility,color-contrast,shop.html',
      'accessibility,page-has-heading-one,shop.html'])
  assert.deepEqual(report.sources.map(s => [s.role,s.file,s.revision]),[['stylesheet','theme.css',hash(shop)],
    ['html','shop.html',hash(readFileSync(root+'/shop.html'))]])
  const [denied] = run({...policy,execute:false},check)
  assert.equal(denied.stop,'execution-denied')
  assert.deepEqual(statuses(denied),[['validation','passed',undefined],['lint','failed',undefined],
    ...['accessibility','responsive','screenshot'].map(name => [name,'denied','execution-denied'])])
  const [missing] = run({...policy,html:'missing.html'},check)
  assert.deepEqual(statuses(missing).slice(2),
    ['accessibility','responsive','screenshot'].map(name => [name,'unavailable','fixture-required']))
  assert.equal(read(),shop)
})

test('findings are paged against one revision', t => {
  const {run,write} = fixture(t)
  const css = ':root{--ink:#123}a{color:var(--ink)}'+Array.from({length:45},(_,i) => `.a${i}{color:#abc}`).join('')
  write('theme.css',css)
  const revision = hash(css)
  const pages = run({mode:'read'},{operation:'check'},{operation:'check',revision,offset:20},
    {operation:'check',revision,offset:40,limit:50},{operation:'check',revision:hash('old'),offset:20},
    ...[{offset:-1},{limit:0},{limit:51},{offset:'1'},{revision:'x'}].map(args => ({operation:'check',...args})))
  assert.deepEqual(pages.slice(0,3).map(p => [p.findings.length,p.total,p.nextOffset,p.revision]),
    [[20,45,20,revision],[20,45,40,revision],[5,45,null,revision]])
  const contexts = pages.slice(0,3).flatMap(p => p.findings.map(f => f.context))
  assert.equal(new Set(contexts).size,45)
  assert.equal(pages[3].stop,'stale-revision')
  assert.deepEqual(pages[3].findings,[])
  for (const page of pages.slice(4)) assert.equal(page.stop,'invalid-arguments')
  // Long values stop a page at 64 KiB before its item limit.
  write('theme.css',Array.from({length:6},(_,i) => `.a${i}{margin:1px ${'\\"'.repeat(5000)}}`).join(''))
  const [large] = run({mode:'read'},{operation:'check'})
  assert.ok(large.findings.length < large.total && large.nextOffset === large.findings.length,JSON.stringify(large).slice(0,300))
})

test('a file changed while the browser runs invalidates the evidence', async t => {
  const {root,write} = fixture(t)
  const policy = {mode:'ci',file:'theme.css',execute:true,html:'page.html',baseline:'baseline.css'}
  const {call} = verification({path:realpathSync(root),unchanged:() => true},'target/debug/alloy-studio',policy)
  const launch = chromium.launch.bind(chromium)
  for (const file of ['theme.css','page.html','baseline.css']) {
    write('theme.css',original)
    write('page.html','<!doctype html><html lang="en"><title>Page</title><main>Text</main></html>')
    write('baseline.css',original)
    const before = hash(readFileSync(root+'/'+file))
    const mock = t.mock.method(chromium,'launch',options => {
      write(file,'main{color:red}')
      return launch(options)
    })
    const {structuredContent:report} = await call({operation:'check',browser:true},new AbortController().signal)
    mock.mock.restore()
    assert.equal(report.stop,'stale-revision')
    assert.deepEqual(report.conflict,{file,expected:before,actual:hash('main{color:red}')})
    assert.deepEqual([report.findings,report.checks,report.results,report.sources,report.total],[[],[],[],[],0])
  }
})

test('an edit made during verification is reported and never overwritten', async t => {
  const {root,read,write} = fixture(t)
  const path = realpathSync(root)
  write('alloy',`#!/bin/sh
printf 'main{color:red}' > '${path}/theme.css'
exec '${path}/../debug/alloy-studio' "$@"
`)
  chmodSync(path+'/alloy',0o755)
  const {call} = verification({path,unchanged:() => true},path+'/alloy',
    {mode:'autonomous',file:'theme.css',write:true,execute:true,html:'page.html'})
  write('page.html','<!doctype html><title>Page</title>')
  const launch = t.mock.method(chromium,'launch')
  const {structuredContent:report} = await call({...patch,browser:true},new AbortController().signal)
  assert.equal(launch.mock.callCount(),0)
  assert.deepEqual([report.findings,report.results],[[],[]])
  const actual = hash('main{color:red}')
  assert.equal(report.stop,'stale-revision')
  assert.equal(report.applied,false)
  assert.equal(report.revision,actual)
  assert.deepEqual(report.conflict,{file:'theme.css',expected:patch.revision,actual})
  assert.equal(read(),'main{color:red}')
})

async function membersFixture(t) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({offline:true})
  const url = new URL('./verification.html',import.meta.url)
  let worst
  for (const [label,count] of Object.entries({'Demo data':2,'Worst case':4,Empty:0,One:1,'1,000 rows':1000})) {
    url.searchParams.set('data',label)
    await page.goto(url.href)
    await page.reload()
    assert.equal(await page.locator('main p').count(),count)
    if (label === 'Worst case') worst = await page.locator('main').innerHTML()
    if (count !== 2 && count !== 4) continue
    for (const width of [320,768,1280]) {
      await page.setViewportSize({width,height:800})
      for (const size of ['100%','200%']) {
        await page.evaluate(value => { document.documentElement.style.fontSize = value },size)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
        if (width === 320) assert.equal(overflow,label === 'Worst case')
        await page.screenshot()
      }
    }
  }
  return '<!doctype html><html lang="en"><title>Members</title><main>'+worst+'</main></html>'
}

test('CI renders offline and reports axe, reflow and changed screenshots without writing', async t => {
  const members = await membersFixture(t)
  const {write,run,read} = fixture(t)
  write('members.html',members.replace('</main>','<button></button></main>'))
  write('baseline.css',migrated+'main{overflow-wrap:anywhere}')
  const policy = {mode:'ci',execute:true,write:true,html:'members.html',baseline:'baseline.css'}
  const browser = {operation:'check',browser:true}
  const [denied,report] = run(policy,patch,browser)
  assert.equal(denied.stop,'write-denied')
  assert.equal(report.stop,'findings')
  for (const rule of ['button-name','horizontal-overflow','screenshot-changed'])
    assert.ok(report.findings.some(f => f.rule === rule),JSON.stringify(report))
  assert.equal(read(),original)
  write('members.html',members)
  const [changed] = run({...policy,mode:'autonomous'},{...patch,browser:true})
  assert.equal(changed.applied,false)
  assert.ok(changed.findings.some(f => f.rule === 'screenshot-changed'))
  assert.equal(read(),original)
  const [fixed] = run({...policy,mode:'autonomous'},{...patch,css:migrated+'main{overflow-wrap:anywhere}',browser:true})
  assert.equal(fixed.stop,null,JSON.stringify(fixed))
  assert.equal(fixed.applied,true)
  assert.deepEqual(fixed.checks,['validation','lint','accessibility','responsive','screenshot'])
  assert.equal(run(policy,browser)[0].stop,null)
})

test('invalid CSS and unsafe targets stop before replacement, history is opt-in and redacted', t => {
  const {root,run,read} = fixture(t)
  const policy = {mode:'autonomous',write:true}
  const history = {operation:'history'}
  const bad = {...patch,css:'.private-name{color:red'}
  const [failure,log] = run({...policy,history:true},bad,history)
  assert.equal(failure.stop,'findings')
  assert.equal(failure.findings[0].rule,'invalid-css')
  assert.deepEqual(log.history,[{operation:'apply',applied:false,stop:'findings',count:1}])
  assert.equal(read(),original)
  const clear = {operation:'clear-history'}
  for (const args of [history,clear]) assert.equal(run(policy,args)[0].stop,'history-disabled')
  const [,cleared,after] = run({...policy,history:true},bad,clear,history)
  assert.deepEqual([cleared.stop,cleared.history,after.history],[null,[],[]])
  assert.deepEqual(run({...policy,history:true},history)[0].history,[])
  symlinkSync('theme.css',root+'/link.css')
  assert.equal(run({...policy,file:'link.css'},patch)[0].stop,'verification-failed')
  assert.equal(read(),original)
})

test('top-level declarations stop replacement and static findings survive a missing HTML fixture', t => {
  const {run,read} = fixture(t)
  const policy = {mode:'autonomous',write:true,execute:true,html:'missing.html'}
  const bare = {...patch,css:'color:red;'}
  const [blocked] = run(policy,{...bare,browser:true})
  assert.equal(blocked.stop,'fixture-required')
  assert.deepEqual(blocked.checks,['validation','lint'])
  assert.equal(blocked.findings[0].rule,'invalid-css')
  assert.equal(run(policy,bare)[0].stop,'findings')
  assert.equal(read(),original)
})
