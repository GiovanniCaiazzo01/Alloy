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
  return {stop:'stale-revision',conflict:{file,expected,actual}}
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
    ...incomplete.map(({source,reason}) => ({source,rule:'invalid-css',severity:'error',detail:reason})),
    ...findings,
  ]
}

async function renderFixture(root,policy,css,revision,findings,signal) {
  if (typeof policy.html !== 'string' || !/^[\w-][\w.-]*\.html$/.test(policy.html) ||
      (policy.baseline !== undefined && !stylesheet(policy.baseline))) return {stop:'fixture-required'}
  const html = snapshot(root,policy.html)
  const baseline = policy.baseline && snapshot(root,policy.baseline)
  try {
    const {browserChecks} = await import('./verify-browser.mjs')
    findings.push(...await browserChecks(html.text,css,baseline?.text,signal))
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
    }},
    outputSchema:{type:'object',required:['version','findings','stop','applied'],properties:{
      version:{const:1},checks:{type:'array',items:{type:'string'}},findings:{type:'array',items:{type:'object'}},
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
        ('browser' in args && typeof args.browser !== 'boolean')) return false
    const candidate = 'css' in args
    if ((args.operation === 'apply' && !candidate) || (args.operation === 'check' && candidate) ||
        candidate !== ('revision' in args) ||
        (candidate && (typeof args.css !== 'string' || !args.css.trim() || !args.css.isWellFormed() ||
          typeof args.revision !== 'string' || !revisionPattern.test(args.revision))))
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
    if (args.browser && !canExecute) return {stop:'execution-denied'}
    const apply = args.operation === 'apply'
    const candidate = 'css' in args
    const {text:css,revision} = snapshot(root,file)
    if (candidate && revision !== args.revision) return {revision,...conflict(file,args.revision,revision)}
    // Consent covers one workspace, so identical files elsewhere need their own review.
    const approval = candidate ? digest(JSON.stringify([root.path,file,revision,args.css])) : undefined
    if (apply && mode === 'assisted' && policy.approval !== approval)
      return {revision,stop:'approval-required'}
    const findings = inspect(executable,file,args.css ?? css,args.operation === 'suggest')
    const checks = ['validation','lint']
    if (args.browser) {
      const stop = await renderFixture(root,policy,args.css ?? css,revision,findings,signal)
        .catch(() => ({stop:'fixture-required'}))
      if (stop) return {revision,findings,checks,...stop}
      checks.push('accessibility','responsive')
      if (policy.baseline) checks.push('screenshot')
    }
    signal.throwIfAborted()
    const result = {revision,approval,findings,checks,stop:findings.length ? 'findings' : null}
    if (apply && !result.stop) return {...result,...commit(root,file,revision,args.css)}
    return result
  }

  async function call(args,signal) {
    const result = await run(args,signal).catch(() => ({stop:'verification-failed'}))
    const structuredContent = {version:1,applied:false,checks:[],findings:[],...result}
    const operation = args?.operation
    if (history && !result.stop && operation?.endsWith('history')) {
      // Requests received earlier have been recorded by now, unless they are still running.
      if (operation === 'clear-history') history.length = 0
      structuredContent.history = [...history]
    }
    if (history && operations.includes(operation) && !operation.endsWith('history')) {
      const {applied,stop,findings} = structuredContent
      history.push({operation,applied,stop,count:findings.length})
      if (history.length > 50) history.shift()
    }
    return {structuredContent,isError:!!result.stop,content:[{type:'text',text:JSON.stringify(structuredContent)}]}
  }
  return {tool,call}
}
