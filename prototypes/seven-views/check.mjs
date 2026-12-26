// PROTOTYPE for #89. Walk the journey by keyboard, check each reference with axe, save screenshots.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from '@playwright/test'

const page0 = new URL('index.html', import.meta.url).href
const out = new URL('references/', import.meta.url).pathname
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
mkdirSync(out, { recursive: true })
const edit = 'color=%23b4441f'
const refs = {}
for (const view of ['Overview', 'Studio', 'Components', 'Graph', 'Preview', 'Audit', 'Changes']) {
  refs[view + '-desktop'] = `view=${view}&${edit}`
  refs[view + '-phone'] = `view=${view}&${edit}&width=phone`
}
for (const view of ['Studio', 'Graph', 'Components']) {
  refs[view + '-narrow'] = `view=${view}&${edit}&width=narrow`
  refs[view + '-graphite'] = `view=${view}&${edit}&look=graphite&theme=dark`
  refs[view + '-contrast'] = `view=${view}&${edit}&look=contrast`
}
refs['Graph-focus'] = `view=Graph&${edit}&focus=n5`
refs['Changes-reduced-motion'] = `view=Changes&${edit}&motion=reduce&stage=approved&focus=apply`

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  await page.goto(page0)
  const status = page.locator('header [role=status]')
  const press = async (name, options = {}) => {
    const button = page.locator('#stage').getByRole('button', { name, exact: true, ...options })
    await button.focus()
    assert.notEqual(await button.evaluate(el => getComputedStyle(el).outlineStyle), 'none', name)
    await page.keyboard.press('Enter')
  }
  await press('Change the color')
  await page.getByLabel('primary.500').fill('red')
  await page.keyboard.press('Enter')
  assert.match(await status.innerText(), /six-digit hex/)
  await page.getByLabel('primary.500').fill('#B4441F')
  await page.keyboard.press('Enter')
  assert.match(await status.innerText(), /Draft, files unchanged/)
  await press('See every variant')
  await press('Follow it to the routes')
  for (const route of ['/routes', '/planner']) {
    await page.locator('#' + (route === '/routes' ? 'n4' : 'n5')).press('Enter')
    await press('Compare ' + route)
    const fills = await page.locator('.cta').evaluateAll(els => els.map(el => getComputedStyle(el).backgroundColor))
    assert(fills.includes('rgb(31, 122, 77)') && fills.includes('rgb(180, 68, 31)'), route)
    if (route === '/routes') await press('Graph')
  }
  await press('Check contrast')
  await press('Review the change')
  await press('Approve change')
  await press('Apply to theme.css')
  assert.match(await status.innerText(), /simulated/)
  await press('Undo change')
  await press('Back to Overview')
  assert.match(await status.innerText(), /No changes yet/)
  console.log('Keyboard journey passed')

  for (const [name, hash] of Object.entries(refs)) {
    await page.goto('about:blank')
    await page.setViewportSize(hash.includes('width=phone') ? { width: 390, height: 844 } : { width: 1280, height: 800 })
    await page.goto(page0 + '#' + hash)
    await page.evaluate(() => document.fonts.ready)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflows')
    if (hash.includes('motion=reduce')) assert(await page.locator('#apply').evaluate(el => /^0s/.test(getComputedStyle(el).transitionDuration)), name)
    await page.evaluate(axe)
    // The product sample keeps the contrast failures that Audit reports on purpose.
    const found = await page.evaluate(() => window.axe.run({ exclude: ['.prod'] }))
    assert.deepEqual(found.violations.map(v => v.id + ' ' + v.nodes[0].html.slice(0, 120)), [], name)
    // Keep the prototype bar visible without covering a tall page.
    await page.addStyleTag({ content: 'body { padding: 0 !important } #proto { position: static !important }' })
    await page.screenshot({ path: out + name + '.png', fullPage: true })
  }
  assert.deepEqual(errors, [])
  console.log(Object.keys(refs).length, 'references passed axe and reflow')
} finally {
  await browser.close()
}
