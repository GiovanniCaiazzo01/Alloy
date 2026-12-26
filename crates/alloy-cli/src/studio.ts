// Edits CSS files and drives a browser for the Rust server, which owns the
// session and the workspace state. Each input line is one request and gets one
// output line with the same id. Requests are already authenticated.
import { createInterface } from 'node:readline'
import type { StudioEvent, PatchRequest, InspectRequest, OrbitAction, SourceEdit, Definition, Candidate, Candidates, CandidateUse, Pick } from "../../../src/studioProtocol.ts"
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
      // A replaced plain declaration is covered by the file contents below.
      if (!edit.name.startsWith('--')) continue
      const found = registry.some(d => target(d,edit) && (!edit.after || d.range?.value === edit.after))
      // Undoing a new token removes its declaration.
      if (found !== Boolean(edit.after)) throw Error('Source verification failed')
    }
    for (const change of changes) {
      const indexed = registry.filter(d => d.source.file === change.file && d.range)
      if (!readSource(change.file).equals(change.after) ||
          indexed.some(d => d.range!.revision !== digest(change.after))) throw Error(changed)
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

type Sample = {file:string, context:string, property:string, value:unknown,
  line?:number, column?:number, byteStart?:number, range?:{start:number,end:number}}
type Report = {
  styles:{kind:string, role:string, contexts:number, examples:Sample[]}[]
  comparisons:{left:number, right:number, deltaEOK:number}[]
  duplicates:{components:{name:string}[], frequency:number, structure:number, sharedProps:string[]}[]
  incomplete:string[]
}

/** One value in a .css file. Typography combines several, and a token cannot carry !important. */
function editable({file,range,value}:Sample) {
  return Boolean(range) && file.endsWith('.css') && typeof value === 'string' && !/\/\*|[{};!]/.test(value)
}

let offer: {id:string, styles:{value:string, samples:Sample[]}[], files:Map<string,Buffer>} | undefined

/** Repeated values and close colors, with the bytes that they were read from. */
function candidates():Candidates {
  checkRoot()
  const result = spawnSync(cli,['analyze',root,'--suggest','--json'],{
    env:scanEnv, encoding:'utf8', maxBuffer:64*1024*1024,
  })
  if (result.status !== 0) throw Error('Cannot analyze repeated values. Reindex and retry.')
  const report:Report = JSON.parse(result.stdout)
  const files = new Map<string,Buffer>()
  for (const {file,range,value} of report.styles.flatMap(style => style.examples)) {
    if (!range || !file.endsWith('.css')) continue
    if (!files.has(file)) files.set(file,readSource(file))
    if (typeof value === 'string' && files.get(file)!.toString('utf8',range.start,range.end) !== value) throw Error(changed)
  }
  const near = new Map<number,{style:number, deltaEOK:number}[]>()
  for (const {left,right,deltaEOK} of report.comparisons) {
    for (const [from,style] of [[left,right],[right,left]]) near.set(from,[...near.get(from) ?? [],{style,deltaEOK}])
  }
  for (const list of near.values()) list.sort((a,b) => a.deltaEOK-b.deltaEOK)
  const nearest = (style:number) => near.get(style)?.[0].deltaEOK ?? Infinity
  // One use is worth showing only beside a similar color.
  const order = report.styles.map((_,i) => i)
    .filter(i => report.styles[i].examples.length > 1 || near.has(i))
    .sort((a,b) => {
      const [x,y] = [report.styles[a],report.styles[b]]
      const distance = nearest(a) === nearest(b) ? 0 : nearest(a)-nearest(b)
      return y.examples.length-x.examples.length || distance || y.contexts-x.contexts
    })
  const position = ({file,line,column,range}:Sample) => {
    if (!range || !files.has(file)) return {line,column}
    const lines = files.get(file)!.toString('utf8',0,range.start).split('\n')
    return {line:lines.length,column:lines.at(-1)!.length+1}
  }
  const taken = new Set(state.registry?.map(item => item.name))
  const text = (value:unknown) => typeof value === 'string' ? value
    : typeof value === 'object' ? Object.entries(value ?? {}).map(([key,value]) => key+': '+value).join('; ') : String(value)
  const list = order.map((i):Candidate => {
    const {kind,role,contexts,examples} = report.styles[i]
    const base = '--'+(kind === 'color' ? 'color-' : '')+role.replaceAll('.','-')
    let name = base
    for (let n = 2; taken.has(name); n++) name = base+'-'+n
    taken.add(name)
    return {
      kind,role,name,contexts,value:text(examples[0].value),
      uses:examples.map((sample):CandidateUse => ({
        file:sample.file,context:sample.context,property:sample.property,value:text(sample.value),
        editable:editable(sample),...position(sample),
      })),
      near:(near.get(i) ?? []).map(({style,deltaEOK}) => ({candidate:order.indexOf(style),deltaEOK})),
    }
  })
  offer = {
    id:randomBytes(16).toString('hex'),files,
    styles:order.map((i,at) => ({value:list[at].value,samples:report.styles[i].examples})),
  }
  // Tools can reject or rename a :root rule in a CSS module.
  const sheets = [...files.keys()].filter(file => !file.endsWith('.module.css')).sort()
  return {
    id:offer.id,candidates:list,files:sheets,incomplete:report.incomplete,
    similar:report.duplicates.map(({components,frequency,structure,sharedProps}) => ({
      names:components.map(component => component.name),uses:frequency,structure,sharedProps,
    })),
  }
}

/** Draft tokens for the selected uses only. Nothing is written before apply. */
function extract({id,file,picks}:{id:string, file:string, picks:Pick[]}) {
  if (!offer || offer.id !== id) throw Error('Candidates expired. Load them again.')
  if (!Array.isArray(picks) || !picks.length) throw Error('Select at least one candidate')
  if (!offer.files.has(file) || file.endsWith('.module.css')) throw Error('Choose a listed stylesheet')
  const names = new Set(state.registry?.map(item => item.name))
  const seen = new Set<number>()
  const edits:SourceEdit[] = []
  const slots = new Map<string,{start:number, end:number, text:string}[]>([[file,[]]])
  const definitions:string[] = []
  for (const {candidate,name,uses} of picks) {
    const style = offer.styles[candidate]
    if (!style || seen.has(candidate) || !Array.isArray(uses) || !uses.length || new Set(uses).size !== uses.length)
      throw Error('Select each candidate and use once')
    seen.add(candidate)
    if (typeof name !== 'string' || !/^--[\w-]+$/.test(name)) throw Error('Name tokens with -- and letters, digits, _ or -')
    if (names.has(name)) throw Error(name+' already exists. Choose another name.')
    names.add(name)
    edits.push({file,name,context:':root',revision:digest(offer.files.get(file)!),before:'',after:style.value})
    definitions.push(`  ${name}: ${style.value};`)
    for (const use of uses) {
      const sample = style.samples[use]
      const source = sample && offer.files.get(sample.file)
      if (!source || !sample.range || !editable(sample)) throw Error('Select uses that Studio can replace')
      const text = `var(${name})`
      if (!slots.has(sample.file)) slots.set(sample.file,[])
      slots.get(sample.file)!.push({...sample.range,text})
      edits.push({file:sample.file,name:sample.property,context:sample.context,revision:digest(source),
        before:String(sample.value),after:text})
    }
  }
  const changes = Array.from(slots,([path,items]) => {
    const before = offer!.files.get(path)!
    if (!readSource(path).equals(before)) throw Error('Source changed. Load the candidates again.')
    const parts:Buffer[] = []
    let from = 0
    for (const {start,end,text} of items.sort((a,b) => a.start-b.start)) {
      parts.push(before.subarray(from,start),Buffer.from(text))
      from = end
    }
    parts.push(before.subarray(from))
    // Append, because a rule before @import would disable the import.
    if (path === file) parts.push(Buffer.from(`${before.length && before.at(-1) !== 10 ? '\n' : ''}\n:root {\n${definitions.join('\n')}\n}\n`))
    return {file:path,before,after:Buffer.concat(parts)}
  })
  preview = {id:randomBytes(16).toString('hex'),changes,edits}
  return {id:preview.id,edits}
}

function patch(request:PatchRequest) {
  if (request.type === 'candidates') return candidates()
  if (request.type === 'extract') return extract(request)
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
