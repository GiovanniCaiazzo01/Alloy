import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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

test('incremental scans reuse unchanged entries and refresh edited dependencies', t => {
  const {root,write,scan} = project(t)
  const clean = scan()
  assert.deepEqual(scan('--incremental'),clean)
  const cache = join(root,'.cache/alloy')
  const entries = () => readdirSync(cache).map(file => readFileSync(join(cache,file),'utf8'))
  const initial = entries()
  assert.ok(initial.length >= 3)
  const versions = () => readdirSync(cache).map(file => statSync(join(cache,file),{bigint:true}).mtimeNs)
  const cold = versions()
  assert.deepEqual(scan('--incremental'),clean)
  assert.deepEqual(versions(),cold)
  write('style.css','.btn { color: var(--new) }')
  const edited = scan('--incremental')
  assert.notDeepEqual(edited,clean)
  assert.deepEqual(edited,scan())
  assert.equal(entries().filter(entry => initial.includes(entry)).length,2)
})

test('watch follows edits, renames, deletions and interrupted config writes', {timeout:15000}, async t => {
  const {root,write,args,scan} = project(t)
  const child = spawn(cli,[...args,'--watch'],{stdio:['ignore','pipe','inherit']})
  t.after(() => child.kill())
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
  async function next() {
    const {value,done} = await lines.next()
    assert.equal(done,false)
    const snapshot = JSON.parse(value)
    assert.deepEqual(snapshot,scan())
    return snapshot
  }
  const initial = await next()
  write('page.jsx','import {Button} from "@ui"; export const Page = () => <Button/>')
  const unresolved = await next()
  assert.notDeepEqual(unresolved,initial)
  write('tsconfig.json','{"compilerOptions":')
  await new Promise(resolve => setTimeout(resolve,450))
  write('tsconfig.json','{"compilerOptions":{"paths":{"@ui":["./Button"]}}}')
  const resolved = await next()
  assert.ok(resolved.edges.some(edge => edge.type === 'renders'))
  renameSync(join(root,'Button.jsx'),join(root,'Action.jsx'))
  const moved = await next()
  assert.ok(moved.nodes.some(node => node.includes('Action.jsx')))
  assert.ok(!moved.edges.some(edge => edge.type === 'renders'))
  rmSync(join(root,'Action.jsx'))
  assert.ok(!(await next()).nodes.some(node => node.includes('Action.jsx')))
})

test('rebuilds corrupt records deterministically and retires deleted files', t => {
  const {root,scan} = project(t)
  const expected = scan()
  const cache = join(root,'.cache/alloy')
  assert.deepEqual(scan('--incremental'),expected)
  const paths = readdirSync(cache).map(file => join(cache,file))
  const before = paths.map(path => readFileSync(path,'utf8'))
  writeFileSync(paths[0],'null')
  writeFileSync(paths[1],before[1].slice(0,40))
  writeFileSync(paths[2],JSON.stringify({...JSON.parse(before[2]),data:'{}'}))
  assert.deepEqual(scan('--incremental'),expected)
  assert.deepEqual(paths.map(path => readFileSync(path,'utf8')),before)
  rmSync(join(root,'Button.jsx'))
  assert.deepEqual(scan('--incremental'),scan())
  assert.equal(readdirSync(cache).length,2)
})

test('warm Vue, Sass and theme records respect new bindings and imported variables', t => {
  const {root,write,scan} = project(t)
  write('Tag.vue','<template><i class="tag"/></template><style scoped lang="scss">@use "./palette" as p; .tag { color:p.$ink; }</style>')
  write('_palette.scss','$ink: red;')
  write('theme.json','{"tone":{"$type":"number","$value":1}}')
  const query = ['--tokens','theme.json','--bind','tone=--ink']
  const initial = scan(...query)
  assert.deepEqual(scan('--incremental',...query),initial)
  assert.equal(readdirSync(join(root,'.cache/alloy')).length,6)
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
  let updates = 0, latest
  do {
    latest = JSON.parse((await lines.next()).value)
    updates++
  } while (!latest.nodes.includes('--ink19'))
  assert.ok(updates < 20)
  assert.deepEqual(latest,scan(...flags))
})

test('warm scans replay incomplete evidence and relink through re-exports after repair', t => {
  const {write,scan} = project(t)
  write('Button.jsx','export {Button} from "./source"')
  write('source.jsx','export const Button = () => <')
  write('Card.vue','<template><b>')
  write('tokens.scss','.btn {')
  // Only a clean scan says why a file is incomplete, and it lists files in
  // its own order. Everything else must match.
  const evidence = ({incomplete,...graph}) => ({...graph,incomplete:incomplete
    .map(issue => ({...issue,reason:issue.reason.replace(/^incomplete analysis: .*/s,'incomplete analysis')}))
    .sort((a,b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)})
  const broken = evidence(scan())
  assert.ok(broken.incomplete.length >= 3)
  assert.deepEqual(evidence(scan('--incremental')),broken)
  assert.deepEqual(evidence(scan('--incremental')),broken)
  write('source.jsx','export const Button = () => <button/>')
  const repaired = scan('--incremental')
  assert.deepEqual(evidence(repaired),evidence(scan()))
  assert.ok(repaired.edges.some(edge => edge.type === 'renders' && edge.from.includes('source.jsx')))
})
