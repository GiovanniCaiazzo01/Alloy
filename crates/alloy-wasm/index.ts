export type Request =
  | { op: 'contrast', source: string, sizePx: number, weight: number, level: 'A' | 'AA' | 'AAA', locks: string }
  | {
    op: 'palette', source: string, hue: number, chroma: number,
    anchor?: number, light?: number, dark?: number,
    lock?: { step: number, background: string, minimum: number },
  }
  | { op: 'merge', source: string, patch: string }
  | { op: 'import', source: string }
  | { op: 'compile', source: string, format: 'css' | 'tailwind' | 'tailwind-v3' | 'json' }
  | { op: 'inspect', source: string, context?: Record<string, string>, viewportPx?: number }
  | { op: 'resolve', source: string, path: string, context?: Record<string, string>, viewportPx?: number }

export type Span = { source: number, start: number, end: number }
export type Result =
  | { ok: true, content: string, warnings: string[], tokenType?: string }
  | { ok: false, message: string, span: Span, previous: Span | null }

export type Engine = (request: Request) => Result

type Bindings = {
  memory: WebAssembly.Memory
  allocate(length: number): number
  execute(): number
  result_len(): number
}

/** Instantiate once, then run synchronous requests without I/O. */
export async function createEngine(bytes: BufferSource): Promise<Engine> {
  const { instance } = await WebAssembly.instantiate(bytes)
  const wasm = instance.exports as Bindings
  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  return request => {
    const input = encoder.encode(JSON.stringify(request))
    const offset = wasm.allocate(input.length) >>> 0
    new Uint8Array(wasm.memory.buffer, offset, input.length).set(input)
    // Rust allocations can grow memory and detach the previous view.
    const result = wasm.execute() >>> 0
    const output = new Uint8Array(wasm.memory.buffer, result, wasm.result_len())
    return JSON.parse(decoder.decode(output))
  }
}
