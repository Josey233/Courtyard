import { vertexBase, serviceAccount, forgetVertex } from "./vertex"
import { Store, id } from "./db"
import { Gateway, blank, type Vault } from "./gateway"
import { Scheduler } from "./scheduler"
import { controlStory, replay } from "./story"
import { QualityCenter } from "./quality"
import { base, jsonMap } from "./protocol"
import {
  bind,
  charDefaults,
  profileDefaults,
  providerDefaults,
  isDynamic,
  memoryDefaults,
  type Secret,
  type Entities,
  type Room,
  type Character,
  type Message,
  type Profile,
  type Provider,
  type Memory,
  type Settings,
} from "../types"
const requireText = (s: string, msg: string) => {
  if (!s?.trim()) throw Error("请填写" + msg)
  return s.trim()
}
function checkNumber(n: number, min = 0, max = 1e9) {
  if (!Number.isFinite(n) || n < min || n > max) throw Error("请输入 " + min + " 至 " + max + " 之间的数值")
}
function fields<T extends object>(defaults: T, v: any): T {
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, v[k] ?? (defaults as any)[k]])) as T
}
function validate(m: Profile) {
  requireText(m.model, "模型 ID")
  checkNumber(m.max, 1, 10000000)
  checkNumber(m.context, 256, 10000000)
  if (m.max >= m.context) throw Error("上下文应大于输出预留")
  if (!Number.isInteger(m.max) || !Number.isInteger(m.context)) throw Error("输出与上下文长度应为整数")
  if (m.temperature !== "") checkNumber(Number(m.temperature), 0, 5)
  if (m.topP !== "") checkNumber(Number(m.topP), 0, 1)
  if (m.extra) jsonMap(m.extra)
  for (const cost of [m.priceIn, m.priceOut, m.freeTokens, Number(m.priceCache), Number(m.priceWrite ?? "")]) checkNumber(cost)
}
export class Service {
  quality: QualityCenter
  api: Gateway
  scheduler: Scheduler
  tests = new Map<string, AbortController>()
  pending = new Set<Promise<unknown>>()
  closing = false
  constructor(
    public db: Store,
    vault: Vault,
    public notify: (key: string) => void,
  ) {
    this.api = new Gateway(db, vault)
    this.quality = new QualityCenter(this.api, this.tests, () => notify(""))
    this.scheduler = new Scheduler(db, this.api, notify)
    for (const r of db.all("rooms"))
      if (!db.meta("reading:" + r.id))
        db.set("reading:" + r.id, {
          seq: Number(db.db.prepare("select max(seq) n from messages where room=?").get(r.id)?.n || 0),
          anchor: "",
        })
  }
  track<T>(p: Promise<T>) {
    this.pending.add(p)
    p.finally(() => this.pending.delete(p)).catch(() => {})
    return p
  }
  cancel() {
    this.scheduler.stop()
    this.scheduler.media.stop()
    this.tests.forEach((x) => x.abort())
  }
  async close() {
    this.closing = true
    this.cancel()
    await Promise.allSettled([...this.pending])
    await Promise.allSettled([...this.scheduler.media.pending])
    forgetVertex()
    this.db.close()
  }
  saveSettings(v: Settings) {
    for (const k of [
      "replies",
      "each",
      "requests",
      "seconds",
      "input",
      "recent",
      "every",
      "minutes",
    ] as const)
      checkNumber(v[k], 1, 10000000)
    for (const k of [
      "memory",
      "recall",
      "summary",
      "roundCost",
      "dayCost",
      "monthCost",
      "dayRequests",
    ] as const)
      checkNumber(v[k])
    for (const k of [
      "replies",
      "each",
      "requests",
      "seconds",
      "input",
      "recent",
      "every",
      "minutes",
      "recall",
      "dayRequests",
    ] as const)
      if (!Number.isInteger(v[k])) throw Error("次数与长度应为整数")
    checkNumber(v.replies, 1, 50)
    checkNumber(v.seconds, 1, 86400)
    if (!v.debug) this.scheduler.debug.clear()
    checkNumber(v.surge ?? 20, 0, 100000)
    if (v.surge != null && !Number.isInteger(v.surge)) throw Error("用量提醒次数请填整数")
    if (v.drafts === false) this.db.db.prepare("delete from meta where k like 'draft:%'").run()
    const avatar = typeof v.userAvatar === "string" ? v.userAvatar : ""
    if (avatar && (!/^data:image\/(png|webp|jpeg);base64,/.test(avatar) || avatar.length > 512 * 1024))
      throw Error("头像格式或体积无效")
    this.db.configure(fields(this.db.settings, { ...v, userAvatar: avatar }))
  }
  async save(kind: Entities, v: any) {
    const db = this.db,
      key = v.id || id(),
      name = kind === "memories" ? "" : requireText(v.name, "名称")
    if (kind === "providers") {
      const old = db.get(kind, key)
      const p: Provider = {
        ...fields(providerDefaults, v),
        name,
        id: key,
        url: v.protocol === "vertex" ? vertexBase(v) : base(requireText(v.url, "API 根地址")),
      }
      if (!Number.isInteger(p.retries) || !Number.isInteger(p.parallel)) throw Error("重试与并发应为整数")
      checkNumber(p.timeout, 1, 3600)
      checkNumber(p.retries, 0, 10)
      checkNumber(p.parallel, 1, 64)
      for (const cost of [p.priceIn, p.priceOut, p.credit]) checkNumber(cost)
      const change =
        old &&
        (old.url !== p.url ||
          ((p.protocol === "vertex" || old.protocol === "vertex") &&
            (p.protocol !== old.protocol || p.vertexMode !== old.vertexMode)))
      let secret: Secret = { ...blank }
      if (!change && old && !v.clear) secret = await this.api.secret(key)
      for (const field of ["key", "headers", "proxy"] as const)
        if (v[field]?.trim()) secret[field] = v[field].trim()
      if (p.protocol === "vertex") {
        p.auth = "auto"
        p.models = []
        secret.headers = ""
        forgetVertex(key)
        if (p.vertexMode === "account") {
          secret.key = ""
          if (v.account) secret.account = v.account
          serviceAccount(secret.account)
        } else {
          delete secret.account
          if (!secret.key || secret.key.startsWith("{")) throw Error("请填写有效的 Google Cloud API Key")
        }
        if (!old && !p.model.trim()) throw Error("请填写 Vertex AI 模型 ID")
      }
      jsonMap(secret.headers)
      if (secret.proxy) {
        try {
          const u = new URL(secret.proxy)
          if (!/^https?:$/.test(u.protocol)) throw Error()
        } catch {
          throw Error("代理地址需要有效的 HTTP(S) URL")
        }
      }
      p.secured = Object.values(secret).some(Boolean)
      p.status = "未测试"
      p.revision = Date.now()
      const cipher = p.secured ? await this.api.vault.seal(JSON.stringify(secret)) : null
      db.transaction(() => {
        db.set("secret:" + key, cipher)
        db.put(kind, p)
      })
      if (!old && p.model.trim())
        await this.save("profiles", {
          ...profileDefaults,
          provider: key,
          name: p.name + " · " + p.model,
          model: p.model,
        })
    } else if (kind === "profiles") {
      const m = { ...fields(profileDefaults, v), name, id: key }
      if (!db.get("providers", m.provider)) throw Error("请选择连接")
      validate(m)
      for (const c of db.all("characters")) {
        if (!c.fallbackProfile || (c.profile !== key && c.fallbackProfile !== key)) continue
        const other = db.get("profiles", c.profile === key ? c.fallbackProfile : c.profile)
        if (other && (other.provider !== m.provider || other.model.trim() === m.model.trim()))
          throw Error("请先调整「" + c.name + "」的备用模型，主备需为同一连接下的不同模型")
      }
      db.put(kind, m)
    } else if (kind === "characters") {
      const c: Character = { ...fields(charDefaults, v), name, id: key }
      const m = db.get("profiles", c.profile)
      if (!m) throw Error("请选择已配置的模型")
      if (![0, 1, 2].includes(c.fallbackRetries)) throw Error("切换前重试次数应为 0、1 或 2")
      if (c.fallbackProfile) {
        const backup = db.get("profiles", c.fallbackProfile)
        if (!backup || backup.provider !== m.provider || backup.model.trim() === m.model.trim())
          throw Error("请在同一连接下选择不同的备用模型")
        c.flashFallback = false
      }
      if (c.avatar && !/^data:image\/(png|jpeg|webp);base64,/.test(c.avatar))
        throw Error("头像需要 PNG、JPEG 或 WebP")
      if (db.all(kind).some((x) => x.id !== key && x.name === name))
        throw Error("请使用不同的角色名，方便点名")
      checkNumber(c.budget)
      checkNumber(c.input)
      validate(bind(c, m))
      for (const k of [c.active, c.priority, c.interrupt, c.tease]) checkNumber(k, 0, 100)
      const prev = db.get(kind, key)
      db.transaction(() => {
        if (prev) db.put("versions", { ...prev, cid: key, id: id(), time: Date.now() })
        db.put(kind, c)
      })
    } else if (kind === "rooms") {
      const old = db.get(kind, key)
      if (v.id && !old) throw Error("聊天已解散或不存在，请重新打开")
      if (v.kind !== "group" && v.kind !== "private") throw Error("聊天类型无效")
      const members = [...new Set<string>(v.members)],
        muted = members.filter((k) => v.muted?.includes(k))
      if (old && !members.length) throw Error("至少保留一位成员，或选择解散群聊")
      if (!members.length || members.some((k) => !db.get("characters", k))) throw Error("请选择成员")
      if (v.kind === "private" && members.length !== 1) throw Error("私聊仅能选择一位成员")
      if (old && (v.kind !== old.kind || (old.kind === "private" && members[0] !== old.members[0])))
        throw Error("请另建聊天以保护私聊历史")
      const removed = old?.members.filter((x) => !members.includes(x)) || []
      const media = this.scheduler.media
      this.scheduler.stop(key)
      for (const actor of removed) media.stop({ room: key, actor })
      if (removed.length && media.rooms[key])
        media.saveRoom(key, {
          ...media.rooms[key],
          quiet: media.rooms[key].quiet.filter((x) => members.includes(x)),
        })
      if (removed.length) {
        this.scheduler.debug.delete(key)
        this.tests.get(key)?.abort()
      }
      if (!old) db.set("reading:" + key, { seq: 0, anchor: "" })
      db.put(kind, {
        id: key,
        name,
        kind: v.kind,
        members,
        muted,
        story: old?.story,
        paused: old?.paused,
        mural: old?.mural,
        updated: Date.now(),
      })
    } else if (kind === "memories") {
      const old = db.get(kind, key),
        now = Date.now()
      const m: Memory = {
        ...fields(memoryDefaults, v),
        id: key,
        text: requireText(v.text, "内容"),
        updated: now,
        created: old?.created || now,
      }
      m.provenance = old?.provenance || ""
      if (!m.pinned || isDynamic(m)) m.always = false
      if (isDynamic(m) || (old && isDynamic(old))) {
        if (
          !old ||
          !isDynamic(old) ||
          m.slot !== old.slot ||
          m.owner !== old.owner ||
          m.room !== old.room ||
          m.scope !== "room" ||
          m.kind !== old.kind ||
          m.source !== old.source ||
          JSON.stringify(m.people) !== JSON.stringify(old.people) ||
          m.truth !== old.truth
        )
          throw Error("动态状态仅限原角色和当前聊天，请单独创建共享记忆")
      }
      checkNumber(m.importance, 0, 100)
      checkNumber(m.confidence, 0, 100)
      if (m.scope === "private" && !db.get("characters", m.owner)) throw Error("请选择私聊角色")
      const sameScope = old && old.scope === m.scope && old.room === m.room && old.owner === m.owner
      if (!sameScope && m.scope === "room" && !db.get("rooms", m.room)) throw Error("请选择聊天")
      if (
        old &&
        (old.text !== m.text ||
          old.truth !== m.truth ||
          old.kind !== m.kind ||
          old.scope !== m.scope ||
          old.room !== m.room ||
          old.owner !== m.owner)
      )
        m.auto = false
      if (!sameScope && m.scope === "room" && m.owner && !db.get("rooms", m.room)?.members.includes(m.owner))
        throw Error("请选择此聊天的成员")
      if (m.scope === "global") m.owner = ""
      checkNumber(m.expires, 0, 8640000000000000)
      if (m.scope === "global") m.room = ""
      if (m.source && !db.message(m.source)) throw Error("找不到来源消息")
      if (m.source && !old) {
        if (db.message(m.source)?.story) throw Error("剧情消息不写入日常记忆")
        db.set("manual:" + m.source, true)
        for (const x of db.all("memories").filter((x) => x.auto && x.source === m.source))
          db.put("memories", { ...x, valid: false, updated: now })
      }
      db.put(kind, m)
    } else throw Error("不支持修改")
    return key
  }
  eraseChat(key: string, history: boolean, memories: boolean) {
    const db = this.db
    const kind = db.get("rooms", key) ? "rooms" : db.get("dissolved", key) ? "dissolved" : "retained"
    const source = db.get(kind, key)
    if (!source || typeof history !== "boolean" || typeof memories !== "boolean")
      throw Error("聊天不存在或删除选项无效")
    if ("history" in source) {
      history = history && source.history
      memories = memories && source.memories
    }
    this.scheduler.stop(key)
    this.scheduler.media.stop({ room: key })
    this.scheduler.debug.delete(key)
    this.tests.get(key)?.abort()
    const media = { ...this.scheduler.media.rooms }
    delete media[key]
    db.transaction(() => {
      const sql = db.db
      db.remove(kind, key)
      db.set("mediaRooms", media)
      const forget = sql.prepare("delete from meta where k=?")
      const assets = new Set<string>()
      const collect = (m: Message) => {
        for (const a of m.attachments || [])
          if (a.kind === "image" && /^[a-f0-9]{64}$/.test(a.path)) assets.add(a.path)
      }
      for (const slot of db.meta("slots:" + key) || []) {
        for (const m of db.meta("slot:" + slot.id)?.rows || []) collect(m)
        forget.run("slot:" + slot.id)
      }
      for (const prefix of ["slots:", "reading:", "processed:", "summary:"]) forget.run(prefix + key)
      sql.prepare("delete from meta where instr(k,?)=1").run("draft:" + key + ":")
      sql.prepare("delete from docs where kind='rounds' and json_extract(body,'$.room')=?").run(key)
      const ids = new Set(
        sql
          .prepare("select id from messages where room=?")
          .all(key)
          .map((r) => String(r.id)),
      )
      let saved = false
      for (const m of db.all("memories")) {
        const local = m.room === key && m.scope !== "global"
        if (local && !memories) {
          db.remove("memories", m.id)
          continue
        }
        if (local) saved = true
        if (!history && ids.has(m.source)) db.put("memories", { ...m, source: "" })
      }
      for (const id of ids) forget.run("manual:" + id)
      if (!history) {
        for (const row of sql
          .prepare("select body from messages where room=? and json_type(body,'$.attachments')='array'")
          .iterate(key))
          collect(JSON.parse(String(row.body)))
        sql.prepare("delete from messages where room=?").run(key)
      }
      // Images may still belong to a branch, a saved game or a character reference.
      for (const hash of assets) {
        if (
          !sql.prepare("select 1 from messages where instr(body,?) limit 1").get(hash) &&
          !sql
            .prepare("select 1 from meta where (k like 'slot:%' or k='mediaActors') and instr(v,?) limit 1")
            .get(hash)
        )
          forget.run("asset:image:" + hash)
      }
      if ((history && ids.size) || saved)
        db.put("retained", {
          id: key,
          name: source.name,
          updated: Date.now(),
          history: history && !!ids.size,
          memories: saved,
        })
    })
    this.scheduler.media.rooms = media
  }
  groupLifecycle(key: string, restore: boolean) {
    const from = restore ? "dissolved" : "rooms",
      to = restore ? "rooms" : "dissolved"
    const room = this.db.get(from, key)
    if (!room || room.kind !== "group") throw Error("找不到这个群聊")
    const members = room.members.filter((x) => this.db.get("characters", x))
    if (restore && !members.length) throw Error("原成员已全部删除，无法恢复群聊")
    if (!restore) {
      this.scheduler.stop(key)
      this.scheduler.media.stop({ room: key })
      this.tests.get(key)?.abort()
      this.scheduler.debug.delete(key)
    }
    this.db.transaction(() => {
      this.db.remove(from, key)
      this.db.put(to, {
        ...room,
        members,
        muted: room.muted.filter((x) => members.includes(x)),
        updated: Date.now(),
      })
    })
  }
  remove(kind: Entities, key: string) {
    const db = this.db
    if (
      kind === "providers" &&
      Object.values(this.scheduler.media.actors).some((c) =>
        [c.image, c.voice].some((v) => v.enabled && v.provider === key),
      )
    )
      throw Error("请先解除角色媒体连接")
    if (kind === "providers" && db.all("profiles").some((x) => x.provider === key))
      throw Error("请先删除或调整关联模型")
    if (
      kind === "profiles" &&
      (db.all("characters").some((x) => x.profile === key || x.fallbackProfile === key) ||
        [db.settings.extract, db.settings.digest, db.settings.embed, db.settings.judge].includes(key))
    )
      throw Error("请先更换角色或设置中的绑定")
    if (kind === "characters" && db.all("rooms").some((x) => x.members.includes(key)))
      throw Error("请先从聊天中移除成员。保留私聊的角色可直接禁言。")
    if (!["providers", "profiles", "characters", "memories"].includes(kind)) throw Error("不支持删除")
    if (kind === "providers") forgetVertex(key)
    if (kind === "characters") {
      this.scheduler.media.stop({ actor: key })
      delete this.scheduler.media.actors[key]
      db.set("mediaActors", this.scheduler.media.actors)
    }
    const origin = kind === "memories" ? db.get("memories", key)?.room : undefined
    db.remove(kind, key)
    if (origin) {
      const kept = db.get("retained", origin)
      if (kept && !db.all("memories").some((x) => x.room === origin)) {
        if (kept.history) db.put("retained", { ...kept, memories: false })
        else db.remove("retained", origin)
      }
    }
  }
  async test(pId: string, mId?: string, manual?: string) {
    const db = this.db,
      p = db.get("providers", pId)
    if (!p) throw Error("请先保存连接")
    if (this.tests.has(pId)) throw Error("测试中")
    const m = mId
      ? db.get("profiles", mId)
      : { ...profileDefaults, provider: pId, id: "", model: manual || p.model }
    if (!m || m.provider !== pId) throw Error("模型与连接不匹配")
    const list = !mId && !manual
    const control = new AbortController()
    this.tests.set(pId, control)
    try {
      const answer = await this.api.call(m, { signal: control.signal }, list ? "模型列表" : "测试", {
        system: "请简短回复。",
        history: [{ role: "user", content: "请仅回答 OK" }],
      })
      if (list) p.models = JSON.parse(answer)
      p.status = list ? "已连接 · " + p.models.length + " 个模型" : "模型调用成功"
      return list ? p.status : "模型回复 · " + answer.slice(0, 160)
    } catch (e) {
      p.status = (e as Error).message
      throw e
    } finally {
      const current = db.get("providers", pId)
      if (current?.url === p.url) db.put("providers", { ...current, status: p.status, models: p.models })
      this.tests.delete(pId)
    }
  }
  story(key: string, op: string, actor?: string, state?: string) {
    const r = this.db.get("rooms", key)
    if (!r) throw Error("找不到聊天")
    if (this.scheduler.live.has(key)) {
      if (op !== "end") throw Error("请等本轮结束或先停止发言")
      this.scheduler.stop(key)
    }
    this.db.transaction(() => controlStory(this.db, r, op, actor, state))
    this.scheduler.debug.delete(key)
    this.notify(key)
  }
  edit(key: string, text?: string) {
    const db = this.db,
      m = db.message(key)
    if (!m) return
    if (!db.get("rooms", m.room)) throw Error("保留记录只可查看")
    if (text != null && m.author) throw Error("只能编辑自己的消息")
    this.scheduler.stop(m.room)
    this.scheduler.media.stop({ message: key })
    db.transaction(() => {
      if (text == null) {
        db.db.prepare("delete from messages where id=?").run(key)
        db.changedRoom(m.room)
      } else db.write({ ...m, text: requireText(text, "消息") })
      for (const x of db.all("memories").filter((x) => x.source === key && x.auto))
        db.put("memories", { ...x, valid: false, updated: Date.now() })
      db.set("summary:" + m.room, null)
      const r = db.get("rooms", m.room)
      if (r?.story && m.story === r.story.id) replay(db, r)
    })
    this.scheduler.debug.delete(m.room)
  }
  branch(key: string) {
    const db = this.db,
      m = db.message(key)
    if (!m) throw Error("找不到消息")
    const room = db.get("rooms", m.room)!
    const dest: Room = { ...room, id: id(), name: room.name + " · 分支", updated: Date.now() }
    delete dest.paused
    if (dest.story?.id !== m.story) delete dest.story
    if (dest.story) delete dest.story.gm
    const ids = new Map<string, string>()
    db.transaction(() => {
      db.put("rooms", dest)
      for (const x of db.history(m.room)) {
        const newId = id()
        ids.set(x.id, newId)
        db.write({
          ...x,
          id: newId,
          room: dest.id,
          reply: ids.get(x.reply || ""),
          state: x.state === "writing" ? "partial" : x.state,
        })
        if (x.id === key) break
      }
      if (dest.story) replay(db, dest)
    })
    return dest.id
  }
  history(key: string, count: number, anchor?: string) {
    const db = this.db
    if (anchor && db.message(anchor)?.room === key)
      count = Math.max(
        count,
        Number(
          db.db
            .prepare(
              "select count(*) n from messages where room=? and seq>=(select seq from messages where id=?)",
            )
            .get(key, anchor)?.n,
        ) + 10,
      )
    const rows = db.history(key, count + 1)
    const last = db.rows<any>(
      "select body from docs where kind='rounds' and json_extract(body,'$.room')=? order by rowid desc limit 1",
      key,
    )[0]
    return { messages: rows.slice(-count), more: rows.length > count, last }
  }
  async extract(key: string) {
    const r = this.db.get("rooms", key)
    if (!r) throw Error("请选择聊天")
    const ctrl = new AbortController()
    this.tests.set(key, ctrl)
    try {
      await this.scheduler.memory.extract({ room: r, signal: ctrl.signal }, true)
    } finally {
      this.tests.delete(key)
    }
  }
  exportData(kind: string, key: string) {
    if (kind === "card") {
      const c = this.db.get("characters", key)!
      return { ...c, id: "", profile: "", fallbackProfile: "", flashFallback: false }
    }
    if (kind === "room") return { room: this.db.get("rooms", key), messages: this.db.history(key) }
    if (kind === "memories") return this.db.all("memories")
    return {
      rooms: this.db.all("rooms").map((r) => ({ room: r, messages: this.db.history(r.id) })),
      characters: this.db.all("characters"),
      memories: this.db.all("memories"),
    }
  }
}
