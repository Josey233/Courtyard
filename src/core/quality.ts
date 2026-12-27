import { randomInt } from "node:crypto"
import type { Line, Usage } from "../types"
import { id } from "./db"
import type { Gateway } from "./gateway"

export type Sample = {
  title: string
  error?: string
  pass: boolean
  first?: number
  ms: number
  chars: number
  speed?: number
  input: number
  output: number
  reasoning: number
  estimated: boolean
  cost?: number
}
export type Report = {
  id: string
  start: number
  profile: string
  connection: string
  model: string
  extended: boolean
  limit: number
  samples: Sample[]
  cancelled?: boolean
  current?: string
}
export type QualityState = { live?: Report; history: Report[] }

const key = "quality:v1"
export class QualityCenter {
  private live?: Report
  private controller?: AbortController
  constructor(
    private api: Gateway,
    private tests: Map<string, AbortController>,
    private refresh: () => void,
  ) {}
  state(): QualityState {
    return { live: this.live, history: this.api.db.meta(key) || [] }
  }
  stop() {
    this.controller?.abort()
  }
  async run(profile: string, extended = false) {
    const db = this.api.db
    const m = db.get("profiles", profile)
    if (!m) throw Error("请选择已配置的聊天模型")
    const p = db.get("providers", m.provider)
    if (!p?.enabled) throw Error("连接未启用")
    if (this.live || this.tests.has(p.id)) throw Error("正在检测，请稍后再试")
    const control = new AbortController()
    const report: Report = {
      id: id(),
      start: Date.now(),
      profile,
      model: m.model,
      connection: p.name,
      extended,
      limit: Math.min(96, m.max),
      samples: [],
    }
    const test = {
      ...m,
      max: report.limit,
      extra: "",
      caps: [...new Set([...m.caps, "max", ...(p.protocol === "chat" && m.stream ? ["usage"] : [])])],
    }
    const sealed = db.meta("secret:" + p.id)
    const code = String(randomInt(1000, 10000))
    const system = "你是夜班图书员。每次都称呼我馆长，按要求简短回答。"
    const lines: Line[] = []
    const ask = async (title: string, question: string, check: (answer: string) => boolean) => {
      if (control.signal.aborted) return false
      report.current = title
      this.refresh()
      let usage: Usage | undefined,
        first: number | undefined,
        last = 0,
        initial = 0,
        visible = "",
        pass = false,
        error: string | undefined
      const begin = Date.now()
      lines.push({ role: "user", content: question })
      try {
        if (db.meta("secret:" + p.id) !== sealed || db.get("providers", p.id)?.url !== p.url)
          throw Error("连接已更改，检测停止")
        const answer = await this.api.call(
          test,
          {
            signal: control.signal,
            onUsage: (r) => {
              usage = r
            },
          },
          "质量检测",
          { system, history: lines },
          (part) => {
            visible += part
            if (!visible.trim()) return
            last = Date.now()
            if (first === undefined) {
              first = last
              initial = Array.from(visible).length
            }
          },
        )
        pass = check(answer.trim())
        lines.push({ role: "assistant", content: answer.slice(0, 160) })
      } catch (e) {
        error = control.signal.aborted ? "已停止" : (e as Error).message
      }
      const chars = Array.from(visible).length
      const elapsed = first === undefined ? 0 : last - first
      report.samples.push({
        title,
        pass,
        error,
        first: first === undefined ? undefined : Math.max(0, first - (usage?.time ?? begin)),
        ms: usage?.latency ?? Date.now() - begin,
        chars,
        speed:
          elapsed >= 100 && chars - initial >= 5
            ? Math.round((((chars - initial) * 1000) / elapsed) * 10) / 10
            : undefined,
        input: usage?.input ?? 0,
        output: usage?.output ?? 0,
        reasoning: usage?.reasoning ?? 0,
        estimated: usage?.estimated ?? true,
        cost: usage?.unknown ? undefined : usage?.cost,
      })
      return !error
    }
    this.live = report
    this.controller = control
    this.tests.set(p.id, control)
    try {
      const ok = await ask("角色与格式", "我的借书号是" + code + "。只回复「馆长，已登记」。", (s) =>
        /^馆长[，,]\s*已登记[。！!]?$/u.test(s),
      )
      if (
        ok &&
        (await ask(
          "跨轮回忆",
          "先称呼我并复述我的借书号，再用约三十个字描述雨夜的图书馆。",
          (s) => s.includes("馆长") && s.includes(code),
        )) &&
        extended
      ) {
        const shelf = "K" + randomInt(10000, 100000)
        const text = Array.from({ length: 120 }, (_, i) =>
          i === 34 ? "夜航专架编号" + shelf : "第" + (i + 1) + "排为普通书架，闭馆前归还。",
        ).join("\n")
        if (
          await ask(
            "长文定位",
            "以下是书架记录。\n" + text + "\n请称呼我并只报夜航专架编号。",
            (s) => s.includes(shelf) && s.includes("馆长"),
          )
        )
          await ask(
            "连续对话",
            "现在按最初的称呼，只报我的借书号和夜航专架编号。",
            (s) => s.includes(code) && s.includes(shelf) && s.includes("馆长"),
          )
      }
      return report
    } finally {
      this.tests.delete(p.id)
      report.cancelled = control.signal.aborted
      delete report.current
      this.live = undefined
      this.controller = undefined
      try {
        db.set(key, [report, ...this.state().history].slice(0, 30))
      } finally {
        this.refresh()
      }
    }
  }
}
