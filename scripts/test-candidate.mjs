import { verifyTag } from './release-tag.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { statSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'

const platform = process.platform + '-' + process.arch
const output = resolve('target/candidates', platform)
const version = JSON.parse(readFileSync('package.json')).version
const name = 'alloy-studio-' + version + '-' + platform
const archive = name + '.tar.gz'
const binary = 'alloy-studio'
const windows = process.platform === 'win32'
const executable = binary + (windows ? '.exe' : '')
// Git for Windows puts a tar on PATH that rejects drive letters. Use the system one.
const tar = windows ? join(process.env.SystemRoot,'System32','tar.exe') : 'tar'
const python = windows ? 'python' : 'python3'

// npm, npx and installed launchers are command scripts on Windows.
function script(command,args,options = {}) {
  // Quoting a bare name makes npm's own shim look for itself in the wrong folder.
  const name = /[\\/]/.test(command) ? '"' + command + '"' : command
  return windows
    ? execFileSync(name,args.map(arg => '"' + arg + '"'),{...options,encoding:'utf8',shell:true})
    : execFileSync(command,args,{...options,encoding:'utf8'})
}

function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  if (windows) spawnSync('taskkill.exe',['/pid',String(child.pid),'/T','/F'])
  else child.kill()
}

const remove = dir => rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:200})

function verify(file) {
  const digest = createHash('sha256').update(readFileSync(join(output,file))).digest('hex')
  const lines = readFileSync(join(output,'SHA256SUMS'),'utf8').trimEnd().split('\n')
  assert.equal(lines.length,2)
  assert.ok(lines.includes(digest + '  ' + file))
  return digest
}

async function smoke(t, dir, native, root, verifyEdit = traceAndUndo) {
  const command = native ?? join(dir,'node_modules/.bin',binary + (windows ? '.cmd' : ''))
  const installed = native ? (root ?? join(dir,name)) : join(dir,'node_modules/alloy-studio')
  const require = createRequire(join(installed,'runtime/inspect.mjs'))
  for (const dependency of ['oxc-parser','@playwright/test','playwright','playwright-core','axe-core/axe.min.js']) {
    assert.ok(require.resolve(dependency).startsWith(installed + sep),dependency)
  }
  const cwd = join(dir,'sample project 入')
  mkdirSync(cwd)
  const theme = join(cwd,'theme.css')
  writeFileSync(theme,readFileSync('examples/studio/theme.css'))
  writeFileSync(join(cwd,'App.jsx'),'export const App = () => <div className="card"/>')
  // Only the npm launcher may find a tool on PATH, and only Node.js.
  const env = {PATH:cwd}
  if (windows) Object.assign(env,{SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec})
  if (!native) {
    if (windows) env.PATH = dirname(process.execPath)
    else symlinkSync(process.execPath,join(cwd,'node'))
    env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH
  }
  await exercise(t,command,cwd,env,theme,verifyEdit,!native)
}

async function exercise(t, command, cwd, env, theme, verifyEdit, launcher = false) {
  const options = {cwd, env, timeout:10000}
  const run = (args,input) => launcher
    ? script(command,args,{...options,input})
    : execFileSync(command,args,{...options,input,encoding:'utf8'})
  assert.equal(run(['--version']).trim(),binary + ' ' + version)
  assert.match(run(['--help']),/Launch local Studio/)
  assert.deepEqual(JSON.parse(run(['styles','.'])).styles[0].variants,['card'])
  const input = [
    {id:1,method:'initialize',params:{rootUri:pathToFileURL(cwd).href}},
    {id:2,method:'shutdown'}, {method:'exit'},
  ].map(message => {
    const body = JSON.stringify({jsonrpc:'2.0',...message})
    return 'Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body
  }).join('')
  assert.match(run(['lsp'],input),/"renameProvider":true/)
  const shell = launcher && windows
  const child = spawn(shell ? '"' + command + '"' : command,['studio','.'],
    {...options,shell,timeout:0,stdio:['ignore','pipe','inherit']})
  const closed = once(child,'close')
  try {
    const url = await checkStudio(t,child)
    if (verifyEdit) await verifyEdit(url,theme)
  } finally {
    stop(child)
    await closed
  }
}

async function checkStudio(t,child) {
  const {value} = await createInterface({input:child.stdout})[Symbol.asyncIterator]().next()
  const url = new URL(value)
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(await (await fetch(url)).text(),/Alloy · Token Studio/)
  const api = url.origin + '/api'
  const headers = {authorization:'Bearer ' + url.hash.slice(1)}
  // Load the optional inspection module without starting a browser.
  for (const request of [{type:'orbit',action:'close',id:'unused'},{type:'index'}]) {
    const response = await fetch(api,{method:'POST',headers,body:JSON.stringify(request)})
    assert.equal(response.status,200)
  }
  for (;;) {
    const event = await (await fetch(api,{headers})).json()
    if (event.status === 'ready') {
      assert.ok(event.snapshot.nodes.includes('--ink'))
      return url
    }
    assert.ok(['indexing','linking'].includes(event.status),event.error)
    await delay(100,{signal:t.signal})
  }
}

if (process.env.ALLOY_INSTALLED_ROOT) {
  const installation = resolve(process.env.ALLOY_INSTALLED_ROOT)
  test('installed Studio serves the editor and indexes as a regular user', {timeout:45000}, async t => {
    const dir = mkdtempSync('/tmp/alloy-installed-')
    t.after(() => remove(dir))
    // The package-manager image has no browser. The archive and npm tests
    // above the packaging layer always run the full Chromium edit journey.
    await smoke(t,dir,join(installation,binary),installation,null)
  })
}

async function traceAndUndo(url,theme) {
  const { chromium, expect } = await import('@playwright/test')
  const original = readFileSync(theme)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({serviceWorkers:'block'})
    page.setDefaultTimeout(5000)
    const external = []
    await page.route('**/*',route => {
      if (new URL(route.request().url()).origin === url.origin) return route.continue()
      external.push(route.request().resourceType())
      return route.abort()
    })
    await page.routeWebSocket('**/*',socket => {
      if (new URL(socket.url()).host === url.host) socket.connectToServer()
      else external.push('websocket')
    })
    await page.goto(url.href)
    const click = name => page.getByRole('button',{name,exact:true}).click()
    await page.getByText(/nodes indexed/).waitFor()
    await page.keyboard.press('Control+k')
    const search = page.getByRole('combobox',{name:/Search commands/})
    await search.fill('--ink')
    await search.press('Enter')
    const explorer = page.getByRole('region',{name:'Impact explorer'})
    await expect(explorer.getByRole('region',{name:'Path evidence'})).toContainText('--ink → --label')
    await click('Edit source')
    await page.getByLabel('--ink in theme.css').fill('red')
    await click('Preview changes')
    await page.getByText('- blue',{exact:true}).waitFor()
    await page.getByText('+ red',{exact:true}).waitFor()
    assert.deepEqual(readFileSync(theme),original)
    await click('Apply reviewed changes')
    await page.getByText('Changes verified').waitFor()
    assert.equal(readFileSync(theme,'utf8'),original.toString().replace('blue','red'))
    await click('Undo source changes')
    await page.getByText('Undo verified').waitFor()
    assert.deepEqual(readFileSync(theme),original)
    assert.deepEqual(external,[])
  } finally {
    await browser.close()
  }
}

test('release tags must match the package and checkout even in rehearsal', t => {
  const cwd = mkdtempSync(resolve('target/tag-'))
  t.after(() => remove(cwd))
  const git = (...args) => execFileSync('git', ['-c','user.name=Test','-c','user.email=test@example.invalid',...args],{cwd})
  git('init','-q')
  git('commit','--allow-empty','-m','first')
  const tag = 'v' + version
  assert.throws(() => verifyTag('v0',version,true,cwd),/matching package/)
  assert.throws(() => verifyTag(tag,version,false,cwd),/Missing local tag/)
  assert.equal(verifyTag(tag,version,true,cwd),false)
  git('tag','-a',tag,'-m','test')
  assert.equal(verifyTag(tag,version,false,cwd),true)
  writeFileSync(join(cwd,'extra.mjs'),'')
  assert.throws(() => verifyTag(tag,version,false,cwd),/clean checkout/)
  rmSync(join(cwd,'extra.mjs'))
  git('commit','--allow-empty','-m','second')
  assert.throws(() => verifyTag(tag,version,true,cwd),/point to HEAD/)
})

test('builder rejects a mismatched Node runtime before packaging', t => {
  const cwd = mkdtempSync(resolve('target/unsupported-'))
  t.after(() => remove(cwd))
  const result = spawnSync(python,[resolve('scripts/candidate.py')],{
    cwd, encoding:'utf8',
    env:{...process.env, NODE_OPTIONS:`--import=data:text/javascript,Object.defineProperty(process,'arch',{value:'${process.arch === 'arm64' ? 'x64' : 'arm64'}'})`},
  })
  assert.equal(result.status,1)
  assert.match(result.stderr,/require matching native host and Node.js/)
})

test('verified native archive serves Studio and indexes offline without PATH tools',{timeout:90000}, async t => {
  verify(archive)
  const dir = mkdtempSync(resolve('target/native-'))
  t.after(() => remove(dir))
  execFileSync(tar,['-xzpf',join(output,archive),'-C',dir])
  for (const tool of windows ? [] : [binary,'runtime/bin/node']) {
    const mode = statSync(join(dir,name,tool)).mode & 0o777
    assert.equal(mode,0o755,tool + ' must run for non-owner users after installation')
  }
  await smoke(t,dir,join(dir,name,executable))
})

test('private npm dry run, npx and offline installation include a working launcher',{timeout:240000}, async t => {
  const pkg = name + '.tgz'
  verify(pkg)
  const npm = (cwd,...args) => script('npm',
    [...args,'--offline','--ignore-scripts','--no-audit','--no-fund'],
    {cwd,maxBuffer:4000000})
  const [report] = JSON.parse(npm(join(output,name),'pack','--dry-run','--json'))
  assert.equal(report.name,binary)
  assert.equal(report.version,version)
  const files = report.files.map(file => file.path)
  for (const required of ['launch.cjs',executable,'runtime/analyze.mjs','runtime/inspect.mjs',
    'runtime/accessibility.mjs','node_modules/playwright-core/index.mjs','node_modules/axe-core/axe.min.js',
    'licenses/studio.txt','licenses/node.txt','licenses/rust.txt','LICENSE-MIT','LICENSE-APACHE','THIRD_PARTY_NOTICES.md']) {
    assert.ok(files.includes(required),required)
  }
  for (const [file,holder] of [['studio',/Material-UI SAS/],['node',/Node\.js contributors/],['rust',/oxc_parser[^]*VoidZero/]]) {
    assert.match(readFileSync(join(output,name,'licenses',file + '.txt'),'utf8'),holder)
  }
  assert.ok(files.some(path => path.endsWith('.node')))
  assert.ok(!files.some(path => /python/i.test(path)),'candidates do not need Python')
  assert.ok(!files.some(path => /(^|\/)(\.env|\.npmrc|\.git|target|__pycache__)(\/|$)/.test(path)))
  const dir = mkdtempSync(resolve('target/npm-'))
  t.after(() => remove(dir))
  writeFileSync(join(dir,'package.json'),'{"private":true}')
  npm(dir,'install','--cache=./cache','--no-save','file:../candidates/' + platform + '/' + pkg)
  const installed = join(dir,'node_modules/alloy-studio')
  const manifest = JSON.parse(readFileSync(join(installed,'package.json')))
  assert.equal(manifest.name,binary)
  assert.equal(manifest.license,'MIT OR Apache-2.0')
  assert.equal(manifest.version,version)
  assert.equal(manifest.private,true)
  assert.deepEqual(manifest.os,[process.platform])
  assert.deepEqual(manifest.cpu,[process.arch])
  assert.equal(manifest.bin['alloy-studio'],'launch.cjs')
  // npx installs the staged tarball by itself, away from the project above.
  const bare = mkdtempSync(resolve('target/npx-'))
  t.after(() => remove(bare))
  assert.equal(script('npx',['--yes','--offline','--cache=./cache','--package=' + join(output,pkg),
    '--',binary,'--version'],{cwd:bare}).trim(),binary + ' ' + version)
  await smoke(t,dir)
})

test('Cargo installation serves Studio with Node from PATH',
  {skip:!process.env.ALLOY_CARGO_ROOT && 'set ALLOY_CARGO_ROOT to a cargo install root',timeout:90000}, async t => {
    const command = resolve(process.env.ALLOY_CARGO_ROOT,'bin',executable)
    const cwd = mkdtempSync(resolve('target/cargo-'))
    t.after(() => remove(cwd))
    const theme = join(cwd,'theme.css')
    writeFileSync(theme,readFileSync('examples/studio/theme.css'))
    writeFileSync(join(cwd,'App.jsx'),'export const App = () => <div className="card"/>')
    await exercise(t,command,cwd,process.env,theme,traceAndUndo)
  })

test('candidate matrix selects native parser bindings and npm platforms', () => {
  const targets = JSON.parse(execFileSync(python,['scripts/candidate.py','--targets']))
  assert.deepEqual(targets,{
    'linux-x64':'@oxc-parser/binding-linux-x64-gnu',
    'linux-arm64':'@oxc-parser/binding-linux-arm64-gnu',
    'darwin-x64':'@oxc-parser/binding-darwin-x64',
    'darwin-arm64':'@oxc-parser/binding-darwin-arm64',
    'win32-x64':'@oxc-parser/binding-win32-x64-msvc',
  })
  const {packages} = JSON.parse(readFileSync('package-lock.json'))
  for (const [target,binding] of Object.entries(targets)) {
    const {os,cpu} = packages['node_modules/' + binding]
    assert.equal(os[0] + '-' + cpu[0],target)
  }
})

function recipes(directory) {
  execFileSync(python,['scripts/candidate.py','--recipes',directory],{stdio:'pipe'})
}

test('Homebrew pins the verified GitHub release archive for this host',{skip:windows}, () => {
  const hash = verify(archive)
  recipes(output)
  const formula = readFileSync(join(output,'alloy-studio.rb'),'utf8')
  assert.ok(formula.includes('url "https://github.com/giovannicaiazzo01/Alloy/releases/download/v' + version + '/' + archive + '"'))
  assert.ok(formula.includes('sha256 "' + hash + '"'))
  assert.ok(formula.includes('version "' + version + '"'))
  assert.ok(formula.includes('depends_on arch: :' + (process.arch === 'arm64' ? 'arm64' : 'x86_64')))
  assert.ok(formula.includes('depends_on :' + (process.platform === 'linux' ? 'linux' : 'macos')))
})

test('recipe generation rejects changed release bytes', t => {
  const dir = mkdtempSync(resolve('target/changed-'))
  t.after(() => remove(dir))
  const candidate = join(dir,platform)
  mkdirSync(candidate)
  writeFileSync(join(candidate,'SHA256SUMS'),readFileSync(join(output,'SHA256SUMS')))
  writeFileSync(join(candidate,archive),'tampered')
  assert.throws(() => recipes(candidate),/checksum mismatch/)
})

test('AUR package installs the checksummed release into a clean root',
  {skip:process.platform !== 'linux',timeout:30000}, async t => {
    const dir = mkdtempSync(resolve('target/arch-'))
    t.after(() => remove(dir))
    recipes(output)
    const pkgdir = join(dir,'pkg')
    const srcdir = join(dir,'src')
    mkdirSync(srcdir)
    execFileSync('tar',['-xzf',join(output,archive),'-C',srcdir])
    const metadata = execFileSync('bash',['-ec',`
      source "$1"
      echo "$pkgname $pkgver $arch $source $sha256sums"
      package
    `,'bash',join(output,'PKGBUILD')],{cwd:srcdir,env:{...process.env,pkgdir,srcdir},encoding:'utf8'})
    const hash = verify(archive)
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
    assert.equal(metadata.trim(),`alloy-studio-bin ${version.replaceAll('-', '_')} ${arch} https://github.com/giovannicaiazzo01/Alloy/releases/download/v${version}/${archive} ${hash}`)
    await smoke(t,dir,join(pkgdir,'usr/bin',binary),join(pkgdir,'usr/lib',binary))
  })

// The first bytes of a native file for a platform.
const headers = {
  'linux-x64':'7f454c4602010100000000000000000003003e00',
  'linux-arm64':'7f454c460201010000000000000000000300b700',
  'darwin-x64':'cffaedfe07000001',
  'darwin-arm64':'cffaedfe0c000001',
}

// Write archives that hold only the native files of a candidate.
function fakeCandidate(dir,target,built = {}) {
  const candidate = join(dir,target)
  const base = 'alloy-studio-' + version + '-' + target
  const binding = target.startsWith('linux') ? target + '-gnu' : target
  const files = {
    launcher:binary, node:'runtime/bin/node',
    parser:'node_modules/@oxc-parser/binding-' + binding + '/parser.' + binding + '.node',
  }
  mkdirSync(candidate)
  for (const [root,file] of [[base,base + '.tar.gz'],['package',base + '.tgz']]) {
    for (const [key,path] of Object.entries(files)) {
      mkdirSync(dirname(join(candidate,root,path)),{recursive:true})
      writeFileSync(join(candidate,root,path),Buffer.from(headers[built[key] ?? target],'hex'))
    }
    execFileSync(tar,['-czf',file,root],{cwd:candidate})
  }
  return [candidate,[' *' + base + '.tar.gz','  ' + base + '.tgz'].map(entry =>
    createHash('sha256').update(readFileSync(join(candidate,entry.slice(2)))).digest('hex') + entry + '\n').join('')]
}

test('recipes reject archives built for another platform', t => {
  const dir = mkdtempSync(resolve('target/architecture-'))
  t.after(() => remove(dir))
  const cases = [
    ['linux-arm64',{launcher:'linux-x64'},/alloy-studio in .* is built for linux-x64, not linux-arm64/],
    ['darwin-x64',{node:'darwin-arm64'},/bin\/node in .* is built for darwin-arm64, not darwin-x64/],
    ['linux-x64',{parser:'darwin-x64'},/\.node in .* is built for darwin-x64, not linux-x64/],
  ]
  for (const [target,built,message] of cases) {
    const [candidate,sums] = fakeCandidate(dir,target,built)
    writeFileSync(join(candidate,'SHA256SUMS'),sums)
    assert.throws(() => recipes(candidate),message)
    assert.throws(() => readFileSync(join(candidate,'alloy-studio.rb')),{code:'ENOENT'})
  }
})

test('combined manifests select the target pair and reject duplicate or stale checksums', t => {
  const dir = mkdtempSync(resolve('target/manifest-'))
  t.after(() => remove(dir))
  const targets = ['linux-arm64','darwin-x64']
  const base = target => 'alloy-studio-' + version + '-' + target
  const candidates = Object.fromEntries(targets.map(target => [target,fakeCandidate(dir,target)]))
  const sums = targets.map(target => candidates[target][1]).join('')
  for (const target of targets) {
    const [candidate,own] = candidates[target]
    const manifest = join(candidate,'SHA256SUMS')
    const pkg = join(candidate,base(target) + '.tgz')
    writeFileSync(manifest,sums)
    recipes(candidate)
    const formula = readFileSync(join(candidate,'alloy-studio.rb'),'utf8')
    assert.ok(formula.includes('sha256 "' + own.slice(0,64) + '"'))
    if (target === 'linux-arm64') {
      assert.match(formula,/depends_on arch: :arm64/)
      assert.ok(readFileSync(join(candidate,'PKGBUILD'),'utf8').includes("arch=('aarch64')"))
    } else {
      assert.match(formula,/depends_on :macos/)
      assert.throws(() => readFileSync(join(candidate,'PKGBUILD')),{code:'ENOENT'})
    }
    writeFileSync(manifest,sums + '0'.repeat(64) + '  ' + base(target) + '.tar.gz\n')
    assert.throws(() => recipes(candidate),/duplicate/)
    writeFileSync(manifest,sums)
    writeFileSync(pkg,'stale')
    assert.throws(() => recipes(candidate),/checksum mismatch/)
  }
})
