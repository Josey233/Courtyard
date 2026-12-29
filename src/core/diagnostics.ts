import type { Secret, Usage } from "../types"
import type { Context } from "./gateway"

// Only keep the wire conversation. No URL, headers, provider options or binary payloads.
function safe(value: unknown, secret: Secret) {
  const hidden = [secret.key, secret.proxy, secret.account]
  try {
    hidden.push(...(Object.values(JSON.parse(secret.headers || "{}")) as string[]))
  } catch {}
  return JSON.parse(
    JSON.stringify(value, (k, v) => {
      if (typeof v !== "string") return v
      if (k === "data" || k === "image" || v.startsWith("data:image/")) return "[图片已省略]"
      let s = v.replace(
        /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
        "[已隐藏]",
      )
      for (const key of hidden) if (typeof key === "string" && key) s = s.replaceAll(key, "[已隐藏]")
      return s.replace(
        /(?:sk-|pk-|AIza|ghp_|github_pat_)[\w-]{6,}|Bearer\s+\S+|(?:api[_ -]?key|authorization|密钥|令牌|password)["']?\s*[:=：]\s*["']?[^\s,"']+/gi,
        "[已隐藏]",
      )
    }),
  )
}
type Entry = Record<string, unknown>
export class Diagnostics extends Map<string, Entry> {
  private order = 0
  private record(key: string, entry: Entry, latest?: Entry) {
    const old = this.get(key)
    const events = [
      ...((old?.events as Entry[]) || []),
      { 序号: ++this.order, 时间: new Date().toISOString(), ...entry },
    ].slice(-32)
    if (!this.has(key) && this.size >= 8) this.delete(this.keys().next().value!)
    this.set(key, { ...old, ...latest, events })
    return events.at(-1)!
  }
  event(key: string, round: string, what: string, details: Entry = {}) {
    this.record(key, { 轮次: round, 事件: what, ...details })
  }
  begin(c: Context, u: Usage, body: any, protocol: string, secret: Secret) {
    const key = c.room!.id
    const wire =
      body &&
      Object.fromEntries(
        ["system", "systemInstruction", "instructions", "messages", "input", "contents", "content"]
          .filter((k) => k in body)
          .map((k) => [k, body[k]]),
      )
    const info = u.task === "聊天" ? c.snapshot : undefined
    const detail = safe({ 角色: u.actor, 模型: u.model, 协议: protocol, 实际请求: wire, ...info }, secret)
    const row = this.record(
      key,
      {
        事件: "发起请求",
        轮次: u.round,
        上下文版本: c.version ?? 0,
        请求: u.id,
        消息: u.message,
        任务: u.task,
        状态: "进行中",
        ...detail,
      },
      info ? detail : undefined,
    )
    return () => {
      Object.assign(row, {
        状态: safe(u.status, secret),
        输入: u.input,
        输出: u.output,
        缓存: u.cacheReported ? u.cached : "未上报",
        缓存写入: u.cacheWrite ?? "未上报",
        缓存方式: u.cacheMode,
        共同前缀估算: u.cachePrefix,
        缓存观察: u.cacheHint,
        推理: u.reasoning,
        估算: u.estimated,
        耗时毫秒: u.latency,
        完成序号: ++this.order,
      })
    }
  }
}
