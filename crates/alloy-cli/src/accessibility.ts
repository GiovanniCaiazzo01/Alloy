import {createRequire} from 'node:module'
import type {Page, JSHandle} from '@playwright/test'
import type {AccessibilityReport, AuditItem} from '../../../src/studioProtocol.ts'

const require = createRequire(import.meta.url)

type Identity = {ids:WeakMap<Element,number>, next:number}
export type AuditHistory = {
  identity?:JSHandle<Identity>
  /** Counts loaded documents, since element numbers restart in each one. */
  documents:number
  baseline?:Map<string,AuditItem>
  unresolved?:Map<string,AuditItem>
}

// axe can tell that a name is missing or present, never what it should say.
const naming = /(-name|-alt|-title|^label|^empty-heading)$/

async function rules(page:Page, history:AuditHistory, draft?:{name:string,style:JSHandle<Node>}) {
  // Selectors can change or be reused after a rerender. Only the same DOM
  // element can supply positive evidence for a previously failing check.
  history.identity ??= await page.evaluateHandle(() => ({ids:new WeakMap<Element,number>(),next:1}))
  await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')})
  return page.evaluate(async ({identity,style,documents}) => {
    const {axe} = window as unknown as {axe:typeof import('axe-core')}
    const result = await axe.run(document,{
      rules:{'target-size':{enabled:true},'focus-order-semantics':{enabled:true},
        // axe leaves its AAA rules off by default.
        'color-contrast-enhanced':{enabled:true},'identical-links-same-purpose':{enabled:true},
        'meta-refresh-no-exceptions':{enabled:true}},
      iframes:false,elementRef:true,
    })
    // Compare the same elements with the temporary override switched off.
    // Batch style reads so the page only needs one extra cascade per scan.
    const sheet = style instanceof HTMLStyleElement ? style.sheet : null
    const paint = (element:Element) => {
      const colors = [getComputedStyle(element).color]
      for (let ancestor:Element|null=element;ancestor;ancestor=ancestor.parentElement) {
        const bg = getComputedStyle(ancestor).backgroundColor
        colors.push(bg)
        if (bg.startsWith('rgb(')) break
      }
      return colors.join('|')
    }
    const before = new Map<Element,string>()
    if (sheet && !sheet.disabled) {
      sheet.disabled = true
      try {
        for (const rule of [...result.violations,...result.incomplete,...result.passes]) {
          if (rule.id !== 'color-contrast') continue
          for (const {element} of rule.nodes) if (element) before.set(element,paint(element))
        }
      } finally {
        sheet.disabled = false
      }
    }
    const checks = []
    const spaced:string[] = []
    // The same element can sit on another background after client-side navigation.
    const context = documents+' '+location.pathname+location.search
    for (const kind of ['violations','incomplete','passes'] as const) {
      for (const rule of result[kind]) for (const node of rule.nodes) {
        const element = node.element
        if (element && !identity.ids.has(element)) identity.ids.set(element,identity.next++)
        const id = element && identity.ids.get(element)
        const target = node.target.join(' ')
        const level = rule.tags.map(tag => /^wcag\d+(a{1,3})$/.exec(tag)?.[1].toUpperCase()).find(tag => !!tag)
        const box = rule.id === 'target-size' ? element?.getBoundingClientRect() : undefined
        const size = box && Math.round(box.width)+' × '+Math.round(box.height)+'px'
        // axe accepts a small target only when its spacing leaves enough room.
        if (kind === 'passes' && box && (box.width < 24 || box.height < 24)) spaced.push(target+' · '+size)
        checks.push({
          affected:!!element && rule.id === 'color-contrast' && before.has(element) && before.get(element) !== paint(element),
          key:JSON.stringify([rule.id,context,id ?? target]), target, identifiable:!!id,
          component:element?.closest('[data-component]')?.getAttribute('data-component') || 'Unmapped component',
          level:level as AuditItem['level'],
          rule:rule.id, help:rule.help+(size ? ' · '+size : ''), severity:node.impact ?? rule.impact ?? 'Unknown',
          pass:kind === 'passes', review:kind === 'incomplete' || rule.id === 'target-size',
        })
      }
    }
    return {checks,spaced}
  },{identity:history.identity,style:draft?.style,documents:history.documents})
}

type Manual = Pick<AuditItem,'rule'|'target'|'help'|'level'>

function compare(history:AuditHistory,checks:Awaited<ReturnType<typeof rules>>['checks'],manual:Manual[],draft?:string) {
  const findings:string[] = []
  const impact:AuditItem[] = []
  const remaining = new Map(history.unresolved)
  const current = new Map<string,AuditItem>()
  for (const {key,identifiable,affected,pass,review,...item} of checks) {
    const previous = remaining.get(key)
    const original = history.baseline?.get(key)
    const change = !history.baseline ? 'Baseline' : original ? 'Existing' : 'New'
    if (pass) {
      if (!previous || !identifiable) continue
      remaining.delete(key)
      if (previous.status === 'Manual review') {
        current.set(key,previous)
        impact.push({...previous,change,help:naming.test(item.rule)
          ? 'A name is now present. Confirm that it describes the control.'
          : 'Automated recheck passed. Confirm the earlier exception manually.'})
      } else {
        impact.push({...previous,change,coverage:'Checked',status:'Verified fixes',target:item.target,
          help:'Passed on rerun',token:affected ? draft : undefined})
      }
      continue
    }
    remaining.delete(key)
    findings.push((review ? 'Review' : 'Violation')+' · '+item.rule+' · '+item.target+' · '+item.help)
    const named = naming.test(item.rule)
    const row:AuditItem = {...item,change,token:affected ? draft : undefined,
      help:item.help+(named ? ' · Choose the text yourself. Alloy does not suggest any.' : ''),
      coverage:review ? 'Incomplete' : 'Checked',status:review || named ? 'Manual review' : 'Suggested changes'}
    current.set(key,row)
    impact.push(row)
  }
  for (const {rule,target,help,level} of manual) {
    const key = JSON.stringify([rule,help])
    const row:AuditItem = {
      rule,target,help,level,status:'Manual review',coverage:'Incomplete',severity:'Unknown',component:'Page',
      change:!history.baseline ? 'Baseline' : history.baseline.has(key) ? 'Existing' : 'New',
    }
    remaining.delete(key)
    current.set(key,row)
    impact.push(row)
  }
  for (const [key,item] of remaining) {
    current.set(key,item)
    impact.push({...item,change:history.baseline?.has(key) ? 'Existing' : 'New',status:'Manual review',coverage:'Missing',help:'No matching result on rerun. '+item.help})
  }
  history.baseline ??= current
  history.unresolved = new Map([...history.baseline,...current])
  return {findings,impact}
}

// Compare how a control looks with focus and after focus moves on. Styles can
// change on the control, its wrapper, its label or an adjacent custom control.
type Focus = {last?:{element:Element,looks:Map<Element,string>}}
const observeFocus = (page:Page, focus:JSHandle<Focus>) => page.evaluate(focus => {
  const look = (element:Element) => [undefined,'::before','::after'].map(pseudo => {
    const css = getComputedStyle(element,pseudo)
    const outline = css.outlineStyle === 'none' || css.outlineWidth === '0px' || /, 0\)$/.test(css.outlineColor)
      ? '' : css.outline
    return [outline,css.boxShadow,css.border,css.backgroundColor,css.backgroundImage,css.color,
      css.textDecoration,css.transform,css.opacity,css.filter,css.content].join('|')
  }).join('|')
  const settle = (element:Element) => {
    for (const change of element.getAnimations({subtree:true})) if (change instanceof CSSTransition) change.finish()
  }
  const active = document.hasFocus() && document.activeElement !== document.body ? document.activeElement : null
  const {last} = focus
  let style:'changed'|'unchanged'|'unknown'|undefined
  if (last) {
    if (last.element === document.activeElement || !last.element.isConnected) style = 'unknown'
    else style = [...last.looks].some(([element,before]) => {
      // Focus arriving on a neighbor changes that neighbor, not the last control.
      if (element !== last.element && element.contains(active)) return false
      settle(element)
      return look(element) !== before
    }) ? 'changed' : 'unchanged'
    // A text cursor also marks focus in editable fields.
    if (style !== 'changed' && last.element.matches('textarea,[contenteditable],input:not([type=button],[type=checkbox],[type=color],[type=file],[type=image],[type=radio],[type=range],[type=reset],[type=submit])'))
      style = undefined
  }
  focus.last = undefined
  if (!active) return {style}
  const related = [active,active.parentElement,active.nextElementSibling,...(active as HTMLInputElement).labels ?? []]
  const looks = new Map<Element,string>()
  for (const element of related) if (element) {
    settle(element)
    looks.set(element,look(element))
  }
  focus.last = {element:active,looks}
  const box = active.getBoundingClientRect()
  const modal = [...document.querySelectorAll('[aria-modal=true]')].filter(el => el.checkVisibility({visibilityProperty:true})).at(-1)
  return {
    style,
    obscured:!active.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),
    outside:!!modal && !modal.contains(active),
  }
},focus)

export async function accessibility(page:Page, history:AuditHistory, draft?:{name:string,style:JSHandle<Node>}):Promise<AccessibilityReport> {
  const {checks,spaced} = await rules(page,history,draft)
  const keyboard:Manual[] = []
  const flag = (level:Manual['level'],help:string) =>
    keyboard.push({rule:'Keyboard',target:'Tab order',level,help:'Review · '+help})
  const focus = await page.evaluateHandle((): Focus => ({}))
  const reflow = await checkReflow(page)
  const cdp = await page.context().newCDPSession(page)
  try {
    // Join computed Chromium semantics to authored ID references by DOM identity.
    const {nodes} = await cdp.send('Accessibility.getFullAXTree')
    const {documents,strings} = await cdp.send('DOMSnapshot.captureSnapshot',{computedStyles:[]})
    const dom = documents[0].nodes
    const references = new Map<number,string[]>()
    dom.attributes?.forEach((attrs,index) => {
      const pairs:string[] = []
      for (let i=0;i<attrs.length;i+=2) {
        const key = strings[attrs[i]]
        if (/^(id|for|aria-(controls|owns|details|flowto|activedescendant|labelledby|describedby|errormessage))$/.test(key))
          pairs.push(key+'='+strings[attrs[i+1]])
      }
      if (pairs.length) references.set(dom.backendNodeId![index],pairs)
    })
    const semantics = new Map<number,string>()
    for (const node of nodes) {
      const id = node.backendDOMNodeId
      const role = node.role?.value
      if (!id || node.ignored || ['StaticText','InlineTextBox','RootWebArea'].includes(role)) continue
      const states = (node.properties ?? []).filter(p =>
        /^(checked|pressed|expanded|selected|disabled|invalid|required|readonly|modal|level|busy|hasPopup|multiselectable)$/.test(p.name))
        .map(p => p.name+'='+p.value.value)
      if (role === 'generic' && !node.name?.value && !references.has(id) && !states.length) continue
      semantics.set(id,[role,node.name?.value || 'Unnamed',...references.get(id) ?? [],...states].join(' · '))
    }

    // axe names only dialogs with an explicit role.
    if ([...semantics.values()].some(label => /^(alert)?dialog · Unnamed/.test(label)) &&
        !checks.some(check => check.rule === 'aria-dialog-name' && !check.pass))
      flag('A','Open dialog has no accessible name.')

    const order:number[] = []
    const markers:AccessibilityReport['markers'] = []
    const seen = new Set<number>()
    // A prior interaction can leave focus halfway through the page. Cross
    // browser chrome once in that case, without reporting a natural wrap as a trap.
    let wrapped = false
    const startedInside = await page.evaluate(() => document.hasFocus() && document.activeElement !== document.body)
    for (let step=0;step<80;step++) {
      await page.keyboard.press('Tab')
      const {style,obscured,outside} = await observeFocus(page,focus)
      if (style === 'unchanged') flag('AA','No focus style change observed at stop '+order.length+'.')
      if (style === 'unknown') flag('AA','Focus style could not be compared at stop '+order.length+'.')
      const {result} = await cdp.send('Runtime.evaluate',{
        expression:'document.hasFocus() && document.activeElement',objectGroup:'orbit',
      })
      if (!result.objectId) {
        if (!startedInside || wrapped) break
        wrapped = true
        continue
      }
      const {node} = await cdp.send('DOM.describeNode',{objectId:result.objectId,depth:0})
      const id = node.backendNodeId
      if (seen.has(id)) {
        if (!wrapped) flag('A','Focus cycle at stop '+(order.indexOf(id)+1)+' · Check for a keyboard trap.')
        break
      }
      seen.add(id)
      order.push(id)
      if (obscured) flag('AA','Stop '+order.length+' may be obscured at its center.')
      if (outside) flag('A','Stop '+order.length+' is outside the open modal dialog.')
    }
    if (order.length === 80) flag(undefined,'Stopped after 80 Tab presses.')
    // Use final coordinates so scroll during traversal does not displace markers.
    for (const [index,id] of order.entries()) {
      const box = await cdp.send('DOM.getBoxModel',{backendNodeId:id}).catch(() => null)
      if (!box) continue
      const [x,y] = box.model.border
      markers.push({number:index+1,x,y})
    }
    const manual:Manual[] = [...keyboard,...reflow.filter(line => !line.endsWith(' · No overflow detected'))
      .map(help => ({rule:'Reflow',target:help.split(' · ')[0],help,level:'AA' as const}))]
    const {findings,impact} = compare(history,checks,manual,draft?.name)
    return {
      findings:[...findings,...keyboard.map(item => item.help)],markers,reflow,impact,
      spaced,
      stops:order.map(id => semantics.get(id) ?? 'Unknown control'),
      others:[...semantics].filter(([id]) => !seen.has(id)).map(([,label]) => label),
    }
  } finally {
    await focus.dispose()
    await cdp.detach()
  }
}

async function checkReflow(page:Page) {
  const original = page.viewportSize()!
  const results:string[] = []
  const zoom = {width:Math.floor(original.width/2),height:Math.floor(original.height/2)}
  const narrow = {width:320,height:original.height}
  try {
    for (const [label,size] of [
      ['Current',original],['200% zoom simulation',zoom],['Narrow',narrow],
      ['Long text',narrow],['RTL',narrow],
      ...[480,900].map(width => ['Long RTL text',{width,height:original.height}] as const),
      ['Rotated long RTL text',{width:original.height,height:original.width}],
    ] as const) {
      await page.setViewportSize(size)
      const issues = await page.evaluate(async variant => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(resolve))
        const root = document.documentElement
        const dir = root.getAttribute('dir')
        const edited = new Map<Text,string>()
        try {
          if (variant.includes('RTL')) root.dir = 'rtl'
          if (/long/i.test(variant)) {
            const walker = document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const text = node as Text
              if (!text.data.trim() || text.parentElement?.closest('style,script,textarea,[contenteditable]')) continue
              edited.set(text,text.data)
              text.data += ' '+text.data
            }
          }
          const issues:string[] = []
          if (root.scrollWidth > root.clientWidth+1) issues.push('horizontal overflow')
          for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
            if (!el.clientWidth || !el.clientHeight || !el.textContent?.trim()) continue
            const css = getComputedStyle(el)
            const clips = (axis:string) => axis === 'hidden' || axis === 'clip'
            if ((clips(css.overflowX) && el.scrollWidth > el.clientWidth+1) ||
                (clips(css.overflowY) && el.scrollHeight > el.clientHeight+1))
              issues.push('possible clipping in '+(el.id ? '#'+el.id : el.localName)+' “'+(el.innerText ?? el.textContent).trim().slice(0,100)+'”')
          }
          return issues
        } finally {
          for (const [node,value] of edited) node.data = value
          if (variant.includes('RTL')) {
            if (dir === null) root.removeAttribute('dir')
            else root.setAttribute('dir',dir)
          }
        }
      },label)
      results.push(label+' · '+size.width+'px · '+(issues.join(' · ') || 'No overflow detected'))
    }
  } finally {
    await page.setViewportSize(original)
  }
  return results
}
