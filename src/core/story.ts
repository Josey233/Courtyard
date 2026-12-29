import { id, type Store } from "./db"
import { rolesInStory, type Character, type Room, type Presence, type Message, type Story } from "../types"

export function opensStory(text: string) {
  if (
    /^(?:我们|咱们)?(?:现在)?(?:来|开始|开启|进入)?(?:玩|进行)?(?:一个|一场|一局|个|场)?(?:情景模拟|角色扮演|跑团)(?:吧|游戏|模式|[！!，,。~～\s]|$)/.test(
      text.trim(),
    )
  )
    return true
  return /^(?:\/(?:scene|rp)|(?:来|开始|开启|进入|切换到|启动)(?:一场|一局|个)?(?:情景模拟|角色扮演|跑团)|(?:我们|咱们)?(?:现在)?(?:来|开始)?玩(?:一个|一场|一局|个|场)?(?:恐怖|推理|冒险|解谜|生存|探险|逃生|悬疑|角色扮演)游戏)/i.test(
    text.trim(),
  )
}
export function closesStory(text: string) {
  if (
    /^(?:好了[，, ]*)?(?:这局|这场|这次)?(?:游戏结束|模拟结束|情景模拟结束|结束情景模拟模式|结束本局|退出情景模拟模式|结束这局游戏|散场|回归日常)(?:了|吧|啦)?[。！!\s]*$/.test(
      text.trim(),
    )
  )
    return true
  return /^(?:\/end|游戏结束|本局结束|结束游戏|退出游戏|结束(?:情景)?模拟|退出(?:情景)?模拟|结束角色扮演|恢复正常群聊|回到正常群聊|不玩了|跑团结束|本局完结)(?:了|吧|啦)?[。！!~～\s]*(?:[，,。！!\s]*(?:恢复|回到|返回|继续)(?:正常|日常)?(?:群聊|聊天)[。！!\s]*)?$/i.test(
    text.trim(),
  )
}
export const present = (room: Room, who: string) => !room.story || (room.story.cast[who] ?? "在场") === "在场"
export const inStory = (r: Room, m: Message) => r.story?.id === m.story
export const witnesses = (r: Room) => r.members.filter((x) => present(r, x))
export function newStory(): Story {
  return { id: id(), cast: {}, initial: {} }
}
export function castFor(db: Store, r: Room) {
  return r.members.map((k) => db.get("characters", k)).filter((c): c is Character => !!c)
}
export const storyClock =
  "只按剧情计时。今天、明天和时刻都指游戏世界，以玩家设定、已知事件和主持裁定为准。不要套用现实日期或把聊天间隔当成剧情经过的时间。未确定时不编造精确时刻。"
export function scenePrompt(db: Store, r: Room) {
  if (!r.story) return ""
  const list = castFor(db, r).map((c) => c.name + "（" + (r.story!.cast[c.id] || "在场") + "）")
  return (
    "\n当前是情景模拟（用户所在位置为现场）。在场与离场状态：" +
    list.join("、") +
    (r.story.premise ? "\n开局背景：" + r.story.premise : "") +
    (r.story.gm
      ? "\n有 GM 旁白交代现场事实。你只描写自己的观察、反应和尝试，不替 GM 判定结果，不替玩家做决定，也别重复队友刚描写过的环境细节，多做新鲜互动与试探。"
      : "") +
    "\n只扮演你自己，保持剧情与位置连续。离场者不能在此发言、行动或感知现场，不能擅自代演、召回或复活他们。只依据你的见闻回应。" +
    storyClock
  )
}

// Interpret completed narrative facts; questions, quoted dialogue and guesses are not transitions.
function transition(action: string): Presence | "复活" | undefined {
  const a = action.replace(
    /^(?:[，,\s：:]|也|都|又|却|被发现|突然|忽然|刚刚|已经|早已|竟然|竟|终于|当场|随即|瞬间|悄悄|彻底|真的|不幸|确认|确定|现在|目前|暂时|你们|你|先|请|负责|她们|她|在[^，。！？]{1,10}?(?=失踪|消失|遇害|阵亡|死亡|不见了|死了|被|与我们|和我们))+/u,
    "",
  )
  if (
    /^(?:死不了|没死|死亡率|死亡时间|死亡原因|死亡之|死亡的|失踪的|失踪前|死了的话|死了就|复活点|复活药|被.{0,5}(?:救走前|杀死前|抓走前)|单独(?:回答|说|回复|发言|解释|聊))/.test(
      a,
    )
  )
    return
  if (/^(?:复活|重生|起死回生|活过来|恢复了生命)/.test(a)) return "复活"
  if (
    /^(?:被.{0,8}(?:吃掉|咬断了脖子|撕碎|害了性命)|停止了呼吸|没了气息|再也没有醒来|咽下了最后一口气|丧命|已死|死透了|死于|遇难)/.test(
      a,
    )
  )
    return "死亡"
  if (
    /^(?:不在(?:队伍|场|这里)|没跟上|从.{0,12}(?:消失|失踪)|被.{0,10}(?:拖进|拽进|劫走|绑走)|和.{0,4}走散|失去了联系|音讯全无)/.test(
      a,
    )
  )
    return "失踪"
  if (
    /^(?:跟我(?:来|走|一起|一组|一队)|与我同行|赶到现场|重新回到|回归队伍|回到队里|安全返回|已经回来|回来了|平安归来|回到我们身边)/.test(
      a,
    )
  )
    return "在场"
  if (
    /^(?:死亡|死了|死去|死在|阵亡|身亡|遇害|牺牲|丧生|毙命|没了呼吸|断了气|倒地不起后停止呼吸|失去(?:了)?生命体征|被.{0,10}(?:杀死|害死|咬死|砍死|击毙|杀害|吞噬致死))/.test(
      a,
    )
  )
    return "死亡"
  if (
    /^(?:失踪|失联|走失|消失|不见了|不知所踪|下落不明|没了踪影|杳无音讯|走散|掉队|凭空消失|被.{0,10}(?:抓走|拖走|掳走|带走|拽走|卷走|吞没))/.test(
      a,
    )
  )
    return "失踪"
  if (
    /^(?:归队|回来了|回到(?:了)?(?:队|人群|现场|我们|大家|我身|原地)|返回(?:了)?(?:队|现场|我们|大家)|重新出现|现身|重新加入|赶了回来|赶了上来|跟上来了|在场|被(?:我们|我|大家)?(?:找|救)(?:到|回)|(?:和|跟|与)(?:我|大家|队伍|我们)(?:重新)?(?:汇合|会合|碰头|一起|同行|一组|同组))/.test(
      a,
    )
  )
    return "在场"
  if (
    /^(?:分头|单独|独自|一个人去|离队|脱队|离开(?:了)?(?:队伍|这里|现场|大家|我们|房间)|留守|留下(?:来)?(?:看守|守|等|断后)|留在|去另|去别处|另一路|另(?:一)?组|一组|一队|走另|与我们分开|和我们分开|前往另一)/.test(
      a,
    )
  )
    return "分头行动"
}

export function advance(story: Story, team: Character[], text: string, author = "") {
  const names = new Map<string, string>()
  for (const c of team)
    for (const name of [c.name, c.nick, ...c.aliases.split(/[,，、\s]+/)]) if (name) names.set(name, c.id)
  const keys = [...names.keys()].sort((a, b) => b.length - a.length)
  if (!keys.length) return
  const escaped = keys.map((k) => k.replace(/[.*+?^$()|[\]\\]/g, "\\$&"))
  const mark = new RegExp("(@|＠)?(" + escaped.join("|") + ")", "gu")
  const ids = team.map((c) => c.id)
  const set = (who: string, next: ReturnType<typeof transition>) => {
    if (!who || !next) return
    const prev = story.cast[who] || "在场"
    if (prev === "死亡" && next !== "复活") return
    if (next === "复活" && author) return
    if (prev === "失踪" && next === "分头行动") return
    story.cast[who] = next === "复活" ? "在场" : next
  }
  const clean = text
    .replace(/「[^」]*」|“[^”]*”|"[^"]*"|「[^」]*$|\x60[^\x60]*\x60/g, " ")
    .replace(/[*_#]/g, "")
  const split =
    /分头|分组|兵分|分开行动|分成.{1,4}组/.test(clean) ||
    /我(?:和|与|跟|带着).{1,14}去.+[，,；;].{1,14}去/.test(clean)
  const accompanying = new Set<string>()
  for (const line of clean.split(/(?<=[。！？!?；;\n])/)) {
    if (
      /(?:是不是|会不会|难道|该不会|莫非|要是|假如|如果|万一|或许|也许|可能|怀疑|以为|好像|仿佛|假装|听说|似乎)/.test(
        line,
      )
    )
      continue
    const labelled = line
      .replace(mark, (_all, _at, n) => "#" + ids.indexOf(names.get(n)!) + "#")
      .replace(/(#\d+#)[，,]\s*(?=你|请|独自|单独|先去)/g, "$1")
    for (const part of labelled.split(/[，,。！!；;\n]/)) {
      const s = part.trim().replace(/^[（(【]/, "")
      if (!s || /[?？吗]|了么|并没有|并未|差点|险些|还没|没能|据说/.test(s)) continue
      if (
        split &&
        !author &&
        /^(?:其他人|其余人|剩下的[人角色]*)(?:都|先)?(?:去|前往|留|走|负责|一组|另一|分头)/.test(s)
      )
        for (const k of ids) if (!accompanying.has(k)) set(k, "分头行动")
      if (
        /^(?:我们|全员|大家|两队|所有人|两组)(?:都|终于|重新|再次|成功|在.{1,10}){0,4}(?:会合|汇合|集合|归队|重聚|碰头)/.test(
          s,
        )
      ) {
        for (const k of ids) if (story.cast[k] === "分头行动") set(k, "在场")
      }
      const matches = [...s.matchAll(/#(\d+)#/g)]
      if (!matches.length) {
        if (author && /^我(?!们)/.test(s)) set(author, transition(s.slice(1)))
        continue
      }
      const withUser =
        !author && /(?:^我(?:和|与|跟|带着)|(?:和|与|跟)我(?:一组|一起|同行|一队|去|走|来|$))/.test(s)
      const group: string[] = []
      for (let j = 0; j < matches.length; j++) {
        const hit = matches[j],
          who = ids[Number(hit[1])]
        const before = s.slice(0, hit.index)
        const after = s.slice(hit.index! + hit[0].length, matches[j + 1]?.index)
        group.push(who)
        if (j < matches.length - 1 && /^\s*(?:和|、|与|跟|及|还有|带着|带上)\s*$/.test(after)) continue
        let next = transition(after)
        if (/(?:别|不要|担心|害怕|阻止|不能让|避免|防止|不是|并非|没让|以免|不想让|差点让)$/.test(before))
          next = undefined
        else if (
          /(?:发现了?|找到|找回|救回|救出|见到|看见)了?$/.test(before) &&
          /^的?(?:尸体|遗体)/.test(after)
        )
          next = "死亡"
        else if (
          !next &&
          /(?:找到|找回|救回|救出|复活)了?$/.test(before) &&
          !/^的/.test(after) &&
          !/(?:不|没|未|别|去|想|要|能|得|会)(?:找到|找回|救回|救出|复活)了?$/.test(before)
        )
          next = before.includes("复活") ? "复活" : "在场"
        else if (!next && split && /^(?:你们?|先)?(?:去|前往|到|走|负责|搜|调查|探索)/.test(after))
          next = "分头行动"
        if (
          withUser &&
          !/(?:寻找|找|调查|救|等|搜寻|追|看|打听|呼叫|带回)/.test(before) &&
          (!next || next === "分头行动" || next === "在场")
        ) {
          next = "在场"
          group.forEach((k) => accompanying.add(k))
        }
        for (const k of group) set(k, next)
        group.length = 0
      }
    }
  }
}
export function recordStory(db: Store, r: Room, msg: Message, team = castFor(db, r)) {
  if (!r.story || msg.story !== r.story.id) return
  const before = witnesses(r)
  if (msg.state === "done" && !msg.excluded) {
    if (msg.ruling) Object.assign(r.story.cast, msg.ruling)
    else if (!msg.hosted) advance(r.story, team, msg.text, msg.author)
  }
  msg.audience = [...new Set([...before, ...witnesses(r)])]
  Object.assign(r.story.cast, msg.corrections)
}
export function replay(db: Store, r: Room) {
  if (!r.story) return
  r.story.cast = { ...r.story.initial }
  const team = castFor(db, r)
  for (const m of db.history(r.id).filter((x) => inStory(r, x))) {
    recordStory(db, r, m, team)
    db.write(m)
  }
  db.put("rooms", r)
}
export function controlStory(db: Store, r: Room, op: string, actor?: string, state?: string) {
  if (r.kind !== "group") throw Error("仅群聊支持情景模拟")
  if (op === "pause" && r.story) {
    r.paused = r.story
    delete r.story
  } else if (op === "resume" && r.paused && !r.story) {
    r.story = r.paused
    delete r.paused
  } else if (op === "discard" && r.paused) delete r.paused
  else if (op === "start" && !r.story && !r.paused) {
    const story = newStory()
    if (actor?.trim()) story.premise = actor.trim().slice(0, 500)
    r.story = story
  }
  else if (op === "gm" && r.story) {
    if (!actor) delete r.story.gm
    else {
      const m = db.get("profiles", actor),
        p = m && db.get("providers", m.provider)
      if (!m || !p?.enabled) throw Error("请选择已启用的主持模型")
      r.story.gm = {
        profile: m.id,
        provider: p.id,
        url: p.url,
        model: m.model,
        direction: String(state || "")
          .trim()
          .slice(0, 240),
      }
    }
  } else if (op === "end" && r.story) delete r.story
  else if (
    op === "adjust" &&
    r.story &&
    actor &&
    r.members.includes(actor) &&
    state &&
    rolesInStory.some((x) => x === state)
  ) {
    const next = state as Presence
    const last = db.history(r.id, 1)[0]
    if (last && inStory(r, last)) {
      last.corrections = { ...last.corrections, [actor]: next }
      db.write(last)
    } else r.story.initial[actor] = next
    r.story.cast[actor] = next
  } else throw Error("情景状态已改变，请重新打开")
  db.set("summary:" + r.id, null)
  db.put("rooms", r)
}
