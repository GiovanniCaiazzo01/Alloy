// Runs one check per boundary from Rust to Studio on a copy of this checkout,
// with no installed packages, npm cache or build output to hide a missing step.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const steps = [
  ['Install packages','npm',['ci']],
  ['Install Chromium','npx',['playwright','install',...process.env.CI ? ['--with-deps'] : [],'chromium']],
  ['MCP over stdio and HTTP','cargo',['test','--frozen','-p','alloy-cli','--test','mcp']],
  ['CLI fixture and Studio journey','node',['crates/alloy-cli/tests/integration.mjs']],
  ['Library bridge','npm',['run','test:library']],
]

const temporary = mkdtempSync(join(tmpdir(),'alloy-integration-'))
process.on('exit',() => rmSync(temporary,{recursive:true,force:true,maxRetries:5}))
let running, stopped
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => {
  stopped = 'interrupted'
  running?.kill(signal)
})

// Includes uncommitted changes, but nothing Git ignores.
const checkout = join(temporary,'alloy')
const files = execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard'],{encoding:'utf8'})
for (const file of new Set(files.split('\0'))) {
  if (file && existsSync(file)) cpSync(file,join(checkout,file))
}
const env = {...process.env,npm_config_cache:join(temporary,'npm'),RUSTC_WRAPPER:''}
delete env.CARGO_TARGET_DIR
// `npm run` adds the packages of the original checkout, which could stand in for a missing one.
env.PATH = env.PATH.split(delimiter).filter(path => !path.endsWith(join('node_modules','.bin'))).join(delimiter)

const seconds = start => ((performance.now()-start)/1000).toFixed(1)+' s'
const begin = performance.now()
const rows = []
for (const [name,command,args] of steps) {
  if (stopped) {
    rows.push([name,'not run',''])
    continue
  }
  console.log(`\n## ${name}: ${command} ${args.join(' ')}`)
  const start = performance.now()
  running = spawn(command,args,{cwd:checkout,env,stdio:'inherit'})
  const [status] = await once(running,'exit')
  const result = stopped ?? (status === 0 ? 'passed' : 'failed')
  rows.push([name,result,seconds(start)])
  // Nothing else can run without packages.
  if (command === 'npm' && args[0] === 'ci' && result === 'failed') stopped = result
}
rows.push(['Total','',seconds(begin)])

const table = ['| Check | Result | Duration |','| --- | --- | ---: |',...rows.map(row => `| ${row.join(' | ')} |`)].join('\n')
console.log('\n'+table)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,table+'\n')
if (stopped || rows.some(row => row[1] === 'failed')) process.exitCode = 1
