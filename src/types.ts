export const protocols = {
  chat: "OpenAI Chat Completions",
  responses: "OpenAI Responses",
  gemini: "Google Gemini",
  vertex: "Google Vertex AI",
  claude: "Anthropic Messages",
  compatible: "OpenAI Compatible",
}
export type Protocol = keyof typeof protocols
export const providerDefaults = {
  name: "",
  vendor: "",
  vertexMode: "account",
  project: "",
  location: "global",
  protocol: "chat" as Protocol,
  url: "",
  auth: "auto",
  enabled: true,
  timeout: 90,
  retries: 0,
  parallel: 2,
  models: [] as string[],
  model: "",
  priceIn: 0,
  priceOut: 0,
  credit: 0,
  note: "",
  status: "未测试",
  secured: false,
}
export type Provider = typeof providerDefaults & { id: string; revision?: number }
export type Secret = { account?: string; key: string; headers: string; proxy: string }
export const profileDefaults = {
  name: "",
  provider: "",
  model: "",
  context: 32768,
  max: 4096,
  stream: true,
  temperature: "",
  topP: "",
  reason: "",
  extra: "",
  caps: ["max", "temperature", "topP"],
  priceIn: 0,
  priceOut: 0,
  priceCache: "",
  priceWrite: "",
  cachePolicy: "auto",
  confirm: false,
  priced: false,
  freeTokens: 0,
}
export type Profile = typeof profileDefaults & { id: string }
export const charDefaults = {
  isolatedPrivate: false,
  flashFallback: false,
  fallbackProfile: "",
  fallbackRetries: 2,
  name: "",
  nick: "",
  aliases: "",
  avatar: "",
  portrait: "",
  bio: "",
  background: "",
  address: "",
  others: "",
  persona: "",
  look: "",
  personality: "",
  style: "",
  preference: "",
  emotion: "",
  interests: "",
  bond: "",
  relations: "",
  rules: "",
  examples: "",
  profile: "",
  active: 55,
  interrupt: 35,
  tease: 25,
  add: true,
  debate: true,
  silent: true,
  priority: 80,
  length: "自然",
  budget: 0,
  override: {} as Partial<Profile>,
  input: 0,
}
export type Character = typeof charDefaults & { id: string }
export const rolesInStory = ["在场", "分头行动", "失踪", "死亡"] as const
export type Presence = (typeof rolesInStory)[number]
export type Story = {
  gm?: { profile: string; provider: string; url: string; model: string; direction: string }
  id: string
  premise?: string
  cast: Record<string, Presence>
  initial: Record<string, Presence>
}
export type Retained = { id: string; name: string; updated: number; history: boolean; memories: boolean }
export type Room = {
  paused?: Story
  story?: Story
  id: string
  name: string
  kind: "group" | "private"
  members: string[]
  mural?: string
  muted: string[]
  updated: number
}
export type SearchInfo = {
  called?: boolean
  partial?: boolean
  model: string
  query?: string
  links: { url: string; title: string }[]
  text?: string
  error?: string
  suggestions?: string
  queries?: string[]
}
export type Message = {
  search?: SearchInfo
  hosted?: boolean
  ruling?: Record<string, Presence>
  recap?: string
  story?: string
  audience?: string[]
  excluded?: boolean
  corrections?: Record<string, Presence>
  firstMs?: number
  model?: string
  temporary?: boolean
  id: string
  room: string
  round: string
  author: string
  name: string
  text: string
  time: number
  link?: "reply" | "follow"
  reply?: string
  state: "done" | "partial" | "writing"
  attachments?: { kind: string; path: string }[]
}
export const defaults = {
  autoSearch: false,
  offlineActors: [] as string[],
  rhythm: true,
  casual: true,
  varied: true,
  gaps: true,
  drafts: true,
  surge: 20,
  mode: "自然",
  replies: 3,
  each: 1,
  consecutive: false,
  requests: 7,
  seconds: 180,
  roundCost: 0,
  dayCost: 0,
  monthCost: 0,
  dayRequests: 0,
  contextMode: "日常",
  input: 16384,
  recent: 8192,
  summary: 2048,
  memory: 2048,
  recall: 10,
  judge: "",
  extract: "",
  digest: "",
  embed: "",
  every: 10,
  minutes: 30,
  onEnd: true,
  autoMemory: true,
  dynamics: true,
  theme: "浅色",
  scene: "picnic",
  wallpaper: true,
  userAvatar: "",
  auto: false,
  tray: false,
  minTray: false,
  backup: true,
  debug: false,
}
export type Settings = typeof defaults
export const memoryDefaults = {
  expires: 0,
  text: "",
  provenance: "",
  kind: "用户偏好",
  scope: "room",
  room: "",
  owner: "",
  source: "",
  people: [] as string[],
  importance: 70,
  confidence: 95,
  valid: true,
  pinned: false,
  always: false,
  truth: "用户陈述",
  slot: "",
  auto: false,
}
export const isDynamic = (m: { slot?: string }) => m.slot?.startsWith("state:") === true
export type Memory = typeof memoryDefaults & { id: string; created: number; updated: number }
export type Usage = {
  message?: string
  units?: number
  id: string
  time: number
  provider: string
  vendor: string
  connection: string
  model: string
  character: string
  actor: string
  room: string
  roomName: string
  round: string
  task: string
  input: number
  output: number
  cached: number
  cacheReported?: boolean
  cacheWrite?: number
  cacheSaving?: number
  cacheEquivalent?: number
  cacheHint?: string
  cacheMode?: string
  cachePrefix?: number
  reasoning: number
  cost: number
  estimated: boolean
  unknown: boolean
  latency: number
  first: number
  status: string
}
export type Round = {
  id: string
  room: string
  start: number
  end: number
  state: string
  limit: number
  requestCap?: number
  costCap?: number
  mode?: string
  left: number
  requests: number
  spoken: string[]
  errors: string[]
}
export type Line = { image?: string; role: "assistant" | "user"; content: string }
export type Prompt = { web?: boolean; system: string; history: Line[]; stable?: number; sliding?: boolean }
export type Records = {
  providers: Provider
  profiles: Profile
  characters: Character
  rooms: Room
  dissolved: Room
  retained: Retained
  memories: Memory
  versions: Character & { cid: string; time: number }
  rounds: Round
}
export type Entities = keyof Records
export type WaitClock = { kind: "retry" | "first"; at: number }
export type Snapshot = {
  views: Record<string, { anchor: string; first: string; unread: number }>
  warning?: { id: string; text: string }
  media: import("./media").MediaView
  clocks: Record<string, WaitClock | undefined>
  settings: Settings
  providers: Provider[]
  profiles: Profile[]
  characters: Character[]
  rooms: Room[]
  dissolved: Room[]
  retained: Retained[]
  running: Record<string, string>
  path: string
  ready: boolean
  error: string
  version: string
}
export const parameters = {
  temperature: "Temperature",
  topP: "Top P",
  reason: "推理强度",
  max: "输出上限",
  newMax: "max_completion_tokens",
  usage: "流式用量",
  extra: "扩展参数",
}
export function bind(c: Character, m: Profile): Profile {
  const overrides = Object.fromEntries(
    Object.entries(c.override || {}).filter(
      ([k, v]) => [...Object.keys(parameters), "context"].includes(k) && v !== "" && v != null,
    ),
  )
  return { ...m, ...overrides }
}
