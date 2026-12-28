import { Store, id, terms, tokens } from "./db"
import { Gateway, type Context } from "./gateway"
import { memoryDefaults, type Memory, type Message, type Room, type Character } from "../types"
export function allowed(m: Memory, r: Room, c: Character) {
  if ((m.expires && m.expires <= Date.now()) || !m.valid || m.truth === "已过时") return false
  if (r.kind === "private" && c.isolatedPrivate && (m.scope === "global" || m.room !== r.id)) return false
  if (m.scope === "global") return true
  if (m.scope === "private")
    return r.kind === "private" && m.owner === c.id && r.members.length === 1 && r.members[0] === c.id
  return m.scope === "room" && m.room === r.id && (!m.owner || m.owner === c.id)
}
function overlap(a: string, b: string) {
  let left = new Set(terms(a).split(" "))
  return terms(b)
    .split(" ")
    .filter((w) => w && left.has(w)).length
}
function cosine(x: number[], y: number[]) {
  if (x.length !== y.length) return 0
  let a = 0,
    b = 0,
    c = 0
  for (let i = 0; i < x.length; i++) {
    a += x[i] * x[i]
    b += y[i] * y[i]
    c += x[i] * y[i]
  }
  return c / Math.sqrt(a * b || 1)
}
function classify(text: string) {
  if (/开玩笑|玩笑话|逗你/.test(text)) return "玩笑"
  if (/小说|虚构|人设|设定/.test(text)) return "虚构设定"
  if (/假如|假设|模拟|扮演|如果/.test(text)) return "情景模拟"
  if (/我猜|也许|可能/.test(text)) return "待核实"
  return "用户陈述"
}
export class MemoryEngine {
  constructor(
    public db: Store,
    public api: Gateway,
  ) {}
  save(room: Room, msg: Message, text: string, kind: string, truth: string, importance = 70, slot = "") {
    const now = Date.now(),
      priv = room.kind === "private"
    if (this.db.meta("manual:" + msg.id)) return
    const scoped = this.db.all("memories").filter((x) => x.room === room.id && x.auto)
    const same = scoped.find(
      (x) => (x.source === msg.id && x.text === text) || (x.valid && x.text === text && x.truth === truth),
    )
    if (same) {
      if (same.valid && !same.pinned && same.source !== msg.id)
        this.db.put("memories", { ...same, updated: now, source: msg.id })
      return
    }
    if (slot && truth === "用户陈述") {
      const last = scoped.filter((m) => m.valid && m.slot === slot && m.truth === truth)
      for (const old of last) {
        if (old.pinned) {
          truth = "待核实"
          break
        }
        this.db.put("memories", { ...old, truth: "已过时", valid: false, updated: now })
      }
    }
    this.db.put("memories", {
      ...memoryDefaults,
      id: id(),
      auto: true,
      room: room.id,
      owner: priv ? room.members[0] : "",
      scope: priv ? "private" : "room",
      kind,
      text,
      source: msg.id,
      people: [...room.members],
      created: now,
      updated: now,
      truth,
      slot,
      importance,
      confidence: truth === "用户陈述" ? 95 : 50,
    })
  }
  local(r: Room, rows: Message[]) {
    for (const m of rows) {
      if (m.state !== "done") continue
      if (m.author) {
        const target = rows.find((x) => x.id === m.reply)
        if (
          r.kind === "group" &&
          (target?.author ||
            this.db
              .all("characters")
              .some((c) => r.members.includes(c.id) && c.id !== m.author && m.text.includes("@" + c.name)))
        )
          this.save(r, m, m.name + "：" + m.text.slice(0, 260), "角色关系", "AI 推断", 35)
        continue
      }
      for (const s of m.text
        .split(/[\n。！？!]+/)
        .map((x) => x.trim())
        .filter(Boolean)) {
        if (
          !/记住|别忘|我(的|是|叫|住|现在|最近|已经|以前|常|每天|用|有|在|最|喜欢|讨厌|偏爱|不|习惯|打算)|生日|纪念日|我们|约好|上次|今天|昨天|明天|以后叫我/.test(
            s,
          )
        )
          continue
        if (!/记住|别忘/.test(s) && /什么|吗$|是否|为什么|能不能|怎么|哪里|哪种|哪儿|多少|是不是/.test(s))
          continue
        const truth = classify(s),
          event = /今天|昨天|明天|生日|纪念|上次|约好/.test(s)
        const field =
          s.match(/我的([^，,。]{1,10}?)(?:现在|已经)?(?:变成|改成|换成|是|为)/)?.[1] ||
          s.match(/我(?:现在)?(叫|住在|用的是|最喜欢)/)?.[1]
        const like = s.match(/我(?:现在|已经)?(?:不再|不)?喜欢([^，,]+?)(?:了)?$/)?.[1]
        this.save(
          r,
          m,
          s.slice(0, 700),
          event ? "事件档案" : r.kind === "private" ? "角色私忆" : /我们/.test(s) ? "群聊共享" : "用户偏好",
          truth,
          /记住|重要|别忘/.test(s) ? 95 : event ? 65 : 75,
          field || (like ? "偏好:" + like : ""),
        )
      }
    }
  }
  async extract(c: Context, force = false) {
    const r = c.room!,
      s = this.db.settings,
      k = "processed:" + r.id
    if (!force && !s.autoMemory) return
    let rows = this.db.history(r.id),
      prev = this.db.meta(k) || {},
      start = force ? 0 : rows.findIndex((m) => m.id === prev.id) + 1
    rows = rows.slice(start).filter((m) => m.state === "done" && !m.story && !this.db.meta("manual:" + m.id))
    if (
      !rows.length ||
      (!force &&
        !s.onEnd &&
        rows.length < s.every &&
        Date.now() - (prev.time || rows[0].time) < s.minutes * 60000 &&
        tokens(rows.map((m) => m.text).join("")) < s.recent)
    )
      return
    this.db.transaction(() => {
      this.local(r, rows)
      this.db.set(k, { id: rows.at(-1)!.id, time: Date.now() })
    })
    if (r.kind === "private" && this.db.get("characters", r.members[0])?.isolatedPrivate) return
    const profile = this.db.get("profiles", s.extract)
    if (profile) {
      const users = rows.filter((x) => !x.author).slice(-30)
      if (!users.length) return
      const output = await this.api.call({ ...profile, stream: false }, c, "提取", {
        system:
          "仅选择值得长期保留的用户明确陈述，排除玩笑、猜想、角色扮演。只返回 JSON 整数数组，元素为对应文本的序号，从 0 开始。",
        history: [{ role: "user", content: JSON.stringify(users.map((x) => x.text.slice(0, 500))) }],
      })
      c.signal.throwIfAborted()
      const indices = JSON.parse(output.match(/\[[\d\s,]*\]/)?.[0] || "[]")
      for (const i of indices) {
        let m = users[i]
        if (m) this.save(r, m, m.text.slice(0, 700), "提取候选", "待核实", 55)
      }
    }
  }
  async recall(ctx: Context, query: string, skip: Set<string>) {
    const s = this.db.settings,
      hit = this.db.matches(query)
    const candidates = this.db
      .all("memories")
      .filter(
        (m) =>
          allowed(m, ctx.room!, ctx.actor!) &&
          (!skip.has(m.source) || m.pinned) &&
          !(m.auto && m.source && this.db.message(m.source)?.story),
      )
    const vec =
      ctx.room?.kind === "private" && ctx.actor?.isolatedPrivate
        ? undefined
        : this.db.get("profiles", s.embed)
    let q: number[] = [],
      factor = new Map<string, number>()
    const canEmbed = () => !ctx.round || ctx.round.requests + 1 < (ctx.round.requestCap || s.requests)
    if (vec && candidates.length && canEmbed()) {
      const fetchVec = async (text: string) =>
        JSON.parse(
          await this.api.call(vec, ctx, "向量", {
            system: "",
            history: [{ role: "user", content: text.slice(0, 3000) }],
          }),
        ) as number[]
      try {
        q = await fetchVec(query)
        const key = JSON.stringify([vec.id, vec.provider, vec.model])
        let added = 0
        for (const m of candidates) {
          const row = this.db.db.prepare("select body from vectors where id=? and model=?").get(m.id, key)
          if (!row && (added >= 1 || !canEmbed())) continue
          const v = row ? JSON.parse(String(row.body)) : await fetchVec(m.text)
          ctx.signal.throwIfAborted()
          if (!row) {
            this.db.db
              .prepare("insert or replace into vectors values(?,?,?)")
              .run(m.id, key, JSON.stringify(v))
            added++
          }
          factor.set(m.id, cosine(v, q))
        }
      } catch (e) {
        ctx.signal.throwIfAborted()
        ctx.round?.errors.push("向量检索：" + (e as Error).message)
      }
    }
    const rank = (m: Memory) =>
      (m.pinned ? 1000 : 0) +
      (hit.has(m.id) ? 40 : 0) +
      Math.min(40, overlap(m.text, query) * 6) +
      m.importance * 0.45 +
      m.confidence * 0.15 +
      25 / (1 + (Date.now() - m.updated) / 864000000) +
      (factor.get(m.id) || 0) * 60
    return candidates.sort((a, b) => rank(b) - rank(a)).slice(0, s.recall)
  }
}
