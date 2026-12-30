import { createHash } from "node:crypto"
import { join } from "node:path"
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  lstatSync,
  unlinkSync,
  existsSync,
} from "node:fs"
import { id, Store } from "./db"
import { Gateway } from "./gateway"
import {
  type Character,
  type Room,
  type Message,
  type Provider,
  providerDefaults,
  profileDefaults,
} from "../types"
import {
  type AudioEvent,
  type Caps,
  type Kind,
  type MediaRoom,
  type JobView,
  type MediaView,
  type Resources,
  adapters,
  normalizeCaps,
  mediaModes,
  mediaRoom,
  resources,
} from "../media"
import {
  picture,
  params,
  MediaError,
  fail,
  windowsVoice,
  draw,
  speak,
  withClient,
  raw64,
} from "./mediaTransport"
import { WorkQueue } from "./mediaQueue"
import { segments } from "./speech"
import { present, inStory } from "./story"
type Track = { view: JobView; ctrl: AbortController }
const safe = (e: unknown) =>
  e instanceof MediaError ? e.message : "媒体服务连接失败，请检查地址、网络或返回格式"
const digest = (s: string) => createHash("sha256").update(s).digest("hex")
const bound = (v: number, min: number, max: number) => {
  if (!Number.isFinite(v) || v < min || v > max) fail("参数应在 " + min + " 至 " + max + " 之间")
}
export class MediaEngine {
  actors: Record<string, Caps>
  rooms: Record<string, MediaRoom>
  limits: Resources
  jobs = new Map<string, Track>()
  pending = new Set<Promise<unknown>>()
  errors: JobView[] = []
  muted = new Set<string>()
  emit: (ev: AudioEvent) => void = () => {}
  queue = new WorkQueue(() => this.limits)
  constructor(
    public db: Store,
    public api: Gateway,
    public change: (room: string) => void,
  ) {
    this.actors = db.meta("mediaActors") || {}
    this.rooms = db.meta("mediaRooms") || {}
    this.limits = { ...resources, ...db.meta("mediaBudget") }
  }
  get view(): MediaView {
    return {
      actors: this.actors,
      rooms: this.rooms,
      resources: this.limits,
      jobs: [...this.jobs.values()].map((t) => t.view),
      errors: this.errors,
    }
  }
  room(key: string) {
    return this.rooms[key] || mediaRoom
  }
  private track<T>(p: Promise<T>) {
    this.pending.add(p)
    p.finally(() => this.pending.delete(p)).catch(() => {})
    return p
  }
  private provider(v: Caps[Kind]): Provider {
    if (v.adapter === "windows")
      return { ...providerDefaults, id: "local-sapi", name: "Windows 离线", parallel: 1, timeout: 25 }
    const p = this.db.get("providers", v.provider)
    if (!p?.enabled) fail("请选择已启用的服务连接")
    if (v.origin && v.origin !== p.url) fail("服务地址已改变，请重新选择并保存")
    if (p.protocol === "vertex" && v.adapter !== "gemini") fail("Vertex 连接仅用于 Gemini 生图")
    return p
  }
  prepare(data: Caps) {
    const c = normalizeCaps(data)
    for (const k of ["image", "voice"] as const) {
      const v = c[k]
      if (!Object.hasOwn(adapters[k], v.adapter)) fail("不支持的媒体协议")
      if (v.ref && !this.asset(v.ref, k)) fail("参考文件已失效")
      bound(v.vram, 0, 1024000)
      bound(v.daily, 0, 1000000)
      if (v.price !== "") bound(Number(v.price), 0, 100000)
      if (v.params.length > 256000) fail("参数过长")
      if (!v.enabled) continue
      const p = this.provider(v)
      v.origin = p.url
      if (v.adapter === "windows") v.price = "0"
      if (["openai", "silicon", "gemini"].includes(v.adapter) && !v.model.trim()) fail("请填写模型 ID")
      if (v.adapter === "custom" && !/^\/(?!\/)[a-zA-Z0-9_./:-]+$/.test(v.path))
        fail("自定义路径从 / 开始，不放域名或密钥")
      if (v.adapter === "comfy" && !v.params.trim()) fail("请粘贴 ComfyUI API 工作流")
      if (v.adapter === "eleven" && !c.voice.voice.trim()) fail("请填写音色 ID")
      if (v.adapter === "sovits" && !c.voice.reference.trim()) fail("请填写服务端参考音频路径")
      params(v.params)
    }
    bound(c.voice.speed, 0.25, 4)
    bound(c.voice.pitch, -12, 12)
    bound(c.voice.sample, 8000, 96000)
    bound(c.image.width, 64, 8192)
    bound(c.image.height, 64, 8192)
    bound(c.image.steps, 1, 250)
    bound(c.image.strength, 0, 1)
    bound(c.image.seed, -1, 4294967295)
    return c
  }
  private staging = new Map<string, string>()
  asset(key: string, kind: Kind) {
    if (!/^[a-f0-9]{64}$/.test(key)) return ""
    return this.staging.get(kind + ":" + key) || this.db.meta("asset:" + kind + ":" + key) || ""
  }
  storeAsset(data: string, kind: Kind, temporary = false) {
    if (data.length > 17 * 1024 * 1024) fail("文件过大")
    if (kind === "image") data = picture(Buffer.from(raw64(data), "base64"))
    else if (!/^data:audio\/(wav|x-wav|mpeg|mp3|ogg|flac|webm|mp4);base64,[\w+/=]+$/.test(data))
      fail("请选择 WAV、MP3、FLAC 或 Ogg 音频")
    const key = digest(data)
    if (temporary) {
      this.staging.set(kind + ":" + key, data)
      if (this.staging.size > 5) this.staging.delete(this.staging.keys().next().value!)
    } else this.db.set("asset:" + kind + ":" + key, data)
    return key
  }
  saveActor(key: string, data: Caps) {
    if (!this.db.get("characters", key)) fail("请先保存角色")
    const v = this.prepare(data)
    for (const kind of ["voice", "image"] as const) {
      const hash = v[kind].ref
      const data = this.staging.get(kind + ":" + hash)
      if (data) {
        this.storeAsset(data, kind)
        this.staging.delete(kind + ":" + hash)
      }
    }
    this.stop({ actor: key })
    this.actors[key] = v
    this.db.set("mediaActors", this.actors)
    this.change("")
  }
  saveRoom(key: string, data: MediaRoom) {
    const r = this.db.get("rooms", key)
    if (!r || !mediaModes.some((m) => m === data.mode)) fail("会话不存在")
    const old = this.room(key)
    if (!data.auto && old.auto) this.stop({ room: key, kind: "voice" })
    if (data.mode === "关闭" && old.mode !== data.mode) this.stop({ room: key, kind: "image" })
    const quiet = r.members.filter((x) => data.quiet.includes(x))
    quiet
      .filter((x) => !old.quiet.includes(x))
      .forEach((actor) => this.stop({ room: key, actor, kind: "voice" }))
    this.rooms[key] = { mode: data.mode, quiet, auto: !!data.auto }
    this.db.set("mediaRooms", this.rooms)
    this.change(key)
  }
  configure(v: Resources) {
    if (this.jobs.size) fail("请先结束媒体任务")
    for (const [x, min, max] of [
      [v.parallel, 1, 8],
      [v.vram, 0, 1024000],
      [v.cacheMB, 0, 4096],
      [v.voiceLimit, 1, 100],
    ]) {
      bound(x, min, max)
      if (!Number.isInteger(x)) fail("请填写整数")
    }
    this.limits = v
    this.db.set("mediaBudget", v)
    this.prune(v.cacheMB)
    this.change("")
  }
  stop(filter: { room?: string; message?: string; actor?: string; kind?: Kind; id?: string } = {}) {
    const matches = (v: JobView) =>
      Object.entries(filter).every(([k, x]) => x === undefined || v[k as keyof JobView] === x)
    for (const { view, ctrl } of this.jobs.values())
      if (matches(view)) {
        if (view.kind === "voice") this.block(view.message)
        ctrl.abort()
      }
    if (filter.message && filter.kind !== "image") this.block(filter.message)
    if (filter.kind !== "image" && !filter.id)
      this.emit({
        type: "cancel",
        room: filter.room || "",
        message: filter.message || "",
        actor: filter.actor || "",
        name: "",
        key: "",
        format: "",
        rate: 0,
        pitch: 0,
      })
  }
  block(key: string) {
    this.muted.add(key)
    if (this.muted.size > 500) this.muted.delete(this.muted.values().next().value!)
  }
  private report(view: JobView, s: string) {
    this.errors = [
      { ...view, status: s },
      ...this.errors.filter((x) => x.message !== view.message || x.kind !== view.kind),
    ].slice(0, 8)
  }
  private async job<T>(
    kind: Kind,
    c: Character,
    msg: Message,
    config: Caps,
    text: string,
    run: (signal: AbortSignal, p: Provider, start: () => void) => Promise<T>,
    outer?: AbortSignal,
  ) {
    const v = config[kind],
      ctrl = new AbortController(),
      key = id()
    const view: JobView = {
      id: key,
      room: msg.room,
      message: msg.id,
      actor: c.id,
      name: c.name,
      status: "排队中",
      kind,
      mb: v.vram,
    }
    const signal = outer ? AbortSignal.any([outer, ctrl.signal]) : ctrl.signal
    this.jobs.set(key, { ctrl, view })
    this.change(msg.room)
    let reason = ""
    try {
      const p = this.provider(v)
      const sealed = this.db.meta("secret:" + p.id)
      return await this.queue.run(
        {
          id: key,
          signal,
          lane: kind === "voice" ? "speech" : p.id,
          weight: v.vram,
          priority: kind === "voice" ? 1 : 0,
          limit: kind === "voice" ? 1 : p.parallel,
        },
        async () => {
          const timeout = AbortSignal.timeout(p.timeout * 1000),
            both = AbortSignal.any([signal, timeout])
          const task = kind === "voice" ? "语音" : "生图",
            per = kind === "voice" ? text.length / 1000 : 1
          if (v.daily) {
            const today = new Date()
            today.setHours(0, 0, 0, 0)
            if (
              this.db.usages(today.getTime()).filter((x) => x.task === task && x.character === c.id).length >=
              v.daily
            )
              fail("已到角色今日" + task + "次数上限")
          }
          if (this.db.meta("secret:" + p.id) !== sealed || this.provider(v).url !== p.url) fail("连接已变更")
          const room = this.db.get("rooms", msg.room)
          const model = {
            ...profileDefaults,
            model: v.model || v.adapter,
            name: v.adapter,
            id: "media",
            provider: p.id,
          }
          const round = msg.round ? this.db.get("rounds", msg.round) : undefined
          if (round?.costCap && v.price === "") fail("已设回合预算，请先填写媒体单价")
          let row
          try {
            row = this.api.reserve(
              model,
              p,
              { actor: c, room, signal: both, message: msg.id },
              task,
              { system: "", history: [] },
              {
                price: v.price === "" ? "" : String(Number(v.price) * per),
                units: kind === "voice" ? text.length : 1,
                round: msg.round,
                cap: round?.costCap,
              },
            )
          } catch (e) {
            fail((e as Error).message)
          }
          view.status = kind === "image" ? "正在绘制" : "正在合成"
          this.change(msg.room)
          try {
            const value = await run(both, p, () => {
              if (!row.first) row.first = Date.now() - row.time
            })
            both.throwIfAborted()
            row.status = "成功"
            return value
          } catch (e) {
            row.status = signal.aborted ? "已取消" : timeout.aborted ? "媒体服务超时" : safe(e)
            fail(row.status)
          } finally {
            row.latency = Date.now() - row.time
            this.db.usage(row)
          }
        },
      )
    } catch (e) {
      reason = signal.aborted ? "已取消" : safe(e)
      if (!signal.aborted) this.report(view, reason)
      throw new MediaError(reason)
    } finally {
      this.jobs.delete(key)
      this.change(msg.room)
    }
  }
  async image(c: Character, msg: Message, prompt: string, config: Caps, signal?: AbortSignal) {
    const v = config.image
    if (!v.enabled) fail("未启用生图")
    return this.track(
      this.job(
        "image",
        c,
        msg,
        config,
        prompt,
        async (sig, p, first) => {
          const s = await this.api.secret(p.id)
          const data = await withClient(p, s, sig, (h) =>
            draw(h, v, prompt.slice(0, 3000), this.asset(v.ref, "image")),
          )
          sig.throwIfAborted()
          first()
          return this.storeAsset(data, "image", !msg.room)
        },
        signal,
      ),
    )
  }
  async attach(c: Character, msg: Message, prompt: string, signal: AbortSignal) {
    const config = this.actors[c.id]
    if (!config?.image.enabled || this.room(msg.room).mode === "关闭") return
    const key = await this.image(c, msg, prompt, config, signal)
    signal.throwIfAborted()
    const saved = this.db.message(msg.id),
      room = this.db.get("rooms", msg.room)
    if (
      !saved ||
      !room ||
      !inStory(room, msg) ||
      this.room(msg.room).mode === "关闭" ||
      saved.round !== msg.round
    )
      return
    msg.attachments = [{ kind: "image", path: key }]
    this.db.write({ ...saved, attachments: msg.attachments })
    this.change(msg.room)
  }
  private get cache() {
    return join(this.db.dir, "语音缓存")
  }
  prune(mb = 0) {
    if (!existsSync(this.cache)) return 0
    if (lstatSync(this.cache).isSymbolicLink()) throw Error("语音缓存是目录链接，已跳过")
    const rows = readdirSync(this.cache)
      .filter((x) => /^[a-f0-9]{64}\.(mp3|wav|pcm)$/.test(x))
      .map((x) => {
        const path = join(this.cache, x)
        const stat = lstatSync(path)
        if (!stat.isFile()) throw Error("语音缓存中存在异常文件，请检查目录")
        return { path, stat }
      })
    let size = 0
    for (const { path, stat } of rows.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)) {
      if (size + stat.size > mb * 1048576) unlinkSync(path)
      else size += stat.size
    }
    return size
  }
  canTalk(m: Message) {
    const r = this.room(m.room)
    return (
      !!this.actors[m.author]?.voice.enabled && r.auto && !r.quiet.includes(m.author) && !this.muted.has(m.id)
    )
  }
  say(
    c: Character,
    m: Message,
    text: string,
    config = this.actors[c.id],
    signal?: AbortSignal,
    preview = false,
  ) {
    if (!config?.voice.enabled || !text || this.muted.has(m.id)) return Promise.resolve()
    const v = config.voice,
      key = id()
    const base = {
      message: m.id,
      actor: c.id,
      name: c.name,
      room: m.room,
      key,
      pitch: v.pitch,
      rate: v.sample,
    }
    const hash = digest(JSON.stringify([c.id, v, text]))
    let format = "",
      first = () => {}
    const parts: Buffer[] = []
    const send = (type: string, bytes: Buffer) => {
      if (signal?.aborted || this.muted.has(m.id)) return
      first()
      format = type
      parts.push(bytes)
      this.emit({ ...base, type: "part", format, bytes })
    }
    const finish = () => this.emit({ ...base, type: "end", format })
    const task = async () => {
      const cache = v.cache && !preview && this.limits.cacheMB > 0
      const hit =
        cache && ["pcm", "wav", "mp3"].find((type) => existsSync(join(this.cache, hash + "." + type)))
      try {
        if (hit) {
          // Cache hits join the same lane so a later sentence cannot jump the queue.
          const ctrl = new AbortController()
          const view: JobView = {
            id: key,
            room: m.room,
            message: m.id,
            actor: c.id,
            name: c.name,
            status: "缓存",
            kind: "voice",
            mb: 0,
          }
          this.jobs.set(key, { ctrl, view })
          try {
            await this.queue.run(
              {
                id: key,
                lane: "speech",
                weight: 0,
                priority: 1,
                limit: 1,
                signal: signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal,
              },
              async () => {
                const b = readFileSync(join(this.cache, hash + "." + hit))
                send(hit, b)
                finish()
              },
            )
          } finally {
            this.jobs.delete(key)
            this.change(m.room)
          }
          return
        }
        await this.job(
          "voice",
          c,
          m,
          config,
          text,
          async (sig, p, start) => {
            first = start
            if (this.muted.has(m.id)) fail("已取消")
            if (v.adapter === "windows") send("wav", await windowsVoice(sig, text, v.voice, v.speed))
            else
              await withClient(p, await this.api.secret(p.id), sig, (h) =>
                speak(h, v, text, this.asset(v.ref, "voice"), send),
              )
            sig.throwIfAborted()
            finish()
            if (cache && format && parts.length)
              try {
                mkdirSync(this.cache, { recursive: true })
                writeFileSync(join(this.cache, hash + "." + format), Buffer.concat(parts))
                this.prune(this.limits.cacheMB)
              } catch {
                /* playback remains available without a disk cache */
              }
          },
          signal,
        )
      } catch (e) {
        if (!signal?.aborted && (e as Error).message !== "已取消") this.stop({ message: m.id, kind: "voice" })
        if (preview) throw e
      }
    }
    return this.track(task())
  }
  replay(key: string) {
    const m = this.db.message(key),
      c = m && this.db.get("characters", m.author)
    if (!m || !c || m.state !== "done" || !this.actors[c.id]?.voice.enabled) fail("请先在角色能力里启用语音")
    if (this.room(m.room).quiet.includes(c.id)) fail("请先取消角色静音")
    const list = segments(m.text).slice(0, this.limits.voiceLimit)
    if (!list.length) fail("没有适合朗读的对白")
    this.stop({ message: key, kind: "voice" })
    this.muted.delete(key)
    for (const text of list) void this.say(c, m, text)
  }
  async test(actor: string, kind: Kind, v: Caps) {
    const c = this.db.get("characters", actor)
    if (!c) fail("请先保存角色")
    const config = this.prepare({
      ...v,
      ...(kind === "image" ? { voice: normalizeCaps().voice } : { image: normalizeCaps().image }),
    })
    const m: Message = {
      id: id(),
      name: c.name,
      room: "",
      round: "",
      time: Date.now(),
      text: "你好，这是我的声音。",
      author: c.id,
      state: "done",
    }
    if (kind === "image") return this.image(c, m, "一只蓝色茶杯，白色背景", config)
    if (!config.voice.enabled) fail("请先启用语音")
    await this.say(c, m, m.text, config, undefined, true)
  }
}
