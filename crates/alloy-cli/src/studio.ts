import { createInterface } from 'node:readline'
import type { StudioRequest, StudioEvent, PatchRequest, SourceEdit, Definition } from "../../../src/studioProtocol.ts"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { closeSync, constants, fstatSync, openSync, readSync, readFileSync, realpathSync, statSync, ftruncateSync, writeSync } from "node:fs"
import type { Duplex } from "node:stream"
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { pathToFileURL } from 'node:url'
import { basename, join, relative, toNamespacedPath } from 'node:path'

const [, cli, directory, size, inspector] = process.argv
// Rust canonical paths on Windows use a namespace prefix that Node removes.
const root = process.platform === 'win32' ? realpathSync(directory) : directory
if (toNamespacedPath(root) !== toNamespacedPath(directory)) throw Error('Workspace changed')
const selected = statSync(root,{bigint:true})
const html = Buffer.alloc(Number(size))
let offset = 0
process.stdin.on('end', shutdown)
process.stdin.on('data', chunk => {
  offset += chunk.copy(html,offset)
  if (offset === html.length) server.listen(0,'127.0.0.1', () => {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Missing local address')
    origin = 'http://127.0.0.1:' + address.port
    console.log(origin + '/#' + token)
  })
})

const token = randomBytes(32).toString('hex')
let origin: string
function local(req: IncomingMessage) {
  return 'http://' + req.headers.host === origin &&
    (req.headers.origin === undefined || req.headers.origin === origin)
}

const server = createServer(async (req,res) => {
  if (!local(req)) return res.writeHead(403).end()
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'self' ws://" + req.headers.host + "; frame-ancestors 'none'; base-uri 'none'")
  if (req.url === '/' && req.method === 'GET') {
    return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
  }
  if (req.url !== '/api' && req.url !== '/patch') return res.writeHead(404).end()
  if (req.headers.authorization !== 'Bearer '+token) return res.writeHead(401).end()
  res.setHeader('Content-Type','application/json')
  if (req.method === 'GET' && req.url === '/api') return res.end(JSON.stringify(state))
  if (req.method !== 'POST') return res.writeHead(405).end()
  try {
    req.setEncoding('utf8')
    let body = ''
    for await (const chunk of req) {
      body += chunk
      if (Buffer.byteLength(body) > (req.url === '/patch' ? 65536 : 1024)) return res.writeHead(413).end()
    }
    if (req.url === '/patch') {
      const request = JSON.parse(body)
      const previous = state
      try {
        return res.end(JSON.stringify(patch(request)))
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Source patch failed'
        // The socket update may arrive after the user discards the draft.
        const index = request?.type === 'rebase' && previous !== state ? state : undefined
        return res.writeHead(409).end(JSON.stringify({error:message,index}))
      }
    }
    const request = parseRequest(body)
    if (request?.type === 'orbit' && request.action !== 'open') {
      const {orbit} = await import(pathToFileURL(inspector).href)
      const result = await orbit(request)
      return res.writeHead(result.code).end(JSON.stringify(result.body))
    }
    if (request?.type === 'inspect' || request?.type === 'orbit') {
      const target = typeof request.url === 'string' && URL.parse(request.url)
      if (request.authorized !== true || !target || target.protocol !== 'http:' ||
          !['localhost','127.0.0.1','[::1]'].includes(target.hostname) ||
          target.username || target.password || target.port === new URL(origin).port) {
        return res.writeHead(403).end(JSON.stringify({error:'Authorize a local HTTP page outside Studio.'}))
      }
      if (request.type === 'inspect' && (typeof request.selector !== 'string' || !request.selector.trim())) {
        return res.writeHead(400).end(JSON.stringify({error:'Enter a CSS selector.'}))
      }
      try {
        // Resolve Playwright only from the trusted Alloy installation.
        const {inspect,orbit}: typeof import('./inspect.ts') = await import(pathToFileURL(inspector).href)
        const result = request.type === 'orbit' ? await orbit(request,target) : await inspect(target,request.selector)
        return res.writeHead(result.code).end(JSON.stringify(result.body))
      } catch {
        return res.writeHead(503).end(JSON.stringify({
          error:'Check the Alloy dependencies and install matching Playwright Chromium and its system libraries.',
        }))
      }
    }
    const result = dispatch(request)
    res.writeHead(result.code).end(JSON.stringify(result.event))
  } catch {
    res.writeHead(400).end()
  }
})

const workspace = {root,id:randomBytes(16).toString('hex'), workspace:basename(root) || root}
let state: StudioEvent = {...workspace,sequence:0,status:'idle',stale:false}
let worker: ChildProcess | undefined
const clients = new Set<Duplex>()

function publish(status: StudioEvent['status'], snapshot = state.snapshot, error?: string, registry = state.registry) {
  state = {...workspace, sequence:(state.sequence ?? 0)+1, registry, status, snapshot, error,
    stale:status !== 'ready' && (!!snapshot || (!!registry && status !== 'linking'))}
  const message = frame(JSON.stringify(state))
  for (const socket of clients) {
    if (socket.writableNeedDrain) socket.destroy()
    else socket.write(message)
  }
}

function cancel() {
  const running = worker
  worker = undefined
  if (!running?.pid) return
  // The graph command starts Python and Node descendants in this group.
  try {
    if (process.platform === 'win32') spawnSync('taskkill.exe',['/pid',String(running.pid),'/T','/F'])
    else process.kill(-running.pid, 'SIGKILL')
  } catch {
    // Already exited before the close event.
  }
}

function shutdown() {
  cancel()
  process.exit()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

function checkRoot() {
  const current = statSync(root,{bigint:true})
  if (current.dev !== selected.dev || current.ino !== selected.ino || realpathSync(root) !== root) {
    throw Error('Workspace changed')
  }
}

const graphArgs = ['analyze',root,'--graph']
const scanEnv = {...process.env,ALLOY_STUDIO_SCAN:'1'}
const prefix = 'studio:linking '

function index() {
  publish('indexing')
  try {
    checkRoot()
    const job = spawn(cli,graphArgs, {
      detached:process.platform !== 'win32', stdio:['ignore','pipe','pipe'],
      env:scanEnv,
    })
    worker = job
    createInterface({input:job.stderr}).on('line', line => {
      if (worker !== job || !line.startsWith(prefix)) return
      try {
        publish('linking',state.snapshot,undefined,JSON.parse(line.slice(prefix.length)))
      } catch {
        cancel()
        publish('error',state.snapshot,'Cannot read the registry. Retry indexing.')
      }
    })
    const chunks: Buffer[] = []
    job.stdout.on('data', chunk => chunks.push(chunk))
    let failedToStart = false
    job.on('error', () => { failedToStart = true })
    job.on('close', code => {
      if (worker !== job) return
      worker = undefined
      if (failedToStart) return publish('error',state.snapshot,'Cannot start the analyzer. Check the installation and retry.')
      try {
        if (code !== 0) throw Error()
        publish('ready', JSON.parse(Buffer.concat(chunks).toString()))
      } catch {
        publish('error',state.snapshot,'Indexing failed. Check workspace configuration and retry.')
      }
    })
  } catch {
    publish('error',state.snapshot,'Workspace unavailable. Restore the directory and retry.')
  }
}

function parseRequest(body: string) {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

function dispatch(request: StudioRequest | undefined) {
  const reject = (code:number,error:string) => ({
    code,event:{...state,status:'error',error} satisfies StudioEvent,
  })
  if (request === undefined) return reject(400,'Expected JSON')
  if (!request || !['index','cancel'].includes(request.type)) return reject(400,'Unknown request')
  // Only the launch directory is addressable. Never join client input to it.
  if ('path' in request && request.path !== '.') return reject(403,'Outside selected workspace')
  if (request.type === 'index' && !worker) index()
  if (request.type === 'cancel' && worker) {
    cancel()
    publish('cancelled')
  }
  return {code:200,event:state}
}

function frame(text: string) {
  const data = Buffer.from(text)
  const size = data.length
  const head = Buffer.alloc(size < 126 ? 2 : size <= 65535 ? 4 : 10)
  head[0] = 0x81
  head[1] = head.length === 2 ? size : head.length === 4 ? 126 : 127
  if (head.length === 4) head.writeUInt16BE(size,2)
  if (head.length === 10) head.writeBigUInt64BE(BigInt(size),2)
  return Buffer.concat([head,data])
}

server.on('upgrade',(req,socket,head) => {
  const key = req.headers['sec-websocket-key']
  if (!local(req) || req.headers.origin !== origin || req.method !== 'GET' ||
      req.url !== '/events' || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      req.headers['sec-websocket-version'] !== '13' || !key || !/^[\w+/]{22}==$/.test(key) ||
      req.headers['sec-websocket-protocol'] !== token) {
    return socket.destroy()
  }
  const accept = createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.write(['HTTP/1.1 101 Switching Protocols','Upgrade: websocket','Connection: Upgrade',
    'Sec-WebSocket-Accept: '+accept,'Sec-WebSocket-Protocol: '+token,'',''].join('\r\n'))
  clients.add(socket)
  socket.on('error',() => socket.destroy())
  socket.on('close',() => clients.delete(socket))
  socket.on('end',() => socket.end())
  socket.write(frame(JSON.stringify(state)))

  // Commands fit in one short, masked text frame. Reject extensions,
  // fragmentation and larger payloads before buffering their contents.
  let pending = Buffer.alloc(0)
  function receive(chunk: Buffer) {
    pending = Buffer.concat([pending,chunk])
    while (pending.length >= 2) {
      const opcode = pending[0]
      const size = pending[1] & 127
      if (!(pending[1] & 128) || size > 125 || ![0x81,0x88,0x89,0x8a].includes(opcode)) {
        return socket.destroy()
      }
      if (pending.length < 6 + size) return
      const data = pending.subarray(6,6+size)
      for (let i=0;i<size;i++) data[i] ^= pending[2+i%4]
      pending = pending.subarray(6+size)
      if (opcode === 0x88) return socket.end(Buffer.from([0x88,0]))
      if (opcode === 0x89) socket.write(Buffer.concat([Buffer.from([0x8a,size]),data]))
      if (opcode === 0x81) {
        const result = dispatch(parseRequest(data.toString()))
        if (result.code !== 200) socket.write(frame(JSON.stringify(result.event)))
      }
    }
  }
  socket.on('data',receive)
  receive(head)
})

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
  if (fresh) publish('ready',fresh.snapshot,undefined,registry)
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
    publish('ready',snapshot,undefined,registry)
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
  if (worker || state.status !== 'ready') throw Error('Wait for a complete index')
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
