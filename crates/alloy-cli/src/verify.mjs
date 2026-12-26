import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, fchmodSync } from 'node:fs'
import { join } from 'node:path'
import { cssIndex } from './tokens.mjs'
import { lint } from './lint.mjs'

const modes = {
  read: [],
  suggest: ['suggest'],
  assisted: ['suggest','write','execute'],
  autonomous: ['suggest','write','execute'],
  ci: ['execute'],
}
const operations = ['check','suggest','apply','history','clear-history']
const stops = ['findings','invalid-arguments','write-denied','suggest-denied','execution-denied','approval-required',
  'stale-revision','fixture-required','browser-failed','verification-failed','history-disabled']
const browserChecksRun = ['accessibility','responsive','screenshot']
const revisionPattern = /^[a-f0-9]{64}$/
const stylesheet = name => typeof name === 'string' && /^[\w-][\w.-]*\.css$/.test(name)
const digest = data => createHash('sha256').update(data).digest('hex')

function snapshot(root,file) {
  if (!root.unchanged()) throw Error()
  const fd = openSync(join(root.path,file),constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) throw Error()
    const bytes = readFileSync(fd)
    const text = bytes.toString()
    if (!root.unchanged() || !Buffer.from(text).equals(bytes)) throw Error()
    return {text,revision:digest(bytes),mode:stat.mode & 0o777}
  } finally {
    closeSync(fd)
  }
}

function conflict(file,expected,actual) {
  // Evidence gathered before the change describes neither version reliably.
  return {stop:'stale-revision',conflict:{file,expected,actual},
    approval:undefined,findings:[],checks:[],results:[],sources:[]}
}

function commit(root,file,revision,css) {
  const temp = join(root.path,'.alloy-'+randomUUID())
  const fd = openSync(temp,'wx',0o600)
  let moved = false
  try {
    writeFileSync(fd,css)
    const current = snapshot(root,file)
    if (current.revision !== revision) return {...conflict(file,revision,current.revision),revision:current.revision}
    fchmodSync(fd,current.mode)
    renameSync(temp,join(root.path,file))
    moved = true
    return {applied:true,revision:digest(css),stop:null}
  } finally {
    closeSync(fd)
    if (!moved) unlinkSync(temp)
  }
}

function inspect(executable,file,css,suggest) {
  const styles = []
  const tokens = cssIndex(executable,[{styleSources:[file]}],() => Buffer.from(css),styles)
  const {findings,incomplete} = lint(null,{},styles,tokens,[],[],new Map())
  for (const {context,byteStart,byteEnd} of styles) {
    if (!context) incomplete.push({source:{file,byteStart,byteEnd},reason:'Place the declaration inside a CSS rule.'})
  }
  if (suggest) {
    const colors = new Map()
    for (const {context,property,value} of styles) {
      if (context === ':root' && property.startsWith('--') && tokens.definitions.get(property)?.length === 1)
        colors.set(value,property)
    }
    for (const finding of findings) {
      if (finding.rule !== 'hardcoded-value') continue
      const token = colors.get(finding.detail[1])
      if (token) finding.replacement = 'var('+token+')'
    }
  }
  return [
    ...incomplete.map(({source,reason}) => ({check:'validation',source,rule:'invalid-css',severity:'error',detail:reason})),
    ...findings.map(finding => ({check:'lint',...finding})),
  ]
}

function outcome(check,findings) {
  const count = findings.filter(finding => finding.check === check).length
  return {check,status:count ? 'failed' : 'passed',findings:count}
}

async function renderFixture(root,policy,css,revision,findings,sources,signal) {
  if (typeof policy.html !== 'string' || !/^[\w-][\w.-]*\.html$/.test(policy.html) ||
      (policy.baseline !== undefined && !stylesheet(policy.baseline))) return {stop:'fixture-required'}
  const html = snapshot(root,policy.html)
  const baseline = policy.baseline && snapshot(root,policy.baseline)
  sources.push({role:'html',file:policy.html,revision:html.revision})
  if (baseline) sources.push({role:'baseline',file:policy.baseline,revision:baseline.revision})
  try {
    const {browserChecks} = await import('./verify-browser.mjs')
    findings.push(...(await browserChecks(html.text,css,baseline?.text,signal))
      .map(finding => ({...finding,source:{file:policy.html}})))
  } catch {
    return {stop:'browser-failed'}
  }
  const current = snapshot(root,policy.file).revision
  if (current !== revision) return {...conflict(policy.file,revision,current),revision:current}
  for (const [file,before] of [[policy.html,html],[policy.baseline,baseline]]) {
    const actual = before && snapshot(root,file).revision
    if (actual !== before?.revision) return conflict(file,before.revision,actual)
  }
}

// Stay within the size of the other tools' pages, but always advance.
function page(findings,args) {
  const {offset = 0,limit = 20} = findings.length ? args : {}
  const items = []
  let bytes = 0
  for (const finding of findings.slice(offset,offset+limit)) {
    bytes += Buffer.byteLength(JSON.stringify(finding))
    if (items.length && bytes > 65536) break
    items.push(finding)
  }
  const end = offset+items.length
  return {findings:items,total:findings.length,nextOffset:end < findings.length ? end : null}
}

export function verification(root,executable,policy) {
  const {mode,file} = policy
  if (typeof mode !== 'string' || !Object.hasOwn(modes,mode) || !stylesheet(file)) throw Error('Invalid verification policy')
  const history = policy.history === true ? [] : null
  const canWrite = modes[mode].includes('write') && policy.write === true
  const canExecute = modes[mode].includes('execute') && policy.execute === true
  const tool = {
    name:'verify_css',description:'Check a CSS fixture, suggest token migrations or verify and apply revised CSS.',
    annotations:{readOnlyHint:!canWrite,openWorldHint:false},
    inputSchema:{type:'object',additionalProperties:false,required:['operation'],properties:{
      operation:{type:'string',enum:operations},browser:{type:'boolean'},
      revision:{type:'string',pattern:revisionPattern.source},css:{type:'string'},
      offset:{type:'integer',minimum:0,default:0},limit:{type:'integer',minimum:1,maximum:50,default:20},
    }},
    outputSchema:{type:'object',required:['version','findings','total','nextOffset','results','sources','stop','applied'],properties:{
      version:{const:1},checks:{type:'array',items:{type:'string'}},findings:{type:'array',maxItems:50,items:{type:'object'}},
      total:{type:'integer',minimum:0},nextOffset:{type:['integer','null'],minimum:0},
      results:{type:'array',items:{type:'object',required:['check','status','findings'],properties:{
        check:{enum:['validation','lint',...browserChecksRun]},status:{enum:['passed','failed','unavailable','denied']},
        findings:{type:'integer',minimum:0},reason:{type:'string'},
      }}},
      sources:{type:'array',items:{type:'object',required:['role','file','revision'],properties:{
        role:{enum:['stylesheet','html','baseline']},file:{type:'string'},revision:{type:'string'},
      }}},
      stop:{enum:[...stops,null]},applied:{type:'boolean'},
      revision:{type:'string'},approval:{type:'string'},history:{type:'array',items:{type:'object'}},
      conflict:{type:'object',required:['file','expected','actual'],properties:{
        file:{type:'string'},expected:{type:'string'},actual:{type:'string'},
      }},
    }},
  }

  function validArguments(args) {
    if (!operations.includes(args?.operation) ||
        Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties,key)) ||
        ('browser' in args && typeof args.browser !== 'boolean') ||
        ('offset' in args && !(Number.isSafeInteger(args.offset) && args.offset >= 0)) ||
        ('limit' in args && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 50)) ||
        ('revision' in args && (typeof args.revision !== 'string' || !revisionPattern.test(args.revision)))) return false
    const candidate = 'css' in args
    if ((args.operation === 'apply' && !candidate) || (args.operation === 'check' && candidate) ||
        (args.operation !== 'check' && candidate !== ('revision' in args)) ||
        (candidate && (typeof args.css !== 'string' || !args.css.trim() || !args.css.isWellFormed())))
      return false
    return true
  }

  async function run(args,signal) {
    if (!validArguments(args)) return {stop:'invalid-arguments'}
    if (['history','clear-history'].includes(args.operation)) {
      if (Object.keys(args).length !== 1) return {stop:'invalid-arguments'}
      return history ? {stop:null} : {stop:'history-disabled'}
    }
    if (args.operation === 'apply' && !canWrite) return {stop:'write-denied'}
    if (args.operation === 'suggest' && !modes[mode].includes('suggest')) return {stop:'suggest-denied'}
    const apply = args.operation === 'apply'
    const candidate = 'css' in args
    const {text:css,revision} = snapshot(root,file)
    if (args.revision !== undefined && revision !== args.revision) return {revision,...conflict(file,args.revision,revision)}
    // Consent covers one workspace, so identical files elsewhere need their own review.
    const approval = candidate ? digest(JSON.stringify([root.path,file,revision,args.css])) : undefined
    if (apply && mode === 'assisted' && policy.approval !== approval)
      return {revision,stop:'approval-required'}
    const findings = inspect(executable,file,args.css ?? css,args.operation === 'suggest')
    const checks = ['validation','lint']
    const results = checks.map(check => outcome(check,findings))
    const sources = [{role:'stylesheet',file,revision:digest(args.css ?? css)}]
    const current = snapshot(root,file).revision
    if (current !== revision) return {revision:current,...conflict(file,revision,current)}
    const withheld = (status,reason) => browserChecksRun.map(check => ({check,status,findings:0,reason}))
    if (args.browser && !canExecute) {
      return {revision,findings,checks,sources,results:[...results,...withheld('denied','execution-denied')],stop:'execution-denied'}
    }
    if (args.browser) {
      const stop = await renderFixture(root,policy,args.css ?? css,revision,findings,sources,signal)
        .catch(() => ({stop:'fixture-required'}))
      if (stop) return {revision,findings,checks,sources,results:[...results,...withheld('unavailable',stop.stop)],...stop}
      const done = policy.baseline ? browserChecksRun : browserChecksRun.slice(0,2)
      checks.push(...done)
      results.push(...done.map(check => outcome(check,findings)))
      if (!policy.baseline) results.push({check:'screenshot',status:'unavailable',findings:0,reason:'baseline-required'})
    }
    signal.throwIfAborted()
    const result = {revision,approval,findings,checks,results,sources,stop:findings.length ? 'findings' : null}
    if (apply && !result.stop) return {...result,...commit(root,file,revision,args.css)}
    return result
  }

  async function call(args,signal) {
    const result = await run(args,signal).catch(() => ({stop:'verification-failed'}))
    const structuredContent = {version:1,applied:false,checks:[],findings:[],results:[],sources:[],...result}
    const {findings} = structuredContent
    Object.assign(structuredContent,page(findings,args))
    const operation = args?.operation
    if (history && !result.stop && operation?.endsWith('history')) {
      // Requests received earlier have been recorded by now, unless they are still running.
      if (operation === 'clear-history') history.length = 0
      structuredContent.history = [...history]
    }
    if (history && operations.includes(operation) && !operation.endsWith('history')) {
      const {applied,stop} = structuredContent
      history.push({operation,applied,stop,count:findings.length})
      if (history.length > 50) history.shift()
    }
    return {structuredContent,isError:!!result.stop,content:[{type:'text',text:JSON.stringify(structuredContent)}]}
  }
  return {tool,call}
}
