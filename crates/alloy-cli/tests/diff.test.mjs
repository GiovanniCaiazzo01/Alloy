import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

function compare(before, after, graph) {
  const cwd = mkdtempSync('alloy-diff-')
  try {
    const files = {before, after}
    const args = ['run','--quiet','--frozen','--bin','alloy','--','diff',join(cwd,'before'),join(cwd,'after')]
    if (graph) {
      files.graph = graph
      args.push('--graph', join(cwd,'graph'))
    }
    for (const [file, data] of Object.entries(files)) writeFileSync(join(cwd,file), JSON.stringify(data))
    const result = spawnSync('cargo', args, { encoding:'utf8'})
    for (const [file, data] of Object.entries(files)) assert.equal(readFileSync(join(cwd,file),'utf8'), JSON.stringify(data))
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(result.stderr)
    return JSON.parse(result.stdout)
  } finally {
    rmSync(cwd, {recursive:true,force:true})
  }
}

const size = {$type:'number',$value:4}

test('removing a token breaks its API and identifies downstream users in the baseline graph', () => {
  const report = compare({size}, {}, {edges:[
    {from:'token:size',to:'--size'}, {from:'--size',to:'Button'}, {from:'Button',to:'route:/shop'},
    {from:'--other',to:'Help'},
  ]})
  assert.equal(report.api.compatibility, 'breaking')
  assert.equal(report.version.bump, 'major')
  assert.match(report.version.reasons.join(), /Removed size/)
  assert.deepEqual(report.api.changes, [{kind:'removed',path:'size'}])
  assert.deepEqual(report.impact.size.consumers, ['--size','Button','route:/shop'])
  assert.match(report.changelog.join(), /Removed size/)
})

test('color edits propagate through aliases without breaking the API', () => {
  const palette = red => ({
    ink: {$type:'color',$value:{colorSpace:'srgb',components:[red,0,0]}},
    link: {$value:'{ink}'},
  })
  const report = compare(palette(0), palette(1))
  assert.deepEqual(report.api, {compatibility:'compatible',changes:[]})
  assert.equal(report.version.bump, 'patch')
  assert.match(report.version.reasons.join(), /ink/)
  assert.deepEqual(report.visualChanges.map(c => c.path), ['ink','link'])
  assert.deepEqual(report.visualChanges[1].before.components, [0,0,0])
  assert.deepEqual(report.visualChanges[1].after.components, [1,0,0])
  assert.deepEqual(report.impact.ink.consumers, ['token:link'])
})
test('keeping a deprecated compatible alias explains the rename and previews direct replacements', () => {
  const before = {size, gap:{$value:'{size}'}, inset:{$value:'{gap}'}}
  const report = compare(before, {...before, space:size, size:{$deprecated:true,$value:'{space}'}})
  assert.equal(report.api.compatibility, 'compatible')
  assert.deepEqual(report.api.changes, [{kind:'renamed',path:'size',to:'space',aliasRetained:true}])
  assert.equal(report.version.bump, 'minor')
  assert.match(report.version.reasons.join(), /Renamed size to space.*alias/)
  assert.match(report.changelog.join(), /Deprecated size.*space/)
  assert.deepEqual(report.visualChanges, [])
  assert.deepEqual(report.migration, {dryRun:true,steps:[
    {from:'size',to:'space',references:['gap'],consumers:['token:gap','token:inset']},
  ]})
})
test('inherited type changes outrank additions and explicit renames without aliases are breaking', () => {
  const report = compare({size,copy:size}, {
    $type:'fontWeight', size:{$value:400}, extra:size,
    width:{...size,$extensions:{alloy:{renamedFrom:'copy'}}},
  })
  assert.equal(report.version.bump,'major')
  assert.deepEqual(report.api.changes, [
    {kind:'renamed',path:'copy',to:'width',aliasRetained:false},
    {kind:'typeChanged',path:'size',before:'number',after:'fontWeight'},
    {kind:'added',path:'extra'},
  ])
  assert.match(report.version.reasons.join(), /size.*number.*fontWeight/)
  assert.match(report.version.reasons.join(), /copy.*width/)
  assert.match(report.changelog.join(), /Added extra/)
  assert.equal(compare({}, {size}).version.bump,'minor')
})
test('unchanged deprecations remain actionable without generating a release or recommending unsafe targets', () => {
  const deprecated = replacement => ({...size,$deprecated:'Legacy',$extensions:{alloy:{replacement}}})
  const tokens = {
    size, safe:deprecated('size'), absent:deprecated('missing'), wrong:deprecated('weight'),
    weight:{$type:'fontWeight',$value:400},
    pointer:{$value:{$ref:'#/safe/$value'}},
    legacy:{$deprecated:true,$value:'{size}'},
  }
  const report = compare(tokens,tokens)
  assert.equal(report.version.bump,'none')
  assert.deepEqual(report.changelog,[])
  assert.deepEqual(report.migration.steps.map(s => s.from), ['legacy','safe'])
  assert.deepEqual(report.migration.steps[1].references,['pointer'])
  assert.deepEqual(report.migration.skipped.map(s => s.from), ['absent','wrong'])
  const changed = compare({size,safe:size},{size,safe:deprecated('size')})
  assert.equal(changed.version.bump,'minor')
  assert.match(changed.changelog.join(),/Deprecated safe.*size/)
})
test('new tokens show candidate aliases and baseline gaps remain explicit', () => {
  const report = compare({size}, {base:size, size:{$value:'{base}'}, extra:size, label:{$value:'{extra}'}},
    {nodes:['token:unrelated'],edges:[]})
  assert.deepEqual(report.impact.extra.consumers,['token:label'])
  assert.match(report.impact.size.incomplete[0].reason,/unknown/)
  assert.equal(report.version.bump,'minor')
  assert.deepEqual(report.visualChanges,[])
})
test('an unrelated JSON document cannot silently stand in for impact evidence', () => {
  assert.throws(() => compare({size},{},{components:[]}), /Expected a dependency graph/)
})
