import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { chromium } from '@playwright/test'

function launch(command,args,options) {
  const child = spawn(command,args,options)
  let stdout = '', stderr = ''
  child.stdout.on('data',chunk => stdout += chunk)
  child.stderr.on('data',chunk => stderr += chunk)
  const done = new Promise(resolve => child.on('close',code => resolve({code,stdout,stderr})))
  return {child,done}
}

async function fixture(t,colors=['red','blue'],extra='') {
  const dir = await mkdtemp(join(tmpdir(),'alloy-ref-test-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  const git = (...args) => execFileSync('git',args,{cwd:dir,encoding:'utf8'})
  git('init','-q')
  const page = join(dir,'private.html')
  for (const color of colors) {
    await writeFile(page,'<link rel="stylesheet" href="/style.css"><main>Private customer</main>'+extra)
    await writeFile(join(dir,'style.css'),'body {--shade:'+color+';background:var(--shade)} main {background:var(--shade)}')
    git('add','.')
    git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm',color)
  }
  await writeFile(page,'staged')
  git('add','private.html')
  await writeFile(page,'dirty')
  await writeFile(join(dir,'fixture.json'),JSON.stringify({url:'http://localhost/private.html',
    environment:'private',viewport:{width:200,height:100}}))
  const state = () => [git('diff'),git('diff','--cached'),git('status','--porcelain'),git('worktree','list','--porcelain')]
  const before = state()
  const report = join(dir,'review.html')
  const start = (...flags) => launch(process.execPath,[resolve('crates/alloy-cli/src/visual.ts'),'compare','HEAD~','HEAD',
      'fixture.json',report,...flags],{cwd:dir,env:{...process.env,TMPDIR:dir}})
  return {dir,start,report,git,unchanged:() => assert.deepEqual(state(),before)}
}

test('revision capture requires explicit authorization before checkout',async t => {
  const {start,unchanged} = await fixture(t)
  const result = await start().done
  assert.equal(result.code,2)
  assert.match(result.stderr,/--allow-project-code/)
  assert.deepEqual(JSON.parse(result.stdout),{status:'error'})
  unchanged()
})

test('compare committed assets offline and leave staged and dirty files intact',async t => {
  const {start,report,unchanged,git} = await fixture(t)
  const result = await start('--allow-project-code').done
  assert.equal(result.code,1,result.stderr)
  const summary = JSON.parse(result.stdout)
  assert.equal(summary.status,'changed')
  assert.equal(summary.base,git('rev-parse','HEAD~').trim())
  assert.equal(summary.head,git('rev-parse','HEAD').trim())
  assert.ok(summary.pixels > 19000)
  assert.doesNotMatch(result.stdout,/private|data:image/i)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({offline:true})
  await page.goto(pathToFileURL(report).href)
  assert.match(await page.innerText('body'),new RegExp(summary.head))
  assert.deepEqual(await page.locator('img').evaluateAll(images => images.map(img => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img,0,0)
    return [img.naturalWidth,...ctx.getImageData(0,0,1,1).data]
  })).then(rows => rows.slice(0,2)),[[200,255,0,0,255],[200,0,0,255,255]])
  assert.equal(await page.locator('img').nth(2).evaluate(img => img.naturalWidth),200)
  await rm(report)
  unchanged()
})

test('offline report names masked regions and explains an unstable revision',async t => {
  const {dir,start,report,unchanged} = await fixture(t,['red','blue'],
    '<div id="clock" style="width:150px;height:20px;overflow:hidden"></div><script>clock.textContent = performance.now()</script>')
  const settings = {url:'http://localhost/private.html',environment:'private',viewport:{width:200,height:100}}
  const result = await start('--allow-project-code').done
  assert.equal(result.code,1,result.stderr)
  assert.equal(JSON.parse(result.stdout).status,'unstable')
  assert.doesNotMatch(result.stdout,/private|clock/i)
  const unstable = await readFile(report,'utf8')
  assert.ok(unstable.includes('Two visits to the same revision disagreed'))
  assert.ok(unstable.includes('Pixels in #clock'))
  await rm(report)
  await writeFile(join(dir,'fixture.json'),JSON.stringify({...settings,masks:['#clock']}))
  assert.equal(JSON.parse((await start('--allow-project-code').done).stdout).status,'changed')
  assert.match(await readFile(report,'utf8'),/Excluded regions[^]*<code>#clock<\/code> · \d/)
  await rm(report)
  unchanged()
})

test('a finished run and a cancelled one keep every byte and the worktrees of others',{timeout:60000},async t => {
  const {dir,start,report,git} = await fixture(t)
  git('switch','-qc','feature/local')
  // One is named like a comparison that another process is still running.
  const others = [join(dir,'mine'),join(dir,'alloy-compare-other')]
  for (const root of others) {
    git('worktree','add','-q','--detach',root,'HEAD~')
    await writeFile(join(root,'style.css'),'unsaved in '+root)
  }
  await writeFile(join(dir,'untracked.bin'),Buffer.from([0,255,13,10]))
  const trees = () => git('worktree','list','--porcelain')
  const files = ['.git/HEAD','.git/index','private.html','style.css','untracked.bin',
    'mine/style.css','alloy-compare-other/style.css']
  const bytes = () => Promise.all(files.map(file => readFile(join(dir,file))))
  const before = {trees:trees(),bytes:await bytes(),entries:await readdir(dir)}
  const unchanged = async () => {
    assert.deepEqual(await bytes(),before.bytes)
    assert.equal(trees(),before.trees)
    assert.deepEqual(await readdir(dir),before.entries)
  }
  const finished = await start('--allow-project-code').done
  assert.equal(JSON.parse(finished.stdout).status,'changed',finished.stderr)
  await rm(report)
  await unchanged()

  // Cancel the second run while it captures the head revision.
  const {child,done} = start('--allow-project-code')
  while (!/alloy-compare-.*\/check$/m.test(trees())) {
    assert.equal(child.exitCode,null)
    await new Promise(resolve => setTimeout(resolve,30))
  }
  child.kill('SIGINT')
  const cancelled = await done
  assert.equal(cancelled.code,130,cancelled.stderr)
  assert.deepEqual(JSON.parse(cancelled.stdout),{status:'cancelled'})
  await unchanged()
})

test('SIGTERM cancels work and removes temporary worktrees and captures', {timeout:15000},async t => {
  const {start,unchanged,git} = await fixture(t)
  const {child,done} = start('--allow-project-code')
  while (!git('worktree','list').includes('alloy-compare-')) {
    assert.equal(child.exitCode,null)
    await new Promise(resolve => setTimeout(resolve,30))
  }
  child.kill('SIGTERM')
  const result = await done
  unchanged()
  assert.equal(result.code,143)
  assert.equal(JSON.parse(result.stdout).status,'cancelled')
})

test('Action gates execution and emits only aggregate results under both failure policies',async t => {
  const {dir,unchanged} = await fixture(t)
  const summary = join(dir,'summary.md')
  const action = resolve('.github/actions/visual')
  async function run(allow,policy,head='HEAD') {
    const {done} = launch('bash',[join(action,'compare.sh')],{cwd:dir,env:{
      ...process.env,GITHUB_ACTION_PATH:action,GITHUB_STEP_SUMMARY:summary,RUNNER_TEMP:dir,
      BASE_REF:'HEAD~',HEAD_REF:head,FIXTURE:'fixture.json',ALLOW_PROJECT_CODE:allow,FAIL_ON:policy,
    }})
    const {code,stdout,stderr} = await done
    assert.doesNotMatch(stdout+stderr,/private|fixture.json|data:image|alloy-ref-test/i)
    return code
  }
  assert.equal(await run('false','change'),2)
  assert.equal(await run('true','change'),1)
  assert.equal(await run('true','error'),0)
  assert.equal(await run('true','change','HEAD~'),0)
  assert.equal(await run('true','error','private-invalid'),2)
  assert.match(await readFile(summary,'utf8'),/^(Alloy visual comparison · changed · \d+ changed pixels\n){2}Alloy visual comparison · passed · 0 changed pixels\nAlloy visual comparison · error\n$/)
  await writeFile(join(dir,'fixture.json'),JSON.stringify({url:'http://localhost/absent.html',environment:'private'}))
  assert.equal(await run('true','error'),2,'an unavailable capture fails under both policies')
  assert.equal(await run('true','never'),2,'an unknown policy is refused')
  const steps = await readFile(join(action,'action.yml'),'utf8')
  assert.match(steps,/allow-project-code:[^]*?default: 'false'/)
  assert.doesNotMatch(steps,/uses:/)
  assert.deepEqual((await readdir(dir)).filter(name => /^alloy-|html$/.test(name)),['private.html'])
  await rm(summary)
  unchanged()
})

test('offline report explains semantic changes even with identical pixels',async t => {
  const {start,report,unchanged} = await fixture(t,['red','#ff0000'])
  const result = await start('--allow-project-code').done
  assert.equal(result.code,1,result.stderr)
  assert.equal(JSON.parse(result.stdout).pixels,0)
  assert.ok((await readFile(report,'utf8')).includes('--shade'))
  await rm(report)
  unchanged()
})

test('cancellation interrupts a slow checkout filter', {timeout:15000},async t => {
  const {start,dir,git,unchanged} = await fixture(t)
  await writeFile(join(dir,'.git/info/attributes'),'style.css filter=slow\n')
  git('config','filter.slow.smudge','echo ready > "$TMPDIR/ready"; sleep 5; cat')
  const {child,done} = start('--allow-project-code')
  const marker = join(dir,'ready')
  while (!await readFile(marker,'utf8').catch(() => '')) {
    assert.equal(child.exitCode,null)
    await new Promise(resolve => setTimeout(resolve,30))
  }
  child.kill('SIGINT')
  const result = await Promise.race([done,new Promise(resolve => {
    setTimeout(() => resolve({code:'stalled'}),3000).unref()
  })])
  await done
  assert.equal(result.code,130)
  await rm(marker)
  unchanged()
})
