import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const docs = 'site/src/content/docs'
const read = path => readFileSync(path, 'utf8')
const article = name => join(docs, name + '.md')
const block = (name, language) => read(article(name)).split('```' + language + '\n')[1].split('\n```')[0]
const config = read('site/astro.config.mjs')
const pages = readdirSync(docs).filter(file => file.endsWith('.md'))
for (const file of pages) {
  const name = file.slice(0, -3)
  assert.match(read(article(name)), /^---\ntitle: .+\n/)
  assert(config.includes(`'${name === 'index' ? '/' : name}'`), file)
}
for (const file of ['README.md', 'docs/studio.md', 'docs/cli.md', 'docs/visual-testing.md', 'site/README.md', ...pages.map(page => join(docs, page))]) {
  const prose = read(file).replace(/```[\s\S]*?```/g, '')
  for (const [, href] of prose.matchAll(/\]\(([^)]+)\)/g)) {
    if (href.startsWith('https://')) {
      const url = new URL(href)
      if (url.hostname.endsWith('.github.io')) {
        assert(url.pathname.startsWith('/Alloy/'))
        assert(existsSync(join('dist', url.pathname.slice(7) || 'index.html')), href)
      }
      continue
    }
    const [path, hash] = href.split('#')
    const target = path.startsWith('/') ? article(path.slice(1).replace(/\/$/, '') || 'index')
      : path ? join(dirname(file), path) : file
    assert(existsSync(target), file + ' → ' + href)
    if (hash) {
      const headings = [...read(target).matchAll(/^#+ (.+)$/gm)]
      assert(headings.some(([, title]) =>
        title.toLowerCase().replace(/[^a-z0-9 -]/g, '').replaceAll(' ', '-') === hash), href)
    }
  }
}
console.log(pages.length, 'guides, navigation and local Markdown links passed')

const css = '--number-gap: var(--number-base);'
const cargo = ['run', '--quiet', '--locked', '--bin', 'alloy-studio', '--']
const run = (...args) => execFileSync('cargo', [...cargo, ...args], { encoding: 'utf8' })
const source = read(article('index')).match(/'({"base":.+})'/)[1]
assert(execFileSync('cargo', [...cargo, 'build', '-'], { input: source }).includes(css))
assert(run('build', 'crates/alloy-cli/tests/fixtures/composites.json', '--format', 'tailwind').includes('@theme'))
assert(execFileSync(process.execPath, ['--input-type=module'], { input: block('api', 'js') }).includes(css))

// Playwright clears test-results when another run starts.
mkdirSync('target', { recursive: true })
const root = mkdtempSync('target/guides-')
try {
  const styles = [...block('recipes', 'sh').matchAll(/'([^']+)'/g)].slice(1).map(match => match[1]).join('\n')
  const file = join(root, 'theme.css')
  writeFileSync(file, styles)
  writeFileSync(join(root, 'rules.json'), block('configuration', 'json'))
  const graph = JSON.parse(run('analyze', root, '--graph'))
  assert(graph.edges.some(edge => edge.from === '--base-ink' && edge.to === '--semantic-text'))

  // Follow the MCP guide: list the tools, find the token, then its consumers.
  const text = read(article('mcp'))
  const command = block('mcp', 'sh').split(' ').slice(1).map(word => word === './project' ? root : word)
  const session = [['tools/list'], ['tools/call', 'project_summary', {}], ['tools/call', 'tokens', {}]]
  const call = requests => execFileSync('cargo', command, {
    encoding: 'utf8', env: { ...process.env, ALLOY_MCP_VERIFY: undefined },
    input: [['initialize'], ...requests].map(([method, name, args], id) => JSON.stringify({
      jsonrpc: '2.0', id, method,
      params: name ? { name, arguments: args } : method === 'initialize'
        ? { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'guides', version: '1' } } : {},
    }) + '\n').join(''),
  }).trim().split('\n').map(line => JSON.parse(line))
    // Replies can arrive out of order.
    .sort((left, right) => left.id - right.id).map(reply => reply.result)
  const [, tools, summary, tokens] = call(session)
  for (const name of ['tokens', 'project_summary', 'impact']) {
    assert(text.includes('`' + name + '`') && tools.tools.some(tool => tool.name === name), name)
  }
  assert.equal(summary.structuredContent.items.length, 1)
  const token = tokens.structuredContent.items.find(item => JSON.stringify(item).includes('--base-ink'))
  const [, impact] = call([['tools/call', 'impact', { id: token.id }]])
  assert(JSON.stringify(impact.structuredContent).includes('--semantic-text'))

  const lint = ['lint', root, '--config', 'rules.json']
  assert.deepEqual(JSON.parse(run(...lint)).findings, [])
  writeFileSync(file, styles.replace('var(--semantic-text)', 'var(--missing)'))
  const failure = spawnSync('cargo', [...cargo, ...lint])
  assert.equal(failure.status, 1)
  assert(JSON.parse(failure.stdout).findings.some(item => item.rule === 'missing-reference' && item.severity === 'error'))
} finally {
  rmSync(root, { recursive: true })
}
console.log('CLI, library, graph, MCP and lint examples passed')

async function checkNavigation(browser) {
  const server = await preview({
    root: 'site', configFile: false, appType: 'mpa',
    preview: { host: '127.0.0.1', port: 0 },
  })
  try {
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    const page = await browser.newPage()
    await page.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort())
    const sidebar = page.getByRole('navigation', { name: 'Main', exact: true })
    const menu = sidebar.getByRole('button', { name: 'Menu' })
    const targets = new Map()
    const links = new Set()
    for (const width of [1440, 1024, 820, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(origin)
      for (const file of pages) {
        const path = file === 'index.md' ? '/' : '/' + file.slice(0, -3) + '/'
        const title = read(join(docs, file)).match(/^title: (.+)$/m)[1]
        if (await menu.isVisible()) await menu.click()
        const link = sidebar.locator(`a[href="${path}"]`)
        await link.click()
        await page.waitForURL(origin + path)
        assert.equal(await link.getAttribute('aria-current'), 'page')
        assert.equal(await page.locator('main h1').innerText(), title)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path)
        targets.set(path, await page.locator('[id]').evaluateAll(nodes => nodes.map(node => node.id)))
        for (const href of await page.locator('a[href]').evaluateAll(nodes => nodes.map(node => node.href))) {
          links.add(href)
        }
      }
      console.log(pages.length, 'rendered guides passed at', width, 'px')
    }
    for (const href of links) {
      const url = new URL(href)
      if (url.origin !== origin) continue
      assert(targets.has(url.pathname), href)
      if (url.hash) assert(targets.get(url.pathname).includes(decodeURIComponent(url.hash.slice(1))), href)
    }
    await page.close()
  } finally {
    await server.close()
  }
}

const browser = await chromium.launch()
try {
  await checkNavigation(browser)
  const page = await browser.newPage()
  await page.context().setOffline(true)
  await page.goto(pathToFileURL('portable/index.html').href)
  await page.getByRole('button', { name: /Open project/ }).click()
  await page.getByRole('button', { name: 'Explore demo' }).click()
  await page.getByLabel('HEX', { exact: true }).waitFor()
  await page.goto(pathToFileURL('docs/media/demo.webm').href)
  for (const name of ['studio', 'graph']) {
    assert.deepEqual(await page.evaluate(async name => {
      const image = new Image()
      image.src = name + '.png'
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    }, name), [1440, 900])
  }
  await page.locator('video').evaluate(async video => {
    video.muted = true
    video.playbackRate = 4
    if (!video.ended) await video.play()
  })
  await page.waitForFunction(() => document.querySelector('video').ended, null, { timeout: 15000 })
  assert(await page.locator('video').evaluate(video => video.currentTime >= 7 && video.videoWidth === 1440))
  console.log('Offline Studio, two PNGs and full WebM playback passed')
} finally {
  await browser.close()
}
