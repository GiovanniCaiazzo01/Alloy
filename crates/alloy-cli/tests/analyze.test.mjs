import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

function workspace(t, files) {
  const root = mkdtempSync('target/registry-')
  t.after(() => rmSync(root, {recursive:true, force:true}))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), {recursive:true})
    writeFileSync(join(root, file), text)
  }
  const run = (...args) => execFileSync('cargo', ['run','--quiet','--locked','--bin','alloy-studio','--','analyze', root, ...args], {encoding:'utf8'})
  run.write = (file, text) => writeFileSync(join(root,file),text)
  return Object.assign(run,{root})
}

const button = `export function Button({tone, children}: {tone: 'quiet' | 'loud', children: string}) {
  return <button className="btn">{children}</button>
}`
const wrapper = `import {Button as Action} from './Button'
export const Wrapper = () => <>🎨<Action tone="quiet">Save</Action></>`

test('jump from an aliased consumer to a definition and search by name', t => {
  const run = workspace(t, {'Wrapper.tsx':wrapper, 'Button.tsx':button})
  const report = JSON.parse(run('--json', '--usage', 'Wrapper.tsx:2'))
  assert.equal(report.version, 1)
  assert.equal(report.components.length, 1)
  const [entry] = report.components
  assert.equal(entry.name, 'Button')
  assert.deepEqual(entry.confirmed.definition, {file:'Button.tsx', start:16, end:22, line:1, column:17})
  const [use] = entry.confirmed.consumers
  assert.equal(wrapper.slice(use.start,use.end), 'Action')
  assert.equal(use.component, 'Wrapper')
  assert.equal(use.line, 2)
  assert.deepEqual(JSON.parse(run('--json','--usage',`Wrapper.tsx:2:${use.column}`)), report)
  assert.match(run('--name','butt'), /Button.*Button.tsx:1:17/)
  assert.doesNotMatch(run('--name','butt'), /Wrapper.*Wrapper.tsx:2:14\b/)
})

test('separates direct coverage, observed props, inferred candidates and unknowns', t => {
  const run = workspace(t, {
    'Wrapper.tsx':wrapper, 'Button.tsx':button,
    'Demo.stories.tsx':"import {Button} from './Button'; export default {component: Button}",
    'Button.test.tsx':"import {Button} from './Button'; test('click', () => render(<Button tone='loud'/>))",
    'Wrapper.test.ts':'// no resolved use',
  })
  const raw = run('--json')
  assert.equal(raw,run('--json'))
  const [base,outer] = JSON.parse(raw).components
  assert.deepEqual(base.confirmed.props, ['children','tone'])
  assert.deepEqual(base.confirmed.variants, {tone:['loud','quiet']})
  assert.deepEqual(base.observed.props, {tone:['loud','quiet']})
  assert.deepEqual(base.coverage, {stories:'present', tests:'present'})
  assert.equal(base.confirmed.stories[0].file,'Demo.stories.tsx')
  assert.equal(base.confirmed.tests[0].file,'Button.test.tsx')
  assert.deepEqual(outer.coverage, {stories:'missing', tests:'unknown'})
  assert.deepEqual(outer.inferred.tests,['Wrapper.test.ts'])
  assert.ok(outer.unknown.includes('tests'))
  const text = run()
  for (const label of ['confirmed','inferred','observed','unknown','missing','quiet','Demo.stories.tsx']) assert.ok(text.includes(label))
})

test('incomplete test scans do not create false missing results', t => {
  const run = workspace(t, {'Button.tsx':button, 'broken.spec.tsx':'const bad = <'})
  assert.deepEqual(JSON.parse(run('--json')).components[0].coverage,{stories:'missing',tests:'unknown'})
})

test('links CVA choices and variable references without choosing a cascade winner', t => {
  const run = workspace(t, {
    'theme.css': ':root { --ink: blue; --space: 8px } .dark { --ink: white } .btn {color:var(--ink)}',
    'Button.tsx':`import {cva} from 'class-variance-authority'
      const recipe = cva('btn', {variants:{tone:{quiet:'muted', loud:'bold'}}})
      export const Button = ({tone}) => <button className={recipe({tone})} style={{padding:'var(--space)'}}/>`,
  })
  const [base] = JSON.parse(run('--json')).components
  assert.deepEqual(base.confirmed.variants,{tone:['loud','quiet']})
  assert.deepEqual(base.inferred.tokens.map(t => [t.name,t.definitions.length]), [['--ink',2]])
  assert.deepEqual(base.confirmed.tokens.map(t => [t.name,t.definitions[0].file]), [['--space','theme.css']])
  assert.match(run(), /--ink/)
})

test('keeps duplicate names separate, handles large Unicode usage lists and reports empty searches', t => {
  const name = 'ÜberweisungBestätigen'
  const uses = Array.from({length:1000}, (_,i) => `<${name} data-index={${i}}/>`).join('\n')
  const run = workspace(t, {
    'a/Button.tsx':button, 'b/Button.tsx':button,
    '使用.tsx':`import {Button as ${name}} from './b/Button'
      export const Gallery = () => <>${uses}</>`,
  })
  const results = JSON.parse(run('--json','--name','Button')).components
  assert.deepEqual(results.map(r => [r.confirmed.definition.file,r.confirmed.consumers.length]),
    [['a/Button.tsx',0],['b/Button.tsx',1000]])
  assert.equal(JSON.parse(run('--json','--usage',name)).components.length,1)
  assert.equal(run('--name','Unmatched'), 'No matching components\n')
  assert.deepEqual(JSON.parse(workspace(t,{})('--json')).components,[])
})

test('joins finite class maps, excludes story objects and flags unresolved story metadata', t => {
  const run = workspace(t,{
    'Button.tsx':`const tones = {quiet:'muted', loud:'bold'}
      export const Button = ({tone}) => <button className={tones[tone]}/>`,
    'Demo.stories.tsx':`import {Missing} from './missing'
      export default {component: Missing}
      export const Example = {render:() => <div/>}`,
  })
  const {components} = JSON.parse(run('--json'))
  assert.deepEqual(components.map(c => c.name), ['Button'])
  assert.deepEqual(components[0].inferred.variants, {tone:['loud','quiet']})
  assert.equal(components[0].coverage.stories,'unknown')
})

test('keeps CVA choices with no class and direct usages through a barrel in source order', t => {
  const run = workspace(t, {
    'Button.tsx':`import {cva} from 'class-variance-authority'
      const button = cva('btn', {variants:{tone:{plain:null, loud:'bold'}}})
      export const Button = ({tone}) => <button className={button({tone})}/>`,
    'index.ts':"export {Button as Action} from './Button'",
    'a.jsx':"import {Action} from './index'\nconst Small = () => <><Action/><Action/></>",
    'z.jsx':"import {Button} from './Button'\nconst Large = () => <Button/>",
  })
  const raw = run('--json','--usage','Small')
  const [entry] = JSON.parse(raw).components
  assert.deepEqual(entry.confirmed.consumers.map(u => [u.file,u.line,u.column]),
    [['a.jsx',2,24],['a.jsx',2,33],['z.jsx',2,22]])
  assert.deepEqual(entry.confirmed.variants, {tone:['loud','plain']})
})

test('trace a changed primitive through a themed alias and shared layout to two routes', t => {
  const page = 'export default function Page(){return <main/>}'
  const css = ':root { --blue: blue; --red: red } [data-mode=dark] { --ink: var(--blue) } .btn {color:var(--ink)}'
  const run = workspace(t, {
    'theme.css':css,
    'Button.tsx':button, 'Wrapper.tsx':wrapper,
    'app/shop/layout.tsx':"import {Wrapper} from '../../Wrapper'; export default function Layout(){ return <><Wrapper/><Wrapper/></> }",
    'app/shop/cart/page.tsx':page, 'app/shop/pay/page.tsx':page, 'app/help/page.tsx':page,
  })
  const before = JSON.parse(run('--forward','--blue'))
  run.write('theme.css',css.replace(': blue;',': navy;'))
  const forward = JSON.parse(run('--forward','--blue'))
  assert.deepEqual(forward,before)
  assert.deepEqual(forward.consumers.filter(id => id.startsWith('route:')), ['route:/shop/cart','route:/shop/pay'])
  assert.doesNotMatch(JSON.stringify(forward),/help|--red/)
  assert.equal(forward.paths.length,2)
  assert.deepEqual(forward.paths[0].map(i => forward.edges[i].type),
    ['alias','context','uses','renders','renders','layout','route'])
  assert.match(JSON.stringify(forward),/data-mode=dark/)
  assert.ok(forward.edges.every(e => e.source.file && e.evidence))
  const reverse = JSON.parse(run('--reverse','route:/shop/pay'))
  assert.deepEqual(reverse.paths[0].map(i => reverse.edges[i].from),
    forward.paths[1].map(i => forward.edges[i].from).reverse())
  assert.deepEqual(reverse.incomplete,[])
})

test('selected DTCG context replaces aliases before tracing explicit CSS bindings', async t => {
  const {trace} = await import('../src/trace.mjs')
  const run = workspace(t, {
    'theme.json':JSON.stringify({
      version:'2025.10',
      sets:{base:{sources:[{$type:'number',small:{$value:4},large:{$value:8},gap:{$value:'{small}'}}]}},
      modifiers:{density:{contexts:{roomy:[{gap:{$value:'{large}'}}]}}},
      resolutionOrder:[{$ref:'#/sets/base'},{$ref:'#/modifiers/density'}],
    }),
    'pages/index.tsx':"export default function Home(){return <main style={{gap:'var(--gap)'}}/>}",
  })
  const inputs = ['--tokens','theme.json','--bind','gap=--gap']
  const base = JSON.parse(run('--forward','token:small',...inputs))
  assert.ok(base.consumers.includes('route:/'))
  const selected = [...inputs,'--context','density=roomy']
  const graph = JSON.parse(run('--graph', ...selected))
  assert.deepEqual(trace(graph,'token:small','forward').consumers,[])
  const reverse = trace(graph,'route:/','reverse')
  assert.deepEqual(reverse, JSON.parse(run('--reverse','route:/',...selected)))
  assert.deepEqual(reverse.incomplete,[])
  assert.match(JSON.stringify(reverse.consumers),/density=roomy/)
  assert.ok(reverse.consumers.includes('token:large'))
})

test('layout impact stays local when unrelated routes re-export the same page', t => {
  const run = workspace(t, {
    'theme.css':':root{--ink:black}',
    'app/shop/layout.tsx':"export default function Layout(){return <nav style={{color:'var(--ink)'}}/>}",
    'Shared.tsx':'export default function Shared(){return <main/>}',
    'app/shop/page.tsx':"export {default} from '../../Shared'",
    'app/help/page.tsx':"export {default} from '../../Shared'",
  })
  const result = JSON.parse(run('--forward','--ink'))
  assert.deepEqual(result.consumers.filter(id => id.startsWith('route:')),['route:/shop'])
  assert.equal(result.edges[0].source.line,1)
  assert.ok(result.edges[0].source.column > 40)
})

test('CLI reports cycles and missing evidence alongside a thousand repeated consumers', t => {
  const run = workspace(t, {
    'theme.css':':root{--accent:var(--primary);--primary:var(--accent)}',
    'pages/account.tsx':`
      const ÜberweisungBestätigen = () => <b style={{color:'var(--accent)',background:'var(--absent)'}}/>
      export default function Account(){return <><Unknown/>${'<ÜberweisungBestätigen/>'.repeat(1000)}</>}`,
  })
  const forward = JSON.parse(run('--forward','--primary'))
  assert.equal(forward.cycles.length,1)
  assert.equal(forward.paths.length,1)
  assert.ok(forward.consumers.includes('route:/account'))
  assert.equal(forward.edges.find(e => e.type === 'renders').additionalSources.length,999)
  const reverse = JSON.parse(run('--reverse','route:/account'))
  assert.ok(reverse.incomplete.some(i => i.node === '--absent' && i.reason === 'missing token definition'))
  assert.ok(reverse.incomplete.some(i => i.reason === 'unresolved component'))
  assert.equal(reverse.cycles.length,1)
})

test('review equivalent colors and compare near roles without merging or writing', t => {
  const css = `.a {color:#fff}
.b {color:rgb(255, 255, 255)}
.c {color:hsl(0 0% 100%)}
.d {background-color:#fefefe}
.e {background:#fff}
.f {color:rgba(255,255,255,.5)}
.error {color:#fff}
.success {color:#fff}`
  const run = workspace(t, {'theme.css':css})
  const raw = run('--suggest','--json')
  assert.equal(raw,run('--suggest','--json'))
  const {styles, comparisons} = JSON.parse(raw)
  assert.equal(styles.length,6)
  const [text] = styles
  assert.equal(text.role,'text')
  assert.equal(text.frequency,3)
  assert.deepEqual(text.examples.map(e => e.value),['#fff','rgb(255, 255, 255)','hsl(0 0% 100%)'])
  for (const e of text.examples) {
    assert.equal(e.file,'theme.css')
    assert.equal(css.slice(e.byteStart,e.byteEnd),'color:'+e.value)
  }
  assert.ok(comparisons.some(c => c.left === 0 && styles[c.right].role === 'surface' &&
    c.deltaEOK > .002 && c.deltaEOK < .004))
  assert.ok(comparisons.some(c => c.left === 0 && c.deltaEOK === 0))
  assert.match(run('--suggest'),/ΔEOK/)
  assert.deepEqual(readdirSync(run.root),['theme.css'])
  assert.equal(readFileSync(join(run.root,'theme.css'),'utf8'),css)
})

test('rank repeated styles by uses then distinct contexts across CSS and JSX', t => {
  const run = workspace(t, {
    'theme.css':`.a {margin:8px; padding:8px; border-radius:4px; font-size:16px; font-weight:600; box-shadow:0 1px 2px #000}
.a {margin:8px; padding:8px}
.b {padding:8px; font-size:16px; font-weight:400}`,
    'Card.tsx':`const Card = () => <div style={{borderRadius:4,fontWeight:600,fontSize:16,boxShadow:'0 1px 2px #000'}}/>`,
  })
  const {styles} = JSON.parse(run('--suggest','--json'))
  assert.deepEqual(styles.map(s => [s.kind,s.frequency,s.contexts]),[
    ['spacing',3,2],['radius',2,2],['typography',2,2],['shadow',2,2],['spacing',2,1],['typography',1,1],
  ])
  assert.equal(styles[0].role,'padding')
  assert.equal(styles[1].examples[1].file,'Card.tsx')
  assert.equal(styles[1].examples[1].line,1)
  assert.deepEqual(styles[2].value,{'font-size':'16px','font-weight':'600'})
})

test('review duplicate structures with prop and consumer evidence', t => {
  const run = workspace(t, {
    'Action.vue':'<template><button><span>Apply</span></button></template>',
    'Actions.tsx':`
const Save = ({label, busy}) => <button><span>{label}</span></button>
const Store = ({label, busy}) => <button><span>{label}</span></button>
const Link = ({label, busy}) => <a><span>{label}</span></a>
const Toggle = ({checked}) => <button><span>{checked}</span></button>
const Page = () => <><Save label="A"/><Store label="B"/><Save label="C"/><Toggle checked/><Link label="D"/></>`})
  const {duplicates} = JSON.parse(run('--suggest','--json'))
  assert.equal(duplicates.length,1)
  const [pair] = duplicates
  assert.deepEqual(pair.components.map(c => c.name),['Save','Store'])
  assert.deepEqual(pair.components.map(c => c.definition.line),[2,3])
  assert.deepEqual(pair.sharedProps,['busy','label'])
  assert.equal(pair.structure,1)
  assert.equal(pair.usage,1)
  assert.equal(pair.frequency,3)
  assert.equal(pair.components[0].example.component,'Page')
  assert.match(run('--suggest'),/Save.*Store/)
})

test('keep inline semantic contexts separate and bound examples on large Unicode projects', t => {
  const run = workspace(t, {
    '通知.tsx':`const Alert = () => <>
    <span className="error" style={{color:'#f00'}}/>
    <span className="success" style={{color:'rgb(100% 0% 0%)'}}/>
    <span style={{color:theme.accent}}/></>`,
    '操作.css':Array.from({length:1000},(_,i) => `.注文履歴__internationalShippingAddress-${i} {gap:12px}`).join('\n'),
  })
  const {styles} = JSON.parse(run('--suggest','--json'))
  assert.deepEqual(styles.map(s => s.frequency),[1000,1,1])
  assert.equal(styles[0].contexts,1000)
  assert.equal(styles[0].examples.length,3)
  assert.equal(styles[0].suggestion,'extract')
  assert.equal(styles[1].suggestion,'inspect')
  assert.deepEqual(styles[1].value,styles[2].value)
  assert.notEqual(styles[1].role,styles[2].role)
  const empty = workspace(t,{})
  assert.deepEqual(JSON.parse(empty('--suggest','--json')).styles,[])
  assert.match(empty('--suggest'),/No candidates/)
})

test('normalize degree angles and OKLab percentages and skip malformed colors', t => {
  const run = workspace(t, {'one.css':`.a {color:#00f}
.b {color:hsl(240deg 100% 50%)}
.c {color:oklab(50% 25% -25%)}
.d {color:oklab(.5 .1 -.1)}
.e {color:rgb(0,0)}
.f {color:hsl(50% 0 0)}`})
  const {styles} = JSON.parse(run('--suggest','--json'))
  assert.deepEqual(styles.map(s => s.frequency),[2,2])
  assert.deepEqual(styles[1].value,[.5,.1,-.1,1])
})

test('scoped Vue class traces a namespaced Sass variable only in its owner', t => {
  const scss = '// 🎨\n$ink: #123;'
  const source = `<template><p class="badge" :class="mode"/></template>
    <style scoped lang="scss">
      @use './theme' as t;
      .badge { color: t.$ink; }
    </style>`
  const run = workspace(t, {'Badge.vue':source, '_theme.scss':scss,
    'Other.vue':'<template><p class="badge"/></template>'})
  const {components:[badge,other], incomplete} = JSON.parse(run('--json'))
  assert.deepEqual(incomplete, [])
  assert.equal(badge.name,'Badge')
  assert.deepEqual(badge.unknown,['dynamic class'])
  assert.deepEqual(other.inferred.tokens,[])
  const [ink] = badge.inferred.tokens
  assert.equal(ink.name,'$ink')
  const [definition] = ink.definitions
  assert.equal(definition.file,'_theme.scss')
  assert.equal(Buffer.from(scss).subarray(definition.byteStart,definition.byteEnd).toString(),'$ink')
  const [use] = ink.references
  assert.equal(use.file,'Badge.vue')
  assert.equal(source.slice(use.start,use.end),'t.$ink')
  assert.equal(use.scoped,true)
  assert.equal(source.slice(use.selector.start,use.selector.end),'.badge')
  assert.match(run('--name','Badge'),/token \$ink _theme.scss@/)
})

test('unfinished Vue and SCSS retain complete declarations and flag uncertain references', t => {
  const run = workspace(t, {
    'Card.vue':`<template><article class="card">
      <style lang='scss' scoped>
        @import "palette";
        .card { color: $ink; background: $missing; border: #{$computed}; padding:`,
    '_palette.scss':'$ink: red; $missing:',
    'Panel.vue':`<template><b class="panel"/></template>
      <style scoped>.panel { color: var(--fg) }</style>`,
    'global.css':':root { --fg: red }',
    'Block.vue':`<template><i class="block"/></template>
      <style scoped lang="scss">@use 'palette' as *; .block { color: $ink }</style>`,
  })
  const {components:[block,card,panel], incomplete} = JSON.parse(run('--json'))
  assert.deepEqual(incomplete,['Card.vue','_palette.scss'])
  for (const entry of [block,card]) {
    assert.deepEqual(entry.inferred.tokens.map(t => t.name),['$ink'])
    assert.equal(entry.inferred.tokens[0].definitions[0].file,'_palette.scss')
  }
  assert.ok(card.unknown.includes('definition of $missing'))
  assert.ok(card.unknown.includes('dynamic style'))
  assert.deepEqual(panel.inferred.tokens.map(t => t.name),['--fg'])
  assert.equal(panel.inferred.tokens[0].definitions[0].file,'global.css')
})

test('ambiguous imports, shadowed variables and later declarations cannot supply definitions', t => {
  const run = workspace(t, {
    'Label.vue':`<template><p class="label" :class="kind"/></template>
      <style scoped lang="scss">
        @use 'ambiguous';
        @use 'theme' as *;
        .label { $tone: blue; color: $tone; background: ambiguous.$bg; padding: $later; }
        .kind { color: $hidden; }
        $later: 1px;
      </style>`,
    'theme.scss':'$tone: red; $hidden: black;',
    '_ambiguous.scss':'$bg: white;',
    'ambiguous.scss':'$bg: red;',
  })
  const {components:[label]} = JSON.parse(run('--json'))
  assert.deepEqual(label.inferred.tokens,[])
  assert.ok(label.unknown.includes('definition of $tone'))
  assert.ok(label.unknown.includes('definition of $later'))
  assert.ok(label.unknown.includes('definition of $bg'))
})

test('Vue CSS references retain scoped ranges and standalone SCSS exposes local definitions', t => {
  const source = `<script setup src="./setup.ts"/>
    <template><div class="tile" style="border-color: var(--line)"/></template>
    <style scoped>.tile { color: var(--ink) }</style>`
  const run = workspace(t, {'Tile.vue':source,
    'theme.css':':root { --ink: blue; --line: gray; }',
    'tile.scss':'$gap: 4px; .tile { padding: $gap; }'})
  const {components:[tile],incomplete} = JSON.parse(run('--json'))
  assert.deepEqual(incomplete,[])
  assert.deepEqual(tile.confirmed.tokens.map(t => t.name),['--line'])
  const [gap,ink] = tile.inferred.tokens
  assert.equal(gap.name,'$gap')
  assert.equal(gap.definitions[0].file,'tile.scss')
  assert.equal(gap.references[0].scoped,false)
  const [use] = ink.references
  assert.equal(use.scoped,true)
  assert.equal(source.slice(use.start,use.end),'var(--ink)')
})

test('scoped attributes with values stay local and Sass private members stay hidden', t => {
  const run = workspace(t, {
    'A.vue':`<template><p class="tag"/></template>
      <style scoped="" lang="scss">
        @use './lib' as *;
        .tag { color: $ink; padding: $_private; --raw: $literal; }
      </style>`,
    'B.vue':'<template><i class="tag"/></template>',
    '_lib.scss':'$ink: red; $_private: 1px; $literal: blue;',
  })
  const {components:[a,b]} = JSON.parse(run('--json'))
  assert.deepEqual(b.inferred.tokens,[])
  assert.deepEqual(a.inferred.tokens.map(t => t.name),['$ink'])
  assert.ok(a.unknown.includes('definition of $_private'))
})

test('mixed workspaces retain scoped Vue evidence alongside JSX routes', t => {
  const run = workspace(t, {
    'theme.css': ':root{--ink:black} .label{color:var(--ink)}',
    'pages/index.tsx': 'export default function Home(){return <span className="label"/>}',
    'Badge.vue': '<template><b class="badge"/></template><style scoped>.badge{color:var(--ink)}</style>',
  })
  const result = JSON.parse(run('--forward','--ink'))
  assert.deepEqual(result.incomplete,[])
  assert.ok(result.consumers.includes('route:/'))
  const badge = result.edges.find(edge => edge.to.startsWith('Badge@'))
  assert.equal(badge.source.file,'Badge.vue')
  assert.equal(badge.source.selectorReference.scoped,true)
  assert.equal(badge.evidence,'inferred')
})

test('same-named Sass declarations keep independent consumers in a mixed graph', async t => {
  const {trace} = await import('../src/trace.mjs')
  const badge = theme => `<template><b class="badge"/></template>
    <style scoped lang="scss">@use './${theme}' as t; .badge {color:t.$ink;}</style>`
  const run = workspace(t, {
    '_light.scss':'$ink:black;', '_dark.scss':'$ink:white;',
    'Light.vue':badge('light'), 'Dark.vue':badge('dark'),
  })
  const graph = JSON.parse(run('--graph'))
  const light = graph.nodes.find(id => id.startsWith('Light@'))
  const reverse = trace(graph,light,'reverse')
  assert.deepEqual(reverse.incomplete,[])
  assert.deepEqual(reverse.consumers,['$ink@_light.scss:0'])
  assert.deepEqual(trace(graph,reverse.consumers[0],'forward').consumers,[light])
})

test('Next.js layout traces retain dynamic patterns and flag only unresolved routes', t => {
  const run = workspace(t, {
    'theme.css': ':root { --nav: navy }',
    'src/app/(store)/layout.tsx': "export default function Store(){return <nav style={{color:'var(--nav)'}}/>}",
    'src/app/(store)/shop/layout.tsx': 'export default function Shop(){return <main/>}',
    'src/app/(store)/shop/cart/page.tsx': 'export default function Cart(){return <article/>}',
    'src/app/(store)/shop/[...item]/page.tsx': 'export default function Item(){return <article/>}',
    'src/app/help/page.tsx': 'export default function Help(){return <article/>}',
  })
  const impact = JSON.parse(run('--forward','--nav'))
  assert.deepEqual(impact.consumers.filter(id => id.startsWith('route:')).sort(),
    ['route:/shop/[...item]', 'route:/shop/cart'])
  assert.deepEqual(impact.paths.map(path => path.map(i => impact.edges[i].type)),
    Array(2).fill(['uses','layout','layout','route']))
  assert.deepEqual(impact.incomplete.map(i => [i.node,i.reason,i.source.file]),
    [['route:/shop/[...item]','unresolved dynamic route','src/app/(store)/shop/[...item]/page.tsx']])
  assert.deepEqual(JSON.parse(run('--reverse','route:/shop/cart')).incomplete, [])
})

test('SvelteKit scopes layout styles and traces the same evidence through nested routes', t => {
  const layout = `<!-- 店 🎨 --><header class="bar"><slot/></header>
    <style>.bar { color: var(--nav) }</style>`
  const run = workspace(t, {
    'theme.css': ':root { --nav: navy; --help: teal }',
    'src/routes/(store)/+layout.svelte': layout,
    'src/routes/(store)/shop/+layout.svelte': '<slot/>',
    'src/routes/(store)/shop/cart/+page.svelte': '<p class="bar">Cart</p>',
    'src/routes/(store)/shop/[item]/+page.svelte': '<h1>Item</h1>',
    'src/routes/help/+page.svelte': '<p class="bar">Help</p><style>.bar { color: var(--help) }</style>',
    'Other.tsx': 'export function Other(){return <i className="bar"/>}',
  })
  const impact = JSON.parse(run('--forward','--nav'))
  assert.deepEqual(impact.consumers.filter(id => id.startsWith('route:')).sort(),
    ['route:/shop/[item]', 'route:/shop/cart'])
  assert.deepEqual(impact.paths.map(path => path.map(i => impact.edges[i].type)),
    Array(2).fill(['uses','layout','layout','route']))
  assert.ok(impact.edges.every(e => e.evidence === 'inferred'))
  const {source} = impact.edges.find(e => e.type === 'uses')
  assert.equal(layout.slice(source.start,source.end), '"bar"')
  const ref = source.selectorReference
  assert.equal(ref.scoped,true)
  assert.equal(layout.slice(ref.start,ref.end),'var(--nav)')
  assert.deepEqual(impact.incomplete.map(i => [i.node,i.reason]), [['route:/shop/[item]','unresolved dynamic route']])
  assert.deepEqual(JSON.parse(run('--forward','--help')).consumers.filter(id => id.startsWith('route:')),['route:/help'])
  assert.equal(impact.consumers.length,6)
  const reverse = JSON.parse(run('--reverse','route:/shop/cart'))
  assert.ok(reverse.consumers.includes('--nav'))
  assert.ok(!reverse.consumers.includes('--help'))
  assert.deepEqual(reverse.incomplete,[])
})

test('Svelte layout imports carry confirmed consumers and scoped component evidence', t => {
  const run = workspace(t, {
    'theme.css': ':root { --ink: navy; --paper: white }',
    'src/lib/Menu.svelte': `<nav class="menu" style="background:var(--paper)"/>
      <span class={choice}/><style>.menu { color:var(--ink) }</style>`,
    'src/routes/+layout.svelte': `<script lang="ts">import Nav from '$lib/Menu.svelte'</script>
      <Nav/>{@render children()}`,
    'src/routes/+page.svelte': 'Welcome',
  })
  const [menu] = JSON.parse(run('--json','--usage','+layout.svelte')).components
  assert.equal(menu.name,'Menu')
  assert.equal(menu.confirmed.consumers[0].name,'Nav')
  assert.equal(menu.confirmed.tokens[0].name,'--paper')
  assert.equal(menu.inferred.tokens[0].name,'--ink')
  assert.ok(menu.unknown.includes('dynamic class'))
  const result = JSON.parse(run('--forward','--ink'))
  assert.deepEqual(result.edges.map(e => [e.type,e.evidence]), [
    ['uses','inferred'],['renders','confirmed'],['layout','inferred'],['route','inferred'],
  ])
  assert.ok(result.consumers.includes('route:/'))
  assert.deepEqual(result.incomplete.map(i => i.reason),['dynamic class'])
  for (let i=0; i<2; i++) assert.deepEqual(JSON.parse(run('--forward','--ink','--incremental')),result)
})

test('Next.js recognizes anonymous and pass-through layouts and nested Pages Router indexes', t => {
  const run = workspace(t, {
    'theme.css': ':root { --ink: blue }',
    'app/layout.jsx': "export default ({children}) => <main style={{color:'var(--ink)'}}>{children}</main>",
    'app/shop/layout.jsx': 'export default function Layout({children}) {return children}',
    'app/shop/page.jsx': 'export default function(){return <article/>}',
    'pages/_app.jsx': "export default function App(){return <main style={{color:'var(--ink)'}}/>}",
    'pages/news/index.jsx': 'export default function News(){return <article/>}',
    'pages/api/status.js': 'export default function handler(){}',
  })
  const impact = JSON.parse(run('--forward','--ink'))
  assert.deepEqual(impact.consumers.filter(id => id.startsWith('route:')).sort(),['route:/news','route:/shop'])
  assert.deepEqual(impact.incomplete,[])
  assert.equal(impact.edges.filter(e => e.type === 'layout').length,3)
})

test('Svelte global selectors cross files while runtime directives stay unknown', t => {
  const run = workspace(t, {
    'theme.css': ':root { --ink: blue; --local: red }',
    'src/routes/+layout.svelte': `<slot/><style>
      :global(.notice) {color:var(--ink)}
      .notice {background:var(--local)}
    </style>`,
    'src/routes/+page.svelte': '<p class="notice" class:active={open}>Notice</p>',
  })
  const [page] = JSON.parse(run('--json','--name','+page')).components
  assert.deepEqual(page.inferred.tokens.map(t => t.name),['--ink'])
  assert.equal(page.inferred.tokens[0].references[0].scoped,false)
  assert.ok(page.unknown.includes('dynamic class'))
})

test('Next.js layout CSS Modules match the imported file only', t => {
  const run = workspace(t, {
    'theme.css': ':root { --ink: blue; --other: red }',
    'app/shop/nav.module.css': '.bar {color:var(--ink)}',
    'app/help/nav.module.css': '.bar {color:var(--other)}',
    'app/shop/layout.jsx': `import styles from './nav.module.css'
      export default function Nav(){return <nav className={styles.bar}/>}`,
    'app/shop/page.jsx': 'export default function Shop(){return <article/>}',
    'app/help/page.jsx': 'export default function Help(){return <p className="bar"/>}',
  })
  const impact = JSON.parse(run('--forward','--ink'))
  assert.deepEqual(impact.consumers.filter(id => id.startsWith('route:')),['route:/shop'])
  assert.deepEqual(impact.incomplete,[])
  assert.equal(impact.edges[0].source.selectorReference.file,'app/shop/nav.module.css')
  assert.deepEqual(JSON.parse(run('--forward','--other')).consumers,[])
})

test('Next.js global descendants do not become local CSS Module exports', t => {
  const run = workspace(t, {
    'theme.css': ':root { --nav: blue; --label: red }',
    'app/site.module.css': '.nav :global(.label) {color:var(--nav)} .label {color:var(--label)}',
    'app/shop/layout.jsx': `import styles from '../site.module.css'
      export default function Shop(){return <nav className={styles.nav}/>}`,
    'app/shop/cart/page.jsx': 'export default function Cart(){return <article/>}',
    'app/help/page.jsx': `import styles from '../site.module.css'
      export default function Help(){return <p className={styles.label}/>}`,
  })
  const routes = name => JSON.parse(run('--forward',name)).consumers.filter(id => id.startsWith('route:'))
  assert.deepEqual(routes('--nav'),['route:/shop/cart'])
  assert.deepEqual(routes('--label'),['route:/help'])
})

test('stories explain why a component is present, uncertain or missing', t => {
  const run = workspace(t,{
    'Button.tsx':'export const Button = () => <button/>',
    'Orphan.tsx':'export const Orphan = () => <i/>',
    'index.ts':"export * from './Button'\nexport {Button as Action} from './Button'",
    'Button.stories.tsx':"import {Action} from './index'\nexport default {component:Action}",
  })
  const [button,orphan] = JSON.parse(run('--json')).components
  assert.deepEqual(button.confirmed.stories.map(use => [use.file,use.line,use.column]),[['Button.stories.tsx',2,27]])
  assert.equal(orphan.coverage.stories,'missing')

  run.write('Icons.stories.tsx',`import {Star} from '@acme/icons'
export default {title:'Icons'}
export const All = {render:() => <><Star/><Gone/></>}`)
  run.write('Late.stories.tsx','export default {component:Later}')
  const report = JSON.parse(run('--json'))
  assert.deepEqual(report.reasons,{
    'Icons.stories.tsx':'Star comes from @acme/icons, which is not indexed (line 3, column 37)',
    'Late.stories.tsx':'Later is not a known component (line 1, column 27)',
  })
  assert.deepEqual(report.incomplete,Object.keys(report.reasons))
  assert.deepEqual(report.components.map(c => c.coverage.stories),['present','unknown'])
  const search = run('--name','Star')
  assert.match(search,/^No matching components found, but the search is incomplete\n/)
  assert.match(search,/Incomplete analysis Late.stories.tsx: Later is not a known component/)
})

test('dynamic classes on Svelte components are unknown props', t => {
  const run = workspace(t,{
    'Card.svelte':'<p>Card</p>',
    'Page.svelte':"<script>import Card from './Card.svelte'</script>\n<Card class=\"{tone}\"/><Card class=\"wide\"/>",
  })
  const [card] = JSON.parse(run('--json','--name','Card')).components
  assert.equal(card.confirmed.consumers.length,2)
  assert.deepEqual(card.observed.props,{class:['wide']})
  assert.deepEqual(card.unknown.filter(reason => reason.startsWith('dynamic prop')),['dynamic prop at Page.svelte:2:13'])
})

test('component search needs no Node.js', t => {
  const run = workspace(t,{
    'Card.vue':`<template><b class="card">x</b></template>
<style scoped lang="scss">@use 'palette'; .card { color: palette.$ink; border: #{$side} }</style>`,
    'palette.scss':'$ink: red;',
  })
  run()
  const report = JSON.parse(execFileSync(resolve('target/debug/alloy-studio'),['analyze',run.root,'--json'],{env:{PATH:''},encoding:'utf8'}))
  const [{inferred:{tokens:[ink]},unknown}] = report.components
  const [{selector,start,end,...reference}] = ink.references
  assert.deepEqual(reference,{file:'Card.vue',scoped:true})
  const source = readFileSync(join(run.root,'Card.vue'),'utf8')
  assert.deepEqual([source.slice(selector.start,selector.end),source.slice(start,end)],['.card','palette.$ink'])
  assert.ok(unknown.includes('dynamic style'))
})

test('a primitive reaches cart and pay through a layout in both themes without Node.js', t => {
  const page = "export default function Page() { return <p>x</p> }"
  const run = workspace(t,{
    'theme.css':`:root { --blue: #00f; --ink: var(--blue) }
.dark { --ink: var(--blue) }
.shop { color: var(--ink) }`,
    'app/(shop)/layout.tsx':'export default function Shop({children}) { return <main className="shop">{children}</main> }',
    'app/(shop)/cart/page.tsx':page, 'app/(shop)/pay/page.tsx':page, 'app/help/page.tsx':page,
  })
  run()
  const trace = (...args) => JSON.parse(execFileSync(resolve('target/debug/alloy-studio'),['analyze',run.root,...args],{env:{PATH:''},encoding:'utf8'}))
  const forward = trace('--forward','--blue')
  assert.deepEqual(forward.consumers.filter(id => id.startsWith('route:')).sort(),['route:/cart','route:/pay'])
  const from = path => forward.edges[path[0]].to
  assert.deepEqual([...new Set(forward.paths.map(from))],['--ink','context:.dark:--ink@theme.css:51'])
  assert.equal(new Set(forward.paths.map(String)).size,4)

  const reverse = trace('--reverse','route:/pay')
  assert.ok(reverse.consumers.includes('--blue'))
  assert.ok(!reverse.consumers.some(id => id.includes('cart')))
  const uses = reverse.edges.find(edge => edge.type === 'uses')
  assert.equal(uses.evidence,'inferred')
  assert.equal(uses.source.file,'app/(shop)/layout.tsx')
  assert.equal(uses.source.selectorReference.file,'theme.css')
})
