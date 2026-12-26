// Importing this module builds Studio, so do not run two files that use it at once.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from '@playwright/test'

execFileSync('npm',['run','portable'])
const artifacts = execFileSync('cargo',[
  'build','--frozen','--bin','alloy-studio','--features','studio',
  '--target-dir','target/studio-tests','--message-format=json',
],{encoding:'utf8'}).trim().split('\n').map(line => JSON.parse(line))
export const cli = artifacts.find(item => item.target.name === 'alloy-studio' && item.executable).executable

export async function studioPage(t) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  return browser.newPage()
}

export async function listen(t,server) {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  return 'http://127.0.0.1:'+server.address().port
}

export async function launch(t, {explicit = true, env = process.env, project, detached} = {}) {
  const root = mkdtempSync(resolve('target/studio-'))
  const write = (file, data) => writeFileSync(join(root,file), data)
  if (project) cpSync(project,root,{recursive:true})
  else write('theme.css', ':root { --ink: blue }')
  const child = spawn(cli, explicit ? ['studio',root] : [], {
    env, cwd: explicit ? process.cwd() : root, detached, stdio: ['ignore','pipe','inherit'],
  })
  t.after(() => {
    child.kill()
    rmSync(root,{recursive:true,force:true})
  })
  const {value} = await createInterface({input:child.stdout})[Symbol.asyncIterator]().next()
  const url = new URL(value)
  assert.equal(url.hostname,'127.0.0.1')
  const token = url.hash.slice(1)
  assert.match(token,/^[a-f0-9]{64}$/)
  const headers = {authorization:'Bearer '+token}
  const request = (body, extra = {}) => fetch(url.origin+'/api', {
    headers:{...headers,...extra}, method:body ? 'POST':'GET', body:body ? JSON.stringify(body) : undefined,
  })
  return {url,token,request,root,write,child}
}
