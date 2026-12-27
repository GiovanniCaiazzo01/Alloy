import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { cli, launch, studioPage } from './launch.mjs'

const example = 'examples/shop'

function bytes(root) {
  return Object.fromEntries(readdirSync(root,{recursive:true}).sort()
    .filter(file => statSync(join(root,file)).isFile())
    .map(file => [file,readFileSync(join(root,file))]))
}

/** Paint of the only element on each page, rendered from the project's own files. */
async function painted(t,page,root) {
  const vite = await createServer({
    root,configFile:false,logLevel:'error',appType:'custom',
    server:{middlewareMode:true,ws:false,watch:null},optimizeDeps:{noDiscovery:true},
  })
  t.after(() => vite.close())
  const {default:Layout} = await vite.ssrLoadModule('/app/layout.tsx')
  return async () => {
    const paint = {}
    for (const [route,file] of [['/','page'],['/checkout','checkout/page'],['/about','about/page']]) {
      const {default:Page} = await vite.ssrLoadModule(`/app/${file}.tsx`)
      const markup = renderToStaticMarkup(createElement(Layout,null,createElement(Page)))
      await page.setContent(`<style>${readFileSync(join(root,'app/theme.css'),'utf8')}</style>${markup}`)
      paint[route] = await page.locator('main > *').evaluate(el => {
        const {color,backgroundColor} = getComputedStyle(el)
        return el.matches('button') ? backgroundColor : color
      })
    }
    return paint
  }
}

test('the example stylesheet is what the CLI compiles from its theme', () => {
  const css = execFileSync(cli,['build',example+'/theme.json','--format','css'])
  assert.deepEqual(css,readFileSync(example+'/app/theme.css'))
})

test('the CLI traces primary.500 to both routes and back', () => {
  const analyze = (...args) => JSON.parse(execFileSync(cli,['analyze',example,...args],{encoding:'utf8'}))
  const {consumers} = analyze('--forward','--color-primary-500')
  assert.deepEqual(consumers.filter(id => id.startsWith('route:')).sort(),['route:/','route:/checkout'])
  assert.ok(analyze('--reverse','route:/').consumers.includes('--color-primary-500'))
  assert.ok(!analyze('--reverse','route:/about').consumers.includes('--color-primary-500'))
})

test('changing primary.500 in Studio reaches both routes and undoes byte for byte', {timeout:30000}, async t => {
  const {url,root,write} = await launch(t,{project:example})
  // Multibyte text and Windows line endings, which byte ranges have to survive.
  const authored = css => Buffer.from('/* café 🎨 */\r\n'+css.toString().replaceAll('\n','\r\n'))
  write('app/theme.css',authored(readFileSync(example+'/app/theme.css')))
  const original = bytes(root)
  const page = await studioPage(t)
  page.setDefaultTimeout(5000)
  await page.route('https://**', route => route.abort())
  const paint = await painted(t,await studioPage(t),root)
  const before = await paint()
  assert.deepEqual(before,{'/':'rgb(37, 99, 235)','/checkout':'rgb(37, 99, 235)','/about':'rgb(51, 65, 85)'})
  const click = name => page.getByRole('button',{name,exact:true}).click()

  await page.goto(url.href)
  await page.getByText(/nodes indexed/).waitFor()
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox',{name:/Search commands/}).fill('--color-primary-500')
  await page.keyboard.press('Enter')
  const impact = page.getByRole('region',{name:'Impact explorer'})
  await impact.getByRole('button',{name:'List'}).click()
  const path = route => impact.getByRole('button',{name:new RegExp(`^${route} Route`)})
  await path('/').click()
  const evidence = await impact.getByRole('region',{name:'Path evidence'}).innerText()
  assert.match(evidence,/--color-primary-500 → --color-action/)
  assert.match(evidence,/→ route:\/\n/)
  assert.equal(await path('/checkout').count(),1)
  assert.equal(await path('/about').count(),0)
  assert.equal(await impact.getByText('/about',{exact:true}).count(),1)
  assert.equal(await impact.getByText('Not affected',{exact:true}).count(),1)

  await click('Edit source')
  await page.getByLabel('--color-primary-500 in app/theme.css').fill('#be123c')
  await click('Preview changes')
  await page.getByText('+ #be123c',{exact:true}).waitFor()
  assert.deepEqual(bytes(root),original)
  await click('Apply reviewed changes')
  await page.getByText('Changes verified').waitFor()
  // The same change made in the theme compiles to the stylesheet Studio wrote.
  const theme = original['theme.json'].toString().replace('#2563eb','#be123c')
  const compiled = execFileSync(cli,['build','-','--format','css'],{input:theme})
  assert.deepEqual(bytes(root),{...original,'app/theme.css':authored(compiled)})
  assert.deepEqual(await paint(),{...before,'/':'rgb(190, 18, 60)','/checkout':'rgb(190, 18, 60)'})

  await click('Undo source changes')
  await page.getByText('Undo verified').waitFor()
  assert.deepEqual(bytes(root),original)
  assert.deepEqual(await paint(),before)
})
