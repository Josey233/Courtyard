import { fetch, ProxyAgent, FormData, type Response } from "undici"
import { spawn } from "node:child_process"
import { setTimeout as wait } from "node:timers/promises"
import type { Caps } from "../media"
import type { Provider, Secret } from "../types"
import { base, headers, jsonMap } from "./protocol"
import { bearer, vertexBase } from "./vertex"

export class MediaError extends Error {}
export function fail(s: string): never {
  throw new MediaError(s)
}
export function picture(buf: Buffer) {
  const mime =
    buf.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      ? "image/png"
      : buf.subarray(0, 3).toString("hex") === "ffd8ff"
        ? "image/jpeg"
        : buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP"
          ? "image/webp"
          : ""
  if (!mime || buf.length < 24 || buf.length > 12 * 1024 * 1024) fail("图片格式错误或超过 12 MB")
  return "data:" + mime + ";base64," + buf.toString("base64")
}
export const raw64 = (s: string) => s.replace(/^data:[^,]*,/, "")
export function params(s: string) {
  const o = jsonMap(s)
  if (/"(?:authorization|api[_-]?key|password|access_token|headers|__proto__|constructor)"\s*:/i.test(s))
    fail("密钥或请求头请填在连接里")
  return o
}
function substitute(obj: any, vars: Record<string, unknown>): any {
  if (Array.isArray(obj)) return obj.map((x) => substitute(x, vars))
  if (obj && typeof obj === "object")
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, substitute(v, vars)]))
  if (typeof obj !== "string") return obj
  const exact = obj.match(/^\{\{(\w+)\}\}$/)
  if (exact && Object.hasOwn(vars, exact[1])) return vars[exact[1]]
  return obj.replace(/\{\{(\w+)\}\}/g, (_, k) =>
    Object.hasOwn(vars, k) ? String(vars[k]) : fail("模板变量不存在"),
  )
}
export async function collect(res: Response, part?: (b: Buffer) => void, limit = 24 * 1024 * 1024) {
  let size = 0
  const chunks: Buffer[] = []
  if (!res.body) fail("服务返回空内容")
  for await (const piece of res.body) {
    size += piece.byteLength
    if (size > limit) fail("响应超过大小限制")
    const data = Buffer.from(piece)
    chunks.push(data)
    part?.(data)
  }
  if (!size) fail("服务返回空内容")
  return Buffer.concat(chunks)
}
async function json(res: Response) {
  const data = await collect(res)
  try {
    return JSON.parse(data.toString())
  } catch {
    fail("响应不是有效的 JSON")
  }
}
class Client {
  proxy?: ProxyAgent
  constructor(
    public p: Provider,
    public secret: Secret,
    public signal: AbortSignal,
  ) {
    if (secret.proxy) this.proxy = new ProxyAgent(secret.proxy)
  }
  async request(path: string, body?: unknown, external = false) {
    const root = base(this.p.url)
    const u = new URL(external ? path : root + path)
    if (external) {
      if (
        u.username ||
        u.password ||
        (u.origin !== new URL(root).origin &&
          (u.protocol !== "https:" ||
            /^(?:localhost$|.*\.localhost$|127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)/i.test(
              u.hostname,
            )))
      )
        fail("不支持的媒体下载地址")
    } else if (!path.startsWith("/") || u.origin !== new URL(root).origin || !u.href.startsWith(root + "/"))
      fail("请填当前连接下的相对路径")
    const h = external ? ({} as Record<string, string>) : headers(this.p, this.secret)
    if (!external && this.p.protocol === "vertex") {
      if (root !== vertexBase(this.p) || !path.startsWith("/models/")) fail("Vertex 仅支持 Gemini 生图")
      delete h.authorization
      if (this.p.vertexMode === "account")
        h.authorization =
          "Bearer " + (await bearer(this.p.id, this.secret.account || "", this.signal, this.proxy))
      else h["x-goog-api-key"] = this.secret.key
    }
    const multipart = body instanceof FormData
    if (multipart) delete h["content-type"]
    const res = await fetch(u, {
      headers: h,
      signal: this.signal,
      dispatcher: this.proxy,
      redirect: "error",
      method: body ? "POST" : "GET",
      body: multipart ? body : body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) {
      await res.body?.cancel()
      fail(
        "HTTP " +
          res.status +
          " · " +
          ([401, 403].includes(res.status)
            ? "请检查凭据和权限"
            : res.status === 429
              ? "请求受限，请检查额度或稍后再试"
              : "请检查协议、路径、模型与参数"),
      )
    }
    return res
  }
}
export async function withClient<T>(
  p: Provider,
  s: Secret,
  signal: AbortSignal,
  run: (h: Client) => Promise<T>,
) {
  const h = new Client(p, s, signal)
  try {
    return await run(h)
  } finally {
    await h.proxy?.destroy()
  }
}
export async function draw(h: Client, c: Caps["image"], text: string, ref: string) {
  const prompt = [text, c.style].filter(Boolean).join("\n"),
    model = c.model,
    width = c.width,
    height = c.height,
    seed = c.seed < 0 ? Math.floor(Math.random() * 2147483647) : c.seed,
    negative = c.negative
  const vars = {
    prompt,
    model,
    width,
    height,
    seed,
    negative,
    steps: c.steps,
    strength: c.strength,
    image: ref,
    base64: raw64(ref),
  }
  const extra = substitute(params(c.params), vars)
  let path = "/images/generations",
    body: any = { model, prompt, size: width + "x" + height, n: 1, ...extra }
  switch (c.adapter) {
    case "openai":
      if (ref) {
        path = "/images/edits"
        const form = new FormData()
        for (const [k, v] of Object.entries(body))
          form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v))
        const mime = ref.slice(5, ref.indexOf(";"))
        form.append(
          "image",
          new Blob([new Uint8Array(Buffer.from(raw64(ref), "base64"))], { type: mime }),
          "reference." + mime.split("/")[1],
        )
        body = form
      }
      break
    case "silicon":
      body = {
        model,
        prompt,
        image_size: width + "x" + height,
        negative_prompt: negative,
        seed,
        num_inference_steps: c.steps,
        ...(ref ? { image: ref } : {}),
        ...extra,
      }
      break
    case "sd":
      path = "/sdapi/v1/" + (ref ? "img2img" : "txt2img")
      body = {
        prompt,
        negative_prompt: negative,
        seed,
        width,
        height,
        steps: c.steps,
        ...(model
          ? { override_settings: { sd_model_checkpoint: model }, override_settings_restore_afterwards: true }
          : {}),
        ...(ref ? { init_images: [raw64(ref)], denoising_strength: c.strength } : {}),
        ...extra,
      }
      break
    case "gemini":
      if (!/^[\w.-]+$/.test(model)) fail("请核对 Gemini 模型 ID")
      path = "/models/" + model + ":generateContent"
      body = {
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              ...(ref
                ? [{ inlineData: { mimeType: ref.slice(5, ref.indexOf(";")), data: raw64(ref) } }]
                : []),
            ],
          },
        ],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...extra },
      }
      break
    case "comfy": {
      const queued = await json(await h.request("/prompt", { prompt: extra }))
      if (!queued.prompt_id) fail("工作流未入队，请使用 API 格式的 JSON")
      const key = encodeURIComponent(queued.prompt_id)
      try {
        for (;;) {
          await wait(600, undefined, { signal: h.signal })
          const job = (await json(await h.request("/history/" + key)))[queued.prompt_id]
          if (!job) continue
          const file = Object.values<any>(job.outputs || {}).flatMap((v) => v.images || [])[0]
          if (!file) fail("工作流没有输出图片，请检查 SaveImage 节点")
          return picture(
            await collect(
              await h.request(
                "/view?" +
                  new URLSearchParams({
                    filename: file.filename,
                    subfolder: file.subfolder || "",
                    type: file.type || "output",
                  }),
              ),
            ),
          )
        }
      } catch (e) {
        if (h.signal.aborted) {
          const old = h.signal
          h.signal = AbortSignal.timeout(1500)
          await h
            .request("/queue", { delete: [queued.prompt_id] })
            .then((r) => r.body?.cancel())
            .catch(() => {})
          h.signal = old
        }
        throw e
      }
    }
    case "custom":
      path = c.path
      body = c.params.trim() ? extra : vars
      break
    default:
      fail("未知生图协议")
  }
  const res = await h.request(path, body)
  if (res.headers.get("content-type")?.startsWith("image/")) return picture(await collect(res))
  const o = await json(res)
  const item = o.data?.[0] ?? o.images?.[0] ?? o
  const value =
    typeof item === "string"
      ? item
      : item.b64_json ||
        item.url ||
        item.image ||
        item.base64 ||
        o.candidates?.[0]?.content?.parts?.find((x: any) => x.inlineData)?.inlineData.data
  if (typeof value !== "string") fail("没有图片，请检查返回格式或内容限制")
  return picture(
    /^https?:\/\//.test(value)
      ? await collect(await h.request(value, undefined, true))
      : Buffer.from(raw64(value), "base64"),
  )
}

export type VoiceChunk = (format: string, bytes: Buffer) => void
export async function speak(h: Client, c: Caps["voice"], text: string, ref: string, send: VoiceChunk) {
  const { voice, model, speed, pitch, emotion, lang, format } = c
  const vars = {
    voice,
    model,
    text,
    speed,
    pitch,
    emotion,
    lang,
    format,
    audio: ref,
    base64: raw64(ref),
    transcript: c.transcript,
    reference: c.reference,
    rate: c.sample,
  }
  const extra = substitute(params(c.params), vars)
  let body: any,
    path = c.path
  switch (c.adapter) {
    case "openai":
      path = "/audio/speech"
      body = {
        model,
        input: text,
        voice: voice || "alloy",
        speed,
        response_format: format,
        ...(emotion ? { instructions: emotion } : {}),
        ...extra,
      }
      break
    case "sovits":
      path = "/tts"
      body = {
        text,
        text_lang: lang,
        ref_audio_path: c.reference,
        prompt_text: c.transcript,
        prompt_lang: lang,
        speed_factor: speed,
        media_type: format === "pcm" ? "raw" : format,
        streaming_mode: true,
        ...extra,
      }
      break
    case "eleven":
      path =
        "/text-to-speech/" +
        encodeURIComponent(voice) +
        "/stream?output_format=" +
        (format === "pcm" ? "pcm_" + c.sample : "mp3_44100_128")
      body = { text, model_id: model, voice_settings: { speed }, ...extra }
      break
    case "fish":
      path = "/v1/tts"
      body = {
        text,
        format,
        streaming: true,
        prosody: { speed },
        ...(ref
          ? { references: [{ audio: raw64(ref), text: c.transcript }] }
          : voice
            ? { reference_id: voice }
            : {}),
        ...extra,
      }
      break
    case "custom":
      body = c.params.trim() ? extra : vars
      break
    default:
      fail("未知语音协议")
  }
  const res = await h.request(path, body),
    mime = res.headers.get("content-type") || ""
  if (mime.includes("json")) {
    const o = await json(res),
      field = o.audio || o.data?.audio || o.url
    if (typeof field !== "string") fail("服务未返回音频")
    const bytes = /^https?:\/\//.test(field)
      ? await collect(await h.request(field, undefined, true))
      : Buffer.from(raw64(field), "base64")
    if (!bytes.length) fail("音频为空")
    send(format, bytes)
    return
  }
  if (mime.startsWith("text/")) fail("语音服务返回了文本，请检查接口")
  const type = /wav/i.test(mime)
    ? "wav"
    : /mpeg|mp3/i.test(mime)
      ? "mp3"
      : /pcm|raw/i.test(mime)
        ? "pcm"
        : format
  await collect(res, (b) => send(type, b))
}
const sapi = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Speech",
  "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "$o=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json",
  "if($o.list){$out=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject @($s.GetInstalledVoices() | Where-Object Enabled | ForEach-Object {$_.VoiceInfo.Name}))) } else { if($o.voice){$s.SelectVoice($o.voice)}; $s.Rate=[int]$o.rate; $mem=New-Object IO.MemoryStream; $s.SetOutputToWaveStream($mem); $s.Speak([string]$o.text); $s.SetOutputToNull(); $out=$mem.ToArray() }",
  "$s.Dispose()",
  "[Console]::OpenStandardOutput().Write($out,0,$out.Length)",
].join(";")
export function windowsVoice(signal: AbortSignal, text = "", voice = "", speed = 1) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      (process.env.SystemRoot || "C:\\Windows") + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", sapi],
      { windowsHide: true, signal },
    )
    const parts: Buffer[] = []
    child.stdout.on("data", (d) => parts.push(d))
    child.stderr.resume()
    child.stdin.on("error", () => {})
    child.once("error", reject)
    child.once("close", (code) =>
      !code && parts.length
        ? resolve(Buffer.concat(parts))
        : reject(new MediaError("无法使用 Windows 语音，请检查已安装的音色")),
    )
    child.stdin.end(
      Buffer.from(
        JSON.stringify({ text, voice, rate: Math.round(Math.log2(speed) * 6), list: !text }),
      ).toString("base64") + "\n",
    )
  })
}
