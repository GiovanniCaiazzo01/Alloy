import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { compare, Masked } from './review.ts'

const gitOptions = ['-c','core.hooksPath=/dev/null']
const gitEnv:NodeJS.ProcessEnv = {...process.env,GIT_NO_LAZY_FETCH:'1'}
for (const name of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete gitEnv[name]

function git(...args:string[]) {
  return execFileSync('git',[...gitOptions,...args],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],env:gitEnv,
  }).trim()
}

// Register first so even an interrupted checkout has a known cleanup target.
async function checkout(root:string,signal:AbortSignal) {
  signal.throwIfAborted()
  const grouped = process.platform !== 'win32'
  const child = spawn('git',[...gitOptions,'restore','--source=HEAD','--staged','--worktree','--','.'],{
    cwd:root,env:gitEnv,stdio:'ignore',detached:grouped,
  })
  const stop = () => {
    if (!child.pid) return
    try {
      if (grouped) process.kill(-child.pid,'SIGKILL') // Include checkout filters.
      else child.kill()
    } catch { /* Already exited. */ }
  }
  signal.addEventListener('abort',stop)
  try {
    await new Promise<void>((resolve,reject) => {
      child.on('error',reject)
      child.on('close',code => code === 0 ? resolve() : reject(Error('Checkout failed')))
    })
  } finally {
    signal.removeEventListener('abort',stop)
  }
}

function revision(ref:string) {
  const hash = git('rev-parse','--verify','--end-of-options',ref+'^{commit}')
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw Error('Invalid revision')
  return hash
}

export type CaptureOptions = {
  mode:'record'|'check'
  file:string
  directory:string
  root?:string
  signal?:AbortSignal
}

type Capture = (options:CaptureOptions) =>
  Promise<{status:string,report?:string,baseline?:string}>

export async function compareRevisions(args:string[],capture:Capture,signal:AbortSignal) {
  const [from,to,file,report,authorization] = args
  if (!report || authorization !== '--allow-project-code') {
    throw Error('Usage: visual compare BASE HEAD fixture.json report.html --allow-project-code')
  }
  const base = revision(from), head = revision(to)
  const temp = await realpath(await mkdtemp(join(tmpdir(),'alloy-compare-')))
  const trees:string[] = []
  try {
    for (const [mode,hash] of [['record',base],['check',head]] as const) {
      signal.throwIfAborted()
      const root = join(temp,mode)
      git('worktree','add','--detach','--no-checkout',root,hash)
      trees.push(root)
      await checkout(root,signal)
      const result = await capture({mode,file,directory:temp,root,signal})
      signal.throwIfAborted()
      if (mode === 'record' && result.status === 'recorded') continue
      const {status} = result
      if (status !== 'changed' && status !== 'passed' && status !== 'unstable') return {status,base,head}
      const {html,pixels} = await renderReport(base,head,result)
      signal.throwIfAborted()
      await writeFile(report,html,{flag:'wx',mode:0o600})
      return {status,base,head,pixels}
    }
    throw Error('Incomplete comparison')
  } finally {
    await cleanUp(temp,trees)
  }
}

async function cleanUp(temp:string,trees:string[]) {
  const failures = []
  for (const root of trees) {
    try { git('worktree','remove','--force',root) }
    catch (error) { failures.push(error) }
  }
  try { await rm(temp,{recursive:true,force:true}) }
  catch (error) { failures.push(error) }
  if (failures.length) throw new AggregateError(failures,'Worktree cleanup failed')
}

function escapeText(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}

async function renderReport(base:string,head:string,result:Awaited<ReturnType<Capture>>) {
  const {status} = result
  if (status === 'passed' ? !result.baseline : !result.report) throw Error('Missing capture artifacts')
  const diff:Awaited<ReturnType<typeof compare>> & {masked?:Masked,browser?:string,unavailable?:string[]} | undefined = result.report ? JSON.parse(await readFile(result.report,'utf8')) : undefined
  const pixels:number = diff?.pixels ?? 0
  const unstable = status === 'unstable'
  const figures = diff ? [[unstable ? 'First visit' : 'Base',diff.original],[unstable ? 'Second visit' : 'Head',diff.current],['Difference',diff.heatmap]]
    : [['Unchanged','data:image/png;base64,'+await readFile(result.baseline+'.png','base64')]]
  const evidence = diff?.findings.map(finding =>
    `<details><summary>${escapeText(finding.element)} · ${finding.pixels} pixels</summary>
<pre>${escapeText(JSON.stringify(finding,null,2))}</pre></details>`).join('') ?? ''
  const masked = diff?.masked?.map(({selector,boxes}) =>
    `<li><code>${escapeText(selector)}</code> · ${escapeText(boxes.map(box => box.join(', ')).join(' · '))}</li>`).join('')
  const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Alloy visual comparison</title>
<style>body{font:1rem system-ui;margin:3vw;background:#151725;color:white;overflow-wrap:anywhere}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:1rem}
pre{white-space:pre-wrap}details{margin:1rem 0}figure{margin:0}img{width:100%;margin-top:1rem;background:#303342}</style>
<h1>Visual comparison · ${status}</h1>
<p>Base <code>${base}</code><p>Head <code>${head}</code><p>${pixels} changed pixels</p>
${diff?.browser ? `<p>${escapeText(diff.browser)}${diff.unavailable ? ' · not available: '+escapeText(diff.unavailable.join(', ')) : ''}</p>` : ''}
${unstable ? '<p>Two visits to the same revision disagreed, so the revisions were not compared.</p>' : ''}
<main>${figures.map(([label,src]) => `<figure><figcaption>${label}</figcaption><img alt="${label}" src="${src}"></figure>`).join('')}</main>
${masked ? '<h2>Excluded regions (x, y, width, height)</h2><ul>'+masked+'</ul>' : ''}
${evidence && '<h2>Element changes</h2>'+evidence}`
  return {html,pixels}
}
