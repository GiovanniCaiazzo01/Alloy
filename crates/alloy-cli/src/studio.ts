// Edits CSS files and drives a browser for the Rust server, which owns the
// session and the workspace state. Each input line is one request and gets one
// output line with the same id. Requests are already authenticated.
import { createInterface } from 'node:readline'
import type { StudioEvent, PatchRequest, InspectRequest, OrbitAction, SourceEdit, Definition } from "../../../src/studioProtocol.ts"
import { spawnSync } from "node:child_process"
import { closeSync, constants, fstatSync, openSync, readSync, readFileSync, realpathSync, statSync, ftruncateSync, writeSync } from "node:fs"
import { createHash, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { join, relative } from 'node:path'

const [, cli, root, origin, inspector] = process.argv
const selected = statSync(root,{bigint:true})
let state: StudioEvent

// Ctrl+C reaches every process in the terminal. Finish or roll back an edit
// that is being verified. Closing standard input then ends this process.
for (const signal of ['SIGHUP','SIGINT','SIGTERM'] as const) process.on(signal,() => {})
process.stdout.on('error',() => process.exit())

createInterface({input:process.stdin}).on('line', async line => {
  const {id,type,...message} = JSON.parse(line)
  const reply = type === 'patch' ? edit(message.request,message.state) : await inspection(message.request)
  process.stdout.write(JSON.stringify({id,...reply}) + '\n')
}).on('close', () => process.exit())

function edit(request: PatchRequest, current: StudioEvent) {
  state = current
  const changed = () => state === current ? undefined : state
  try {
    const body = patch(request)
    return {code:200,body,state:changed()}
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Source patch failed'
    // The socket update may arrive after the user discards the draft.
    const index = request?.type === 'rebase' ? changed() : undefined
    return {code:409,body:{error:message,index},state:changed()}
  }
}

async function inspection(request: InspectRequest | ({type:'orbit'} & OrbitAction)) {
  const reject = (code:number,error:string) => ({code,body:{error}})
  try {
    // Resolve Playwright only from the trusted Alloy installation.
    const load = (): Promise<typeof import('./inspect.ts')> => import(pathToFileURL(inspector).href)
    if (request.type === 'orbit' && request.action !== 'open') return await (await load()).orbit(request)
    const target = typeof request.url === 'string' && URL.parse(request.url)
    if (request.authorized !== true || !target || target.protocol !== 'http:' ||
        !['localhost','127.0.0.1','[::1]'].includes(target.hostname) ||
        target.username || target.password || target.port === new URL(origin).port) {
      return reject(403,'Authorize a local HTTP page outside Studio.')
    }
    if (request.type === 'orbit') return await (await load()).orbit(request,target)
    if (typeof request.selector !== 'string' || !request.selector.trim()) return reject(400,'Enter a CSS selector.')
    if (![undefined,'light','dark'].includes(request.theme)) return reject(400,'Choose a light or dark color scheme.')
    return await (await load()).inspect(target,request.selector,request.theme)
  } catch {
    return reject(503,'Check the Alloy dependencies and install matching Playwright Chromium and its system libraries.')
  }
}

function publish(snapshot: StudioEvent['snapshot'], registry: Definition[]) {
  state = {...state,sequence:(state.sequence ?? 0)+1,registry,status:'ready',snapshot,error:undefined,stale:false}
}

function checkRoot() {
  const current = statSync(root,{bigint:true})
  if (current.dev !== selected.dev || current.ino !== selected.ino || realpathSync(root) !== root) {
    throw Error('Workspace changed')
  }
}

const graphArgs = ['analyze',root,'--graph']
const scanEnv = {...process.env,ALLOY_STUDIO_SCAN:'1'}
const prefix = 'studio:linking '

// Only the analyzer supplies file paths and byte offsets. Clients review a
// complete batch and can commit it only by its opaque, single-use id.
type Change = {file:string, before:Buffer, after:Buffer}
type Batch = {id:string, changes:Change[], edits:SourceEdit[], original?:Map<string,number>}
let preview: Batch | undefined
let undo: Batch | undefined
const changed = 'Source changed. Rebase the draft before applying.'
const digest = (data:Buffer) => createHash('sha256').update(data).digest('hex')

function scan() {
  checkRoot()
  const result = spawnSync(cli,graphArgs, {
    env:scanEnv, encoding:'utf8', maxBuffer:64*1024*1024,
  })
  const entries = result.stderr?.split('\n').find(line => line.startsWith(prefix))
  if (result.status !== 0 || !entries) throw Error('Project verification failed')
  const registry:Definition[] = JSON.parse(entries.slice(prefix.length))
  const snapshot:NonNullable<StudioEvent['snapshot']> = JSON.parse(result.stdout)
  return {registry,snapshot}
}

function openSource(file:string) {
  checkRoot()
  const path = join(root,file)
  if (!file.endsWith('.css') || relative(root,path) !== file || realpathSync(path) !== path) throw Error(changed)
  const fd = openSync(path,constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = fstatSync(fd,{bigint:true})
    const current = statSync(path,{bigint:true})
    if (!opened.isFile() || opened.nlink !== 1n || opened.ino !== current.ino ||
        opened.dev !== current.dev || realpathSync(path) !== path) throw Error(changed)
    return {fd, data:readFileSync(fd)}
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

function readSource(file:string) {
  const {fd,data} = openSource(file)
  closeSync(fd)
  return data
}

function target(item:Definition, edit:SourceEdit) {
  return item.source.file === edit.file && item.name === edit.name && item.context === edit.context
}

function plan(edits:SourceEdit[], rebase:boolean) {
  if (!Array.isArray(edits) || !edits.length) throw Error('Empty patch')
  const fresh = rebase ? scan() : undefined
  const registry = fresh?.registry ?? state.registry ?? []
  // Discard must load current values even when the draft conflicts.
  if (fresh) publish(fresh.snapshot,registry)
  const groups = new Map<string,Definition[]>()
  const replacements = new Map<Definition,string>()
  const diff = edits.map(edit => {
    const matches = registry.filter(d => d.range && target(d,edit))
    const item = matches[0]
    const range = item?.range
    if (matches.length !== 1 || !range || replacements.has(item) || range.value !== edit.before)
      throw Error('Conflicting or missing declaration. Review the current source.')
    if (!rebase && range.revision !== edit.revision) throw Error(changed)
    const value = edit.after
    if (typeof value !== 'string' || !value.trim() || value.trim() !== value ||
        value === range.value || /[{};\r\n\0]|\/\*/.test(value) || range.value.includes('/*'))
      throw Error('Expected a new single CSS value without comments')
    replacements.set(item,value)
    const file = item.source.file
    if (!groups.has(file)) groups.set(file,[])
    groups.get(file)!.push(item)
    return {...edit,revision:range.revision}
  })
  const changes = Array.from(groups, ([file,items]) => {
    const before = readSource(file)
    const revision = digest(before)
    let after = before
    let limit = before.length
    for (const item of items.sort((a,b) => b.range!.start - a.range!.start)) {
      const range = item.range!
      if (revision !== range.revision || range.end > limit ||
          before.toString('utf8',range.start,range.end) !== range.value) throw Error(changed)
      after = Buffer.concat([after.subarray(0,range.start),Buffer.from(replacements.get(item)!),after.subarray(range.end)])
      limit = range.start
    }
    return {file,before,after}
  })
  const id = randomBytes(16).toString('hex')
  preview = {id,changes,edits:diff}
  // Keep the review registry at its existing key without sending it twice.
  const index = fresh ? {...state,registry:undefined} : undefined
  return {id,edits:diff,registry:fresh?.registry,index}
}

type PendingWrite = {fd:number, change:Change, expected:Buffer}

function checkContents(fd:number, expected:Buffer) {
  const data = Buffer.alloc(expected.length)
  if (fstatSync(fd).size !== data.length ||
      readSync(fd,data,0,data.length,0) !== data.length || !data.equals(expected))
    throw Error(changed)
}

function replace(entry:PendingWrite, data:Buffer) {
  const {fd} = entry
  let offset = 0
  while (offset < data.length) {
    checkContents(fd,entry.expected)
    const count = writeSync(fd,data,offset,data.length-offset,offset)
    if (!count) throw Error('Short write')
    offset += count
    entry.expected = Buffer.concat([data.subarray(0,offset),entry.expected.subarray(offset)])
  }
  // An editor can save between our write and truncation of the old suffix.
  if (entry.expected.length > data.length) {
    checkContents(fd,entry.expected)
    ftruncateSync(fd,data.length)
    entry.expected = data
  }
}

function diagnostics({snapshot,registry}:ReturnType<typeof scan>) {
  const counts = new Map<string,number>()
  for (const {source,node,reason} of snapshot.incomplete) {
    const key = JSON.stringify([source.file,node,reason])
    counts.set(key,(counts.get(key) ?? 0) + 1)
  }
  // Graph diagnostics collapse missing definitions by name. Count each
  // affected declaration as well so a second broken alias cannot hide.
  const missing = new Set(snapshot.incomplete.filter(issue => issue.reason === 'missing token definition')
    .map(issue => issue.node))
  for (const item of registry) {
    for (const name of item.references ?? []) {
      if (!missing.has(name)) continue
      const key = JSON.stringify([item.source.file,item.context,item.name,name])
      counts.set(key,(counts.get(key) ?? 0) + 1)
    }
  }
  return counts
}

function commitBatch({changes,edits,original}:Batch) {
  for (const change of changes) {
    if (!readSource(change.file).equals(change.before)) throw Error(changed)
  }
  const baseline = diagnostics(scan())
  const written: PendingWrite[] = []
  try {
    for (const change of changes) {
      const {fd,data} = openSource(change.file)
      if (!data.equals(change.before)) {
        closeSync(fd)
        throw Error(changed)
      }
      const entry = {fd,change,expected:data}
      written.push(entry)
      replace(entry,change.after)
    }
    const {snapshot,registry} = scan()
    for (const [key,count] of diagnostics({snapshot,registry})) {
      // Undo may restore old diagnostics or retain unrelated ones already on disk.
      if (count > Math.max(baseline.get(key) ?? 0, original?.get(key) ?? 0)) throw Error('Project verification failed. Check token references and syntax.')
    }
    for (const edit of edits) {
      if (!registry.some(d => target(d,edit) && d.range?.value === edit.after)) throw Error('Source verification failed')
    }
    for (const change of changes) {
      if (!readSource(change.file).equals(change.after) ||
          !registry.some(d => d.source.file === change.file && d.range?.revision === digest(change.after)))
        throw Error(changed)
    }
    publish(snapshot,registry)
    return baseline
  } catch (error) {
    const failed = []
    for (const entry of written.reverse()) {
      try {
        replace(entry,entry.change.before)
        checkContents(entry.fd,entry.change.before)
      } catch {
        failed.push(entry.change.file)
      }
    }
    if (failed.length) throw Error('Rollback conflict. Review these files: ' + failed.join(', '), {cause:error})
    throw error
  } finally {
    for (const {fd} of written) closeSync(fd)
  }
}

function patch(request:PatchRequest) {
  if (request.type === 'preview' || request.type === 'rebase') return plan(request.edits,request.type === 'rebase')
  if (Object.keys(request).some(key => key !== 'type' && key !== 'id')) throw Error('Apply or undo the entire review by id')
  const batch = request.type === 'apply' ? preview : request.type === 'undo' ? undo : undefined
  if (!batch || !('id' in request) || request.id !== batch.id) throw Error('Review expired')
  const original = commitBatch(batch)
  preview = undefined
  undo = request.type === 'apply' ? {
    id:randomBytes(16).toString('hex'),
    original,
    edits:batch.edits.map(edit => ({...edit,before:edit.after,after:edit.before})),
    changes:batch.changes.map(({file,before,after}) => ({file,before:after,after:before})),
  } : undefined
  return {id:undo?.id,index:state}
}
