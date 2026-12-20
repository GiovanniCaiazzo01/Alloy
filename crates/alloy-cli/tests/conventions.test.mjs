import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'

function workspace(t) {
  mkdirSync('target',{recursive:true})
  const root = mkdtempSync('target/conventions-')
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const path = file => join(root,file)
  const write = (file,text) => {
    mkdirSync(dirname(path(file)),{recursive:true})
    writeFileSync(path(file),text)
  }
  function run(status,...args) {
    const result = spawnSync('cargo',['run','--quiet','--frozen','--bin','alloy-studio','--',
      'conventions',root,...args],{encoding:'utf8',timeout:15000})
    assert.equal(result.status,status,result.stderr + result.stdout)
    return result.stdout
  }
  return {path,write,run,read:file => readFileSync(path(file),'utf8')}
}

test('preview design conventions from the registry without editing instructions', t => {
  const {write,read,run} = workspace(t)
  write('package.json','{"dependencies":{"react":"19"}}')
  write('src/Button.tsx','export function Button() { return <button/> }')
  write('theme.css',':root { --action-fill: #abc }')
  write('AGENTS.md','# Team notes')
  const diff = run(0,'--target','agents')
  assert.match(diff,/\+\+\+ b\/AGENTS.md/)
  assert.match(diff,/\+.*Button.*src\/Button.tsx/)
  assert.match(diff,/\+.*--action-fill.*theme.css/)
  assert.match(diff,/\+.*Architecture.*react/)
  assert.match(diff,/\+.*Accessibility.*keyboard.*focus/)
  assert.equal(read('AGENTS.md'),'# Team notes')
})

const destinations = {
  agents:'AGENTS.md', claude:'CLAUDE.md', cursor:'.cursor/rules/alloy.mdc',
  copilot:'.github/copilot-instructions.md',
}

function approval(diff) {
  const match = diff.match(/^Apply with --apply ([a-f0-9]+)$/m)
  assert.ok(match,diff)
  return ['--apply',match[1]]
}

for (const [target,file] of Object.entries(destinations)) {
  test(target + ' preserves handwritten text around updates and regenerates cleanly', t => {
    const {write,read,run,path} = workspace(t)
    const args = ['--target',target]
    const notes = '\uFEFF# チーム 🛠️\r\nKeep this text.'
    write(file,notes)
    const preview = run(0,...args)
    assert.ok(preview.includes('+++ b/'+file))
    assert.equal(read(file),notes)
    run(0,...args,...approval(preview))
    const first = read(file)
    assert.ok(first.startsWith(notes+'\r\n'))
    assert.doesNotMatch(first,/(?<!\r)\n/)
    assert.equal(run(0,...args),'')
    const footer = '\r\n## More notes\r\nKeep these too.'
    write(file,first+footer)
    write('theme.css',':root { --updated: red }')
    const update = run(0,...args)
    assert.match(update,/^\+.*--updated/m)
    assert.match(update,/^-.*Tokens/m)
    run(0,...args,...approval(update))
    const result = read(file)
    assert.ok(result.startsWith(notes) && result.endsWith(footer))
    assert.equal(result.split('<!-- alloy:conventions:start -->').length,2)
    assert.match(result,/--updated/)
    assert.equal(run(0,...args),'')
    for (const other of Object.values(destinations)) {
      if (other !== file) assert.ok(!existsSync(path(other)))
    }
  })
}

test('only an approved, current preview creates a Cursor rule', t => {
  const {run,write,path,read} = workspace(t)
  run(1)
  run(1,'--target','../notes')
  const args = ['--target','cursor']
  const preview = run(0,...args)
  assert.ok(!existsSync(path('.cursor')))
  write('theme.css',':root { --ink: blue }')
  run(1,...args,...approval(preview))
  assert.ok(!existsSync(path('.cursor')))
  run(0,...args,...approval(run(0,...args)))
  assert.match(read(destinations.cursor),/^---\nalwaysApply: true\n---\n/)
  assert.equal(run(0,...args),'')
})

test('reject ambiguous ownership, binary content and symlinks', t => {
  const {run,write,path} = workspace(t)
  const start = '<!-- alloy:conventions:start -->'
  const end = '<!-- alloy:conventions:end -->'
  for (const data of [start,end+'\n'+start,[start,end,start,end].join('\n'),Buffer.from([255]),'a\0b']) {
    write('AGENTS.md',data)
    run(1,'--target','agents')
    assert.deepEqual(readFileSync(path('AGENTS.md')),Buffer.from(data))
  }
  write('notes.md','handwritten')
  symlinkSync('notes.md',path('CLAUDE.md'))
  run(1,'--target','claude')
  mkdirSync(path('other'))
  symlinkSync('other',path('.github'))
  run(1,'--target','copilot')
})

test('large catalogs stay concise and workspace paths cannot add Markdown lines', t => {
  const {run,write} = workspace(t)
  write('src/設計`\n# Notes.tsx','export function A() { return <div/> }')
  write('scale.css',':root {' + Array.from({length:1000},(_,i) => '--scale-'+i+': '+i+'px;').join('') + '}')
  const preview = run(0,'--target','agents')
  assert.match(preview,/設計\?\?# Notes.tsx/)
  assert.match(preview,/992 more/)
  assert.ok(preview.length < 2000)
})

test('edits made after preview invalidate approval even outside the diff', t => {
  const {run,write,read} = workspace(t)
  const args = ['--target','agents']
  write('AGENTS.md','First draft\n')
  const preview = run(0,...args)
  write('AGENTS.md','Revised notes\n')
  run(1,...args,...approval(preview))
  assert.equal(read('AGENTS.md'),'Revised notes\n')
  run(1,...args,'--watch')
})
