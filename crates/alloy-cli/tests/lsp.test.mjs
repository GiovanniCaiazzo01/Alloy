import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import test from 'node:test'

const artifacts = execFileSync('cargo',['build','--locked','--bin','alloy-studio','--message-format=json'],
  {encoding:'utf8'}).trim().split('\n').map(line => JSON.parse(line))
const cli = artifacts.find(item => item.target?.name === 'alloy-studio' && item.executable).executable
const pos = character => ({line:0,character})
const range = (start,end) => ({start:pos(start),end:pos(end)})
const theme = ':root { --ink: blue }'
const sheet = '/*😀*/ a{color:var(--ink);content:"var(--ink)"} /* --ink */'

function fixture(t) {
  mkdirSync('target',{recursive:true})
  const root = mkdtempSync('target/lsp-')
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const rootUri = pathToFileURL(root).href
  const uri = rootUri+'/use.css', definition = rootUri+'/theme.css'
  writeFileSync(root+'/theme.css',theme)
  writeFileSync(root+'/use.css','')
  const messages = []
  function send(method,params,id) {
    const body = JSON.stringify({jsonrpc:'2.0',method,params,id})
    messages.push('Content-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body)
  }
  send('initialize',{rootUri,capabilities:{}},0)
  send('initialized',{})
  send('textDocument/didOpen',{textDocument:{uri,version:4,text:sheet,languageId:'css'}})
  function run() {
    send('shutdown',null,99)
    send('exit')
    let output = execFileSync(cli,['lsp'],{input:messages.join(''),timeout:5000})
    const replies = new Map(), diagnostics = [], shown = []
    while (output.length) {
      const header = output.indexOf('\r\n\r\n')
      assert.ok(header > 0)
      const size = Number(/Content-Length: (\d+)/i.exec(output.toString('ascii',0,header))[1])
      const msg = JSON.parse(output.subarray(header+4,header+4+size))
      assert.equal(msg.jsonrpc,'2.0')
      if (msg.method === 'textDocument/publishDiagnostics') diagnostics.push(msg.params)
      else if (msg.method === 'window/showMessage') shown.push(msg.params)
      else replies.set(msg.id,msg)
      output = output.subarray(header+4+size)
    }
    assert.equal(replies.get(99).result,null)
    return {replies,diagnostics,messages:shown}
  }
  return {root,rootUri,send,run,uri,definition,at:{textDocument:{uri},position:pos(21)}}
}

test('rename edits only indexed names with open and closed document versions', t => {
  const {root,send,run,at,uri,definition} = fixture(t)
  send('textDocument/rename',{...at,newName:'--text'},1)
  const {replies} = run()
  const changes = replies.get(1).result.documentChanges
  assert.deepEqual(changes.map(c => c.textDocument.uri).sort(),[definition,uri].sort())
  for (const {textDocument,edits} of changes) {
    const open = textDocument.uri === uri
    assert.equal(textDocument.version,open ? 4 : null)
    assert.deepEqual(edits,[{range:open ? range(19,24) : range(8,13),newText:'--text'}])
    const before = open ? sheet : theme
    const [{range:{start,end},newText}] = edits
    assert.equal(before.slice(0,start.character)+newText+before.slice(end.character),before.replace('--ink','--text'))
  }
  assert.equal(readFileSync(root+'/use.css','utf8'),'')
  assert.equal(readFileSync(root+'/theme.css','utf8'),theme)
})

test('navigation and completions follow the applied rename and ignore stale updates', t => {
  const {send,run,at,uri,definition} = fixture(t)
  send('textDocument/didOpen',{textDocument:{uri:definition,text:theme,version:1,languageId:'css'}})
  const change = (uri,version,text) => send('textDocument/didChange',{textDocument:{uri,version},contentChanges:[{text}]})
  change(definition,2,theme.replace('--ink','--text'))
  change(uri,6,sheet.replace('--ink','--text'))
  change(uri,5,sheet)
  send('textDocument/definition',at,1)
  send('textDocument/references',{...at,context:{includeDeclaration:false}},2)
  send('textDocument/hover',at,3)
  send('textDocument/completion',at,4)
  send('textDocument/rename',{...at,newName:'--next'},5)
  send('textDocument/rename',{...at,newName:'--bad; value'},6)
  send('textDocument/rename',{...at,position:pos(39),newName:'--no'},7)
  const {replies} = run()
  assert.deepEqual(replies.get(1).result,[{uri:definition,range:range(8,14)}])
  assert.deepEqual(replies.get(2).result,[{uri,range:range(19,25)}])
  assert.match(replies.get(3).result.contents.value,/--text: blue/)
  assert.deepEqual(replies.get(4).result.map(item => item.label),['--text'])
  assert.deepEqual(replies.get(5).result.documentChanges.map(c => c.textDocument.version).sort(),[2,6])
  assert.equal(replies.get(6).error.code,-32602)
  assert.equal(replies.get(7).result,null)
})

test('missing reference offers a versioned quick fix and diagnostics clear after applying it', t => {
  const {send,run,uri} = fixture(t)
  const textDocument = {uri}
  send('textDocument/didChange',{textDocument:{uri,version:5},contentChanges:[{text:sheet.replace('--ink','--inkk')}]})
  const request = {textDocument,range:range(21,21),context:{diagnostics:[]}}
  send('textDocument/codeAction',request,1)
  send('textDocument/didChange',{textDocument:{uri,version:6},contentChanges:[{text:sheet}]})
  send('textDocument/codeAction',request,2)
  send('textDocument/didClose',{textDocument})
  const {replies,diagnostics} = run()
  const problem = diagnostics.find(d => d.uri === uri && d.version === 5)
  assert.equal(problem.diagnostics[0].code,'missing-reference')
  assert.deepEqual(problem.diagnostics[0].range,range(19,25))
  const [fix] = replies.get(1).result
  assert.equal(fix.kind,'quickfix')
  assert.deepEqual(fix.edit.documentChanges,[{textDocument:{uri,version:5},edits:[{range:range(19,25),newText:'--ink'}]}])
  assert.deepEqual(diagnostics.find(d => d.version === 6).diagnostics,[])
  assert.deepEqual(replies.get(2).result,[])
  assert.deepEqual(diagnostics.at(-1),{uri,diagnostics:[]})
})

test('rename tracks nested fallbacks across lines without changing comments inside var()', t => {
  const {send,run,at,uri} = fixture(t)
  const text = 'a { color: var(/* --ink */\r\n --ink, var(--ink)) }'
  send('textDocument/didChange',{textDocument:{uri,version:7},contentChanges:[{text}]})
  send('textDocument/rename',{...at,position:{line:1,character:13},newName:'--fg'},1)
  const {replies} = run()
  const {edits} = replies.get(1).result.documentChanges.find(c => c.textDocument.uri === uri)
  assert.deepEqual(edits.map(e => e.range.start),[{line:1,character:1},{line:1,character:12}])
})

test('an editor refuses an edit made for an older version', t => {
  const {send,run,at,uri} = fixture(t)
  send('textDocument/rename',{...at,newName:'--text'},1)
  const newer = sheet.replace('a{','a {')
  send('textDocument/didChange',{textDocument:{uri,version:5},contentChanges:[{text:newer}]})
  send('textDocument/rename',{...at,position:pos(22),newName:'--text'},2)
  const {replies} = run()
  // Like an editor: apply an edit only to the version it names.
  const open = {version:5,text:newer}
  const apply = id => {
    const {textDocument,edits:[{range:{start,end},newText}]} =
      replies.get(id).result.documentChanges.find(c => c.textDocument.uri === uri)
    if (textDocument.version !== open.version) return 'refused'
    return open.text.slice(0,start.character)+newText+open.text.slice(end.character)
  }
  assert.equal(apply(1),'refused')
  assert.equal(apply(2),newer.replace('--ink','--text'))
})

test('unsupported documents say so, and rename names the files it leaves alone', t => {
  const {root,rootUri,send,run,at} = fixture(t)
  writeFileSync(root+'/Card.tsx','export const Card = () => <p style={{color:"var(--ink)"}}/>')
  writeFileSync(root+'/other.scss','.a { color: var(--ink-soft) }')
  const open = (uri,languageId) => send('textDocument/didOpen',{textDocument:{uri,version:1,text:'a{color:var(--gone)}',languageId}})
  open(rootUri+'/Card.tsx','typescriptreact')
  open('file:///elsewhere/x.css','css')
  send('textDocument/didClose',{textDocument:{uri:rootUri+'/Card.tsx'}})
  send('textDocument/rename',{...at,newName:'--text'},1)
  const {replies,diagnostics,messages} = run()
  const reported = uri => diagnostics.find(d => d.uri === uri).diagnostics
  const [card,...more] = reported(rootUri+'/Card.tsx')
  assert.deepEqual([card.code,more],['unsupported',[]])
  assert.match(card.message,/only \.css files/)
  assert.match(reported('file:///elsewhere/x.css')[0].message,/outside the files/)
  assert.equal(replies.get(1).result.documentChanges.length,2)
  assert.equal(messages.length,1)
  assert.match(messages[0].message,/also appears in Card\.tsx\.$/)
})

test('the server and a graph see the same saved tokens, and the server writes nothing', t => {
  const {root,rootUri,send,run} = fixture(t)
  writeFileSync(root+'/use.css',sheet)
  send('textDocument/didClose',{textDocument:{uri:rootUri+'/use.css'}})
  send('textDocument/completion',{textDocument:{uri:rootUri+'/use.css'},position:pos(21)},1)
  const names = run().replies.get(1).result.map(item => item.label)
  const graph = JSON.parse(execFileSync(cli,['analyze',root,'--graph']))
  assert.deepEqual(names,graph.nodes.filter(node => node.startsWith('--')).sort())
  assert.deepEqual(readdirSync(root).sort(),['theme.css','use.css'])
})
