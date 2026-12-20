import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {localIndex} from './incremental.mjs'
import {lint} from './lint.mjs'
import {cssIndex} from './tokens.mjs'

const executable = process.argv[2]
const open = new Map()
let root, packages, cache, symbols, shutdown = false
const uriFor = file => pathToFileURL(join(root,file)).href

function send(message) {
  const body = JSON.stringify({jsonrpc:'2.0',...message})
  process.stdout.write('Content-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body)
}

// Rust reports UTF-8 byte spans for whole declarations and var() calls.
// Only the identifier inside each span is editable.
function coordinates(input) {
  const starts = [0]
  for (let i=0; i<input.length; i++) {
    if (input[i] === 13 && input[i+1] === 10) i++
    if (input[i] === 13 || input[i] === 10) starts.push(i+1)
  }
  return offset => {
    let line = 0, high = starts.length
    while (line+1 < high) {
      const mid = Math.floor((line+high)/2)
      if (starts[mid] <= offset) line = mid
      else high = mid
    }
    return {line,character:input.toString('utf8',starts[line],offset).length}
  }
}

function publish(uri,version,diagnostics) {
  send({method:'textDocument/publishDiagnostics',params:{uri,version,diagnostics}})
}

function refresh(discover = true) {
  symbols = []
  if (discover) {
    const discovery = JSON.parse(execFileSync(executable,['discover',root],{maxBuffer:64*1024*1024}))
    packages = [discovery.workspace,...discovery.packages].filter(Boolean)
    cache = localIndex(root,executable,packages,{})
  }
  const inputs = new Map()
  function read(file) {
    const doc = open.get(uriFor(file))
    const input = doc ? Buffer.from(doc.text) : readFileSync(join(root,file))
    inputs.set(file,{input,position:coordinates(input)})
    return input
  }
  // Unsaved buffers must never enter the persistent CLI cache.
  const memo = (file,input,compute) => open.has(uriFor(file)) ? compute() : cache(file,input,compute)
  const index = cssIndex(executable,packages,read,undefined,memo)
  const locations = new Map()
  function add({name,source,nameStart = source.byteStart},definition) {
    const {file,byteStart,byteEnd} = source
    const {input,position} = inputs.get(file)
    const span = input.toString('utf8',byteStart,byteEnd)
    if (!/^--[\w-]+$/.test(name) || nameStart < byteStart || nameStart+name.length > byteEnd ||
        input.toString('utf8',nameStart,nameStart+name.length) !== name) return
    const start = position(nameStart)
    const end = {...start,character:start.character+name.length}
    const item = {name,definition,span,location:{uri:uriFor(file),range:{start,end}}}
    locations.set(source,item)
    symbols.push(item)
  }
  index.bindings.forEach(item => add(item,true))
  index.references.forEach(item => add(item,false))

  const diagnostics = new Map([...open.keys()].map(uri => [uri,[]]))
  const {findings} = lint(root,{},[],index,[],new Set(),new Map())
  for (const {source,rule,detail} of findings) {
    const item = locations.get(source)
    if (!item || !diagnostics.has(item.location.uri)) continue
    const diagnostic = {range:item.location.range,severity:2,source:'alloy',code:rule,
      message:rule+' — '+detail}
    diagnostics.get(item.location.uri).push(diagnostic)
    if (rule === 'missing-reference') item.problem = diagnostic
  }
  for (const {source:{file,byteStart,byteEnd},reason} of index.incomplete) {
    const {position} = inputs.get(file)
    diagnostics.get(uriFor(file))?.push({range:{start:position(byteStart),end:position(byteEnd)},
      severity:2,source:'alloy',code:'incomplete',message:reason})
  }
  for (const [uri,list] of diagnostics) publish(uri,open.get(uri).version,list)
}

function workspaceEdit(items,newText) {
  const changes = new Map()
  for (const {location:{uri,range}} of items) {
    if (!changes.has(uri)) changes.set(uri,{textDocument:{uri,version:open.get(uri)?.version ?? null},edits:[]})
    changes.get(uri).edits.push({range,newText})
  }
  return {documentChanges:[...changes.values()]}
}

function handle(method,params) {
  if (method === 'initialize') {
    root = fileURLToPath(params.rootUri ?? params.workspaceFolders?.[0]?.uri)
    return {capabilities:{textDocumentSync:{openClose:true,change:1,save:true},renameProvider:true,codeActionProvider:true,
      completionProvider:{triggerCharacters:['-']},definitionProvider:true,referencesProvider:true,hoverProvider:true}}
  }
  if (method === 'shutdown') { shutdown = true; return null }
  if (method === 'initialized') return
  const doc = params?.textDocument
  const previous = open.get(doc?.uri)
  if (method === 'textDocument/didOpen') {
    open.set(doc.uri,doc)
    return refresh()
  }
  if (method === 'textDocument/didChange') {
    if (!previous || doc.version <= previous.version) return
    const change = params.contentChanges.at(-1)
    if (!change || change.range) throw new Error('Expected full document sync')
    open.set(doc.uri,{...doc,text:change.text})
    return refresh(false)
  }
  if (method === 'textDocument/didClose') {
    open.delete(doc.uri)
    publish(doc.uri,undefined,[])
    return refresh()
  }
  if (method === 'textDocument/didSave' || method === 'workspace/didChangeWatchedFiles') return refresh()
  if (method.startsWith('$/')) return
  const names = [...new Set(symbols.filter(s => s.definition).map(s => s.name))].sort()
  if (method === 'textDocument/completion') return names.map(label => ({label,kind:6}))
  if (method === 'textDocument/codeAction') {
    const before = (a,b) => a.line < b.line || (a.line === b.line && a.character < b.character)
    const actions = []
    for (const item of symbols) {
      const {uri,range} = item.location
      if (!item.problem || uri !== doc.uri || before(params.range.end,range.start) ||
          before(range.end,params.range.start)) continue
      for (const name of names) actions.push({title:'Replace '+item.name+' with '+name,
        kind:'quickfix',diagnostics:[item.problem],edit:workspaceEdit([item],name)})
    }
    return actions
  }
  if (!params?.position) throw Object.assign(new Error('Unknown method'),{code:-32601})
  const {line,character} = params.position
  const hit = symbols.find(({location:{uri,range:{start,end}}}) =>
    uri === doc.uri && line === start.line && start.character <= character && character < end.character)
  if (!hit) return null
  const matches = symbols.filter(s => s.name === hit.name)
  const definitions = matches.filter(s => s.definition)
  if (method === 'textDocument/definition') return definitions.map(s => s.location)
  if (method === 'textDocument/references')
    return matches.filter(s => !s.definition || params.context.includeDeclaration).map(s => s.location)
  if (method === 'textDocument/hover') {
    const value = definitions.map(s => s.span).join('\n') || hit.name
    return {contents:{kind:'plaintext',value},range:hit.location.range}
  }
  if (method === 'textDocument/rename') {
    if (!/^--[\w-]+$/.test(params.newName) || symbols.some(s => s.name === params.newName))
      throw new Error('Expected a new CSS custom property name')
    return workspaceEdit(matches,params.newName)
  }
  throw Object.assign(new Error('Unknown method'),{code:-32601})
}

let buffer = Buffer.alloc(0)
for await (const chunk of process.stdin) {
  buffer = Buffer.concat([buffer,chunk])
  while (true) {
    const split = buffer.indexOf('\r\n\r\n')
    if (split < 0) break
    const length = Number(/^Content-Length:\s*(\d+)\s*$/im.exec(buffer.toString('ascii',0,split))?.[1])
    if (!Number.isSafeInteger(length)) throw new Error('Invalid Content-Length')
    const end = split+4+length
    if (buffer.length < end) break
    const body = buffer.toString('utf8',split+4,end)
    buffer = buffer.subarray(end)
    let id = null
    try {
      const message = JSON.parse(body)
      id = message.id
      if (message.method === 'exit') {
        process.exitCode = shutdown ? 0 : 1
        break
      }
      const result = handle(message.method,message.params)
      if (id !== undefined) send({id,result})
    } catch (error) {
      if (id !== undefined) send({id,error:{code:Number.isInteger(error.code) ? error.code : -32602,message:error.message}})
      else console.error(error.message)
    }
  }
  if (process.exitCode !== undefined) break
}
