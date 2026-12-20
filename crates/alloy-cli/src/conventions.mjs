import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { kind } from './coverage.mjs'

const targets = new Map([
  ['agents','AGENTS.md'],
  ['claude','CLAUDE.md'],
  ['cursor','.cursor/rules/alloy.mdc'],
  ['copilot','.github/copilot-instructions.md'],
])
const start = '<!-- alloy:conventions:start -->'
const end = '<!-- alloy:conventions:end -->'

function code(value) {
  return '`' + String(value).replace(/[\p{Cc}\p{Cf}`<>]/gu,'?') + '`'
}

function list(items) {
  const values = [...new Set(items)].sort()
  if (!values.length) return 'None detected.'
  return values.slice(0,8).join(', ') + (values.length > 8 ? ` and ${values.length - 8} more` : '')
}

function summary(packages,components,tokens,skipped) {
  const reusable = components.filter(entry => !kind(entry.confirmed.definition.file))
  return [
    start,
    '## Alloy design conventions',
    '',
    '- **Architecture** — ' + list(packages.map(pkg =>
      [code(pkg.root ?? '.'),...pkg.frameworks.map(code)].join(' '))),
    '- **Entry points** — ' + list(packages.flatMap(pkg => pkg.entries.map(code))),
    '- **Components** — Reuse existing controls. ' + list(reusable.map(entry =>
      code(entry.name) + ' in ' + code(entry.confirmed.definition.file))),
    '- **Tokens** — Prefer semantic CSS variables over literals. ' + list(tokens.bindings.map(
      ({name,source}) => code(name) + ' in ' + code(source.file))),
    '- **Accessibility** — Give controls accessible names, support keyboard navigation, keep focus visible and check text contrast in each theme.',
    ...(skipped.size || tokens.incomplete.length ? ['- Static analysis was incomplete. Verify definitions in source.'] : []),
    end,
  ]
}

function merge(before,lines) {
  const newline = before.match(/\r?\n/)?.[0] ?? '\n'
  const block = lines.join(newline)
  if (!before.includes('<!-- alloy:conventions:')) {
    const gap = before && !before.endsWith('\n') ? newline : ''
    return before + gap + (before ? newline : '') + block + newline
  }
  const markers = [...before.matchAll(/^<!-- alloy:conventions:(?:start|end) -->$/gm)]
  if (markers[0]?.[0] !== start || markers[1]?.[0] !== end ||
      before.split('<!-- alloy:conventions:').length !== 3) {
    throw new Error('Expected exactly one intact Alloy conventions block')
  }
  return before.slice(0,markers[0].index) + block + before.slice(markers[1].index + end.length)
}

// One managed block means one hunk. Keep line endings, including a missing final newline.
function diff(file,before,after,exists) {
  const old = before.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const next = after.match(/[^\n]*\n|[^\n]+$/g) ?? []
  let first = 0
  while (first < old.length && old[first] === next[first]) first++
  while (old.length > first && next.length > first && old.at(-1) === next.at(-1)) {
    old.pop()
    next.pop()
  }
  function range(lines) {
    return (lines.length === first ? first : first+1) + ',' + (lines.length-first)
  }
  function render(lines,prefix) {
    return lines.slice(first).map(line => prefix + line +
      (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n')).join('')
  }
  return `--- ${exists ? 'a/'+file : '/dev/null'}\n+++ b/${file}\n@@ -${range(old)} +${range(next)} @@\n` +
    render(old,'-') + render(next,'+')
}

export function conventions(root,options,packages,components,tokens,skipped) {
  const file = targets.get(options.target)
  if (!file) throw new Error('Choose --target agents, claude, cursor or copilot')
  let parent = root
  for (const part of file.split('/').slice(0,-1)) {
    parent = join(parent,part)
    const directory = lstatSync(parent,{throwIfNoEntry:false})
    if (directory && !directory.isDirectory()) throw new Error('Expected a regular directory: '+parent)
  }
  const path = join(root,file)
  const stat = lstatSync(path,{throwIfNoEntry:false})
  if (stat && !stat.isFile()) throw new Error('Expected a regular file: '+file)
  const data = stat ? readFileSync(path) : Buffer.alloc(0)
  if (!isUtf8(data) || data.includes(0)) throw new Error('Expected UTF-8 Markdown: '+file)
  const before = data.toString()
  const header = options.target === 'cursor' && !before ? '---\nalwaysApply: true\n---\n' : ''
  const after = merge(header || before,summary(packages,components,tokens,skipped))
  if (before === after) return
  const hash = createHash('sha256').update(JSON.stringify([file,!!stat,before,after])).digest('hex')
  if (options.apply === undefined) {
    process.stdout.write(diff(file,before,after,!!stat) + 'Apply with --apply ' + hash + '\n')
    return
  }
  if (options.apply !== hash) throw new Error('Preview changed. Review the current diff first.')
  if (!stat) {
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,after,{flag:'wx'})
    return
  }
  const temp = path+'.'+randomUUID()
  writeFileSync(temp,after,{flag:'wx',mode:stat.mode})
  try {
    renameSync(temp,path)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
}
