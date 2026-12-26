import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'

const artifacts = execFileSync('cargo',[
  'build','--locked','--bin','alloy-studio','--message-format=json',
],{encoding:'utf8'}).trim().split('\n').map(line => JSON.parse(line))
const cli = artifacts.find(item => item.target?.name === 'alloy-studio' && item.executable).executable

function project(t) {
  const root = mkdtempSync('target/refresh-')
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const write = (file,text) => writeFileSync(join(root,file),text)
  write('Button.jsx','export const Button = () => <button className="btn"/>')
  write('page.jsx','import {Button} from "./Button"; export const Page = () => <Button/>')
  write('style.css',':root { --ink: blue } .btn { color: var(--ink) }')
  const args = ['analyze',root,'--graph']
  const scan = (...flags) => JSON.parse(execFileSync(cli,[...args,...flags]))
  return {root,write,args,scan}
}

test('incremental scans reuse the last graph and refresh after an edit', t => {
  const {root,write,scan} = project(t)
  const clean = scan()
  assert.deepEqual(scan('--incremental'),clean)
  const record = join(root,'.cache/alloy/graph')
  assert.deepEqual(readdirSync(join(root,'.cache/alloy')),['graph'])
  const version = () => statSync(record,{bigint:true}).mtimeNs
  const cold = version()
  assert.deepEqual(scan('--incremental'),clean)
  // Another question about the same files needs no new analysis.
  const trace = (...flags) => JSON.parse(execFileSync(cli,['analyze',root,'--forward','--ink',...flags]))
  assert.deepEqual(trace('--incremental'),trace())
  assert.equal(version(),cold)
  write('style.css','.btn { color: var(--new) }')
  const edited = scan('--incremental')
  assert.notDeepEqual(edited,clean)
  assert.deepEqual(edited,scan())
  assert.notEqual(version(),cold)
})

test('configuration and engine changes discard the last graph', t => {
  const {root,write,scan} = project(t)
  write('page.jsx','import {Button} from "@ui"; export const Page = () => <Button/>')
  const before = scan('--incremental')
  assert.ok(!before.edges.some(edge => edge.type === 'renders'))
  write('tsconfig.json','{"compilerOptions":{"paths":{"@ui":["./Button"]}}}')
  const linked = scan('--incremental')
  assert.ok(linked.edges.some(edge => edge.type === 'renders'))
  assert.deepEqual(linked,scan())
  const record = () => readFileSync(join(root,'.cache/alloy/graph'),'utf8')
  const old = record()
  const other = join(root,'../rebuilt-'+process.pid)
  t.after(() => rmSync(other,{force:true}))
  copyFileSync(cli,other)
  assert.deepEqual(JSON.parse(execFileSync(other,['analyze',root,'--graph','--incremental'])),linked)
  assert.notEqual(record(),old)
})

test('watch follows edits, renames, deletions and interrupted config writes', {timeout:15000}, async t => {
  const {root,write,args,scan} = project(t)
  const child = spawn(cli,[...args,'--watch'],{stdio:['ignore','pipe','inherit']})
  t.after(() => child.kill())
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
  async function next() {
    const {value,done} = await lines.next()
    assert.equal(done,false)
    const {changed,...snapshot} = JSON.parse(value)
    assert.deepEqual(snapshot,scan())
    return {...snapshot,changed}
  }
  const initial = await next()
  assert.equal(initial.changed,undefined)
  const [page] = initial.nodes.filter(node => node.startsWith('Page@'))
  write('page.jsx','import {Button} from "@ui/btns"; export const Page = () => <Button/>')
  const unresolved = await next()
  assert.notDeepEqual(unresolved,initial)
  assert.deepEqual(unresolved.changed,{added:[],removed:[],updated:[page]})
  write('tsconfig.json','{"compilerOptions":')
  await new Promise(resolve => setTimeout(resolve,450))
  write('tsconfig.json','{"compilerOptions":{"paths":{"@ui/btns":["./Button"]}}}')
  const resolved = await next()
  assert.ok(resolved.edges.some(edge => edge.type === 'renders'))
  renameSync(join(root,'Button.jsx'),join(root,'Action.jsx'))
  const moved = await next()
  assert.ok(moved.nodes.some(node => node.includes('Action.jsx')))
  assert.ok(!moved.edges.some(edge => edge.type === 'renders'))
  assert.deepEqual(moved.changed,{added:['Button@Action.jsx:1:14'],removed:['Button@Button.jsx:1:14'],updated:[page]})
  // Saving the same text again is not a change, so the next line is the deletion.
  write('page.jsx',readFileSync(join(root,'page.jsx'),'utf8'))
  await new Promise(resolve => setTimeout(resolve,450))
  rmSync(join(root,'Action.jsx'))
  assert.deepEqual((await next()).changed,{added:[],removed:['Button@Action.jsx:1:14'],updated:[]})
})

test('damaged and unfinished records are replaced', t => {
  const {root,scan} = project(t)
  const expected = scan()
  assert.deepEqual(scan('--incremental'),expected)
  const record = join(root,'.cache/alloy/graph')
  const good = readFileSync(record,'utf8')
  for (const bad of ['','null',good.slice(0,-40),good.replace('--ink','--oops'),good.split('\n')[0]+'\n{}']) {
    writeFileSync(record,bad)
    assert.deepEqual(scan('--incremental'),expected)
    assert.equal(readFileSync(record,'utf8'),good)
  }
  // A scan that stopped before its rename leaves the record alone.
  writeFileSync(record+'.0123456789abcdef',good.slice(0,40))
  assert.deepEqual(scan('--incremental'),expected)
  const outside = mkdtempSync('target/outside-')
  t.after(() => rmSync(outside,{recursive:true,force:true}))
  rmSync(join(root,'.cache'),{recursive:true})
  symlinkSync(join('..','..',outside),join(root,'.cache'))
  assert.throws(() => scan('--incremental'),/local cache directory/)
  assert.deepEqual(readdirSync(outside),[])
})

test('scans at the same time agree and leave one whole record', async t => {
  const {root,args,scan} = project(t)
  const clean = scan()
  const outputs = await Promise.all(Array.from({length:6},() => new Promise((resolve,reject) => {
    execFile(cli,[...args,'--incremental'],(error,stdout) => error ? reject(error) : resolve(JSON.parse(stdout)))
  })))
  for (const output of outputs) assert.deepEqual(output,clean)
  assert.deepEqual(readdirSync(join(root,'.cache/alloy')),['graph'])
  assert.deepEqual(scan('--incremental'),clean)
})

test('warm Vue, Sass and theme records respect new bindings and imported variables', t => {
  const {root,write,scan} = project(t)
  write('Tag.vue','<template><i class="tag"/></template><style scoped lang="scss">@use "./palette" as p; .tag { color:p.$ink; }</style>')
  write('_palette.scss','$ink: red;')
  write('theme.json','{"tone":{"$type":"number","$value":1}}')
  const query = ['--tokens','theme.json','--bind','tone=--ink']
  const initial = scan(...query)
  assert.deepEqual(scan('--incremental',...query),initial)
  assert.deepEqual(scan('--incremental',...query),initial)
  write('_palette.scss','$other: red;')
  query[3] = 'tone=--other'
  const updated = scan('--incremental',...query)
  assert.deepEqual(updated,scan(...query))
  assert.ok(initial.nodes.includes('$ink@_palette.scss:0'))
  assert.ok(!updated.nodes.includes('$ink@_palette.scss:0'))
  assert.ok(updated.nodes.includes('--other'))
})

test('watch coalesces rapid replacements and retries interrupted token writes at startup', {timeout:12000}, async t => {
  const {write,args,scan} = project(t)
  write('theme.json','{"tone":')
  const flags = ['--tokens','theme.json','--bind','tone=--ink']
  const child = spawn(cli,[...args,...flags,'--watch'],{stdio:['ignore','pipe','pipe']})
  t.after(() => child.kill())
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
  await new Promise(resolve => child.stderr.once('data',resolve))
  write('theme.json','{"tone":{"$type":"number","$value":1}}')
  assert.deepEqual(JSON.parse((await lines.next()).value),scan(...flags))
  for (let i=0; i<20; i++) write('style.css',`.btn { color:var(--ink${i}) }`)
  // A slow machine can settle between two saves, but not after each of them.
  let updates = 0, changed, latest
  do {
    ({changed,...latest} = JSON.parse((await lines.next()).value))
    updates++
  } while (!latest.nodes.includes('--ink19'))
  assert.ok(updates < 20)
  assert.deepEqual(latest,scan(...flags))
  assert.ok(changed.added.includes('--ink19'))
})

test('warm scans replay incomplete evidence and relink through re-exports after repair', t => {
  const {write,scan} = project(t)
  write('Button.jsx','export {Button} from "./source"')
  write('source.jsx','export const Button = () => <')
  write('Card.vue','<template><b>')
  write('tokens.scss','.btn {')
  const broken = scan()
  assert.ok(broken.incomplete.length >= 3)
  assert.deepEqual(scan('--incremental'),broken)
  assert.deepEqual(scan('--incremental'),broken)
  write('source.jsx','export const Button = () => <button/>')
  const repaired = scan('--incremental')
  assert.deepEqual(repaired,scan())
  assert.ok(repaired.edges.some(edge => edge.type === 'renders' && edge.from.includes('source.jsx')))
})
