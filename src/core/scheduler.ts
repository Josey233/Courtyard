import { MediaEngine } from "./mediaEngine"
import { Clauses } from "./speech"
import { drawTag, rejectsImage, isImageRequest, withoutDraw } from "../media"
import { gmRequest, parsePlan } from "./gm"
import { bind, type Character, type Message, type Room, type Round, type WaitClock } from "../types"
import { id, Store, terms } from "./db"
import { affinity, endsBanter } from "./dynamics"
import { isDynamic } from "../types"
import { allowed, MemoryEngine } from "./memory"
import { Gateway, type Context } from "./gateway"
import { activeStart, context, lookBack } from "./context"
import { forbidsSearch } from "../search"

import {
  castFor,
  closesStory,
  controlStory,
  inStory,
  opensStory,
  present,
  recordStory,
  replay,
  witnesses,
} from "./story"
type Action = {
  text?: string
  image?: string
  reply?: string
  only?: string[]
  limit?: number
  redo?: string
  more?: boolean
  discussion?: "旁听" | "独立讨论"
  seconds?: number
  requests?: number
  cost?: number
}
type Live = { round: Round; control: AbortController; current?: Message; who: string; clock?: WaitClock }
function aliases(c: Character) {
  return [c.name, c.nick, ...c.aliases.split(/[,，、\s]+/)].filter(Boolean)
}
function unquoted(text: string) {
  return text.replace(/(?:^|\n)\s*>[^\n]*|"[^"]*"|「[^」]*」|“[^”]*”|《[^》]*》|\x60[^\x60]*\x60/g, (s) =>
    " ".repeat(s.length),
  )
}
// Only the speaker sees the conversation. A router with one line of context
// can safely close a bare acknowledgement, not an apparent change of subject.
function canLeaveQuiet(text: string) {
  const s = unquoted(text).trim()
  return (
    /^(?:嗯+|哦+|好[的吧]?|行[吧]?|收到|知道了|谢谢|谢啦|就这样|先这样|回见|晚安|ok)[~～。！!，,\s]*$/iu.test(
      s,
    ) || /(?:不用|不必|别|不要)(?:再)?(?:回复?|回答|说话|接话)|保持安静/u.test(s)
  )
}
export function mentionsAll(text: string) {
  return /(?:^|[\s，,。！？!?、；;：:])[@＠](?:所有成员|所有人|全体成员|全体|all)(?=$|[\s，,。！？!?、；;：:])/iu.test(
    unquoted(text),
  )
}
export function callsEveryone(text: string) {
  const s = unquoted(text).trim()
  if (!s || declinesAll(s)) return false
  if (individualTurns(s)) return true
  if (
    /^(?:大家|各位|全员|大伙儿?|你们(?:几个|几个家伙|五个|几位)?)[，,\s]*(?:早上好|早安|早呀|早啊|上午好|中午好|午安|下午好|晚上好|晚安|新年好|过年好|好[呀啊哇嘛]?|哈喽|嗨|hi|hello)[！!~～。.\s]*$/iu.test(
      s,
    )
  )
    return true
  if (
    /^(?:大家|各位|全员|大伙儿?|你们(?:几个|五个|几位)?)?[，,\s]*(?:都在吗|全员在线吗|都在线吗|人齐了吗|都出来|全员集合|出来冒泡|都冒泡)[？?！!~～。\s]*$/u.test(
      s,
    )
  )
    return true
  if (
    /^(?:请|麻烦|来[，,\s]*)?(?:大家|各位|你们(?:几个|五个)?|所有人|全员|大伙儿?)[，,\s]*(?:都|一起|分别|轮流|依次)[来给我\s]*(?:说说|讲讲|聊聊|说一下|回答|回复|发表|投票|出个|表个态|打个招呼|报个到|冒个泡)/u.test(
      s,
    )
  )
    return true
  return /(?:每个人|每人|大家每人都|全员都|所有人都|你们几个都|你们五个都|各位都|都出来).{0,8}(?:说|答|回|来一个|起一个|投一票|表个态|冒泡|聊聊|发表)/u.test(
    s,
  )
}
function declinesAll(s: string) {
  return /(?:不用|不必|不需要|不要|别让|并非).{0,6}(?:每|各|全员|大家|所有人)|(?:大家|各位|所有人|你们|全员)(?:都)?(?:别|不用|不必|不要)|只让|只请|其他人.*(?:别|不要|沉默)/u.test(
    s,
  )
}
function individualTurns(s: string) {
  return /(?:每人|每个(?:人|成员)|一人(?=一)|(?:你们(?:[一二三四五六七八九十\d]+个|几个)?|大家|各位|全员|所有人)\s*各(?:自)?)(?:都|再|各自?|只|分别|轮流|必须|需要|可以|\s)*(?:接|答|回|说|讲|写|出|猜|选|投|一句|一个)/u.test(
    s,
  )
}
// A finite invitation lives in the conversation that made it. No room mode,
// counters to restore or guessing how many turns a free-form game should last.
function gameTurn(history: Message[], trigger: Message) {
  const thread = [...history.filter((x) => x.state === "done" && !x.excluded && !x.story), trigger]
  const asks = thread
    .slice(Math.max(activeStart(thread), thread.findLastIndex(endsBanter)))
    .filter((x) => !x.author)
  for (let i = asks.length - 1; i >= 0; i--) {
    const text = unquoted(asks[i].text).trim()
    if (
      declinesAll(text) ||
      /(?:^|[！!，,。\s])(?:算了|不玩|停一下|先停|结束游戏|换个?话题|跳出|退出|回到现实|游戏结束|到此为止|暂停|只让|只请|仅让)/u.test(
        text,
      )
    )
      break
    if (!individualTurns(text) && !mentionsAll(text)) continue
    const count = text.match(/(?<![第0-9一二三四五六七八九十])([1-9]|10|[一二两三四五六七八九十])\s*轮/u)?.[1]
    if (!count || !individualTurns(text)) break
    const total = Number(count) || "零一二三四五六七八九十".indexOf(count.replace("两", "二"))
    const index = asks.length - 1 - i + Number(/第[一1]轮|第[一1]题/u.test(text))
    if (index <= total) return { rule: asks[i], index, total }
    break
  }
}
// A character mentioned in the story is not necessarily being addressed.
function addressees(members: Character[], text: string, peer = false) {
  const names = members
    .flatMap((c) => aliases(c).map((name) => ({ name, c })))
    .filter((x) => x.name)
    .sort((a, b) => b.name.length - a.name.length)
  const ids = new Set<string>()
  const source = unquoted(text)
  const start = /(?:[\s，,。！？!?、；;：:]|请|让|叫|轮到)$/u
  const command =
    /^\s*[,，:：、]?\s*(?:你|请|快|先|来|走(?!了)|跟(?:着|上|我)|别|去(?!了)|上前|退|留|站|看(?!见|到)|帮|回答|回复|说说|负责|听我|怎么想|觉得呢|在吗|[?？!！]|$)/u
  for (let i = 0; i < source.length; i++) {
    const at = source[i] === "@" || source[i] === "＠"
    if (!at && i && !start.test(source.slice(Math.max(0, i - 2), i))) continue
    const pos = i + Number(at)
    const found = names.find((x) => source.startsWith(x.name, pos))
    if (!found) continue
    let end = pos + found.name.length
    const group = [found.c.id]
    while (!at) {
      const sep = source.slice(end).match(/^\s*(?:、|和|与|还有|跟|，|,)\s*/u)
      if (!sep) break
      const next = names.find((x) => source.startsWith(x.name, end + sep[0].length))
      if (!next) break
      group.push(next.c.id)
      end += sep[0].length + next.name.length
    }
    const tail = source.slice(end)
    const vocative = !i && /^\s*[,，:：！!]/u.test(tail)
    // A peer can hand over the floor without typing @. Mere commentary on
    // someone (even "X，你真厉害") does not oblige them to answer.
    const invite =
      /^\s*[,，:：！!]*\s*(?:你[^，,。！!\n]*[？?]|你(?:呢|来|说|觉得|怎么|选|猜|看)|说说|请|帮我|换你|轮到你|要不要|敢不敢|怎么看)/u.test(
        tail,
      )
    if (at || (peer ? invite : vocative || command.test(tail) || invite)) group.forEach((id) => ids.add(id))
    i = end - 1
  }
  return [...ids]
}
// "从某人开始" reserves only the opening, leaving the rest of the floor open.
function firstSpeaker(members: Character[], text: string) {
  const start = unquoted(text).match(
    /(?:^|[\s，,。！？!?；;：:~～])(?:先)?从\s*([^，,。！？!?；;：:\n]+?)\s*(?:开始|先来|说起)(?:吧|啦)?(?=$|[\s，,。！？!?；;：:~～])/u,
  )
  if (start) return members.find((c) => aliases(c).includes(start[1]))?.id
}
const topicMatch = 19
function score(
  c: Character,
  text: string,
  latest: string,
  recent: Message[],
  called: boolean,
  quoted?: string,
  daily = false,
) {
  const last = recent.at(-1),
    words = terms(c.interests + " " + c.personality + " " + c.bio).split(" ")
  const topic = words.filter(
    (w) => w.length >= 2 && (daily ? text : text + latest).toLowerCase().includes(w),
  ).length
  // A long reply creates many incidental matches. It can interest someone,
  // but shouldn't by itself obligate the next person to speak.
  const peerInterest =
    daily && latest && c.add
      ? Math.min(16, words.filter((w) => w.length >= 2 && latest.toLowerCase().includes(w)).length * 4)
      : 0
  const referred = aliases(c).some((n) => unquoted(text).includes(n))
  const count = recent.filter((x) => x.author === c.id).length
  const relevance =
    (referred ? 28 : 0) +
    (called ? 160 + c.priority : 0) +
    (quoted === c.id ? 140 : 0) +
    Math.min(75, topic * topicMatch)
  return {
    c,
    called,
    relevance,
    rank:
      relevance +
      peerInterest +
      (daily && latest ? (c.active + c.interrupt) * 0.3 : c.active * 0.6) +
      (last?.author === c.id && !/(大家|你们|各位|有谁|有人|还有谁)/u.test(text) ? 12 : 0) -
      count * 8 +
      Math.random() * 20,
  }
}
const silent = "[[SILENT]]"
function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
function visible(text: string, others: string[], selfName = "") {
  // Hide a standalone control response (including its streaming prefix).
  // A mention in ordinary prose or code is part of the message.
  const s = text.trim()
  if (!s || silent.startsWith(s) || lookBack.startsWith(s)) return ""
  let value = text.replace(/^\s*\[(?:本人|群聊成员|回应对象|本轮用户|用户|GM 旁白)[^\]]*\]\s*/u, "")
  if (selfName) {
    value = value.replace(new RegExp("^\\s*" + escapeRegExp(selfName) + "[：:]\\s*"), "")
  }
  for (const name of ["用户", ...others])
    for (const colon of ["：", ":"]) {
      if (value.trimStart().startsWith(name + colon)) return ""
      value = value.split("\n" + name + colon)[0]
    }
  return value
}
export class Scheduler {
  live = new Map<string, Live>()
  media: MediaEngine
  memory: MemoryEngine
  get debug() {
    return this.api.debug
  }
  constructor(
    public db: Store,
    public api: Gateway,
    public change: (room: string) => void = () => {},
  ) {
    this.memory = new MemoryEngine(db, api)
    this.media = new MediaEngine(db, api, change)
  }
  stop(room?: string, reason = "已中断") {
    for (const [key, l] of this.live)
      if (!room || room === key) {
        l.control.abort()
        this.media.stop({ room: key })
        if (l.current?.text && this.db.message(l.current.id)?.state === "writing")
          this.db.write({ ...l.current, state: "partial" })
        this.finish(l, reason)
      }
  }
  finish(l: Live, state: string) {
    if (this.live.get(l.round.room) !== l) return
    if (this.db.settings.debug)
      this.debug.event(l.round.room, l.round.id, state, { 已提交: l.round.spoken.slice() })
    l.round.state = state
    l.round.end = Date.now()
    this.db.put("rounds", l.round)
    this.live.delete(l.round.room)
    this.change(l.round.room)
  }
  async run(key: string, action: Action) {
    const room = this.db.get("rooms", key),
      s = this.db.settings
    if (!room) throw Error("找不到聊天")
    const redo = action.redo ? this.db.message(action.redo) : null
    if (action.redo && (!redo?.author || redo.ruling || redo.room !== key)) throw Error("无法重新生成此消息")
    if (redo && !room.members.includes(redo.author)) throw Error("这位角色已离开群聊")
    if (redo && (!inStory(room, redo) || redo.excluded)) throw Error("不能重新生成其他场景或剧情外的消息")
    const ref = action.reply ? this.db.message(action.reply) : undefined
    if (action.reply && (ref?.room !== key || ref.state !== "done" || ref.excluded || !inStory(room, ref)))
      throw Error("引用不属于当前聊天")
    this.stop(key)
    const limit = redo || action.more ? 1 : Math.max(1, Math.min(Math.floor(action.limit || s.replies), 50))
    const mode = action.discussion
    let requestCap = mode ? Math.min(s.requests, Math.max(1, action.requests || s.requests)) : s.requests
    const costCap = mode ? Math.min(s.roundCost || Infinity, action.cost || s.roundCost || 0) : s.roundCost
    const round: Round = {
      mode,
      requestCap,
      costCap,
      id: id(),
      room: key,
      state: "进行中",
      start: Date.now(),
      end: 0,
      spoken: [],
      limit,
      left: limit,
      requests: 0,
      errors: [],
    }
    const l: Live = { round, control: new AbortController(), who: "选择发言者" }
    const signal = l.control.signal
    this.live.set(key, l)
    const durationMs =
      (mode ? Math.max(1, Math.min(action.seconds || s.seconds, s.seconds)) : s.seconds) * 1000
    const timer = setTimeout(() => {
      if (this.live.get(key) === l) this.stop(key, "回合超时")
    }, durationMs)
    const check = () => {
      signal.throwIfAborted()
      if (this.live.get(key) !== l) throw Error("回合已更换")
    }
    const trace = (what: string, data: Record<string, unknown> = {}) => {
      if (s.debug && this.db.settings.debug)
        this.debug.event(key, round.id, what, { 上下文版本: this.db.revision(key), ...data })
    }
    const ctx: Context = { room, round, signal, deadline: round.start + durationMs }
    try {
      let text = action.text?.trim() || ""
      const userImage = action.image ? this.media.storeAsset(action.image, "image") : ""
      const attachments = userImage ? [{ kind: "image", path: userImage }] : undefined
      if (mode && (!text || !Number.isFinite(costCap) || costCap <= 0 || room.kind !== "group"))
        throw Error("讨论需要群聊、主题和正数费用上限")
      if (room.kind === "group" && !room.story && !room.paused && opensStory(text))
        controlStory(this.db, room, "start")
      const ending = !!room.story && closesStory(text)
      const history = this.db.history(key, redo ? -1 : 60)
      let previous = (
        redo
          ? history.slice(
              0,
              history.findIndex((x) => x.id === redo.id),
            )
          : history
      )
        .filter((x) => x.state === "done" && !x.excluded && inStory(room, x))
        .slice(-12)
      let last = previous.at(-1)
      const trigger: Message | undefined =
        text || attachments
          ? {
              hosted: !!room.story?.gm && !ending && !mode && requestCap > 1,
              story: room.story?.id,
              id: id(),
              room: key,
              round: round.id,
              author: "",
              name: "我",
              text,
              time: Date.now(),
              reply: action.reply,
              ...(attachments ? { attachments } : {}),
              state: "done",
            }
          : undefined
      if (trigger) {
        recordStory(this.db, room, trigger)
        this.db.transaction(() => {
          this.db.write(trigger)
          if (ending) controlStory(this.db, room, "end")
          else if (room.story) this.db.put("rooms", room)
        })
        if (ending || (room.story && /^(?:开始情景模拟|开启情景模拟|\/scene|\/rp)[！。!]*$/i.test(text))) {
          this.finish(l, "已结束")
          return round
        }
      }
      if (!text && !attachments) text = last?.text || ""
      const roundPrompt = trigger
        ? trigger.text
        : redo
          ? this.db.history(key).findLast((x) => !x.author && x.round === redo.round)?.text || ""
          : previous.findLast((x) => !x.author)?.text || ""
      if (!room.story && forbidsSearch(roundPrompt)) ctx.noSearch = true
      const quoted = action.reply ? this.db.message(action.reply)?.author : ""
      room.updated = Date.now()
      this.db.put("rooms", room)
      this.db.put("rounds", round)
      this.change(key)
      let members = castFor(this.db, room)
      const roster = members
      trace("开始调度", { 用户消息: trigger?.id, 引用: ref?.id, 重答: redo?.id })
      if (room.story && !trigger && !last && !redo) {
        this.finish(l, "已结束")
        return round
      }
      let only = redo ? [redo.author] : action.only?.length ? action.only : null
      const openGroup = !only && !mode && !room.story?.gm && room.kind === "group" && !!trigger
      const allExplicit = openGroup && mentionsAll(text)
      const addressed = trigger && !mode && room.kind === "group" ? addressees(members, text) : []
      const opener =
        openGroup && !room.story && !addressed.length && !ref ? firstSpeaker(members, text) : undefined
      const game =
        openGroup && !room.story && !addressed.length && !ref && trigger
          ? gameTurn(history, trigger)
          : undefined
      const openFloor = openGroup && !room.story && !canLeaveQuiet(text)
      let allMode =
        allExplicit || (openGroup && !addressed.length && (game ? game.index > 0 : callsEveryone(text)))
      const autoDirected = !only && !allMode && addressed.length > 0
      if (game?.index) ctx.game = { rule: game.rule.id, index: game.index, total: game.total }
      if (
        !only &&
        !allMode &&
        !mode &&
        trigger &&
        /只有|只让|仅让|单独|独自|只要|仅限|只请|(?:只|仅)\s*[@＠]|其他人.*(?:别|不要|沉默)|一个人回|只.*(?:发言|回答|回复)/.test(
          text,
        )
      ) {
        let targets = members.filter((c) => addressed.includes(c.id))
        if (!targets.length)
          targets = members.filter((c) => aliases(c).some((n) => unquoted(text).includes(n)))
        if (targets.length) only = targets.map((c) => c.id)
        else if (quoted) only = [quoted]
      }
      // A single addressee can invite another member. Don't fill a silence
      // or bypass an exclusive request with a random speaker.
      let relay = !only && !allMode && addressed.length === 1 && (!room.story || /[@＠]/.test(text))
      if (autoDirected) only = addressed
      let planned = false
      if (trigger?.hosted && room.story?.gm) {
        const gmMessage = id()
        ctx.version = this.db.revision(key)
        l.who = "GM · 裁定剧情"
        l.clock = { kind: "first", at: Date.now() }
        this.change(key)
        let plan: ReturnType<typeof parsePlan> | undefined
        try {
          const { model, prompt } = gmRequest(this.db, room, members, only)
          const raw = await this.api.call(
            model,
            { ...ctx, message: gmMessage, signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]) },
            "主持",
            prompt,
          )
          check()
          plan = parsePlan(raw, room, members, trigger)
        } catch {
          check()
          round.errors.push("GM 未返回有效裁定，本轮改用本地判断。请检查主持模型或连接")
          trigger.hosted = false
          recordStory(this.db, room, trigger, members)
          this.db.transaction(() => {
            this.db.write(trigger)
            this.db.put("rooms", room)
          })
        }
        l.clock = undefined
        if (plan) {
          planned = true
          relay = false
          const { speakers, ...facts } = plan
          const narration: Message = {
            ...facts,
            id: gmMessage,
            room: key,
            round: round.id,
            story: room.story.id,
            author: "gm",
            name: "游戏主持",
            state: "done",
            time: Date.now(),
          }
          recordStory(this.db, room, narration, members)
          this.db.transaction(() => {
            this.db.write(narration)
            this.db.put("rooms", room)
          })
          only = only || speakers
          this.change(key)
        }
      } else if (trigger && room.story?.gm && !mode) round.errors.push("请求上限不足，本轮使用本地判断")
      if (only && room.story) {
        for (const c of members.filter((c) => only!.includes(c.id) && !present(room, c.id)))
          round.errors.push(c.name + " · " + room.story.cast[c.id] + "，不在当前场景")
      }
      members = members
        .filter(
          (c) =>
            present(room, c.id) &&
            !room.muted.includes(c.id) &&
            (!only || relay || only.includes(c.id)) &&
            (!action.more || last?.author !== c.id),
        )
        .filter((c) => {
          const m = this.db.get("profiles", c.profile)
          if (!m || !this.db.get("providers", m.provider)?.enabled) {
            round.errors.push(c.name + " 的连接不可用")
            return false
          }
          return true
        })
      if (action.more && members.length) {
        // A manual hand-off is one local draw, independent of topic ranking and the optional judge.
        const next = members[Math.floor(Math.random() * members.length)]
        members = [next]
        only = [next.id]
      }
      const enableAllMode = (firstId?: string) => {
        allMode = true
        relay = false
        // "Each of you" gives everyone the same prompt. Sequential games
        // and ordinary conversation keep seeing newly committed replies.
        const rule = unquoted(game?.rule.text ?? text)
        ctx.separate =
          !room.story &&
          /各自|分别|独立作答|各说|每人.*(?:说|想法|意见)|投票|各投一票/u.test(rule) &&
          !/依次|按顺序|上一[个人位]|接上|接着上/u.test(rule)
        const ids = members.map((c) => c.id)
        only = firstId && ids.includes(firstId) ? [firstId, ...ids.filter((x) => x !== firstId)] : ids
        const needed = ids.length
        if (needed > round.limit) {
          const diff = needed - round.limit
          round.limit = needed
          round.left += diff
        }
        const minReqs = Math.max(requestCap, round.requests + needed + 3)
        if (minReqs > requestCap) {
          requestCap = minReqs
          round.requestCap = requestCap
        }
      }
      if (allMode && members.length) enableAllMode(opener)
      if (!members.length && !round.errors.length && !planned)
        round.errors.push(
          room.story
            ? "暂无在场成员可发言，可继续叙述或调整在场状态"
            : "没有可用成员，请检查禁言、连接和角色绑定",
        )
      if (mode && members.length < 2) throw Error("讨论需要至少两位可用成员")
      let drew = false
      const requested = !!trigger && !mode && isImageRequest(text)
      if (
        requested &&
        this.media.room(key).mode !== "关闭" &&
        !members.some((c) => this.media.actors[c.id]?.image.enabled)
      )
        round.errors.push("当前发言人还未启用生图，请在角色能力里配置")
      const states =
        s.dynamics && !room.story && !mode && !only && s.memory && s.recall
          ? this.db.all("memories").filter((x) => isDynamic(x) && x.room === room.id)
          : []
      const tried = new Map<string, number>()
      const daily = !mode && !room.story
      let expanded = false
      let passed = false

      while (round.left > 0 && round.requests < requestCap) {
        check()
        const version = this.db.revision(key)
        const fresh = () => {
          check()
          if (this.db.revision(key) !== version) throw Error("聊天记录已变化，停止旧回合")
        }
        ctx.version = version
        ctx.validate = fresh
        if (!redo) {
          previous = this.db
            .history(key, 60)
            .filter((x) => x.state === "done" && !x.excluded && inStory(room, x) && x.id !== trigger?.id)
            .slice(-12)
          last = previous.at(-1)
        }
        const latest = round.spoken.length ? last?.text || "" : ""
        const invited =
          latest && !allMode && !planned && (!only || relay) && (daily || /[@＠]/.test(latest))
            ? addressees(roster, latest, true)
            : []
        let recent = previous
        if (daily && trigger) {
          const thread = [...previous.filter((x) => x.round !== round.id), trigger]
          recent = previous.slice(Math.max(activeStart(thread), thread.findLastIndex(endsBanter)))
        }
        const independent = mode === "独立讨论" && members.some((x) => !tried.has(x.id))
        const once = planned || independent || allMode || (!relay && (autoDirected || (daily && only)))
        const perMember = once ? 1 : mode ? limit : s.each
        const candidates = members
          .filter((c) => present(room, c.id))
          .filter((c) => !relay || (tried.size === 0 ? addressed.includes(c.id) : invited.includes(c.id)))
          .filter(
            (c) => (tried.get(c.id) || 0) < perMember && (s.consecutive || round.spoken.at(-1) !== c.id),
          )
          .map((c) => {
            const x = score(
              c,
              text,
              latest,
              recent,
              invited.includes(c.id),
              round.spoken.length ? undefined : quoted,
              daily,
            )
            const interest = affinity(
              states.filter((m) => allowed(m, room, c)),
              daily ? text : text + " " + latest,
            )
            x.rank += interest
            x.relevance += interest
            if (
              requested &&
              !drew &&
              this.media.room(key).mode !== "关闭" &&
              this.media.actors[c.id]?.image.enabled
            )
              x.rank += 500
            return x
          })
          .sort((a, b) =>
            planned || allMode
              ? only!.indexOf(a.c.id) - only!.indexOf(b.c.id)
              : autoDirected && !relay
                ? addressed.indexOf(a.c.id) - addressed.indexOf(b.c.id)
                : b.rank - a.rank,
          )
        if (!candidates.length) {
          trace("无可接话成员")
          break
        }
        const first = !round.spoken.length
        const opening = first && !only && !passed && opener
        if (opening && !candidates.some((x) => x.c.id === opening)) {
          trace("指定的开场成员不可用")
          break
        }
        // Manual selection limits who may speak. A direct address still chooses the opener within it.
        const selectedOpener =
          first && daily && action.only?.length && addressed.length
            ? candidates.find((x) => x.c.id === addressed[0])
            : undefined
        let pick =
          selectedOpener ||
          (first && !only && !mode && candidates.find((x) => x.c.id === (opening || quoted))) ||
          candidates[0]
        let judged = false
        let suggested: string | undefined
        let join = !!mode || first || pick.called || !!only || (!daily && pick.relevance >= 55)
        const judge = this.db.get("profiles", s.judge)
        if (
          !mode &&
          !room.story?.gm &&
          s.mode !== "经济" &&
          judge &&
          round.requests + 1 < requestCap &&
          !only &&
          !(first && passed) &&
          !pick.called &&
          !(first && quoted) &&
          !opening &&
          (candidates.length > 1 || !first)
        ) {
          try {
            const allowAllJudge =
              first &&
              room.kind === "group" &&
              !allMode &&
              !game &&
              /^(?:请问|问问|请|那)?(?:大家|你们|各位|诸位|大伙|所有人|全员|每人)/u.test(unquoted(text).trim()) &&
              !declinesAll(unquoted(text))
            // Judge a possible pause from the exchange itself. Bios help pick an
            // opener, but also give reasons to chime in on almost any subject.
            const handBack = daily && s.mode === "自然" && !first
            const choices = candidates.map((x, i) => ({
              序号: i + 1,
              名字: x.c.name,
              简介: handBack ? undefined : x.c.bio || undefined,
              兴趣: handBack ? undefined : x.c.interests?.slice(0, 80) || undefined,
            }))
            const answer = await this.api.call({ ...judge, stream: false }, ctx, "调度", {
              system: first
                ? "从候选中选一位想接话的朋友，只回数字序号。明确收尾回 0。" +
                  (allowAllJudge ? "只有明确邀请每位成员各自回答才回 ALL。" : "")
                : handBack
                  ? "这段朋友群聊停在这里自然吗？接住了随口的分享、包袱已经落地或该等用户时，回 0。还有值得接下去的碰撞、玩笑或推演，就回最想接话的朋友的序号。只回一个数字。"
                  : "朋友群聊，谁对刚才的话还有自己的想法，想接着聊、试试或追问？只回数字序号。只剩附和、重复或等用户回答时回 0。",
              history: [
                {
                  role: "user",
                  content: JSON.stringify({
                    候选: choices,
                    本轮用户: trigger ? (trigger.text || "[用户发送了一张图片]").slice(-1000) : undefined,
                    上一位: first && recent.at(-1)?.author ? recent.at(-1)?.name : undefined,
                    引用: ref && [ref.name, ref.text.slice(-300)],
                    本轮已回应: round.spoken.length
                      ? previous
                          .filter((x) => x.round === round.id)
                          .map((x) => [
                            x.name,
                            x.text.length > 540 ? x.text.slice(0, 300) + "…" + x.text.slice(-230) : x.text,
                          ])
                      : [],
                  }),
                },
              ],
            })
            check()
            const trimmed = answer.trim()
            const allHit = allowAllJudge ? trimmed.match(/^ALL(?:\s*[:：]\s*(\d+))?$/i) : null
            const n = Number(trimmed)
            if (allHit) {
              judged = true
              const k = allHit[1] ? Number(allHit[1]) : 0
              if (k && candidates[k - 1]) pick = candidates[k - 1]
              enableAllMode(pick.c.id)
              join = true
            } else if (candidates[n - 1]) {
              // A nomination counts as one topic match. Keep the local
              // willingness, recent participation and random tie-break.
              const suggestion = candidates[n - 1]
              suggested = suggestion.c.id
              judged = !daily || suggestion.rank + topicMatch >= pick.rank
              if (judged) pick = suggestion
              // A declined nomination needn't oblige a different friend to speak.
              join = !handBack || judged
            } else if (
              trimmed === "0" &&
              (!first || (!quoted && !requested && !openFloor)) &&
              (!first || (room.kind === "group" && candidates.every((x) => x.c.silent)))
            ) {
              // Only high autonomy can override a hand-off to the user.
              if (first || !daily || s.mode !== "高自主") {
                trace("调度模型选择停下")
                break
              }
              trace("按成员兴趣判断接话")
            } else if (trimmed === "0" && first) trace("首位候选自行判断是否接话")
          } catch (e) {
            check()
            round.errors.push("调度：" + (e as Error).message)
          }
        }
        fresh()
        const c = pick.c
        if (!join) {
          let chance =
            c.add || c.debate || pick.relevance > 0
              ? ((s.mode === "高自主" ? 0.9 : s.mode === "经济" ? 0 : 0.5) * (c.active + c.interrupt)) / 150
              : 0
          if (daily && s.mode !== "经济")
            chance =
              (chance + Math.min(0.55, pick.relevance / 120)) /
              (1 + Math.max(0, round.spoken.length - 1) * (s.mode === "高自主" ? 0.25 : 0.85))
          if (Math.random() >= chance) {
            trace("自然停下", { 候选: c.id })
            break
          }
        }
        tried.set(c.id, (tried.get(c.id) || 0) + 1)
        const relayToLast = !independent && pick.called
        const followPeer = daily && !first && !only && !!last?.author && last.author !== c.id
        const target = redo
          ? redo.reply
          : relayToLast || followPeer
            ? last?.id
            : trigger?.id ||
              (daily && !action.more ? previous.findLast((x) => !x.author)?.id : undefined) ||
              last?.id
        trace("选择发言者", {
          候选: candidates.map((x) => x.c.id),
          调度建议: suggested,
          选择: c.id,
          回应: target,
          依据: judged
            ? followPeer
              ? "调度模型接续群聊"
              : "调度模型"
            : planned
              ? "主持"
              : relayToLast
                ? "成员转交"
                : opening || addressed.includes(c.id)
                  ? "用户点名"
                  : first && quoted === c.id
                    ? "引用"
                    : only
                      ? "指定"
                      : "自然接话",
        })
        const messageId = redo?.id || id()
        const profile = this.db.get("profiles", c.profile)!
        const m = bind(c, profile),
          who: Context = {
            ...ctx,
            target,
            message: messageId,
            actor: c,
            addressed:
              planned ||
              allMode ||
              !!opening ||
              relayToLast ||
              addressed.includes(c.id) ||
              only?.length === 1,
            onAttempt: (start: number, model?: string, recovering?: boolean, temporary?: boolean) => {
              if (this.live.get(key) !== l) return
              draft.model = model
              draft.temporary = temporary
              l.clock = { kind: "first", at: start }
              l.who = c.name + (recovering ? " · 原模型补答中" : temporary ? " · 临时使用 " + model : "")
              this.change(key)
            },
            onSearch: () => {
              if (this.live.get(key) !== l || l.clock?.kind !== "first") return
              l.who = c.name + " · 正在查资料"
              this.change(key)
            },
            notifyWait: (message: string, until: number) => {
              if (this.live.get(key) !== l) return
              l.who = c.name + " · " + message
              l.clock = { kind: "retry", at: until }
              this.change(key)
            },
          }
        l.who = c.name
        this.change(key)
        const draft: Message = {
          hosted: redo?.hosted ?? (planned || (!trigger && !!room.story?.gm)),
          story: room.story?.id,
          audience: room.story ? witnesses(room) : undefined,
          id: redo ? id() : messageId,
          room: key,
          round: round.id,
          author: c.id,
          name: c.name,
          text: "",
          time: Date.now(),
          reply: target,
          link: redo ? redo.link : relayToLast || (trigger && !followPeer) ? "reply" : "follow",
          state: "writing",
        }
        let buffer = ""
        const cfg = this.media.actors[c.id]
        const policy = this.media.room(key)
        const art =
          cfg?.image.enabled &&
          !drew &&
          !redo &&
          !mode &&
          trigger &&
          !rejectsImage(text) &&
          policy.mode !== "关闭" &&
          (requested || policy.mode === "自主")
        const clauses = new Clauses()
        let spoken = 0
        const narrate = (s: string, done = false) => {
          if (!this.media.canTalk(draft) || redo) return
          for (const part of clauses.take(s, done)) {
            if (++spoken > this.media.limits.voiceLimit) break
            void this.media.say(c, draft, part, cfg, signal)
          }
        }
        const others = room.members
          .filter((x) => x !== c.id)
          .map((k) => this.db.get("characters", k)?.name || "")
          .filter(Boolean)
        try {
          const generate = async () => {
            const detail = await context(this.db, this.memory, who, m, redo?.id, independent, expanded)
            fresh()
            if (art) {
              delete detail.prompt.stable
              detail.prompt.system +=
                "\n" +
                (requested ? "用户已明确要求作画，简短回应并" : "只有确实有必要插图时才") +
                "在最后单独写 [[DRAW:画面描述]]，只描述可见画面，不放私密信息。这个标记会实际调用绘图服务。"
            }
            if (s.debug) {
              const { prompt, ...meta } = detail
              who.snapshot = meta
            }
            const answer = await this.api.call(m, who, "聊天", detail.prompt, (chunk) => {
              fresh()
              buffer += chunk
              const content = visible(art ? withoutDraw(buffer) : buffer, others, c.name)
              if (content.trim() && l.clock?.kind === "first") {
                draft.firstMs = Math.max(0, Date.now() - l.clock.at)
                l.clock = undefined
                l.who = c.name + " · 正在输入"
                if (redo) this.change(key)
              }
              if (content && !redo) {
                draft.text = content
                narrate(content)
                l.current = draft
                this.db.write(draft)
                this.change(key)
              }
            })
            fresh()
            draft.search = who.search
            return { answer, folded: detail.folded }
          }
          const firstResult = await generate()
          let answer = firstResult.answer
          const folded = firstResult.folded
          if (folded && answer.trim() === lookBack && !l.current) {
            trace("按需回看先前聊天", { 角色: c.id, 折叠: folded })
            expanded = true
            buffer = ""
            l.who = c.name + " · 正在回看前文"
            l.clock = undefined
            this.change(key)
            answer = (await generate()).answer
          }
          const idea = art ? answer.match(drawTag)?.[1]?.trim() : ""
          const prompt = art ? idea || (requested ? text.replace(/^\/draw\s*/i, "") : "") : ""
          const final =
            visible(art ? withoutDraw(answer) : answer, others, c.name).trim() ||
            (prompt ? "我来画一张。" : "")
          if (final) narrate(final, true)
          if (final) {
            const message = { ...draft, text: final, state: "done" as const }
            if (redo) {
              message.id = redo.id
              message.reply = redo.reply
              message.time = redo.time
              this.db.set("summary:" + key, null)
              for (const x of this.db.all("memories").filter((x) => x.auto && x.source === redo.id))
                this.db.put("memories", { ...x, valid: false, updated: Date.now() })
            }
            if (room.story) {
              this.db.transaction(() => {
                if (redo) {
                  message.corrections = redo.corrections
                  this.db.write(message)
                  replay(this.db, room)
                } else {
                  recordStory(this.db, room, message)
                  this.db.write(message)
                  this.db.put("rooms", room)
                }
              })
              last = message
            } else last = this.db.write(message)
            l.current = undefined

            round.spoken.push(c.id)
            round.left--
            this.db.put("rounds", round)
            trace("提交回复", { 消息: last.id, 发言者: c.id })
            this.change(key)
            if (prompt && this.media.room(key).mode === policy.mode) {
              drew = true
              l.who = c.name + " · 正在绘制"
              l.clock = undefined
              this.change(key)
              try {
                await this.media.attach(c, last, prompt, signal)
              } catch (e) {
                check()
                round.errors.push(c.name + " · 生图：" + (e as Error).message)
              }
              check()
            }
          } else {
            if (l.current) this.db.db.prepare("delete from messages where id=?").run(draft.id)
            trace(answer.trim() === silent ? "角色沉默" : "未得到可见文字", { 角色: c.id })
            if (answer.trim() === silent && !who.addressed && !mode && !only) {
              if (!openFloor || passed || !first) break
              // The first speaker can pass an open question to one other
              // member. A second pass closes it, even in a large room.
              passed = true
              tried.set(c.id, s.each)
            }
            if (who.addressed) round.errors.push(c.name + "：本轮未给出可见回复")
          }
        } catch (e) {
          check()
          trace("未提交回复", { 角色: c.id, 消息: draft.id })
          round.errors.push(c.name + "：" + (e as Error).message)
          if (l.current && this.db.message(l.current.id)?.state === "writing")
            this.db.write({ ...l.current, state: "partial" })
          fresh()
          tried.set(c.id, mode ? limit : s.each)
        }
        l.clock = undefined
        l.who = c.name
        l.current = undefined
        this.change(key)
      }
      if (round.left > 0 && round.requests >= requestCap) round.errors.push("本轮请求次数已用尽")
      check()
      l.who = "整理记忆"
      this.change(key)
      ctx.validate = undefined
      ctx.version = this.db.revision(key)
      if (!redo && !room.story) await this.memory.extract(ctx)
      check()
      this.finish(l, "已结束")
    } catch (e) {
      if (!signal.aborted) {
        round.errors.push((e as Error).message)
        this.finish(l, "已停止")
      }
    } finally {
      clearTimeout(timer)
    }
    return round
  }
}
