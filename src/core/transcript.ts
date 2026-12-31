import type { Message, Room } from "../types"

export type ExportOptions = {
  format: "md" | "txt" | "json"
  scope: "all" | "recent" | "dates"
  from?: string
  to?: string
  time?: boolean
  model?: boolean
  quotes?: boolean
  links?: boolean
}
const two = (n: number) => String(n).padStart(2, "0")
function day(d: Date) {
  return [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join("-")
}

export function transcript(room: Room, rows: Message[], o: ExportOptions) {
  if (o.scope === "recent") {
    const start = rows.findLastIndex((m, i) => i > 0 && m.time - rows[i - 1].time >= 30 * 60000)
    if (start > 0) rows = rows.slice(start)
  } else if (o.scope === "dates") {
    if (!o.from && !o.to) throw Error("请选择起止日期")
    if (o.from && o.to && o.from > o.to) throw Error("开始日期晚于结束日期")
    rows = rows.filter((m) => {
      const date = day(new Date(m.time))
      return (!o.from || date >= o.from) && (!o.to || date <= o.to)
    })
  }
  if (!rows.length) throw Error("所选范围内没有消息")
  if (o.format === "json") return JSON.stringify({ room, messages: rows }, null, 2)
  const md = o.format === "md"
  const messages = new Map(rows.map((m) => [m.id, m]))
  const sections = [(md ? "# " : "") + room.name]
  let lastDay = ""
  for (const m of rows) {
    const d = new Date(m.time)
    if (o.time && day(d) !== lastDay) {
      lastDay = day(d)
      sections.push((md ? "## " : "") + lastDay)
    }
    const heading = [
      md ? "**" + m.name + "**" : m.name,
      o.time && two(d.getHours()) + ":" + two(d.getMinutes()),
      o.model && m.model,
      m.state !== "done" && "[未完成]",
    ].filter(Boolean).join(" · ")
    const quoted = o.quotes && m.link !== "follow" && m.reply && messages.get(m.reply)
    const parts = [heading]
    if (quoted) parts.push((md ? "> " : "") + "回复 " + quoted.name + "　" +
      quoted.text.replace(/\s+/g, " ").slice(0, 80) + (quoted.text.length > 80 ? "…" : ""))
    if (m.text) parts.push(m.text)
    if (m.attachments?.some((a) => a.kind === "image")) parts.push("[图片]")
    if (o.links && m.search?.links.length)
      parts.push(m.search.links.map((l) => "- " + l.title + " " + l.url).join("\n"))
    sections.push(parts.join(md ? "\n\n" : "\n"))
  }
  return sections.join("\n\n") + "\n"
}
