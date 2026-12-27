import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const source = '{"base":{"$type":"number","$value":2},"gap":{"$value":"{base}"}}'
const invalid = '{"gap":{"$value":"{absent}"}}'
const cycle = '{"🎨":{"$type":"number","$value":1},"a":{"$value":"{b}"},"b":{"$value":"{a}"}}'
const requests = [source, invalid, '{"🎨":'].flatMap(source => [
  { op: 'import', source },
  { op: 'resolve', path: 'gap', source },
  ...['css', 'tailwind', 'json'].map(format => ({ op: 'compile', format, source })),
])
requests.push({
  op: 'compile', format: 'tailwind',
  source: '{"breakpoints":{"base":{"$type":"dimension","$value":{"value":320,"unit":"px"}},"small":{"$value":"{breakpoints.base}"}}}',
})
requests.push({ op: 'import', source: '{"🎨":1,"🎨":2}' })
requests.push({ op: 'compile', format: 'css', source })

const studio = JSON.stringify({ format: 'alloy/1', theme: {
  name: 'Studio', fontFamily: 'Inter', primitives: { primary: { 500: '#123456' } },
  semantics: [{ name: 'accent', value: 'primary.500', type: 'color' }],
  typography: { body: { size: '16px', weight: 400, lineHeight: '1.5', letterSpacing: '0', sizes: { md: '20px' } } },
  breakpoints: { md: '48rem' },
} })
requests.push(
  { op: 'merge', source: studio, patch: '{"primitives":{"primary":{"500":"#abc"}}}' },
  { op: 'palette', source: '"#123456"', hue: 20, chroma: 0.04 },
  { op: 'compile', source: studio, format: 'tailwind' },
  { op: 'compile', source: studio, format: 'tailwind-v3' },
)

requests.push(
  { op: 'palette', source: '"color(display-p3 1 0 0 / 0.5)"', hue: 20, chroma: 0.1, anchor: 600, light: 0.98, dark: 0.2,
    lock: { step: 400, background: '#000000', minimum: 3 } },
  { op: 'palette', source: '"#777777"', hue: 0, chroma: 0, lock: { step: 500, background: '#ffffff', minimum: 7 } },
)

requests.push(
  { op: 'resolve', path: 'a', source: cycle },
  ...['css', 'tailwind', 'tailwind-v3', 'json'].map(format => ({ op: 'compile', format, source: cycle })),
  { op: 'compile', format: 'json', source: '{"🎨":1,"🎨":2}' },
  { op: 'inspect', source: await readFile('examples/brands/tokens.json', 'utf8'), context: { brand: 'sun', mode: 'dark' } },
)

const settings = { anchor: 600, light: 0.98, dark: 0.2, hue: 20, chroma: 0.1, lock: { step: 400, background: '#000000', minimum: 3 } }
const sourced = (shades, source = {}) => JSON.stringify({ format: 'alloy/1', theme: {
  ...JSON.parse(studio).theme, primitives: { primary: shades },
  scaleSources: { primary: { color: 'color(display-p3 1 0 0 / 0.5)', ...settings, ...source } },
} })
// What the palette request above returns, pinned to notice a generator change that would drop saved sources.
const shades = {
  50: '#ffddea80', 100: '#ffd3e180', 200: '#ffc0cc80', 300: '#ffaab480', 400: '#ff949780', 500: '#ff525580',
  600: '#ff000080', 700: '#d0000080', 800: '#8e000080', 900: '#51000080', 950: '#35000080',
}
requests.push(
  { op: 'import', source: sourced(shades) },
  { op: 'merge', source: sourced(shades), patch: '{"primitives":{"primary":{"300":"#abc"}}}' },
  { op: 'import', source: sourced(shades, { hue: 200 }) },
  { op: 'compile', source: sourced(shades), format: 'css' },
  { op: 'compile', source: sourced(shades), format: 'json' },
  { op: 'compile', source: sourced(shades, { color: 'red' }), format: 'json' },
)

const input = requests.map(r => JSON.stringify(r)).join('\n')
const native = execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'alloy-engine', '--example', 'requests'], { input, encoding: 'utf8' })
  .trim().split('\n').map(line => JSON.parse(line))
assert.equal(native.length, requests.length)
assert.equal(native[0].content, source)
assert.equal(native[1].tokenType, 'number')
assert.equal(native[1].content, '2')
assert.match(native[2].content, /--number-gap: var\(--number-base\)/)
assert.match(native[3].content, /@theme/)
assert.equal(native[4].content, source + '\n')
for (const result of native.slice(5, 10)) {
  assert.equal(result.ok, false)
  assert.match(result.message, /gap -> absent/)
  assert.deepEqual(result.span, { source: 0, start: 7, end: 28 })
}
for (const result of native.slice(10, 15)) {
  assert.equal(result.ok, false)
  assert.deepEqual(result.span, { source: 0, start: 8, end: 8 })
}
assert.match(native[15].warnings[0], /flattened/)
assert.deepEqual(native[16].previous, { source: 0, start: 1, end: 7 })
assert.deepEqual(native[16].span, { source: 0, start: 10, end: 16 })
assert.deepEqual(native[17], native[2])
assert.equal(JSON.parse(native[18].content).theme.primitives.primary[500], '#abc')
assert.equal(JSON.parse(native[19].content)[500], '#123456')
assert.equal(Object.keys(JSON.parse(native[19].content)).length, 11)
assert.match(native[20].content, /@media \(min-width: 48rem\)[^@]+--text-body: 20px;/)
assert.match(native[21].content, /"accent": "#123456"/)
const [moved, impossible] = native.slice(22, 24)
assert.equal(JSON.parse(moved.content)[600], '#ff000080')
assert.match(moved.warnings[0], /Clipped to sRGB: .*600/)
assert.match(impossible.message, /Step 500 is the anchor and cannot change/)
for (const result of native.slice(24, 29)) {
  assert.equal(result.message, 'cycle: a -> b -> a')
  assert.deepEqual(result.span, { source: 0, start: 42, end: 58 })
}
assert.match(native[30].content, /"message":"cycle: draft\.loop/)
const [kept, edited, wrong, css, json, unknown] = native.slice(31)
assert.equal(kept.content, sourced(shades))
assert.equal(JSON.parse(edited.content).theme.scaleSources, undefined)
assert.match(wrong.message, /invalid palette setting/)
assert.doesNotMatch(css.content, /display-p3/)
assert.equal(json.content, sourced(shades) + '\n')
assert.match(unknown.message, /Unsupported source color/)
console.log('Native fixtures passed')

// The CLI prints text, so read it back into a library result.
const messages = execFileSync('cargo', ['build', '--quiet', '--locked', '-p', 'alloy-cli', '--bin', 'alloy', '--message-format=json'], { encoding: 'utf8' })
const { executable } = messages.trim().split('\n').map(line => JSON.parse(line)).find(m => m.executable && m.target.name === 'alloy')
function cli({ source, format }) {
  const { status, stdout, stderr } = spawnSync(executable, ['build', '-', '--format', format], { input: source, encoding: 'utf8' })
  if (status === 0) return { ok: true, content: stdout, warnings: stderr.split('\n').filter(Boolean).map(line => line.replace('warning: ', '')) }
  assert.equal(stdout, '')
  const range = (start, end) => start ? { source: 0, start: Number(start), end: Number(end) } : null
  const match = stderr.match(/^alloy build: "-": (.+?) at bytes (\d+)\.\.(\d+)(?:, previously at bytes (\d+)\.\.(\d+))?\n$/)
  assert(match, 'No source range in: ' + stderr)
  const [, message, start, end, ...previous] = match
  return { ok: false, message, span: range(start, end), previous: range(...previous) }
}
for (const [i, request] of requests.entries()) {
  if (request.op === 'compile') assert.deepEqual(cli(request), native[i], JSON.stringify(request))
}
console.log('CLI parity passed')

const wasm = await readFile('target/wasm32-unknown-unknown/release/alloy_wasm.wasm')
const module = await WebAssembly.compile(wasm)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const { createEngine } = await import('../../target/library/index.js')
const engine = await createEngine(wasm)
assert.deepEqual(requests.map(engine), native)
console.log('Node parity passed')

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ offline: true })
  const code = await readFile('target/library/index.js', 'base64')
  const results = await page.evaluate(async ({ code, bytes, requests }) => {
    const { createEngine } = await import('data:text/javascript;base64,' + code)
    const wasm = Uint8Array.from(atob(bytes), c => c.charCodeAt(0))
    const engine = await createEngine(wasm)
    return requests.map(engine)
  }, { code, bytes: wasm.toString('base64'), requests })
  assert.deepEqual(results, native)
  console.log('Offline Chromium parity passed')
} finally {
  await browser.close()
}
