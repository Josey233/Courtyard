export const adapters = {
  image: {
    openai: "OpenAI Images · 生成 / 编辑",
    sd: "Stable Diffusion WebUI / Forge",
    comfy: "ComfyUI · API 工作流",
    silicon: "硅基流动 Images",
    gemini: "Gemini 原生生图",
    custom: "自定义 JSON",
  },
  voice: {
    windows: "Windows 本机语音 · 离线",
    openai: "OpenAI Speech / Kokoro",
    sovits: "GPT-SoVITS v2",
    eleven: "ElevenLabs",
    fish: "Fish Audio",
    custom: "自定义 JSON",
  },
}
export type Kind = keyof typeof adapters
export const mediaModes = ["关闭", "按需", "自主"] as const
export const mediaRoom = { mode: "关闭", auto: false, quiet: [] as string[] }
export type MediaRoom = typeof mediaRoom
const common = {
  enabled: false,
  provider: "",
  model: "",
  price: "",
  daily: 0,
  vram: 0,
  params: "",
  path: "",
  ref: "",
  origin: "",
}
export const capabilities = {
  vision: false,
  image: {
    ...common,
    adapter: "openai",
    style: "",
    negative: "",
    width: 1024,
    height: 1024,
    steps: 24,
    seed: -1,
    strength: 0.65,
  },
  voice: {
    ...common,
    adapter: "windows",
    voice: "",
    speed: 1,
    pitch: 0,
    emotion: "",
    lang: "zh",
    sample: 24000,
    format: "pcm",
    reference: "",
    transcript: "",
    cache: true,
  },
}
export type Caps = typeof capabilities
export function normalizeCaps(v?: Partial<Caps>): Caps {
  return {
    vision: !!v?.vision,
    image: { ...capabilities.image, ...v?.image },
    voice: { ...capabilities.voice, ...v?.voice },
  }
}
export const resources = { vram: 0, parallel: 2, cacheMB: 128, voiceLimit: 16 }
export type Resources = typeof resources
export type JobView = {
  id: string
  kind: Kind
  actor: string
  name: string
  room: string
  message: string
  status: string
  mb: number
}
export type MediaView = {
  actors: Record<string, Caps>
  rooms: Record<string, MediaRoom>
  resources: Resources
  jobs: JobView[]
  errors: JobView[]
}
export type AudioEvent = {
  type: "part" | "end" | "cancel"
  room: string
  message: string
  actor: string
  name: string
  key: string
  format: string
  rate: number
  pitch: number
  bytes?: Uint8Array
}
export const supportedImages = ["image/png", "image/jpeg", "image/webp"]
export function rejectsImage(text: string) {
  return /(?:别|不要|不用|无需|禁止|不想|不需要).{0,6}(?:画|生图|生成|图片|绘制)|不要画|不用画|别画|不要生图|不要生成|无需画|不用生图|别生成|不需要.{0,4}(画|图)/.test(
    text,
  )
}
export function isImageRequest(text: string) {
  return (
    !rejectsImage(text) &&
    /(^|\s)\/draw\b|生[成一张幅个]*图|生成.{0,18}(图片|图像|照片|插画|壁纸|头像)|(?:帮我|给我|请你|请|能不能|想让你|来|想看|发|做|绘制|^|[，,。\s])画(?!风|面|师|质|廊|家|法|布|册|图软件)|(?:画|来|发|做|绘制)(?:一|两)?[张幅个只]|画出来|画一下|画给我|发.{0,5}自拍/.test(
      text,
    )
  )
}
export const drawTag = /\[\[DRAW[:：]([^\]\n]{1,600})\]\]/i
export const withoutDraw = (s: string) =>
  s.replace(/\[\[DRAW[:：][^\n]*?(?:\]\]|$)/gi, "").replace(/\[{1,2}(?:D(?:R(?:A(?:W)?)?)?)?$/i, "")
