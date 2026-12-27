/** Workspace commands shared by HTTP and WebSocket clients. */
export type StudioRequest = { type: 'index', path?: '.' } | { type: 'cancel' }

export type StudioEvent = {
  /** Schema of this event. */
  version: 1
  sequence?: number
  id: string
  workspace: string
  root?: string
  /** Read from Git's files. Absent outside a repository or on a detached HEAD. */
  branch?: string
  revision?: string
  /** The local page opened last in this project. Opening it still needs consent. */
  page?: string
  registry?: Definition[]
  status: 'idle' | 'indexing' | 'linking' | 'ready' | 'cancelled' | 'error'
  stale: boolean
  snapshot?: Snapshot
  error?: string
}

export type Definition = {
  kind: 'component' | 'token'
  name: string
  source: {file: string, line: number, column: number}
  stylesheet?: string
  context?: string
  references?:string[]
  range?: {value:string, revision:string, start:number, end:number}
  variants?: Record<string, string[]>
  inferred?: Record<string, string[]>
}

/** HTTP only. Consent applies to one capture and is never part of StudioEvent. */
export type InspectRequest = { type: 'inspect', authorized: true, url: string, selector: string, theme?: 'light' | 'dark' }

export type Inspection = {
  url: string
  selector: string
  capturedAt: string
  viewport: { width: number, height: number }
  dom: string
  computed: Record<string, string>
  /** Nearest first. Omitted for uncertain paint. */
  backgrounds?: string[]
  theme: 'light' | 'dark'
  /** Composited from `backgrounds`. Omitted when they do not settle a color. */
  computedBackground?: string
  /** Read from pixels behind the text. Omitted when nothing could be measured. */
  observedBackground?: string | 'mixed' | 'covered'
  attributes: Record<string, string>
  styles: {
    property: string
    declaration: string
    source: string
    line?: number
    column?: number
    path: string[]
    inline?: string
    inlineToken?: string
    overriddenTokenValue?: string
    computedMatch: boolean
    stylesheets: string[]
  }[]
  tokens: {
    name: string
    value?: string
    property: string
    declaration: string
    rule: string
    source: string
    line?: number
    inheritedFrom?: number
  }[]
}

export type Site = {
  file: string
  line?: number
  column?: number
  byteStart?: number
  byteEnd?: number
  selectorReference?: Site
}

export type Edge = {
  from: string
  to: string
  type: string
  evidence: string
  source?: Site
  additionalSources?: Site[]
}

export type Snapshot = {
  nodes: string[]
  edges: Edge[]
  incomplete: {source: Site, reason: string, node?: string}[]
}

export type Simulation = 'none'|'forced'|'reduced'|'protanopia'|'deuteranopia'|'tritanopia'
export type OrbitAction =
  | {action:'simulate',id:string,mode:Simulation}
  | {action:'open', authorized:true, url:string, width:number, theme:'light'|'dark'}
  | {action:'close'|'refresh'|'reload'|'suspend'|'accessibility'|'escape', id:string}
  | {action:'click'|'inspect', id:string, x:number, y:number}
  | {action:'draft', id:string, name:string, value:string}

export type OrbitResult = {
  id:string, image:string, detail?:string, report?:AccessibilityReport, inspection?:Inspection
  /** The inspected node was removed or replaced. */
  selectionLost?:boolean
  /** The local server refused a connection, so the image can be out of date. */
  stopped?:boolean
  draftLost?:boolean
}

export type AccessibilityReport = {
  impact:AuditItem[]
  stops:string[]
  others:string[]
  findings:string[]
  reflow:string[]
  /** Targets under 24 × 24 CSS px that axe accepts for their spacing. */
  spaced:string[]
  markers:{number:number,x:number,y:number}[]
}

export type VisualCause = {
  confidence: 'confirmed' | 'probable'
  path: string[]
  ranges: string[]
}

export type SourceEdit = {
  file:string, name:string, context?:string, revision:string, before:string, after:string
}
export type CandidateUse = {
  file:string, context:string, property:string, value:string, line?:number, column?:number
  /** Only plain declarations in .css files can be replaced. */
  editable:boolean
}
/** Repeated values that could share one token. */
export type Candidate = {
  kind:string, role:string, name:string, value:string, contexts:number, uses:CandidateUse[]
  /** Similar colors, nearest first. They stay separate candidates. */
  near:{candidate:number, deltaEOK:number}[]
}
export type Candidates = {
  id:string
  candidates:Candidate[]
  /** Stylesheets that can hold the new tokens. */
  files:string[]
  similar:{names:string[], uses:number, structure:number, sharedProps:string[]}[]
  incomplete:string[]
}
export type Pick = {candidate:number, name:string, uses:number[]}

export type PatchRequest =
  | {type:'candidates'}
  | {type:'extract', id:string, file:string, picks:Pick[]}
  | {type:'preview' | 'rebase', edits:SourceEdit[]}
  | {type:'apply' | 'undo', id:string}
export type Review = {id:string, edits:SourceEdit[], registry?:Definition[], index?:Omit<StudioEvent,"registry">}
export type PatchResult = Review | Candidates | {id?:string, index:StudioEvent} | {error:string, index?:StudioEvent}

export type AuditItem = {
  status:'Verified fixes'|'Suggested changes'|'Manual review'
  change:'Baseline'|'New'|'Existing'
  coverage:'Checked'|'Incomplete'|'Missing'
  component:string
  /** Absent for best practices and checks without one WCAG level. */
  level?:'A'|'AA'|'AAA'
  token?:string
  severity:string
  target:string
  rule:string
  help:string
}
