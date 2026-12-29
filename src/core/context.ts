import { createHash } from "node:crypto"
import { isDynamic } from "../types"
import { conversationHints } from "./comfort"
import { tokens, Store } from "./db"
import { inStory, scenePrompt, witnesses } from "./story"
import { MemoryEngine } from "./memory"
import type { Context } from "./gateway"
import type { Character, Profile, Line, Message } from "../types"
const two = (n: number) => String(n).padStart(2, "0")
function localStamp(d: Date) {
  return (
    d.getFullYear() +
    "-" +
    two(d.getMonth() + 1) +
    "-" +
    two(d.getDate()) +
    " " +
    two(d.getHours()) +
    ":" +
    two(d.getMinutes())
  )
}
export function localClock(d: Date) {
  const offset = -d.getTimezoneOffset()
  const zone =
    "UTC" +
    (offset < 0 ? "-" : "+") +
    two(Math.floor(Math.abs(offset) / 60)) +
    ":" +
    two(Math.abs(offset) % 60)
  return "当前时间 " + localStamp(d) + " 星期" + "日一二三四五六"[d.getDay()] + " " + zone + "。"
}
function identity(c: Character, story: boolean) {
  const fields: [string, string][] = [
    ["昵称", c.nick],
    ["别名", c.aliases],
    ["简介", c.bio],
    ["身份", c.background],
    ["形象", c.look],
    ["性格", [c.persona, c.personality].filter((v, i, a) => v && (!i || !c.persona.includes(v)) && a.indexOf(v) === i).join("\n")],
    ["称呼", [c.address && `称用户为${c.address}`, c.others && `其他成员：${c.others}`].filter(Boolean).join("；")],
    ["说话方式", c.style],
    ["偏好", c.preference],
    ["情绪", c.emotion],
    ["兴趣", c.interests],
    ["与用户关系", c.bond],
    ["与群友关系", c.relations],
    ["篇幅", c.length === "自然" ? "" : c.length],
    ["注意", c.rules],
  ]
  const seen = new Set<string>()
  const lines: string[] = [`你是${c.name}。`]
  for (const [k, v] of fields) {
    const val = (v || "").trim()
    if (!val || seen.has(val)) continue
    seen.add(val)
    lines.push(`${k}：${val}`)
  }
  if (c.tease >= 75) lines.push("喜欢打趣。")
  else if (c.tease <= 5) lines.push("很少调侃。")
  if (!c.debate) lines.push("不主动争辩。")
  if (c.examples?.trim()) {
    lines.push("\n【说话感觉参考（只学语气和节奏，不要照搬原句）】\n" + c.examples.trim())
  }
  lines.push(
    story
      ? "\n只输出你自己的发言与动作，不要替别人发言，也不要加名字前缀或标签。"
      : "\n这是庭院里的日常聊天，像熟人在群里自然打字那样说话。聊现实话题按常识聊，聊到庭院和彼此日常时可以带点轻松的生活感，不必打破第四面墙，也别写成说明文。闲聊时不分条列点，也不用粗体，不强行总结或结尾反问。只输出你自己的消息内容，不要加名字前缀或标签。",
  )
  return lines.join("\n")
}
export const lookBack = "[[HISTORY]]"
// A pause is a retrieval boundary, not a topic classifier. A quote or a
// distinctive shared subject opens the earlier exchange without a second call.
export function activeStart(rows: Message[]) {
  for (let i = rows.length - 1; i > 0; i--) {
    const x = rows[i]
    if (!x.author && rows[i - 1].time > 0 && x.time - rows[i - 1].time >= 90 * 60000) return i
  }
  return 0
}
// Require contiguous evidence rather than adding up unrelated two-character
// matches from a long message. Indirect follow-ups can still ask to look back.
function previousTopic(earlier: Message[], query: string) {
  const normalized = query.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
  // Repeating an entire short utterance is poor evidence that the old
  // conversation is back. The same greeting can open many unrelated days.
  if (
    !normalized ||
    earlier.some((x) => !x.author && x.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === normalized)
  )
    return
  const grams = new Set<string>()
  for (const word of query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []) {
    for (let i = 0; i <= word.length - 3; i++) grams.add(word.slice(i, i + 3))
  }
  if (!grams.size) return
  return earlier.findLast((row) => {
    const body = row.text.toLowerCase()
    for (let i = 0; i <= body.length - 3; i++) if (grams.has(body.slice(i, i + 3))) return true
    return false
  })
}
function trim(text: string, max: number) {
  if (max <= 0) return ""
  if (tokens(text) <= max) return text
  let a = 0,
    b = text.length
  while (b - a > 1) {
    const n = Math.floor((a + b) / 2)
    if (tokens(text.slice(-n)) < max - 3) a = n
    else b = n
  }
  return a ? "…" + text.slice(-a) : ""
}
function excerpt(s: string, limit: number) {
  if (tokens(s) <= limit) return s
  const side = Math.max(0, Math.floor((limit - 6) / 2))
  let l = 0,
    h = Math.min(s.length, side * 3 + 1)
  while (h - l > 1) {
    const mid = (h + l) >> 1
    if (tokens(s.slice(0, mid)) <= side) l = mid
    else h = mid
  }
  return s.slice(0, l) + "…" + trim(s, side)
}
export async function context(
  db: Store,
  mem: MemoryEngine,
  ctx: Context,
  m: Profile,
  before?: string,
  independent = false,
  expanded = false,
) {
  const c = ctx.actor!,
    r = ctx.room!,
    s = db.settings
  const now = new Date()
  const memberNames = witnesses(r)
    .map((k) => db.get("characters", k)?.name)
    .filter(Boolean) as string[]
  // Keep the system prefix independent of the turn. Never reuse assembled prompts.
  const base =
    identity(c, !!r.story) +
    "\n当前" +
    (r.kind === "private" ? "私聊" : "群聊") +
    "成员：用户、" +
    memberNames.join("、") +
    "。" +
    (r.story ? scenePrompt(db, r) : "")
  let turnInfo = [
    r.story ? "" : localClock(now),
    !ctx.addressed && c.silent ? "不想插话或别人已经说到位时，可只返回 [[SILENT]]。" : "",
    independent
      ? "请先独立表达对主题的看法。"
      : ctx.round?.mode
        ? "正在进行有限讨论，请回应刚才的发言并围绕用户主题交流。"
        : "",
  ]
    .filter(Boolean)
    .join("\n")
  const budget = Math.min(
    m.context - m.max - 128,
    Math.floor(
      (c.input || s.input) * (s.contextMode === "经济" ? 0.5 : s.contextMode === "长上下文" ? 2 : 1),
    ),
  )
  const windowSize = before ? -1 : Math.max(500, Math.ceil(budget / 12) + 200)
  let rows = db.history(r.id, windowSize)
  const mayHaveOlder = rows.length === windowSize
  if (independent) rows = rows.filter((x) => !x.author || x.round !== ctx.round?.id)
  if (before) {
    const n = rows.findIndex((x) => x.id === before)
    if (n < 0) throw Error("原消息已变化")
    if (n >= 0) rows = rows.slice(0, n)
  }
  const seenHere = (x: Message) =>
    !x.excluded && inStory(r, x) && (!r.story || !x.audience || x.audience.includes(c.id))
  rows = rows.filter((x) => x.state === "done" && seenHere(x))
  const casual = !r.story && !independent && !ctx.round?.mode
  const fullCount = rows.length
  const eligible = rows
  let timeline = rows
  if (casual && s.gaps && mayHaveOlder) {
    for (const author of ["", c.id]) {
      if (rows.some((x) => x.author === author && x.round !== ctx.round?.id)) continue
      const prior = db.rows<Message>(
        "select body from messages where room=? and json_extract(body,'$.story') is null and json_extract(body,'$.state')='done' and coalesce(json_extract(body,'$.excluded'),0)=0 and json_extract(body,'$.author')=? and json_extract(body,'$.round')<>? order by seq desc limit 1",
        r.id,
        author,
        ctx.round?.id || "",
      )[0]
      if (prior) timeline = [prior, ...timeline]
    }
  }
  const split = casual && !expanded ? activeStart(rows) : 0
  let folded = 0
  let linked: Message | undefined
  if (split) {
    const earlier = rows.slice(0, split)
    const active = rows.slice(split)
    const question = active.findLast((x) => !x.author)
    linked =
      earlier.find((x) => x.id === question?.reply || x.id === ctx.target) ??
      previousTopic(earlier, question?.text || "")
    if (!linked && (!ctx.round || ctx.round.requests + 1 < (ctx.round.requestCap || s.requests))) {
      folded = split
      rows = active
    }
  }
  if (folded) turnInfo += "\n较早的聊天已收起。只有本句依赖缺失的上文才单独返回 " + lookBack + " 回看。"
  const hints = casual
    ? conversationHints(timeline, c.id, ctx.round?.id, s, r.kind === "group", now.getTime())
    : ""
  const live = turnInfo + (budget - tokens(base + turnInfo + hints) > 240 ? hints : "")
  const userNow = rows.findLast((x) => !x.author)
  const focus = ctx.target ? rows.find((x) => x.id === ctx.target) : undefined
  const latest = rows.at(-1)
  const anchor =
    casual && focus && userNow === focus && latest !== focus && latest?.author !== c.id
      ? "\n（上面这段是用户发起的，你直接按自己的想法回应即可）"
      : ""
  const room = budget - tokens(base + live + anchor) - 110
  if (room < 100) throw Error("人格或输出预留超过上下文空间，请调整预算")
  const visual = db.meta("mediaActors")?.[c.id]?.vision && room > 1400
  const currentRound = rows.at(-1)?.round
  const prevRound = rows.findLast((x) => x.round !== currentRound)?.round
  // Only carry the latest image from the current or immediately preceding round
  // so old pictures stop inflating token cost and breaking prefix cache.
  const latestImage = visual
    ? rows.findLast(
        (x) =>
          x.author !== c.id &&
          (x.round === currentRound || (!!prevRound && x.round === prevRound)) &&
          x.attachments?.some((a) => a.kind === "image"),
      )
    : undefined
  const quotedImage = visual && latestQuote()
  function latestQuote() {
    const id = rows
      .slice()
      .reverse()
      .find((x) => !x.author && x.round === ctx.round?.id)?.reply
    const msg = id && db.message(id)
    return msg && msg.room === r.id && seenHere(msg)
      ? msg.attachments?.find((a) => a.kind === "image")?.path
      : undefined
  }
  // Mark date boundaries only, keeping the chat history compact.
  const dates = new Map<string, string>()
  if (!r.story) {
    const today = localStamp(now).slice(0, 10)
    let previous = ""
    for (const x of rows) {
      if (x.author || !x.time) continue
      const stamp = localStamp(new Date(x.time))
      const day = stamp.slice(0, 10)
      if (day !== previous && (previous || day !== today)) dates.set(x.id, "[" + stamp + "] ")
      previous = day
    }
  }
  const clipped: string[] = []
  const selected = new Map<string, Line>()
  let recent = 0
  const turn = latest?.round
  const current = rows.filter((x) => x.round === turn)
  const quoteOf = userNow?.reply && rows.find((x) => x.id === userNow.reply)
  const actors = new Set([...r.members, ...rows.map((x) => x.author)].filter(Boolean))
  actors.add(c.id)
  const labels = new Map<string, string>()
  for (const actor of actors) {
    let n = 4
    while (
      n < actor.length &&
      [...actors].some((other) => other !== actor && other.startsWith(actor.slice(0, n)))
    )
      n++
    labels.set(actor, actor.slice(0, n))
  }
  const nameOwners = new Map<string, Set<string>>()
  for (const memberId of r.members) {
    const ch = db.get("characters", memberId)
    if (!ch) continue
    if (!nameOwners.has(ch.name)) nameOwners.set(ch.name, new Set())
    nameOwners.get(ch.name)!.add(ch.id)
  }
  for (const row of rows) {
    if (!row.author || row.ruling) continue
    if (!nameOwners.has(row.name)) nameOwners.set(row.name, new Set())
    nameOwners.get(row.name)!.add(row.author)
  }
  const duplicateNames = new Set(
    [...nameOwners.entries()].filter(([, owners]) => owners.size > 1).map(([name]) => name),
  )
  const shortId = (author: string) => labels.get(author) ?? author.slice(0, 8)
  const displayName = (author: string, name: string) =>
    duplicateNames.has(name) ? name + "#" + shortId(author) : name
  const sourceLabel = (x: Message) =>
    !x.author ? "用户" : x.ruling ? "GM 旁白" : displayName(x.author, x.name)
  const byId = new Map(rows.map((x) => [x.id, x]))
  const referenceOf = (x: Message) => {
    if (!x.reply) return
    const q = byId.get(x.reply) ?? db.message(x.reply)
    if (!q || q.room !== r.id || q.state !== "done" || !seenHere(q) || (before && !byId.has(q.id))) return
    return q
  }
  const label = (x: Message, prev?: Message) => {
    const q = referenceOf(x)
    let rel = ""
    if (q && (!x.author || q.id !== prev?.id || duplicateNames.has(q.name))) {
      const refName =
        q.author === c.id
          ? duplicateNames.has(q.name)
            ? "你自己(" + displayName(q.author, q.name) + ")"
            : "你"
          : sourceLabel(q)
      rel = !x.author ? "(引用 " + refName + ")" : x.link === "reply" ? "(回复 " + refName + ")" : ""
    }
    return (dates.get(x.id) || "") + sourceLabel(x) + rel + "："
  }
  const raw = (x: Message): Line => {
    const q = !x.author && referenceOf(x)
    const quote = q ? "（引文：" + excerpt(q.text, 160) + "）" : ""
    const image =
      visual &&
      ((quotedImage && x.reply && !x.author && x.round === ctx.round?.id) ||
        (!quotedImage && latestImage?.id === x.id))
    return {
      ...(image
        ? {
            image: db.meta(
              "asset:image:" + (quotedImage || x.attachments?.find((a) => a.kind === "image")?.path),
            ),
          }
        : {}),
      role: x.author === c.id ? "assistant" : "user",
      content:
        label(x) +
        (x.text ? x.text + quote : quote) +
        (x.attachments?.some((a) => a.kind === "image") ? (x.text || quote ? " [附图]" : "[附图]") : ""),
    }
  }
  function take(x: Message | undefined | string, max: number) {
    if (!x || typeof x === "string" || selected.has(x.id)) return
    const line = raw(x)
    const cap = Math.min(room - recent, Math.floor(max)) - 14
    const prefix = label(x)
    if (cap < tokens(prefix) + 6) return
    if (line.image && cap < 1024 + Math.min(110, tokens(line.content))) delete line.image
    const space = cap - (line.image ? 1024 : 0)
    if (tokens(line.content) > space) {
      line.content = prefix + excerpt(line.content.slice(prefix.length), space - tokens(prefix))
      clipped.push(x.id)
    }
    const cost = tokens(line.content) + 14 + (line.image ? 1024 : 0)
    if (cost > cap + 14) return
    selected.set(x.id, line)
    recent += cost
  }
  // Reserve space for the initiating user and latest exchange before filling backwards.
  const tail = latest?.author === c.id || !latest ? 34 : 0
  const usable = room - tail
  const userCap = userNow === latest ? usable : Math.max(100, Math.floor(usable * 0.45))
  take(userNow, userCap)
  if (userNow && !selected.has(userNow.id)) throw Error("本轮问题超出可用空间，请增加输入预算")
  const previous = rows.filter((x) => x.round !== turn && x !== userNow)
  const priorBudget = Math.min(
    s.recent * (s.contextMode === "长上下文" ? 2 : 1),
    Math.max(0, usable - recent),
  )
  const lastOther = previous.findLast((x) => x.author && x.author !== c.id)
  const stance = previous.findLast((x) => x.author === c.id)
  const priorAsk = previous.findLast((x) => !x.author)
  const reservePrevious = previous.length
    ? Math.min(priorBudget, Math.floor((usable - recent) * 0.25), 640)
    : 0
  const handoffs = current.filter((x) => x.author).reverse()
  for (const [i, x] of handoffs.entries()) {
    const left = usable - recent - reservePrevious
    take(x, left / Math.min(4, handoffs.length - i))
  }
  const ceiling = Math.min(usable, recent + priorBudget)
  const priority = [quoteOf, focus, linked, lastOther, stance, priorAsk].filter(
    (x): x is Message => !!x && typeof x !== "string" && !selected.has(x.id),
  )
  // Keep the parent questions behind a position or quotation when the thread spans rounds.

  for (const x of priority.slice()) {
    const parent = x.reply ? byId.get(x.reply) : undefined
    if (parent && !selected.has(parent.id) && priorBudget >= 750) priority.push(parent)
  }
  const unique = [...new Set(priority)]
  for (const [i, x] of unique.entries()) {
    const left = ceiling - recent
    const size = left / (unique.length - i)
    take(x, Math.max(size, Math.min(left - (unique.length - i - 1) * 90, Math.max(size, left * 0.55))))
  }
  for (const x of previous.slice().reverse()) {
    if (ceiling - recent < 35) break
    take(x, ceiling - recent)
  }
  const seen = new Set(selected.keys())
  const kept = rows.filter((x) => selected.has(x.id))
  // Only elide an adjacent quotation if its exact, uncut source and attribution remain.
  for (const [i, x] of kept.entries()) {
    if (
      !i ||
      x.author ||
      !x.reply ||
      x.reply !== kept[i - 1].id ||
      clipped.includes(x.reply) ||
      clipped.includes(x.id)
    )
      continue
    const line = selected.get(x.id)!
    const quote = "（引文：" + excerpt(kept[i - 1].text, 160) + "）"
    if (line.content.endsWith(quote)) {
      const compact = line.content.slice(0, -quote.length)
      recent -= tokens(line.content) - tokens(compact)
      line.content = compact
    }
  }
  const history: Line[] = []
  let insertAt = -1
  // Keep assistant messages clean without leaking internal speaker prefixes into user turns.
  for (const [i, x] of kept.entries()) {
    if (insertAt < 0 && (x.round === turn || x === userNow)) insertAt = history.length
    const line = selected.get(x.id)!
    const prevMsg = i > 0 ? kept[i - 1] : undefined
    const prev = history.at(-1)
    if (x.author === c.id) {
      const oldPrefix = label(x)
      if (line.content.startsWith(oldPrefix)) line.content = line.content.slice(oldPrefix.length)
      history.push(line)
      continue
    }
    const oldPrefix = label(x)
    const cleanPrefix = label(x, prevMsg)
    if (oldPrefix !== cleanPrefix && line.content.startsWith(oldPrefix)) {
      line.content = cleanPrefix + line.content.slice(oldPrefix.length)
    }
    // One transcript per turn: peer messages are attributed reactions inside
    // the user's turn, not a succession of new user instructions.
    if (
      casual &&
      x.author &&
      line.role === "user" &&
      prev?.role === "user" &&
      prevMsg?.round === x.round &&
      !line.image &&
      !prev.image
    ) {
      prev.content += "\n\n" + line.content
      continue
    }
    history.push(line)
  }
  if (!history.length || history.at(-1)?.role === "assistant") {
    history.push({ role: "user", content: "（轮到你接话了，不想说可回 [[SILENT]]）" })
    recent += 30
  }
  let free = Math.max(0, room - recent),
    facts = "",
    summary = ""
  if (!r.story && s.memory && s.recall && free > 0) {
    const shortTail =
      userNow && userNow.text.length < 18
        ? rows.findLast((x) => x.round !== turn && x !== userNow)?.text.slice(-80) || ""
        : ""
    const matches = await mem.recall(
      ctx,
      [
        userNow?.text || "",
        shortTail,
        quoteOf ? quoteOf.text.slice(-180) : "",
        focus && focus.author ? focus.text.slice(-220) : "",
      ]
        .filter(Boolean)
        .join(" "),
      seen,
      current.map((x) => x.author),
      before ? { time: db.message(before)!.time, ids: new Set(eligible.map((x) => x.id)) } : undefined,
    )
    for (const x of matches) {
      const peer = isDynamic(x) && x.people[0] ? db.get("characters", x.people[0])?.name : ""
      const next = isDynamic(x)
        ? "- " + (peer ? "对" + peer + "：" : x.kind === "短期情绪" ? "当下心情：" : "") + x.text + "\n"
        : "- " + (x.kind === "临时情景" ? "近期：" : "") + x.text + "\n"
      if (tokens(facts + next) <= Math.min(s.memory, free)) facts += next
    }
    free -= tokens(facts)
  }
  const old = rows.filter((x) => x.round !== turn && (!seen.has(x.id) || clipped.includes(x.id)))
  if (old.length && s.summary && free > 0) {
    const key = "summary:" + r.id,
      prev = db.meta(key)
    const digest =
      r.story || (r.kind === "private" && c.isolatedPrivate) ? undefined : db.get("profiles", s.digest)
    const lines = old.slice(-150).map((x) => ({
      name: x.author ? x.name + "#" + shortId(x.author) : "用户",
      value: excerpt(x.text, 100),
    }))
    const text = lines.map((x) => x.name + "：" + x.value).join("\n")
    const signature = createHash("sha256")
      .update(JSON.stringify([digest?.provider, digest?.model, lines]))
      .digest("hex")
    for (const { name, value } of lines.reverse()) {
      const left = Math.min(s.summary, free) - tokens(summary + name + "：\n")
      if (left < 10) break
      summary = name + "：" + excerpt(value, left) + "\n" + summary
    }
    if (digest && prev?.signature === signature && prev?.last === old.at(-1)?.id && prev.model === digest.id)
      summary = excerpt(prev.text, Math.min(s.summary, free))
    else if (digest && (!ctx.round || ctx.round.requests + 1 < (ctx.round.requestCap || s.requests))) {
      try {
        const output = await mem.api.call({ ...digest, stream: false }, ctx, "摘要", {
          system:
            "压缩历史，按说话者区分用户陈述、角色感受和推测。玩笑、表演与角色虚构的经历不作为现实事实。",
          history: [{ role: "user", content: text }],
        })
        ctx.signal.throwIfAborted()
        ctx.validate?.()
        summary = excerpt(output, Math.min(s.summary, free))
        db.set(key, { signature, model: digest.id, last: old.at(-1)?.id, text: output })
      } catch (e) {
        ctx.signal.throwIfAborted()
        ctx.round?.errors.push("摘要：" + (e as Error).message)
      }
    }
  }
  const reference = [
    facts && "你记得的事（记在心里自然聊天就行，别刻意背诵）：\n" + facts.trimEnd(),
    summary && "更早聊过的大致内容：\n" + summary.trimEnd(),
  ]
    .filter(Boolean)
    .join("\n\n")
  // Keep the latest question (including its quotes/images) and all handoffs after live metadata.
  if (insertAt < 0) insertAt = Math.max(0, history.length - 1)
  const metadata = [live, reference].filter(Boolean).join("\n\n")
  if (metadata) {
    const next = history[insertAt]
    if (next?.role === "user") next.content = metadata + "\n\n" + next.content
    else history.splice(insertAt, 0, { role: "user", content: metadata })
  }
  // Ensure transcripts start with a user turn for APIs like Anthropic Messages and Gemini.
  if (history[0]?.role === "assistant") {
    history.unshift({ role: "user", content: "（以下是此前的聊天记录）" })
    insertAt++
  }
  // Other members also travel as 'user' on most APIs. Keep chronological
  // order, but end on the actual addressee rather than an accidental handoff.
  if (anchor) history.at(-1)!.content += anchor
  const system =
    duplicateNames.has(c.name)
      ? base + `\n（群内有重名成员，你是 ${displayName(c.id, c.name)}。）`
      : base
  // Only describe the boundary. Selection, turn metadata, and the messages themselves stay intact.
  const prompt = { system, history, ...(casual ? {stable: Math.min(insertAt,history.length-1)} : {}) }
  return {
    prompt,
    base: system,
    summary,
    facts,
    selection: rows
      .filter((x) => seen.has(x.id))
      .map((x) => ({
        id: x.id,
        round: x.round,
        who: sourceLabel(x),
        reply: x.reply,
        clipped: clipped.includes(x.id),
      })),
    folded,
    omitted: fullCount - seen.size,
    windowLimited: mayHaveOlder,
    counts: {
      总预算: budget,
      人格环境: tokens(base + live + anchor),
      固定开头估算: tokens(base) + history.slice(0, insertAt).reduce((n, l) => n + tokens(l.content), 0),
      记忆: tokens(facts),
      摘要: tokens(summary),
      近况: recent,
    },
  }
}
