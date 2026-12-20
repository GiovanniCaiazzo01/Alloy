import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { exchange } from './exchange.mjs'

const file = 'examples/exchange/themes.json'
const sample = JSON.parse(readFileSync(file, 'utf8'))
function run(adapter, input) {
  const { status, stdout, stderr } = spawnSync(process.execPath,
    ['--permission', '--allow-fs-read=' + file, 'scripts/exchange.mjs', adapter, input ? '-' : file], { input, encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  const report = JSON.parse(stderr)
  assert.equal(report.adapter, adapter)
  for (const loss of report.losses) assert.equal(loss.adapter, adapter)
  return { stdout, losses: report.losses.map(({ path, reason }) => [path, reason]) }
}

const metadata = ['light.action', 'dropped $description']
function validate(theme) {
  const json = execFileSync('cargo', ['run', '--quiet', '--frozen', '--bin', 'alloy', '--',
    'build', '-', '--format', 'json'], { input: JSON.stringify(theme) })
  assert.deepEqual(JSON.parse(json), theme)
}

test('both original themes pass Alloy JSON build', () => {
  Object.values(sample).forEach(validate)
})

for (const tool of ['figma', 'penpot']) {
  test(tool + ' preserves paths and mode-specific alias edges with documented losses', () => {
    const result = run(tool)
    assert.deepEqual(run(tool), result)
    const snapshot = JSON.parse(result.stdout)
    const expected = structuredClone(sample)
    delete expected.light.action.$description
    for (const theme of Object.values(expected)) {
      theme.brand.ink.$value.alpha = 1
      if (tool === 'figma') theme.spacing = { $type: 'number', $value: theme.spacing.$value.value }
      else theme['brand-ink'].$value.alpha = 128 / 255
    }
    if (tool === 'figma') {
      assert.deepEqual(result.losses, [metadata, ['spacing', 'px becomes unitless FLOAT']])
      assert.deepEqual(snapshot.meta.variables.action.valuesByMode.dark, { type: 'VARIABLE_ALIAS', id: 'brand-ink' })
      assert.equal(snapshot.meta.variables['brand.ink'].name, 'brand/ink')
    } else {
      assert.deepEqual(result.losses, [metadata, ['light.brand-ink', 'rounded to RGBA8'],
        ['dark.brand-ink', 'rounded to RGBA8']])
      assert.equal(snapshot.dark['brand-ink'].value, '#ffffff80')
      assert.equal(snapshot.light.action.value, '{brand.ink}')
    }
    const restored = run('from-' + tool, result.stdout)
    assert.deepEqual(restored.losses, [])
    const themes = JSON.parse(restored.stdout)
    assert.deepEqual(themes, expected)
    Object.values(themes).forEach(validate)
    assert.throws(() => exchange('from-' + tool, { ...snapshot, extra: true }), /unsupported/)
  })
}

test('Swift definitions preserve both themes, pixel units and live aliases', () => {
  const result = run('swift')
  assert.deepEqual(result.losses, [metadata])
  assert.equal(result.stdout, `enum Tokens {
  struct RGBA { let r, g, b, a: Double }
  struct Pixels { let value: Double }
  enum Light {
    static var t_action: RGBA { t_brand_dink }
    static var t_brand_hink: RGBA { RGBA(r: 1.0, g: 1.0, b: 1.0, a: 0.5) }
    static var t_brand_dink: RGBA { RGBA(r: 0.0, g: 0.2, b: 0.4, a: 1.0) }
    static var t_opacity: Double { 0.75 }
    static var t_spacing: Pixels { Pixels(value: 8.0) }
  }
  enum Dark {
    static var t_action: RGBA { t_brand_hink }
    static var t_brand_hink: RGBA { RGBA(r: 1.0, g: 1.0, b: 1.0, a: 0.5) }
    static var t_brand_dink: RGBA { RGBA(r: 0.8, g: 0.4, b: 0.0, a: 1.0) }
    static var t_opacity: Double { 1.0 }
    static var t_spacing: Pixels { Pixels(value: 12.0) }
  }
}
`)
})

test('Kotlin definitions preserve both themes, pixel units and live aliases', () => {
  const result = run('kotlin')
  assert.deepEqual(result.losses, [metadata])
  assert.equal(result.stdout, `object Tokens {
  data class RGBA(val r: Double, val g: Double, val b: Double, val a: Double)
  data class Pixels(val value: Double)
  object Light {
    val t_action: RGBA get() = t_brand_dink
    val t_brand_hink: RGBA get() = RGBA(1.0, 1.0, 1.0, 0.5)
    val t_brand_dink: RGBA get() = RGBA(0.0, 0.2, 0.4, 1.0)
    val t_opacity: Double get() = 0.75
    val t_spacing: Pixels get() = Pixels(8.0)
  }
  object Dark {
    val t_action: RGBA get() = t_brand_hink
    val t_brand_hink: RGBA get() = RGBA(1.0, 1.0, 1.0, 0.5)
    val t_brand_dink: RGBA get() = RGBA(0.8, 0.4, 0.0, 1.0)
    val t_opacity: Double get() = 1.0
    val t_spacing: Pixels get() = Pixels(12.0)
  }
}
`)
})

test('reject cycles, missing paths, unsupported types and inconsistent themes', () => {
  for (const [value, pattern] of [['{action}', /cycle/], ['{missing}', /invalid alias/],
    ['{spacing}', /invalid alias/], ['red', /invalid color/]]) {
    const input = structuredClone(sample)
    input.dark.action.$value = value
    assert.throws(() => exchange('swift', input), pattern)
  }
  const input = structuredClone(sample)
  delete input.dark.opacity
  assert.throws(() => exchange('penpot', input), /matching paths/)
  input.dark.opacity = { $type: 'boolean', $value: false }
  assert.throws(() => exchange('figma', input), /unsupported type boolean/)
})
