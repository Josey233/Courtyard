import { id, type Store } from "./db"
import type { Message, Room, Usage, Settings, Snapshot } from "../types"

function elapsed(delta: number) {
  const minutes = Math.floor(delta / 60000)
  if (minutes < 15) return ""
  if (minutes < 60) return minutes + "分钟"
  if (minutes < 1440) return Math.floor(minutes / 60) + "小时" + (minutes % 60 ? (minutes % 60) + "分" : "")
  return (
    Math.floor(minutes / 1440) +
    "天" +
    (Math.floor((minutes % 1440) / 60) ? Math.floor((minutes % 1440) / 60) + "小时" : "")
  )
}
export function conversationHints(
  rows: Message[],
  actor: string,
  turn: string | undefined,
  s: Settings,
  group: boolean,
  now: number,
) {
  const hints: string[] = []
  const prior = rows.filter((x) => !x.story && !x.excluded && x.state === "done" && x.round !== turn)
  if (s.gaps) {
    const previous = prior.findLast((x) => !x.author)
    const mine = prior.findLast((x) => x.author === actor)
    const gap = previous && elapsed(now - previous.time)
    const own = mine && elapsed(now - mine.time)
    if (gap) hints.push("距上次用户发言约" + gap)
    if (
      group &&
      own &&
      own !== gap &&
      mine &&
      now - mine.time >= 3600000 &&
      !rows.some((x) => x.author === actor && x.round === turn)
    )
      hints.push("距你上次说话约" + own)
    if (hints.length) hints.push("不必特意提起时间间隔")
  }
  if (s.rhythm && prior.length && !hints.length && prior.at(-1)?.author === actor) hints.push("刚才是你在聊")
  if (group && s.varied && rows.some((x) => x.round === turn && x.author))
    hints.push("顺着用户刚聊起的话，也可以直接和群友聊")
  if (s.casual) hints.push("随口聊可以只接最有感觉的那一点。想深聊就把眼下的问题讲透，旁枝可以留着一起聊")
  return hints.length ? "\n" + hints.join("。") + "。" : ""
}

export function roomView(db: Store, r: Room) {
  const progress = db.meta("reading:" + r.id)
  const row = progress
    ? db.db
        .prepare(
          "select count(*) n,min(seq) first from messages where room=? and seq>? and json_extract(body,'$.author')<>''",
        )
        .get(r.id, progress.seq)
    : undefined
  const first = row?.first
    ? String(db.db.prepare("select id from messages where seq=?").get(row.first)?.id || "")
    : ""
  return { anchor: progress?.anchor || "", first, unread: Number(row?.n || 0) }
}
export function markRead(db: Store, key: string, last: string, anchor: string) {
  const row = db.db.prepare("select seq from messages where room=? and id=?").get(key, last)
  if (!row) return false
  const old = db.meta("reading:" + key)
  const seq = Math.max(Number(row.seq), old?.seq || 0)
  if (seq !== old?.seq || old?.anchor !== anchor) db.set("reading:" + key, { seq, anchor })
  return seq !== old?.seq || old?.anchor !== anchor
}
export function warning(rows: Usage[], limit: number): Snapshot["warning"] {
  if (!limit) return
  const groups = new Map<string, Usage[]>()
  for (const u of rows) {
    if (u.provider === "local-sapi") continue
    const list = groups.get(u.provider) || []
    list.push(u)
    groups.set(u.provider, list)
  }
  for (const list of groups.values()) {
    const tokens = list.reduce((n, x) => n + x.input + x.output, 0)
    if (list.length >= limit || tokens >= limit * 10000) {
      const u = list[0]
      return {
        id: u.provider + ":" + Math.floor(u.time / 300000),
        text:
          u.connection + " · 近 5 分钟 " + list.length + " 次请求，约 " + tokens.toLocaleString() + " tokens",
      }
    }
  }
}
type Slot = { id: string; name: string; at: number; count: number }
export function checkpoint(db: Store, key: string, op: string, value = "") {
  const room = db.get("rooms", key)
  if (!room || room.kind !== "group") throw Error("找不到群聊")
  const index = "slots:" + key
  const list: Slot[] = db.meta(index) || []
  if (op === "list") return list
  if (op === "save") {
    if (!room.story) throw Error("请先开始游戏")
    const rows = db.history(key).filter((x) => x.story === room.story!.id)
    const slot = {
      id: id(),
      name: value.trim().slice(0, 48) || "进度 " + (list.length + 1),
      at: Date.now(),
      count: rows.length,
    }
    const saved = { ...room, story: { ...room.story, gm: undefined }, paused: undefined }
    db.transaction(() => {
      db.set("slot:" + slot.id, { room: saved, rows })
      db.set(index, [slot, ...list])
    })
    return slot.id
  }
  const slot = list.find((x) => x.id === value)
  if (!slot) throw Error("存档不存在")
  if (op === "delete") {
    db.transaction(() => {
      db.set(
        index,
        list.filter((x) => x !== slot),
      )
      db.set("slot:" + value, null)
    })
    return
  }
  if (op !== "load") throw Error("无效操作")
  const saved = db.meta("slot:" + value) as { room: Room; rows: Message[] }
  if (saved.room.members.some((k) => !db.get("characters", k))) throw Error("存档中的角色已被删除")
  const roomId = id(),
    storyId = id(),
    ids = new Map<string, string>(),
    turns = new Map<string, string>()
  db.transaction(() => {
    db.put("rooms", {
      ...saved.room,
      id: roomId,
      name: room.name + " · " + slot.name,
      story: { ...saved.room.story!, id: storyId },
      updated: Date.now(),
    })
    for (const x of saved.rows) {
      if (!turns.has(x.round)) turns.set(x.round, id())
      ids.set(x.id, id())
      db.write({
        ...x,
        id: ids.get(x.id)!,
        room: roomId,
        story: storyId,
        reply: ids.get(x.reply || ""),
        round: turns.get(x.round)!,
      })
    }
  })
  return roomId
}
