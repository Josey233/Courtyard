import { Store, id, terms, tokens } from "./db"
import { Gateway, type Context } from "./gateway"
import { developments, keyText, relevant, userNotes, type Note, day } from "./dynamics"
import { isDynamic, memoryDefaults, type Memory, type Message, type Room, type Character } from "../types"
export function allowed(m: Memory, r: Room, c: Character) {
  if ((m.expires && m.expires <= Date.now()) || !m.valid || m.truth === "已过时") return false
  if (r.story || !r.members.includes(c.id)) return false
  if (isDynamic(m))
    return (
      m.scope === "room" &&
      m.room === r.id &&
      m.owner === c.id &&
      (!m.people.length || m.people.every((k) => r.members.includes(k)))
    )
  if (
    m.auto &&
    !m.provenance &&
    !m.pinned &&
    !userNotes(m.text).some((x) => !x.ttl && keyText(x.text) === keyText(m.text))
  )
    return false
  if (
    m.auto &&
    (((m.kind === "角色关系" || m.kind === "提取候选") && !m.pinned) ||
      (m.truth !== "用户陈述" && !m.pinned) ||
      m.room !== r.id)
  )
    return false
  if (r.kind === "private" && c.isolatedPrivate && (m.scope === "global" || m.room !== r.id)) return false
  if (m.scope === "global") return !m.owner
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
export class MemoryEngine {
  constructor(
    public db: Store,
    public api: Gateway,
  ) {}
  save(room: Room, msg: Message, n: Note) {
    const owner = msg.author || (room.kind === "private" ? room.members[0] : "")
    const now = Date.now(),
      time = msg.time || now
    if (n.ttl && time + n.ttl <= now) return
    const active = this.db
      .rows<Memory>(
        "select body from docs where kind='memories' and json_extract(body,'$.room')=? and json_extract(body,'$.owner')=?",
        room.id,
        owner,
      )
      .filter(
        (x) =>
          x.room === room.id &&
          x.owner === owner &&
          (x.scope === "room" || (x.scope === "private" && room.kind === "private")),
      )
    const similar = (x: Memory) =>
      x.kind === n.kind && keyText(x.text) === keyText(n.text) && (!msg.author || x.slot === n.slot)
    if (active.some((x) => x.source === msg.id && similar(x))) return
    const existing = active.filter(
      (x) => x.valid && x.truth !== "已过时" && (similar(x) || (n.slot && x.slot === n.slot)),
    )
    if (
      existing.some(
        (x) =>
          ((!x.expires || x.expires > now) && (!x.auto || x.pinned)) ||
          (this.db.message(x.source)?.time || x.created) > time,
      )
    )
      return
    const same = existing.find((x) => similar(x) && x.auto && !x.pinned)
    for (const x of existing)
      if (x !== same) this.db.put("memories", { ...x, valid: false, truth: "已过时", updated: now })
    if (n.ttl === 0) return
    this.db.put("memories", {
      ...memoryDefaults,
      provenance: msg.author ? "self" : "user",
      id: same?.id || id(),
      auto: true,
      room: room.id,
      owner,
      scope: !msg.author && room.kind === "private" ? "private" : "room",
      kind: n.kind,
      text: n.text,
      source: msg.id,
      people: n.peer ? [n.peer] : [],
      created: same?.created || time,
      updated: time,
      truth: msg.author ? "角色自述" : "用户陈述",
      slot: n.slot,
      importance: n.explicit ? 95 : msg.author ? 55 : 75,
      expires: n.ttl ? time + n.ttl : 0,
      confidence: msg.author ? 65 : 95,
    })
  }
  local(r: Room, rows: Message[], reject = new Set<string>()) {
    const cast = this.db.all("characters")
    for (const m of rows) {
      if (m.room !== r.id || m.state !== "done" || m.story || m.excluded || this.db.meta("manual:" + m.id))
        continue
      if (m.author && !this.db.settings.dynamics) continue
      const notes = m.author
        ? developments(m, r, cast, m.link === "reply" && m.reply ? this.db.message(m.reply) : undefined)
        : userNotes(m.text)
      for (const note of notes) if (!reject.has(m.id + "\n" + note.text)) this.save(r, m, note)
    }
  }
  async extract(c: Context, force = false) {
    const r = c.room!,
      s = this.db.settings,
      k = "processed:" + r.id
    if (!force && !s.autoMemory) return
    const prev = this.db.meta(k) || {}
    const rows = this.db
      .rows<Message>(
        "select body from messages where room=? and seq>coalesce((select seq from messages where room=? and id=?),0) order by seq",
        r.id,
        r.id,
        force ? "" : prev.id || "",
      )
      .filter((m) => m.state === "done" && !m.excluded && !m.story && !this.db.meta("manual:" + m.id))
    if (
      !rows.length ||
      (!force &&
        !s.onEnd &&
        rows.length < s.every &&
        Date.now() - (prev.time || rows[0].time) < s.minutes * 60000 &&
        tokens(rows.map((m) => m.text).join("")) < s.recent)
    )
      return
    const reject = new Set<string>()
    const profile =
      r.kind === "private" && this.db.get("characters", r.members[0])?.isolatedPrivate
        ? undefined
        : this.db.get("profiles", s.extract)
    if (profile) {
      // A configured helper can vet short claims, never insert generated prose.
      const candidates = rows
        .filter((m) => !m.author)
        .slice(-30)
        .flatMap((m) => userNotes(m.text).map((n) => ({ m, n })))
        .filter((x) => !x.n.explicit && !x.n.ttl)
        .slice(-12)
      if (candidates.length && (!c.round || c.round.requests < (c.round.requestCap || s.requests)))
        try {
          const output = await this.api.call({ ...profile, stream: false }, c, "提取", {
            system:
              "仅选值得保留的明确用户事实、偏好或共同约定。排除临时动作、转述、玩笑、推测及虚构。仅返回从0开始的序号 JSON 数组，可为空。",
            history: [{ role: "user", content: JSON.stringify(candidates.map((x) => x.n.text)) }],
          })
          c.signal.throwIfAborted()
          const indices = JSON.parse(output.trim())
          if (!Array.isArray(indices) || !indices.every((i) => Number.isInteger(i) && candidates[i]))
            throw Error("提取格式错误")
          candidates.forEach(({ m, n }, i) => {
            if (!indices.includes(i)) reject.add(m.id + "\n" + n.text)
          })
        } catch {
          c.signal.throwIfAborted()
          c.round?.errors.push("记忆筛选未完成，保留本地提取结果")
        }
    }
    c.signal.throwIfAborted()
    if (!this.db.get("rooms", r.id)) return
    this.db.transaction(() => {
      this.local(r, profile ? rows.filter((m) => this.db.message(m.id)?.text === m.text) : rows, reject)
      this.db.set(k, { id: rows.at(-1)!.id, time: Date.now() })
    })
  }
  async recall(
    ctx: Context,
    query: string,
    skip: Set<string>,
    speakers: string[] = [],
    cut?: { time: number; ids: Set<string> },
  ) {
    const s = this.db.settings,
      hit = this.db.matches(query)
    const candidates = this.db
      .all("memories")
      .filter(
        (m) =>
          (!cut ||
            (m.updated <= cut.time && (!m.source || m.room !== ctx.room!.id || cut.ids.has(m.source)))) &&
          allowed(m, ctx.room!, ctx.actor!) &&
          (!isDynamic(m) || s.dynamics) &&
          (!skip.has(m.source) || m.pinned || !m.auto) &&
          !(m.auto && m.source && this.db.message(m.source)?.story),
      )
    const embeddable = candidates.filter((m) => !m.owner && !isDynamic(m) && m.scope !== "private")
    const vec = ctx.room?.kind === "private" ? undefined : this.db.get("profiles", s.embed)
    let q: number[] = [],
      factor = new Map<string, number>()
    const canEmbed = () => !ctx.round || ctx.round.requests + 1 < (ctx.round.requestCap || s.requests)
    if (vec && embeddable.length && canEmbed()) {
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
        for (const m of embeddable) {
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
      (isDynamic(m) && m.kind === "短期情绪" ? 42 : 0) +
      (m.pinned ? 1000 : 0) +
      (hit.has(m.id) ? 40 : 0) +
      Math.min(40, overlap(m.text, query) * 6) +
      m.importance * 0.45 +
      m.confidence * 0.15 +
      25 / (1 + (Date.now() - m.updated) / 864000000) +
      (factor.get(m.id) || 0) * 60
    const now = Date.now()
    const chosen = new Set<string>()
    let states = 0
    return candidates
      .filter((m) => {
        if (m.pinned) return true
        const related = relevant(m.text, query) > 0 || (factor.get(m.id) || 0) > 0.62
        if (isDynamic(m))
          return (
            related ||
            m.kind === "短期情绪" ||
            (m.kind === "角色关系" &&
              m.people.some(
                (k) => speakers.includes(k) || query.includes(this.db.get("characters", k)?.name || "\0"),
              )) ||
            (m.kind === "未完想法" && !query.trim() && now - m.updated < day)
          )
        if (!m.auto) return related || (m.kind === "庭院文化" && m.importance >= 70)
        return related || m.kind === "临时情景" || m.slot === "叫"
      })
      .sort((a, b) => rank(b) - rank(a))
      .filter((m) => {
        const key = m.kind + ":" + m.people.join(",") + ":" + keyText(m.text)
        if (chosen.has(key)) return false
        if (isDynamic(m) && !m.pinned && states++ >= 3) return false
        chosen.add(key)
        return true
      })
      .slice(0, s.recall)
  }
}
