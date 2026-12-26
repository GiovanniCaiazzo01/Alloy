import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

function workspace(t, config) {
  mkdirSync('target',{recursive:true})
  const root = mkdtempSync('target/lint-')
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const write = (file,text) => writeFileSync(root+'/'+file,text)
  write('rules.json',JSON.stringify(config))
  function runLint(...args) {
    return spawnSync('cargo',['run','--quiet','--locked','--bin','alloy-studio','--','lint',root,'--config','rules.json',...args],{encoding:'utf8'})
  }
  function lint(status,...args) {
    const run = runLint(...args)
    assert.equal(run.status,status,run.stderr + run.stdout)
    return JSON.parse(run.stdout)
  }
  return {root,write,lint,runLint,read:file => JSON.parse(readFileSync(root+'/'+file))}
}

test('only new configured errors fail CI and resolved debt cannot return silently', t => {
  const {write,lint,read} = workspace(t,{rules:{'hardcoded-value':'error'}})
  const base = '.baseline.json'
  const check = status => lint(status,'--baseline',base).findings
  const old = '.a {color:#abc}'
  const added = '.b {background:#123456}'
  write('app.css',old)
  assert.equal(lint(0,'--init-baseline',base).findings[0].baseline,true)
  write('app.css',added+'\n'+old)
  const fresh = check(1).filter(f => !f.baseline)
  assert.equal(fresh.length,1)
  assert.equal(fresh[0].rule,'hardcoded-value')
  assert.equal(fresh[0].source.byteStart,4)
  write('app.css',added)
  assert.equal(check(1)[0].baseline,false)
  assert.deepEqual(read(base).entries,[])
  write('app.css','')
  assert.deepEqual(check(0),[])
  write('app.css',old)
  assert.equal(check(1)[0].baseline,false)
})

test('CSS rules retain byte spans and exclusions without promoting uncertain unused tokens', t => {
  const {write,lint} = workspace(t,{
    rules:{'unused-token':'error','missing-reference':'error','naming':'error'},
    exclude:[{file:'legacy.css',rule:'naming',reason:'vendor convention'}],
  })
  write('legacy.css',':root{--Old:red} .a{color:var(--unknown)}')
  const css = '/* 🎨 */ :root{--Bad:red;--base-blue:#123;--semantic-ink:#123;--base-blue:#fff} .b{color:var(--base-blue);margin:13px}'
  write('app.css',css)
  const {findings,excluded} = lint(1)
  assert.deepEqual(excluded.map(f => [f.rule,f.source.file,f.reason]),[['naming','legacy.css','vendor convention']])
  assert.deepEqual(findings.filter(f => f.severity === 'error').map(f => f.rule).sort(),['missing-reference','naming'])
  const named = findings.find(f => f.rule === 'naming').source
  assert.match(Buffer.from(css).subarray(named.byteStart,named.byteEnd).toString(),/^--Bad:red/)
  assert.equal(findings.find(f => f.rule === 'missing-reference').certainty,'confirmed')
  for (const rule of ['duplicate-token','alias-layer','arbitrary-spacing']) {
    assert.equal(findings.filter(f => f.rule === rule).length,1,rule)
  }
  const unused = findings.filter(f => f.rule === 'unused-token')
  assert.equal(unused.length,3)
  assert.ok(unused.every(f => f.certainty === 'uncertain' && f.severity === 'warn'))
  write('legacy.css',':root{--Old:red}')
  write('app.css','')
  assert.equal(lint(0).findings[0].certainty,'uncertain')
})

test('story evidence and JSX style origins distinguish unknown, missing and covered', t => {
  const {write,lint} = workspace(t,{rules:{'story-coverage':'error','hardcoded-value':'off'}})
  const jsx = 'export const Card = () => <div className="md:p-[9px]" style={{color:"#fff",margin:7}}/>'
  write('Card.tsx',jsx)
  const report = lint(1)
  const story = report.findings.find(f => f.rule === 'story-coverage')
  assert.equal(jsx.slice(story.source.start,story.source.end),'Card')
  assert.equal(story.detail,'missing')
  const spacing = report.findings.filter(f => f.rule === 'arbitrary-spacing')
  assert.deepEqual(spacing.map(f => jsx.slice(f.source.start,f.source.end)).sort(),
    ['"md:p-[9px]"','style={{color:"#fff",margin:7}}'])
  assert.equal(report.findings.length,3)
  write('Card.stories.tsx','export default {}')
  assert.equal(lint(0).findings.find(f => f.rule === 'story-coverage').certainty,'uncertain')
  write('Card.stories.tsx',"import {Card} from './Card'; export default {component: Card}")
  assert.ok(!lint(0).findings.some(f => f.rule === 'story-coverage'))
})

test('baseline counts repeated violations and respects fallback references and layer settings', t => {
  const {write,lint} = workspace(t,{
    rules:{'alias-layer':'error','missing-reference':'error'},
    layers:{'--role-':'--palette-'},
  })
  const invalid = '--role-bg:var(--other);'
  const css = ':root{--other:#fff;--palette-blue:#00f;--role-text:var(--palette-blue);'
  write('theme.css',css+invalid+'}')
  const base = 'debt.json'
  lint(0,'--init-baseline',base)
  write('theme.css',css+invalid.repeat(2)+'} .x{color:var(--optional,red)}')
  const errors = lint(1,'--baseline',base).findings.filter(f => f.severity === 'error')
  assert.deepEqual(errors.map(f => [f.rule,f.baseline]),[['alias-layer',true],['alias-layer',false]])
  write('theme.css',css+'} .x{color:var(--optional,red)}')
  assert.equal(lint(0,'--baseline',base).retired,1)
  write('theme.css',css+invalid+'}')
  assert.equal(lint(1,'--baseline',base).findings.find(f => f.rule === 'alias-layer').baseline,false)
})

test('invalid settings fail closed before retirement and initialization never replaces a file', t => {
  const {write,read,lint,runLint} = workspace(t,{rules:{naming:'error'}})
  write('theme.css',':root{--Bad:red}')
  lint(0,'--init-baseline','base.json')
  const original = read('base.json')
  write('theme.css','')
  assert.equal(runLint('--init-baseline','base.json').status,1)
  for (const config of [{rules:{naming:'errors'}},{layers:[]},{naming:false},{exclude:[{rule:'naming'}]}]) {
    write('rules.json',JSON.stringify(config))
    assert.equal(runLint('--baseline','base.json').status,1,JSON.stringify(config))
    assert.deepEqual(read('base.json'),original)
  }
})

test('JSX reports unresolved custom properties at their use and counts known uses', t => {
  const {write,lint} = workspace(t,{rules:{'missing-reference':'error'}})
  write('theme.css',':root{--ink:#123}')
  const jsx = 'export const Tag = () => <b className="text-(--ink)" style={{color:"var(--missing)",background:"var(--fallback, red)"}}/>'
  write('Tag.tsx',jsx)
  const {findings} = lint(1)
  assert.ok(!findings.some(f => f.rule === 'unused-token'))
  const errors = findings.filter(f => f.severity === 'error')
  assert.equal(errors.length,1)
  assert.equal(errors[0].detail,'--missing')
  const {start,end} = errors[0].source
  assert.match(jsx.slice(start,end),/^style=/)
})

test('read-only analyze cannot initialize a baseline through lint options', t => {
  const {root} = workspace(t,{})
  const run = spawnSync('cargo',['run','--quiet','--locked','--bin','alloy-studio','--',
    'analyze',root,'--lint','--init-baseline','debt.json'])
  assert.equal(run.status,1)
  assert.throws(() => readFileSync(root+'/debt.json'),{code:'ENOENT'})
})

test('fixed debt disappears and fails again when it returns, without Node.js', t => {
  const {root,write,lint,read} = workspace(t,{rules:{'hardcoded-value':'error'},naming:'^--(?!old)'})
  lint(0)
  const css = '.a {color:#abc}\n:root{--old:1px}'
  write('app.css',css)
  const run = (...args) => {
    const {status,stdout} = spawnSync(resolve('target/debug/alloy-studio'),
      ['lint',root,'--config','rules.json',...args],{env:{PATH:''},encoding:'utf8'})
    return {status,stdout}
  }
  assert.equal(run('--init-baseline','debt.json').status,0)
  const known = run('--baseline','debt.json','--format','text')
  assert.deepEqual([known.status,known.stdout.split('\n')],[0,[
    'app.css@4 known hardcoded-value ["color","#abc"] in .a',
    'app.css@22 warning naming "--old" in :root',
    'app.css@22 possible unused-token "--old" in :root',
    '0 new errors, 2 warnings, 1 known, 0 fixed, 0 excluded','']])
  write('app.css','')
  assert.equal(JSON.parse(run('--baseline','debt.json').stdout).retired,1)
  assert.deepEqual(read('debt.json').entries,[])
  write('app.css',css)
  const again = run('--baseline','debt.json','--format=text')
  assert.equal(again.status,1)
  assert.match(again.stdout,/^app\.css@4 error hardcoded-value/)
  assert.equal(run('--format','xml').status,1)
})
