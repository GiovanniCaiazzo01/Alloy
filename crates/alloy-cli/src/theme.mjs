import { uncached } from './incremental.mjs'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function* aliases(value) {
  if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
    yield value.slice(1,-1)
  } else if (value && typeof value === 'object') {
    if (Object.hasOwn(value,'$ref')) {
      const match = typeof value.$ref === 'string' && value.$ref.match(/^#\/(.+?)\/\$value(?:\/|$)/)
      yield match ? match[1].split('/').map(s => s.replaceAll('~1','/').replaceAll('~0','~')).join('.') : null
    } else {
      for (const child of Object.values(value)) yield* aliases(child)
    }
  }
}

export function themeIndex(root, executable, packages, {tokens:file,context=[],bind=[]}, memo = uncached) {
  const values = new Map(), bindings = new Map()
  if (file === undefined && !context.length && !bind.length) return {values,bindings}
  if (!packages.some(pkg => pkg.jsonFiles.includes(file))) throw new Error('Expected a discovered --tokens JSON file')
  const input = readFileSync(join(root,file))
  const format = JSON.parse(input).version === '2025.10' ? 'manifest' : 'group'
  const rows = memo(file,input,() => execFileSync(executable,['__tokens',format,...context],{input,encoding:'utf8',maxBuffer:64*1024*1024}))
  for (const row of rows.split('\n')) {
    if (!row) continue
    const [start,end,path] = row.split('\t')
    const source = {file,byteStart:Number(start),byteEnd:Number(end)}
    const value = JSON.parse(input.subarray(source.byteStart,source.byteEnd))
    values.set(path,{source,refs:[...aliases(value)]})
  }
  for (const entry of bind) {
    const match = entry.match(/^(.+)=(--[\w-]+)$/)
    if (!match || bindings.has(match[2])) throw new Error('Expected a unique path=--property binding')
    bindings.set(match[2], match[1])
  }
  return {values,bindings,context:context.sort().join(',') || 'default',file}
}
