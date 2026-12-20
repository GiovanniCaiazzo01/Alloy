import { verifyTag } from './release-tag.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const run = (command,...args) => execFileSync(command,args,{encoding:'utf8'}).trim()
const read = path => readFileSync(path,'utf8')
const {version} = JSON.parse(read('package.json'))
const tag = process.argv[2]
if (verifyTag(tag, version, process.argv[3] === '--rehearse')) {
  console.log('Verified local tag',tag)
} else {
  console.log('Rehearsing',tag,'without a local tag')
}
const release = read('CHANGELOG.md').match(/^## Unreleased\n\n## \[([^\]]+)\] - \d{4}-\d{2}-\d{2}$/m)
assert.equal(release?.[1],version,'First changelog release')
const {packages} = JSON.parse(run('cargo','metadata','--format-version','1','--no-deps','--frozen'))
for (const pkg of packages) {
  assert.equal(pkg.version,version,pkg.name)
  assert.deepEqual(pkg.publish,[])
}
assert.ok(read('DISTRIBUTION.md').includes('Linux x86_64 is the only candidate target for ' + version + '.'))
for (const ext of ['tar.gz','tgz']) {
  assert.ok(read('DISTRIBUTION.md').includes('alloy-studio-' + version + '-linux-x64.' + ext))
}
for (const [command,...args] of [
  ['node','scripts/check-distribution.mjs'],
  ['python3','scripts/candidate.py'],
  ['node','--test','scripts/test-candidate.mjs'],
]) execFileSync(command,args,{stdio:'inherit',env:{...process.env,npm_config_offline:'true'}})
