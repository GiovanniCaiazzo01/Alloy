import { chromium } from '@playwright/test'
import axe from 'axe-core'

async function render(browser,html,css,width,findings) {
  const page = await browser.newPage({
    viewport:{width,height:800},serviceWorkers:'block',acceptDownloads:false,
    reducedMotion:'reduce',offline:true,
  })
  try {
    page.setDefaultTimeout(5000)
    const url = 'http://127.0.0.1/'
    let served = false
    await page.route('**/*',route => {
      if (served || route.request().url() !== url) return route.abort()
      served = true
      return route.fulfill({body:html,contentType:'text/html; charset=utf-8',headers:{
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      }})
    })
    await page.goto(url)
    await page.addStyleTag({content:css})
    const png = await page.screenshot({animations:'disabled'})
    if (findings) {
      const actual = await page.evaluate(() => document.documentElement.scrollWidth)
      if (actual > width) findings.push({check:'responsive',rule:'horizontal-overflow',width,actual,severity:'error',
        help:'Wrap long text or remove fixed minimum widths.'})
      await page.evaluate(axe.source)
      const violations = await page.evaluate(async () => {
        const {violations} = await window.axe.run(document,{iframes:false})
        return violations.map(({id,help,impact,nodes}) => ({
          rule:id,help,severity:impact,affected:nodes.length,target:nodes[0].target.join(' ').slice(0,256),
        }))
      })
      for (const violation of violations) findings.push({check:'accessibility',...violation,width})
    }
    return png
  } finally {
    await page.close()
  }
}

export async function browserChecks(html,css,baseline,signal) {
  const findings = []
  signal.throwIfAborted()
  const browser = await chromium.launch({timeout:10000})
  const close = () => browser.close().catch(() => {})
  signal.addEventListener('abort',close,{once:true})
  const timeout = setTimeout(close,20000)
  try {
    signal.throwIfAborted()
    for (const width of [320,1280]) {
      const current = await render(browser,html,css,width,findings)
      if (baseline !== undefined) {
        const expected = await render(browser,html,baseline,width)
        if (!expected.equals(current)) findings.push({check:'screenshot',rule:'screenshot-changed',severity:'error',width,
          help:'Review the rendered CSS against the approved baseline.'})
      }
    }
    return findings
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort',close)
    await close()
  }
}
