import { Store, id } from "./db"
import type { Room } from "../types"
export type ImportRow = { who: string; text: string; time: number }
export function readTranscript(raw: string): ImportRow[] {
  raw = raw.replace(/^\uFEFF/, "").trim()
  let data: any
  try {
    data = JSON.parse(raw)
  } catch {
    try {
      data = raw
        .split(/\r?\n/)
        .filter(Boolean)
        .map((x) => JSON.parse(x))
    } catch {
      throw Error("请使用 JSON 数组或 JSONL 格式")
    }
  }
  const rows = Array.isArray(data) ? data : data.messages || [data]
  const valid: ImportRow[] = []
  for (const row of rows) {
    if (!row || row.role === "system" || row.is_system) continue
    const text = row.text ?? row.content ?? row.mes
    if (typeof text !== "string" || !text.trim()) continue
    const who = String(row.name || row.role || (row.is_user ? "用户" : row.author || "未知"))
    const time = typeof row.time === "number" ? row.time : Date.parse(row.timestamp || row.send_date)
    valid.push({ who, text, time: Number.isFinite(time) ? time : Date.now() })
  }
  if (!valid.length) throw Error("文件中未找到聊天消息")
  return valid
}
export function insertTranscript(
  db: Store,
  rows: ImportRow[],
  name: string,
  mapping: Record<string, string>,
  privateChat: boolean,
) {
  const ids = [...new Set(rows.map((x) => mapping[x.who]))]
  if (ids.some((k) => k !== "user" && !db.get("characters", k))) throw Error("请为每位原作者选择身份")
  const members = ids.filter((k) => k !== "user")
  if (!members.length || (privateChat && members.length !== 1))
    throw Error("私聊限一名角色，群聊至少一名角色")
  const room: Room = {
    id: id(),
    name: name.trim() || "导入的聊天",
    kind: privateChat ? "private" : "group",
    members,
    muted: [],
    updated: Date.now(),
  }
  return db.transaction(() => {
    db.put("rooms", room)
    let end = ""
    for (const x of rows) {
      const k = mapping[x.who]
      end = id()
      db.write({
        id: end,
        room: room.id,
        round: id(),
        author: k === "user" ? "" : k,
        name: x.who,
        text: x.text,
        time: x.time,
        state: "done",
      })
    }
    db.set("processed:" + room.id, { id: end, time: Date.now() })
    return room.id
  })
}
