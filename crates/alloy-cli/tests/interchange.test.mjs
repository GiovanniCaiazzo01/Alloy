import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

function build(input, from, format) {
  return spawnSync('cargo', ['run', '--quiet', '--frozen', '-p', 'alloy-cli', '--', 'build', '-', '--from', from, '--format', format], { input, encoding: 'utf8' })
}

function convert(input, from, format) {
  const result = build(input, from, format)
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

const tokens = {
  color: { $type: 'color', ink: { $value: { colorSpace: 'srgb', components: [1, 0, 0] } }, link: { $value: '{color.ink}' } },
  spacing: { sm: { $type: 'dimension', $value: { value: 0.25, unit: 'rem' } }, card: { $value: '{spacing.sm}' } }
}

test('JS and TS modules round-trip typed nested data and aliases', () => {
  for (const format of ['js', 'ts']) {
    const source = convert(JSON.stringify(tokens), 'json', format)
    assert.match(source, /^export default /)
    if (format === 'ts') assert.match(source, /as const/)
    assert.deepEqual(JSON.parse(convert(source, format, 'json')), tokens)
  }
})

test('typed exports identify dynamic values without executing them', () => {
  const dir = mkdtempSync('./interchange-')
  try {
    const marker = dir + '/executed'
    const source = `export const tokens: Record<string, unknown> = {
      spacing: { sm: { $type: 'dimension', $value: process.getBuiltinModule('fs').writeFileSync('${marker}', '') } }
    }`
    const result = build(source, 'ts', 'json')
    assert.equal(existsSync(marker), false)
    assert.notEqual(result.status, 0)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /spacing.sm.\$value: unresolved CallExpression/)
    const data = source.replace(/process.*?\)\.writeFileSync\(.*?\)/, "{value: -2, unit: 'px'}")
    assert.equal(JSON.parse(convert(data, 'ts', 'json')).spacing.sm.$value.value, -2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Style Dictionary maps colors, dimensions, descriptions and aliases in both directions', () => {
  const dictionary = {
    color: { type: 'color', ink: { value: '#ff0000', comment: 'Ink' }, link: { value: '{color.ink}' } },
    spacing: { sm: { type: 'dimension', value: '0.25rem' }, card: { value: '{spacing.sm}' } }
  }
  const json = convert(JSON.stringify(dictionary), 'style-dictionary', 'json')
  const expected = structuredClone(tokens)
  expected.color.ink.$description = 'Ink'
  assert.deepEqual(JSON.parse(json), expected)
  assert.deepEqual(JSON.parse(convert(json, 'json', 'style-dictionary')), dictionary)
})

test('Style Dictionary warns on lost metadata and keeps pointer aliases live', () => {
  const result = build(JSON.stringify({
    base: { $type: 'dimension', $value: { value: 4, unit: 'px' }, $extensions: { custom: true } },
    gap: { $value: { $ref: '#/base/$value' } }
  }), 'json', 'style-dictionary')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /base.\$extensions.*omitted/)
  assert.deepEqual(JSON.parse(result.stdout), { base: { type: 'dimension', value: '4px' }, gap: { value: '{base}' } })
  const imported = build('{"gap":{"type":"dimension","value":"1rem","attributes":{"category":"space"}}}', 'style-dictionary', 'json')
  assert.equal(imported.status, 0, imported.stderr)
  assert.match(imported.stderr, /gap.attributes.*omitted/)
})

test('SCSS declares targets before aliases and retains units and colors', () => {
  const scss = convert(JSON.stringify(tokens), 'json', 'scss')
  assert.match(scss, /\$spacing-sm: 0\.25rem;\n\$spacing-card: \$spacing-sm;/)
  assert.match(scss, /\$color-ink: color\(srgb 1 0 0\);\n\$color-link: \$color-ink;/)
  const collision = build('{"x-y":{"$type":"number","$value":1},"x_y":{"$type":"number","$value":2}}', 'json', 'scss')
  assert.notEqual(collision.status, 0)
  assert.match(collision.stderr, /duplicate SCSS/)
})

test('legacy Style Dictionary infers unambiguous types and flags unmappable units', () => {
  const input = {
    palette: { accent: { value: '#0f08' }, link: { value: '{palette.accent}' } },
    spacing: { gap: { value: '12px' } }
  }
  const scss = convert(JSON.stringify(input), 'style-dictionary', 'scss')
  assert.match(scss, /\$color-palette-accent: color\(srgb 0 1 0 \/ 0\.5333333333333333\);/)
  assert.match(scss, /\$color-palette-link: \$color-palette-accent;/)
  assert.match(scss, /\$spacing-gap: 12px;/)
  const bad = build('{"gap":{"type":"dimension","value":"1em"}}', 'style-dictionary', 'json')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /gap.*unsupported.*1em/)
})

test('script exports reject keys with object literal prototype semantics', () => {
  for (const format of ['js', 'ts']) {
    const result = build('{"__proto__":{"$type":"number","$value":1}}', 'json', format)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /__proto__/)
    assert.equal(result.stdout, '')
  }
})

test('Style Dictionary identifies possible precision loss in large dimensions', () => {
  const result = build('{"gap":{"type":"dimension","value":"9007199254740993px"}}', 'style-dictionary', 'json')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).gap.$value.unit, 'px')
  assert.match(result.stderr, /warning: tokens\.gap\.value.*precision/)
})

test('numeric data adapters warn when integers exceed the safe range', () => {
  const json = '{"count":{"$type":"number","$value":9007199254740993}}'
  for (const format of ['js', 'ts', 'style-dictionary']) {
    const exported = build(json, 'json', format)
    assert.equal(exported.status, 0, exported.stderr)
    assert.match(exported.stderr, /warning: tokens\.count\.\$value.*precision/)
    const imported = build(exported.stdout, format, 'json')
    assert.equal(imported.status, 0, imported.stderr)
    assert.match(imported.stderr, /warning: tokens\.count\..*precision/)
  }
})
