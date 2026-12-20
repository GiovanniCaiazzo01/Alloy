import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const digest = value => createHash('sha256').update(value).digest('hex')
export const uncached = (_file, _input, compute) => compute()

// Replay diagnostics along with parsed facts on a hit.
export function parseSheetSource(memo,file,source,skipped,parse) {
  const {result,incomplete} = memo(file,source,() => {
    const issues = new Set()
    const result = parse(issues)
    return {result,incomplete:issues.has(file)}
  })
  if (incomplete) skipped?.add(file)
  return result
}

// Only store file-local facts. Resolution depends on the entire current
// inventory, including files that did not exist on the previous scan.
export function localIndex(root, executable, packages, options) {
  let directory = root
  for (const part of ['.cache','alloy']) {
    directory = join(directory,part)
    try { mkdirSync(directory,{mode:0o700}) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
    if (!lstatSync(directory).isDirectory()) throw new Error('Expected a local cache directory')
  }
  const parser = createRequire(import.meta.url)('oxc-parser/package.json').version
  const engine = [process.version,parser,digest(readFileSync(executable))]
  for (const name of readdirSync(import.meta.dirname).sort()) {
    if (name.endsWith('.mjs')) engine.push(digest(readFileSync(join(import.meta.dirname,name))))
  }
  const config = packages.map(({root,aliases}) => ({root,aliases}))
  const namespace = digest(JSON.stringify([engine,config,options.tokens,options.context,options.bind]))
  const record = file => 'entry-' + digest(file) + '.json'
  // Public discovery omits JSON files. Only a full inventory can retire entries.
  const live = packages.every(pkg => pkg.jsonFiles) &&
    new Set(packages.flatMap(pkg => [...pkg.styleSources,...pkg.jsonFiles]).map(record))
  for (const name of readdirSync(directory)) {
    if (live && /^entry-[a-f0-9]{64}\.json$/.test(name) && !live.has(name)) {
      try { unlinkSync(join(directory,name)) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
  return (file,input,compute) => {
    const path = join(directory,record(file))
    const key = digest(JSON.stringify([namespace,file,digest(input)]))
    try {
      if (lstatSync(path).isFile()) {
        const {checksum,data} = JSON.parse(readFileSync(path,'utf8')) ?? {}
        if (typeof data === 'string' && checksum === digest(key + data)) return JSON.parse(data,(_,item) =>
          Array.isArray(item?.$map) ? new Map(item.$map) : item)
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
    const value = compute()
    // JSON cannot faithfully represent every JavaScript literal.
    let safe = true
    const data = JSON.stringify(value,(_,item) => {
      if (typeof item === 'bigint' || item instanceof RegExp ||
          (typeof item === 'number' && !Number.isFinite(item))) {
        safe = false
        return null
      }
      return item instanceof Map ? {$map:[...item]} : item
    })
    if (safe) {
      const temp = path + '.' + randomUUID()
      try {
        writeFileSync(temp,JSON.stringify({checksum:digest(key + data),data}),{flag:'wx',mode:0o600})
        renameSync(temp,path)
      } finally {
        try { unlinkSync(temp) } catch (error) { if (error.code !== 'ENOENT') throw error }
      }
    }
    return value
  }
}
