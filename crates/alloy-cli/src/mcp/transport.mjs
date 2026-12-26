import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { relative, isAbsolute, sep, join } from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [, executable, verificationScript, ...args] = process.argv
const maxBytes = 65536
const unix = process.platform !== 'win32'

function workspace(path) {
  const stat = lstatSync(path, { bigint: true })
  if (!stat.isDirectory()) throw Error('Expected a workspace directory')
  const root = realpathSync(path)
  return {
    path: root,
    unchanged() {
      try {
        const current = lstatSync(root, { bigint: true })
        return current.dev === stat.dev && current.ino === stat.ino && realpathSync(root) === root
      } catch {
        return false
      }
    },
  }
}

function rpcId(id) {
  return typeof id === 'bigint' ? JSON.rawJSON(id.toString()) : id
}

function error(id, code, message) {
  id = rpcId(id)
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })
}

function envelope(body) {
  let request
  try {
    // Match Rust's signed 64-bit IDs without rounding adjacent request numbers.
    request = JSON.parse(body, (key, value, context) => {
      if ((key === 'id' || key === 'requestId') && typeof value === 'number' &&
          /^-?\d{1,19}$/.test(context.source)) return BigInt(context.source)
      return value
    })
  } catch {
    return { failure: error(null, -32700, 'Parse error') }
  }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string')
    return { failure: error(null, -32600, 'Invalid request') }
  const { id } = request
  if (id !== undefined && typeof id !== 'string' &&
      !(typeof id === 'bigint' && BigInt.asIntN(64, id) === id))
    return { failure: error(null, -32600, 'Invalid id') }
  return { request, body }
}

class Session {
  pending = new Map()

  constructor(root, verification) {
    this.verification = verification
    this.root = root
  }

  async handle({ request, body, failure }) {
    if (failure) return failure
    const { id, method, params } = request
    if (id === undefined) {
      if (method === 'notifications/cancelled') this.pending.get(params?.requestId)?.()
      return
    }
    if (this.pending.has(id)) return error(id, -32600, 'Duplicate request id')
    if (this.pending.size >= 16) return error(id, -32000, 'Server busy')

    // Each group owns its analyzer descendants. Cancellation cannot kill a sibling scan.
    if (!this.root.unchanged()) return error(id, -32603, 'Workspace changed')
    if (this.verification && method === 'tools/call' && params?.name === 'verify_css') {
      const controller = new AbortController()
      this.pending.set(id, () => controller.abort())
      try {
        const result = await this.verification.call(params.arguments, controller.signal)
        if (controller.signal.aborted && !result.structuredContent.applied) return error(id, -32800, 'Request cancelled')
        return JSON.stringify({ jsonrpc:'2.0', id:rpcId(id), result })
      } finally {
        this.pending.delete(id)
      }
    }
    const child = spawn(executable, ['__mcp', this.root.path], {
      detached: unix, stdio: ['pipe', 'pipe', 'ignore'],
    })
    let cancelled = false
    this.pending.set(id, () => {
      if (cancelled || !child.pid || child.exitCode !== null) return
      cancelled = true
      try {
        if (unix) process.kill(-child.pid, 'SIGKILL')
        else execFile(join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'], err => {
            if (err) child.kill()
          })
      } catch (e) {
        if (e.code !== 'ESRCH') throw e
      }
    })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
    child.stdin.on('error', () => {}) // A cancelled worker may close its pipe early.
    child.stdin.end(body)
    const code = await new Promise(resolve => {
      child.on('error', () => resolve(-1))
      child.on('close', resolve)
    })
    this.pending.delete(id)
    if (cancelled) return error(id, -32800, 'Request cancelled')
    if (code !== 0 || !output || !this.root.unchanged()) return error(id, -32603, 'Analysis failed')
    if (this.verification && method === 'tools/list') {
      const reply = JSON.parse(output)
      reply.id = rpcId(id)
      reply.result?.tools.push(this.verification.tool)
      return JSON.stringify(reply)
    }
    return output.trim()
  }
}

async function stdio(session) {
  let line = Buffer.alloc(0)
  function receive(bytes) {
    if (bytes.length > maxBytes) process.stdout.write(error(null, -32600, 'Request too large') + '\n')
    else session.handle(envelope(bytes.toString())).then(reply => {
      if (reply) process.stdout.write(reply + '\n')
    })
  }
  for await (const chunk of process.stdin) {
    let start = 0
    for (let i = 0; i <= chunk.length; i++) {
      if (i !== chunk.length && chunk[i] !== 10) continue
      if (line.length <= maxBytes) line = Buffer.concat([line, chunk.subarray(start, i)])
      if (i < chunk.length) {
        receive(line)
        line = Buffer.alloc(0)
      }
      start = i + 1
    }
  }
  if (line.length) receive(line)
}

function contains(parent, child) {
  const path = relative(parent, child)
  return path !== '' && !isAbsolute(path) && path.split(sep)[0] !== '..'
}

function accessList(config) {
  const roots = new Map()
  try {
    const entries = JSON.parse(config)
    if (!Array.isArray(entries) || !entries.length) throw Error()
    for (const { token, root } of entries) {
      if (typeof token !== 'string' || !/^[a-zA-Z0-9._~-]{32,256}$/.test(token) ||
          roots.has('Bearer ' + token) || typeof root !== 'string' || !root) throw Error()
      const grant = workspace(root)
      for (const other of roots.values()) {
        if (contains(grant.path, other.path) || contains(other.path, grant.path)) throw Error()
      }
      roots.set('Bearer ' + token, grant)
    }
  } catch {
    throw Error('Set ALLOY_MCP_ACCESS to a nonempty array of unique bearer tokens and non-nested workspace directories')
  }
  return roots
}

function http(port, roots) {
  const sessions = new Map()
  const server = createServer(async (req, res) => {
    const end = (status, headers = {}, body = '') => {
      res.writeHead(status, { 'Cache-Control': 'no-store', ...headers })
      res.end(body)
    }
    const host = '127.0.0.1:' + server.address().port
    const { authorization, origin, 'mcp-session-id': key } = req.headers
    if (req.headers.host !== host || (origin !== undefined && origin !== 'http://' + host))
      return end(403)
    if (req.url !== '/mcp') return end(404)
    if (!roots.has(authorization)) return end(401, { 'WWW-Authenticate': 'Bearer' })
    let session = sessions.get(key)
    if (key !== undefined && session?.owner !== authorization) return end(404)
    // Streamable HTTP with direct JSON responses and no server-initiated stream.
    if (req.method === 'DELETE' && session) {
      sessions.delete(key)
      for (const cancel of session.pending.values()) cancel()
      return end(204)
    }
    if (req.method !== 'POST') return end(405, { Allow: 'POST, DELETE' })
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'])) return end(415)
    const version = req.headers['mcp-protocol-version']
    if (version !== undefined && !['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(version))
      return end(400)
    const chunks = []
    let size = 0
    try {
      for await (const chunk of req) {
        size += chunk.length
        if (size > maxBytes) return end(413)
        chunks.push(chunk)
      }
    } catch {
      return end(400)
    }
    const message = envelope(Buffer.concat(chunks).toString())
    const headers = { 'Content-Type': 'application/json' }
    if (!session) {
      if (message.request?.method !== 'initialize' || message.request.id === undefined) return end(400)
      if (sessions.size >= 64) return end(503)
      session = new Session(roots.get(authorization))
      session.owner = authorization
      const id = randomUUID()
      sessions.set(id, session)
      headers['Mcp-Session-Id'] = id
    } else if (sessions.get(key) !== session) return end(404)
    session.lastUsed = Date.now()
    const reply = await session.handle(message)
    if (reply === undefined) return end(202)
    end(200, headers, reply)
  })
  setInterval(() => {
    for (const [id, session] of sessions) {
      if (!session.pending.size && Date.now() - session.lastUsed > 1800000) sessions.delete(id)
    }
  }, 60000).unref()
  server.on('error', ({ code }) => {
    console.error('Loopback is unavailable. Cannot listen on 127.0.0.1:' + port + ' (' + code +
      '). Choose another port, or 0 for a free one. Stdio needs no port.')
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    console.error('http://127.0.0.1:' + server.address().port + '/mcp')
  })
}

const config = process.env.ALLOY_MCP_ACCESS
delete process.env.ALLOY_MCP_ACCESS
const policy = process.env.ALLOY_MCP_VERIFY
delete process.env.ALLOY_MCP_VERIFY
if (args.length === 2 && args[0] === '--http' && /^\d+$/.test(args[1]) && Number(args[1]) <= 65535) {
  http(Number(args[1]), accessList(config))
} else if (args.length <= 1 && !args[0]?.startsWith('-')) {
  const root = workspace(args[0] ?? '.')
  const verification = policy === undefined ? undefined :
    (await import(pathToFileURL(verificationScript))).verification(root, executable, JSON.parse(policy))
  await stdio(new Session(root, verification))
} else {
  throw Error('Expected mcp [DIRECTORY] or mcp --http PORT')
}
