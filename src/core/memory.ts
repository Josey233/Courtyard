import { Store, id, terms, tokens } from "./db"
import { Gateway, type Context } from "./gateway"
import { developments, keyText, topicClues, topicWords, userNotes, type Note, day } from "./dynamics"
import { isDynamic, memoryDefaults, type Memory, type Message, type Room, type Character } from "../types"
// Never offer credentials or account identifiers to the optional extractor.
// Old private notes stay visible to their owner, without automatic recall.
function privateText(text: string) {
  return /(?:sk-[\w-]{4,}|api.?key|密码|密钥|令牌|bearer\s|账[号户]|帐号|用户名|登录名|注册名|邮箱|手机号|(?:网站|平台)注册|[\w.+-]+@[\w.-]+\.\w+|(?:^|\D)1[3-9]\d{9}(?!\d))/i.test(text)
}
export function allowed(m: Memory, r: Room, c: Character) {
  if (m.auto && privateText(m.text)) return false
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
    m.provenance !== "extract" &&
    (((m.kind === "角色关系" || m.kind === "提取候选") && !m.pinned) ||
      (m.truth !== "用户陈述" && !m.pinned) ||
      m.room !== r.id)
  )
    return false
  if (m.auto && m.provenance === "extract" && m.room !== r.id) return false
  if (r.kind === "private" && c.isolatedPrivate && (m.scope === "global" || m.room !== r.id)) return false
  if (m.scope === "global") return !m.owner
  if (m.scope === "private")
    return r.kind === "private" && m.owner === c.id && r.members.length === 1 && r.members[0] === c.id
  return m.scope === "room" && m.room === r.id && (!m.owner || m.owner === c.id)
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
// A model can select a passage, but cannot rewrite it or assign its author.
// Mask quotes before selection so that repeating someone's words isn't an endorsement.
function evidence(m: Message) {
  if (privateText(m.text)) return ""
  return m.text
    .slice(0, 800)
    .replace(
      /(?:^|\n)\s*>[^\n]*|「[^」]*(?:」|$)|“[^”]*(?:”|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)|`[^`]*(?:`|$)/gu,
      "…",
    )
}

export class MemoryEngine {
  constructor(
    public db: Store,
    public api: Gateway,
  ) {}
  save(room: Room, msg: Message, n: Note, provenance = "") {
    if (privateText(msg.text) || privateText(n.text)) return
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
      provenance: provenance || (msg.author ? "self" : "user"),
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
      importance: n.explicit ? 95 : msg.author ? 55 : n.kind === "临时情景" ? 72 : 75,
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
    const semanticRows: { msg: Message; kind: string; quote: string; slot: string; peer?: string }[] = []
    let usedSemantic = false
    const profile =
      r.kind === "private" && this.db.get("characters", r.members[0])?.isolatedPrivate
        ? undefined
        : this.db.get("profiles", s.extract)
    if (profile) {
      const recentRows = rows.slice(-16).filter((m) => !privateText(m.text))
      const userRows = recentRows.filter((m) => !m.author)
      const candidates = userRows
        .flatMap((m) => userNotes(m.text).map((n) => ({ m, n })))
        .filter((x) => !x.n.explicit && !x.n.ttl)
        .slice(-12)
      const userRaw = userRows
        .map((m) => m.text.trim())
        .join("")
        .replace(/[\s\p{P}]/gu, "")
      const matchedText = userRows
        .flatMap((m) => userNotes(m.text).map((n) => n.text))
        .join("")
        .replace(/[\s\p{P}]/gu, "")
      const residualLen = Math.max(0, userRaw.length - matchedText.length)
      const canCall = !c.round || c.round.requests < (c.round.requestCap || s.requests)
      if (canCall && candidates.length && residualLen < 16) {
        try {
          const output = await this.api.call({ ...profile, stream: false }, c, "提取", {
            system:
              "仅选值得保留的明确用户事实、偏好或共同约定。排除临时动作、转述、玩笑、推测及虚构。仅返回从0开始的序号 JSON 数组，可为空。",
            history: [{ role: "user", content: JSON.stringify(candidates.map((x) => x.n.text)) }],
          })
          c.signal.throwIfAborted()
          const cleaned = output.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")
          const indices = JSON.parse(cleaned)
          if (!Array.isArray(indices) || !indices.every((i) => Number.isInteger(i) && candidates[i]))
            throw Error("提取格式错误")
          candidates.forEach(({ m, n }, i) => {
            if (!indices.includes(i)) reject.add(m.id + "\n" + n.text)
          })
        } catch {
          c.signal.throwIfAborted()
          c.round?.errors.push("记忆筛选未完成，保留本地提取结果")
        }
      } else if (canCall && residualLen >= 16) {
        const transcript = recentRows.map((m, i) => ({
          source: i + 1,
          speaker: m.author ? m.name : "用户",
          text: evidence(m),
        }))
        try {
          const output = await this.api.call({ ...profile, stream: false }, c, "提取", {
            system:
              '只选换个话题、过一段时间仍值得记住的原话，返回 JSON 数组，最多三条，无则 []。格式 {"source":1,"kind":"用户偏好"|"临时情景"|"共同经历"|"庭院文化"|"角色印象","quote":"该条中连续完整的原句，80字以内","peer":"印象对象的名字","slot":"可选"}。前四类只摘用户亲口确认的事。偏好指稳定习惯和明确的长期取向。作品内容、假设中的身份、分工和创作方案只属于当前话题，确需续聊可选临时情景。角色印象只摘角色本人明确评价另一成员的原句，含对方名字。略过玩笑、转述、推测和个人标识。source 填原消息序号，不要改写。',
            history: [{ role: "user", content: JSON.stringify(transcript) }],
          })
          c.signal.throwIfAborted()
          const cleaned = output.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")
          const parsed = JSON.parse(cleaned)
          if (!Array.isArray(parsed)) throw Error("提取格式错误")
          if (parsed.length && parsed.every((i) => Number.isInteger(i) && candidates[i])) {
            candidates.forEach(({ m, n }, i) => {
              if (!parsed.includes(i)) reject.add(m.id + "\n" + n.text)
            })
          } else {
            const allowedKinds = new Set(["临时情景", "用户偏好", "共同经历", "庭院文化", "角色印象"])
            for (const item of parsed) {
              if (semanticRows.length >= 3) break
              if (!item || typeof item !== "object") continue
              const kind = String(item.kind || "")
              if (!Number.isInteger(item.source) || !allowedKinds.has(kind)) continue
              const msg = recentRows[item.source - 1]
              const quote = typeof item.quote === "string" ? item.quote.trim() : ""
              if (!msg || !!msg.author !== (kind === "角色印象") || !quote || quote.length > 80) continue
              if (msg.author && !r.members.includes(msg.author)) continue
              if (
                privateText(quote) ||
                !transcript[item.source - 1].text.includes(quote) ||
                !msg.text.includes(quote)
              )
                continue
              const slot = typeof item.slot === "string" ? item.slot.trim().slice(0, 24) : ""
              if (privateText(slot) || (item.peer != null && typeof item.peer !== "string")) continue
              semanticRows.push({ msg, kind, quote, slot, peer: item.peer })
            }
            usedSemantic = true
          }
        } catch {
          c.signal.throwIfAborted()
          c.round?.errors.push("记忆提取未完成，保留本地提取结果")
        }
      }
    }
    c.signal.throwIfAborted()
    if (!this.db.get("rooms", r.id)) return
    this.db.transaction(() => {
      const intact = profile
        ? rows.filter((m) => {
            const current = this.db.message(m.id)
            return (
              current &&
              current.text === m.text &&
              current.author === m.author &&
              current.room === r.id &&
              current.state === "done" &&
              !current.story &&
              !current.excluded &&
              !this.db.meta("manual:" + m.id)
            )
          })
        : rows
      if (usedSemantic) {
        // Always persist explicit "记住..." notes and local dynamic state updates.
        const cast = this.db.all("characters")
        for (const m of intact) {
          if (m.author) {
            if (this.db.settings.dynamics) {
              for (const note of developments(
                m,
                r,
                cast,
                m.link === "reply" && m.reply ? this.db.message(m.reply) : undefined,
              ))
                this.save(r, m, note)
            }
          } else {
            for (const note of userNotes(m.text).filter((n) => n.explicit)) this.save(r, m, note)
          }
        }
        const roomMembers = cast.filter((ch) => r.members.includes(ch.id))
        for (const { msg, kind, quote, slot, peer } of semanticRows) {
          if (!intact.includes(msg)) continue
          if (msg.author) {
            if (!this.db.settings.dynamics || !peer || !quote.includes(peer)) continue
            const targets = roomMembers.filter((ch) => ch.name === peer)
            if (targets.length !== 1 || targets[0].id === msg.author) continue
            const target = targets[0].id
            this.save(
              r,
              msg,
              {
                kind: "角色关系",
                text: msg.name + "说过「" + quote + "」",
                slot: "state:印象:" + target,
                ttl: 30 * day,
                peer: target,
              },
              "self",
            )
          } else {
            const ep = kind === "临时情景"
            this.save(
              r,
              msg,
              {
                kind,
                text: "用户说过「" + quote + "」",
                slot: slot ? (ep ? "ep:" : "") + slot : "",
                ttl: ep ? 5 * day : undefined,
              },
              "extract",
            )
          }
        }
      } else {
        this.local(r, intact, reject)
      }
      this.db.set(k, { id: rows.at(-1)!.id, time: Date.now() })
    })
  }
  async recall(
    ctx: Context,
    query: string,
    skip: Set<string>,
    speakers: string[] = [],
    cut?: { time: number; ids: Set<string> },
    closedAt?: number,
    previous = "",
  ) {
    const s = this.db.settings
    if (!s.recall) return []
    // A pasted document contains many incidental matches. Use its framing text
    // to recall personal notes. The original itself stays in the conversation.
    if (query.length > 1200) query = query.slice(0, 180) + " " + query.slice(-180)
    const hit = this.db.matches(query)
    const candidates = this.db
      .all("memories")
      .filter(
        (m) =>
          (!cut ||
            (m.updated <= cut.time && (!m.source || m.room !== ctx.room!.id || cut.ids.has(m.source)))) &&
          allowed(m, ctx.room!, ctx.actor!) &&
          !(
            closedAt &&
            m.auto &&
            !m.pinned &&
            m.updated < closedAt &&
            (m.kind === "临时情景" || m.slot?.startsWith("state:印象:"))
          ) &&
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
    // A lone ambiguous bigram across unrelated notes is a weak signal on
    // a long query. Keep direct short lookups, names and vector matches.
    const words = topicWords(query)
    // A name in a new group question is weak evidence for an unrelated
    // episode about a member. Keep names for actual relationship memories.
    const names = ctx.room!.members.map((k) => this.db.get("characters", k)?.name.toLowerCase() || "")
    const { phrases, short } = topicClues(query, names)
    // The preceding user turn may corroborate a weak match, never start a lookup.
    const prior = topicClues(previous, names).short
    const frequency = new Map<string, number>()
    const matches = new Map<string, string[]>()
    let hasPhrase = false
    for (const m of candidates) {
      const parts = terms(m.text).split(" ")
      let shared: string[]
      if (m.provenance === "extract" && !m.pinned) {
        const text = m.text.toLowerCase()
        shared = [...phrases].filter((w) => /^[a-z\d_]/.test(w) ? parts.includes(w) : text.includes(w))
        if (shared.length) hasPhrase = true
        shared.push(...parts.filter((w) => short.has(w)))
        if (shared.length === 1 && shared[0].length === 2) {
          const extra = parts.find((w) => w !== shared[0] && prior.has(w))
          if (extra) shared.push(extra)
        }
      } else {
        shared = parts.filter(
          (w) => words.has(w) && !(m.kind === "临时情景" && m.auto && !m.pinned && names.includes(w)),
        )
      }
      matches.set(m.id, shared)
      if (m.pinned && m.always) continue
      for (const w of shared) frequency.set(w, (frequency.get(w) || 0) + 1)
    }
    const rank = (m: Memory) =>
      (isDynamic(m) && m.kind === "短期情绪" ? 42 : 0) +
      (m.pinned ? (m.always ? 1500 : 1000) : 0) +
      (hit.has(m.id) ? 40 : 0) +
      Math.min(40, matches.get(m.id)!.length * 6) +
      m.importance * 0.45 +
      m.confidence * 0.15 +
      25 / (1 + (Date.now() - m.updated) / 864000000) +
      (factor.get(m.id) || 0) * 60
    const now = Date.now()
    // Don't resurrect the last scenes on a fresh subject. A vague request
    // to continue can still use the most recent episode across a long gap.
    const continuation =
      /^(?:后来呢|然后呢|(?:上回|上次|刚才|之前)(?:说到哪|聊到哪)?|还记得|接着聊)[吗呢啦了啊？?！!。~～\s]*$/u.test(
        query.trim(),
      )
    const episode =
      continuation &&
      candidates
        .filter((m) => m.kind === "临时情景" && now - m.updated <= 2 * day)
        .sort((a, b) => b.updated - a.updated)[0]
    const chosen = new Set<string>()
    let states = 0, retrieved = 0
    return candidates
      .filter((m) => {
        // Pinning protects a fact from replacement and raises its rank.
        // Sending the same fact in every conversation is a separate choice.
        if (m.pinned && m.always) return true
        if (m === episode) return true
        const shared = matches.get(m.id)!
        // A short subject can bridge topics when it points to a single note.
        // Prefer a direct phrase over competing loose associations.
        const allowSingle = m.pinned || (m.provenance === "extract"
          ? !hasPhrase && short.size <= 5
          : !m.slot?.startsWith("state:印象:"))
        const related =
          shared.length >= (m.provenance === "extract" && words.size > 100 ? 4 : 2) ||
          shared.some((w) => words.size <= 5 || w.length > 2 || (allowSingle && frequency.get(w) === 1)) ||
          (factor.get(m.id) || 0) > 0.62
        if (isDynamic(m))
          return (
            related ||
            m.kind === "短期情绪" ||
            (m.kind === "角色关系" &&
              m.people.some(
                (k) =>
                  (speakers.includes(k) && !m.slot?.startsWith("state:印象:")) ||
                  query.includes(this.db.get("characters", k)?.name || "\0"),
              )) ||
            (m.kind === "未完想法" && !query.trim() && now - m.updated < day)
          )
        return related || m.slot === "叫"
      })
      .sort((a, b) => rank(b) - rank(a))
      .filter((m) => {
        const key = m.kind + ":" + m.people.join(",") + ":" + keyText(m.text)
        if (chosen.has(key)) return false
        if (isDynamic(m) && !m.pinned && states++ >= 3) return false
        if (!(m.pinned && m.always) && retrieved++ >= s.recall) return false
        chosen.add(key)
        return true
      })
  }
}
