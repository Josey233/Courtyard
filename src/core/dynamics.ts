import type { Character, Memory, Message, Room } from "../types"
import { terms } from "./db"

export const day = 86400000
// Only explicit endings. A serious follow-up can still need the joke.
export function endsBanter(m: Message) {
  if (m.author) return false
  return /(?:^|[，,。！!；;\s])(?:(?:这场|这出|[\p{Script=Han}]{1,8}的)?(?:打趣|玩笑|互怼|玩闹|调侃|戏码)(?:就)?(?:到此为止|到这里|到这儿)|(?:别|不)(?:再)?(?:互怼|打趣|闹|拿我开玩笑)了)(?=$|[，,。！!；;~～\s])/u.test(
    m.text.trim(),
  )
}
export type Note = {
  text: string
  kind: string
  slot: string
  ttl?: number
  peer?: string
  explicit?: boolean
}
export function keyText(s: string) {
  return s.toLowerCase().replace(/[\s\p{P}]/gu, "")
}
const unsafe =
  /开玩笑|玩笑话|逗你|骗你的|哈哈哈|假如|假设|要是|如果|脑补|脑洞|想象|模拟|扮演|剧本|剧情|小说|虚构|人设|设定|梦见|我猜|也许|可能|据说|不要记|别记|不用记|忘掉|^>|[「」“”"\x60]|(?:密钥|密码|令牌|api.?key|sk-)/i
function clauses(text: string) {
  if (text.length > 1200 || unsafe.test(text)) return []
  return text
    .replace(/（[^）]*）|\([^)]*\)|\*[^*]*\*/g, " ")
    .split(/[。！!\n；;，,]/)
    .map((x) => x.trim().replace(/^(?:[@＠][^\s，,]+ +)+/, ""))
    .filter(
      (x) =>
        x.length >= 3 &&
        x.length <= 75 &&
        !/[?？]|什么|怎么|哪[个里儿]|是不是|能不能|是否|为什么|多少|[吗呢嘛]$|[:：]|^(?:他说|她说|你说)/.test(
          x,
        ),
    )
}
export function userNotes(text: string): Note[] {
  const notes: Note[] = []
  for (const raw of clauses(text)) {
    const s = raw.replace(/^(?:请|帮我)?(?:记住|记一下|别忘了?)(?:一下)?[ ]*/, "")
    const explicit = s !== raw
    if (
      s.length < 2 ||
      /我叫(?:了|个|外卖|车)|我喜欢(?:你|这|刚|今天)|我喜欢.+(?:刚才|这句|这次)|我(?:好|很)?喜欢你$/.test(
        s,
      ) ||
      /^(?:我)?(?:点头|摇头|挥手|笑了|摸了|伸手|转身|抱住)|^(?:刚才|今天)?我(?:在|正在)(?:吃|喝|看|玩)/.test(
        s,
      )
    )
      continue
    let kind = "用户偏好",
      slot = "",
      ttl = 0
    const field = s.match(/^我的([^，,。]{1,10}?)(?:现在|已经)?(?:变成|改成|换成|是|为)(.+)$/)
    const name = s.match(/^(?:以后叫我|我(?:现在)?(?:叫|改名叫))(.{1,16})$/)
    const like = s.match(/^我(?:现在|已经|一直|平时)?(?:不再|不)?(?:喜欢|偏爱|讨厌)(.+?)(?:了)?$/)
    if (/^(?:我们|大家|本群|庭院).*(?:暗号|群规|惯例|老梗|口头禅|传统|约定俗成)/.test(s)) {
      kind = "庭院文化"
      slot = s.includes("暗号") ? "群暗号" : ""
    } else if (/^(?:我们|大家|咱们).*(?:一起.+(?:了|过)|共同完成|上次|约好|完成了|经历过|曾经)/.test(s)) {
      kind = /今天|明天|今晚|这几天|这周|暂时|这次|这局|此刻/.test(s) ? "临时情景" : "共同经历"
      if (kind === "临时情景") ttl = 2 * day
    } else if (/今天|明天|今晚|这几天|这周|暂时|这次|这局|此刻/.test(s)) {
      if (!explicit && !/约好|约定|先叫我|暂时叫我|打算|计划/.test(s)) continue
      kind = "临时情景"
      ttl = 2 * day
    } else if (name) slot = "叫"
    else if (field) slot = field[1]
    else if (like) slot = "偏好:" + keyText(like[1])
    else if (/^我(?:最喜欢|住在|用的是)/.test(s)) slot = s.match(/^我(最喜欢|住在|用的是)/)![1]
    else if (
      !explicit &&
      !/^我(?:习惯|长期|对.+过敏|从不|每天都|一直|不吃|不喝|平时爱|从事|来自|生日是)/.test(s)
    )
      continue
    notes.push({ text: s, kind, slot, ttl: ttl || undefined, explicit })
  }
  return notes.slice(0, 3)
}

// Only the speaker's own short, unquoted statements can change their state.
export function developments(m: Message, r: Room, cast: Character[], reply?: Message): Note[] {
  if (!m.author || !r.members.includes(m.author) || m.story || m.excluded || m.state !== "done") return []
  const peers = cast.filter((c) => c.id !== m.author && r.members.includes(c.id))
  const notes = new Map<string, Note>()
  function add(kind: string, text: string, days: number, key = kind, peer = "") {
    if (!text || text.length > 46) return
    const slot = "state:" + key
    notes.set(slot, { kind, text, ttl: days * day, slot, peer })
  }
  const speaker = cast.find((c) => c.id === m.author)
  const selfNames = new Set(["本姑娘", "人家", "我自己"])
  // Only use self-references declared by this speaker, never other members' names.
  for (const field of [speaker?.persona, speaker?.style, speaker?.rules, speaker?.bio]) {
    for (const match of (field || "").matchAll(
      /自称(?:为)?[\s「“『"']*(本\p{Script=Han}{1,4})(?=$|[\s\p{P}])/gu,
    ))
      selfNames.add(match[1])
  }
  const prefixes = [...selfNames].sort((a, b) => b.length - a.length)
  // A quoted paragraph need not hide a separate first-person statement.
  // Keep block quotes, code and multiline quotations out of local extraction.
  const prose = m.text.replace(/```[\s\S]*?(?:```|$)|「[^」]*(?:」|$)|“[^”]*(?:”|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)/gu, "「」")
  for (const raw of prose.split(/\n+/).flatMap(clauses)) {
    const prefix = prefixes.find((name) => raw.startsWith(name))
    const s = (prefix ? "我" + raw.slice(prefix.length) : raw).replace(/[喵啦呀啊哦吧～~]+$/, "")
    const mood = s.match(
      /^我(?:现在|还是|还有点|有点|真的|突然|终于|很|好|真|挺|觉得|心里|心情|不再|已经|不|没|太|还){0,4}(开心|高兴|生气|难过|委屈|紧张|失落|害羞|烦躁|安心|兴奋|担心|沮丧|期待|吃醋|感动|放心|释然|松了口气)(?:了|多了|极了)?$/,
    )
    if (/^(?:我)?(?:没事了|气消了|已经缓过来了|心情平复了)$/.test(s)) {
      add("短期情绪", "平复", 0)
      continue
    }
    if (mood) {
      add("短期情绪", s.slice(1), 0.25)
      continue
    }
    const interest = s.match(
      /^我(?:最近|这几天|这阵子)(?:在|一直在|很|特别)?(?:研究|迷上了?|对(.+?)感兴趣|想学|沉迷)(.*)$/,
    )
    if (interest) {
      add("近期兴趣", interest[1] || interest[2], 14)
      continue
    }
    const pref = s.match(
      /^我(?:其实|一直|更|最|还是|现在)?(?:不再|不)?(?:喜欢|偏爱|讨厌)([^你他她]{1,25}?)(?:了)?$/,
    )
    if (pref) {
      add("自主偏好", s.slice(1), 90, "偏好:" + keyText(pref[1]))
      continue
    }
    const thought = s.match(/^我(?:还没想明白|还在琢磨|想回头再聊聊|下次想聊|还想弄清楚|还想研究)(.+)$/)
    if (thought) {
      add("未完想法", thought[1], 7)
      continue
    }
    if (/^我(?:终于|已经)?想明白了/.test(s)) {
      add("未完想法", "已想明白", 0)
      continue
    }
    if (/^我(?:还)?记得(?:我们|大家)(?:上次|一起|曾经)/.test(s)) {
      add("共同经历", s.slice(s.indexOf("记得") + 2), 30, "经历:" + keyText(s.slice(-12)))
      continue
    }
    const other =
      reply &&
      reply.room === r.id &&
      !reply.story &&
      !reply.excluded &&
      peers.find((c) => c.id === reply.author)
    if (other) {
      const nick = s.match(/^(?:我?以后|以后我)(?:就)?叫你(.{1,12})$/)
      if (nick) {
        add("角色关系", "习惯称呼「" + nick[1] + "」", 60, "称呼:" + other.id, other.id)
        continue
      }
      const reaction = s.match(
        /^(?:我觉得)?你(真靠谱|总是很细心|很可靠|很会照顾人|值得信任|太会接梗了|很有耐心|太冒失了)$/,
      )
      if (reaction) {
        add("角色关系", "印象：" + reaction[1], 60, "印象:" + other.id, other.id)
        continue
      }
    }
    const call = s.match(/^(?:我?以后|以后我)(?:就)?(?:称呼|称|叫)[@＠]?(.+?)(?:为|作|叫|[ ])(.{1,12})$/)
    const impression = s.match(/^我(?:发现|觉得|感觉|越来越觉得|一直觉得) ?[@＠]?(.{1,42})$/)
    if (!call && !impression) continue
    const subject = call?.[1] || impression![1]
    const hits = peers.filter((c) => (call ? subject === c.name : subject.startsWith(c.name)))
    if (hits.length !== 1) continue
    const peer = hits[0],
      detail = call?.[2] || subject.slice(peer.name.length).trim()
    if (!call && !/^(?:挺|很|真|好|太|特别|有点|比|越来越|总是|很会|是个|不太|靠谱|值得|其实)/.test(detail))
      continue
    add(
      "角色关系",
      call ? "习惯称呼「" + detail + "」" : "印象：" + detail,
      60,
      (call ? "称呼:" : "印象:") + peer.id,
      peer.id,
    )
  }
  return [...notes.values()].slice(0, 3)
}

export function topicWords(query: string) {
  return new Set(
    terms(query)
      .split(" ")
      .filter(
        (w) =>
          w.length >= 2 &&
          ![
            "喜欢",
            "我喜",
            "我最",
            "我的",
            "我们",
            "一起",
            "之前",
            "上次",
            "最近",
            "现在",
            "其实",
            "还是",
            "觉得",
            "今天",
            "明天",
            "这个",
            "那个",
            "想要",
            "真的",
            "好像",
            "特别",
            "有点",
            "可以",
            "自己",
          ].includes(w),
      ),
  )
}
// Retrieval only. Keep word boundaries when discarding conversational filler:
// two overlapping pieces of one connective are not two independent clues.
const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" })
const generic = new Set(
  "适合 专门 每天 那种 这种 那些 这些 最后 时间 用户 另外 一起 最终 不同 起来 事情 喜欢 认为 所有 正常 目前 应该 需要 地方 故事".split(" "),
)
export function topicClues(query: string, names: string[] = []) {
  let text = query.toLowerCase()
  for (const name of names) if (name) text = text.replaceAll(name.toLowerCase(), " ")
  const clean = text.replace(
    /[前昨今明后][天晚]|什么|之类|如果|甚至|比较|觉得|可能|一个|一种|但是|已经|怎么|是否|还有|虽然|感觉|突然|每个人?|几个|并且|以及|一点|出来|只有|直接|大部分|情况|现在|这个|那个|我们|你们|自己|特别|好像|之前|然后|刚才|这样|就是|可以|其实|或者|东西|因为|没有|时候|这么|不是|不用|一下|多少|有点|还是|大家|很多|一些|确实|似乎|我在|哈+|[的了是吗呢吧很]/gu,
    " ",
  )
  const phrases = new Set<string>()
  for (const word of clean.match(/[\p{Script=Han}]{3,}|[a-z\d_]{3,}/gu) || []) {
    if (/^[a-z\d_]/.test(word)) phrases.add(word)
    else for (let i = 0; i <= word.length - 3; i++) phrases.add(word.slice(i, i + 3))
  }
  const short = new Set<string>()
  // A two-character word at a phrase edge can be a subject on its own.
  // Do not count every sliding pair inside a longer phrase.
  const subject = clean.replace(/[\s\p{P}]+/gu, " ").trim()
  if (/^\p{Script=Han}{2}$/u.test(subject) && !generic.has(subject)) short.add(subject)
  for (const part of segmenter.segment(clean)) {
    if (!/^\p{Script=Han}{2}$/u.test(part.segment) || generic.has(part.segment)) continue
    const end = part.index + part.segment.length
    if (
      part.index && end < clean.length &&
      /\p{Script=Han}/u.test(clean[part.index - 1]) && /\p{Script=Han}/u.test(clean[end])
    ) continue
    short.add(part.segment)
  }
  return { phrases, short }
}
export function relevant(text: string, query: string) {
  const words = topicWords(query)
  return terms(text)
    .split(" ")
    .filter((w) => w.length >= 2 && words.has(w)).length
}
export function affinity(notes: Memory[], topic: string) {
  let bonus = 0
  for (const m of notes) {
    if (["近期兴趣", "自主偏好", "未完想法"].includes(m.kind) && relevant(m.text, topic))
      bonus = Math.max(bonus, 36)
  }
  return bonus
}
