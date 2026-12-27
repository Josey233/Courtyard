// The source sheets each contain three expressions. Keep them intact and frame them in CSS.
export const cast = [
  { file: "Gemini", label: "Gemini", poses: "俏皮 好奇 得意", x: [301, 764, 1232], y: 273, span: 353 },
  { file: "Gpt", label: "ChatGPT", poses: "开心 思考 害羞", x: [253, 767, 1229], y: 246, span: 344 },
  { file: "Grok", label: "Grok", poses: "得意 气鼓鼓 害羞", x: [317, 786, 1270], y: 245, span: 348 },
  { file: "Deepseek", label: "DeepSeek", poses: "开心 惊讶 满足", x: [256, 755, 1245], y: 272, span: 354 },
  { file: "Qwen", label: "Qwen", poses: "微笑 思考 困惑", x: [288, 781, 1253], y: 250, span: 335 },
  { file: "Claude", label: "Claude", poses: "温柔 认真 害羞", x: [269, 757, 1246], y: 234, span: 307 },
  { file: "GLM", label: "GLM", poses: "困倦 专注 害羞", x: [260, 764, 1237], y: 259, span: 349 },
  { file: "HunYuan", label: "Hunyuan", poses: "温和 自信 吃惊", x: [240, 749, 1223], y: 223, span: 305 },
  { file: "Kimi", label: "Kimi", poses: "安静 开心 惊讶", x: [279, 763, 1254], y: 264, span: 330 },
  { file: "MiniMax", label: "MiniMax", poses: "元气 认真 吃惊", x: [270, 755, 1240], y: 246, span: 354 },
  { file: "Nolvelai", label: "NovelAI", poses: "灵感 专注 苦恼", x: [316, 788, 1253], y: 245, span: 327 },
  { file: "SEED", label: "SEED", poses: "开心 眨眼 吃惊", x: [298, 742, 1234], y: 227, span: 316 },
  { file: "Zcode", label: "Zcode", poses: "开心 困惑 害羞", x: [282, 772, 1240], y: 228, span: 348 },
]
// Saved portraits use the original cast index, including when shown in a smaller group.
const guestFiles = new Set(["Zcode", "SEED", "Nolvelai"])
const indexed = cast.map((person, index) => ({ ...person, index }))
export const residents = indexed.filter((person) => !guestFiles.has(person.file))
export const guests = indexed.filter((person) => guestFiles.has(person.file))
export function findPortrait(code?: string) {
  if (!code || typeof code !== "string" || !/^\d{1,2}:[012]$/.test(code)) return null
  const [index, pose] = code.split(":").map(Number)
  return cast[index] ? { index, pose } : null
}
function sprite(src: string, size: number, x: number, y: number, span: number, width: number) {
  const ratio = size / span
  return {
    width: size,
    height: size,
    backgroundImage: "url(" + src + ")",
    backgroundSize: width * ratio + "px auto",
    backgroundPosition: size / 2 - x * ratio + "px " + (size / 2 - y * ratio) + "px",
  }
}
export function Face({ at, pose = 0, size = 42 }: { at: number; pose?: number; size?: number }) {
  const a = cast[at]
  return (
    <span
      aria-hidden="true"
      className="face"
      style={sprite("art/cards/" + a.file + ".jpg", size, a.x[pose], a.y, a.span, 1536)}
    />
  )
}
const charms = {
  whale: [360, 135, 310],
  star: [1070, 155, 196],
  cloud: [730, 165, 247],
  book: [464, 406, 289],
  fan: [146, 390, 279],
  crown: [787, 373, 170],
  ribbon: [1097, 367, 223],
  penguin: [662, 629, 235],
  heart: [399, 642, 134],
  cake: [1012, 616, 225],
  cup: [190, 860, 214],
  bow: [159, 623, 291],
  moon: [826, 877, 283],
  quill: [485, 873, 217],
  letter: [255, 1092, 311],
  paw: [991, 1113, 213],
  rose: [1088, 878, 168],
}
export function Charm({ kind, size = 54 }: { kind: keyof typeof charms; size?: number }) {
  const [x, y, span] = charms[kind]
  return (
    <span className="charm" aria-hidden="true" style={sprite("art/paper.png", size, x, y, span, 1254)} />
  )
}
