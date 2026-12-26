import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = file => readFileSync(file, 'utf8')
const manifest = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const { '': root, ...packages } = lock.packages
const notices = read('THIRD_PARTY_NOTICES.md')
const distribution = read('DISTRIBUTION.md')
const readme = read('README.md')
const guide = read('CONTRIBUTING.md')

assert.equal(manifest.private, true)
assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
for (const data of [manifest, lock, root]) {
  assert.equal(data.name, 'alloy')
  assert.equal(data.version, manifest.version)
  if (data !== lock) assert.equal(data.license, 'MIT OR Apache-2.0')
}
assert.deepEqual(root.dependencies, manifest.dependencies)
assert.deepEqual(root.devDependencies, manifest.devDependencies)
assert.match(read('Cargo.toml'), /^license = "MIT OR Apache-2\.0"$/m)
assert.match(read('LICENSE-MIT'), /^MIT License\s+Copyright \(c\) \d{4} \S/)
assert.match(read('LICENSE-APACHE'), /Apache License\s+Version 2\.0.*END OF TERMS AND CONDITIONS/s)
for (const file of ['LICENSE-MIT', 'LICENSE-APACHE']) assert.ok(readme.includes('](' + file + ')'), file)
assert.doesNotMatch(readme, /badge\/license|npmjs\.com\/package|shields\.io\/npm/i)
assert.match(notices, /MIT OR Apache-2\.0/)
assert.match(read('skills/frontend-design/SKILL.md'), /license: Complete terms in LICENSE.txt/)
assert.match(read('skills/frontend-design/LICENSE.txt'), /Apache License\s+Version 2\.0/)

const counts = {}
for (const [path, { license }] of Object.entries(packages)) {
  assert.ok(license, path)
  counts[license] = (counts[license] ?? 0) + 1
}
const documented = [...notices.matchAll(/([\w.-]+) \((\d+)\)/g)]
assert.deepEqual(Object.fromEntries(documented.map(([, id, n]) => [id, Number(n)])), counts)
assert.ok(notices.includes('all ' + Object.keys(packages).length + ' dependency records'))
for (const name of Object.keys(manifest.dependencies)) {
  const path = 'node_modules/' + name
  const terms = read(path + '/LICENSE')
  const license = packages[path].license
  assert.ok(notices.includes('`' + name + '`'), name)
  assert.equal(JSON.parse(read(path + '/package.json')).version, packages[path].version)
  if (name === 'lucide-react') {
    assert.equal(license, 'ISC')
    assert.match(terms, /ISC License.*Feather project.*MIT License.*Cole Bemis/s)
    assert.match(notices, /Feather-derived\s+icons under MIT/)
  } else if (name === '@fontsource-variable/inter') {
    assert.equal(license, 'OFL-1.1')
    assert.match(terms, /Inter Project Authors.*SIL Open Font License, Version 1\.1/s)
  } else {
    assert.equal(license, 'MIT')
    assert.match(terms, /MIT License/)
  }
}
console.log('Verified private metadata, bundled skill terms,', Object.keys(packages).length,
  'lockfile records and', Object.keys(manifest.dependencies).length, 'direct dependency licenses')

for (const [platform, target] of [
  ['Linux x86_64', 'linux-x64'], ['Linux ARM64', 'linux-arm64'], ['macOS Apple Silicon', 'darwin-arm64'],
  ['macOS Intel', 'darwin-x64'], ['Windows x64', 'win32-x64'],
]) {
  assert.ok(distribution.includes('| ' + platform + ' | `' + target + '` |'))
  assert.ok(readme.includes(platform))
}
for (const command of ['npm uninstall alloy-studio', 'cargo uninstall alloy-cli',
  'brew uninstall alloy-studio', 'pacman -R alloy-studio-bin']) {
  assert.ok(distribution.includes(command), command)
}
assert.match(distribution, /not cleared for redistribution/)

// Check the dated evidence, never query a registry during verification.
assert.match(distribution, /2026-12-26 UTC/)
assert.match(distribution, /No name is reserved/)
const names = ['alloy-studio', 'alloy-engine', 'alloy-cli', 'alloy-wasm']
const crates = names.flatMap(name => [name, name.replace('-', '_')])
for (const [name, base] of [['alloy-studio', 'https://registry.npmjs.org/'],
  ...crates.map(name => [name, 'https://crates.io/api/v1/crates/'])]) {
  const url = base + name
  const row = distribution.split('\n').find(line => line.includes('[`' + name + '`](' + url + ')'))
  assert.ok(row?.endsWith('| 404 Not Found |'), name)
}
for (const rule of ['English', 'short-lived branch', 'Conventional Commits', 'squash merge', '## Changelog']) {
  assert.ok(guide.includes(rule), rule)
}
assert.match(read('CHANGELOG.md'), /^## Unreleased$/m)
for (const file of ['CONTRIBUTING.md', 'DISTRIBUTION.md', 'THIRD_PARTY_NOTICES.md']) {
  assert.ok(readme.includes('](' + file + ')'), file)
}
let links = 0
for (const file of ['README.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'DISTRIBUTION.md', 'THIRD_PARTY_NOTICES.md']) {
  for (const [, href] of read(file).matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
    const [target, anchor] = href.split('#')
    if (target.startsWith('../')) {
      assert.match(href, /^\.\.\/\.\.\/issues\/[1-9]\d*$/)
      continue
    }
    const content = read(target || file)
    if (anchor) {
      const headings = [...content.matchAll(/^#+ (.+)$/gm)]
      assert.ok(headings.some(([, title]) => title.toLowerCase().replaceAll('.', '').replaceAll(' ', '-') === anchor), href)
    }
    links++
  }
}
console.log('Verified nine registry records, five contribution rules and', links, 'local links')
