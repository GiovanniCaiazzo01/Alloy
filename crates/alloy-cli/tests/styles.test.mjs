import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'

function scan(files) {
  const root = mkdtempSync('target/styles-')
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    return JSON.parse(execFileSync('cargo', ['run', '--quiet', '--frozen', '-p', 'alloy-cli', '--', 'styles', root], { encoding: 'utf8' }))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('distinguishes a finite class map, literal and unbounded interpolation', () => {
  const source = `// 🎨
    const tones = { warm: 'red bold', cool: 'blue' } as const
    export function Badge({tone}: Props) {
      return <div className="badge"><i className={tones[tone]}/>
        <b className={\`bg-\${tone}-500\`}/></div>
    }`
  const {styles} = scan({'Badge.tsx': source})
  assert.deepEqual(styles.map(s => [s.component, s.variants, s.unknown]), [
    ['Badge', ['badge'], false], ['Badge', ['red', 'bold', 'blue'], false], ['Badge', [], true],
  ])
  assert.deepEqual(styles.map(s => source.slice(s.start, s.end)), ['"badge"', 'tones[tone]', '`bg-${tone}-500`'])
  assert.equal(styles[1].file, 'Badge.tsx')
})

test('follows renamed barrel exports and maps inline styles without executing modules', () => {
  const button = "export default function Button(){return <button className='base'/>}"
  const {styles, composition} = scan({
    'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}',
    'src/ui/index.ts': "export {default as Primary} from './Button'; export * from './theme'",
    'src/ui/Button.jsx': button,
    'src/ui/theme.ts': "export const spacing = {padding: 8, color: 'red'}",
    'src/App.js': `import {Primary as Action, spacing} from '@/ui'
      throw Error("must never run")
      export const App = () => <Action style={{...spacing, opacity: props.alpha}}/>`,
    'dist/App.js': 'broken!',
  })
  assert.equal(styles.length, 2)
  const inline = styles.find(s => s.attribute === 'style')
  assert.deepEqual(inline.properties, {padding: 8, color: 'red'})
  assert.equal(inline.unknown, true)
  assert.equal(composition.length, 1)
  const [edge] = composition
  assert.equal(edge.component, 'App')
  assert.equal(edge.name, 'Action')
  assert.equal(edge.target.file, 'src/ui/Button.jsx')
  assert.equal(button.slice(edge.target.start, edge.target.end), 'Button')
})

test('records literal origins and CVA choices through nested wrappers', () => {
  const recipe = `import {cva as define} from 'class-variance-authority'
    export const button = define('btn', {
      variants: {size: {sm:'p-1', lg:'p-4'}, active: {true:'ring', false:null}},
      compoundVariants: [{size:'lg', active:true, className:'shadow'}],
      defaultVariants: {size:'sm'}
    })`
  const {styles: [style]} = scan({
    'recipe.ts': recipe,
    'View.tsx': `import {button} from './recipe'
      import cx from 'clsx'
      import {twMerge} from 'tailwind-merge'
      const View = ({size, active, extra}) =>
        <div className={twMerge(cx(button({size,active}), active && 'on', {'is-off': !active}, extra))}/>`,
  })
  assert.deepEqual(style.variants, ['btn','p-1','p-4','ring','shadow','on','is-off'])
  assert.equal(style.unknown, true)
  assert.deepEqual(style.origins.filter(o => o.file === 'recipe.ts').map(o =>
    [recipe.slice(o.start, o.end), o.variant]), [
    ["'btn'", undefined], ["'p-1'", {size:'sm'}], ["'p-4'", {size:'lg'}],
    ["'ring'", {active:'true'}], ["'shadow'", {size:'lg',active:true}],
  ])
})

test('follows a forwarding cn wrapper but never treats arbitrary calls or shadowed bindings as classes', () => {
  const {styles} = scan({
    'utils.ts': `import {clsx} from 'clsx'
      import {twMerge} from 'tailwind-merge'
      export function cn(...inputs: unknown[]) { return twMerge(clsx(inputs)) }`,
    'Page.jsx': `import {cn} from './utils'
      import clsx from 'clsx'
      const palette = {warm: 'red', cool: 'blue'}
      const loop = loop
      function Page({clsx, color}) {
        return <><div className={cn(palette.cool, color ? '亮' : '暗', false && 'hidden')}/>
          <i className={clsx("no")}/><i className={format("also-no")}/>
          <i className={loop}/><i className={palette.missing}/>
          <i className={'text-' + color}/></>
      }`,
  })
  assert.deepEqual(styles[0].variants, ['blue','亮','暗'])
  assert.equal(styles[0].unknown, false)
  assert.equal(styles.length, 6)
  for (const style of styles.slice(1)) {
    assert.equal(style.unknown, true)
    assert.deepEqual(style.variants, [])
  }
})

test('limits CVA choices to known selections and defaults and retains unknown overrides', () => {
  const {styles} = scan({'Tag.jsx': `
    import {cva} from 'class-variance-authority'
    const tag = cva('tag', {
      variants: {tone: {info:'blue', warn:'gold'}},
      defaultVariants: {tone:'info'},
      compoundVariants: [{tone:'warn', class:'bold'}]
    })
    const Tag = ({extra}) => <>
      <a className={tag()}/>
      <a className={tag({tone:'warn'})}/>
      <a className={tag({tone:'warn',className:extra})}/>
    </>`})
  assert.deepEqual(styles.map(s => [s.variants, s.unknown]), [
    [['tag','blue'],false], [['tag','gold','bold'],false], [['tag','gold','bold'],true],
  ])
})

test('handles empty input and a large finite map through cyclic barrels', () => {
  assert.deepEqual(scan({}), {styles: [], composition: []})
  const entries = Array.from({length: 1000}, (_, i) => `level${i}: 'bg-scale-${i}'`)
  const {styles} = scan({
    'a.ts': "export * from './b'",
    'b.ts': `export * from './a'; export const palette = {${entries.join(',')}}`,
    'App.jsx': `import * as theme from './a'
      const App = props => <div className={theme.palette[props.level]}/>`,
  })
  assert.equal(styles.length, 1)
  assert.equal(styles[0].variants.length, 1000)
  assert.equal(styles[0].variants.at(-1), 'bg-scale-999')
  assert.equal(styles[0].unknown, false)
})

test('Vue template bindings retain offsets and separate literals from runtime values', () => {
  const source = `<script setup>const html = '<i class="fake">'</script>
    <template>🎨<!-- <i class="hidden"> -->
      <p class="badge big" :class="active ? 'on' : 'off'"
         v-bind:style="{ color: 'red', opacity: level }"/>
      <b v-bind:class="'fixed'" :style="theme"/>
    </template>`
  const {styles} = scan({'ui/Badge.vue':source})
  assert.deepEqual(styles.map(s => [s.component, s.attribute, source.slice(s.start,s.end),
    s.variants ?? s.properties, s.unknown]), [
    ['Badge','class','"badge big"',['badge','big'],false],
    ['Badge','class',"active ? 'on' : 'off'",[],true],
    ['Badge','style',"{ color: 'red', opacity: level }",{color:'red'},true],
    ['Badge','class',"'fixed'",['fixed'],false],
    ['Badge','style','theme',{},true],
  ])
})
