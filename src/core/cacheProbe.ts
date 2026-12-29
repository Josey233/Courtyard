import { createHmac, randomBytes } from "node:crypto"
import type { Prompt, Provider, Usage } from "../types"
import { cacheAdapter } from "../cachePolicy"
import { tokens } from "./db"

type Prefix = { parts: string[]; at: number }

// Observe boundaries only. Never retain or replay prompt text, image data or identifiers from the wire.
export class CacheProbe {
  private salt = randomBytes(32)
  private last = new Map<string, Prefix>()
  observe(p: Provider, t: Prompt, row: Usage, marked: boolean) {
    if (t.stable == null || row.task !== "聊天") return
    const kind = cacheAdapter(p, row.model)
    row.cacheMode = marked ? "固定前缀" : "服务端默认"
    const key = JSON.stringify([row.provider, p.revision, row.model, row.room, row.character, row.cacheMode])
    const parts = [{ role: "system", content: t.system }, ...t.history.slice(0, t.stable)]
    if (t.history.some((x) => x.image)) return
    const digest = parts.map((x) =>
      createHmac("sha256", this.salt)
        .update(x.role + "\0" + x.content)
        .digest("base64"),
    )
    const previous = this.last.get(key)
    let same = 0
    while (same < digest.length && previous?.parts[same] === digest[same]) same++
    // Estimate through the last reusable text boundary, not the full request size.
    const length = (n: number) => {
      if (marked) while (n > 1 && parts[n - 1].role !== "user") n--
      return parts
        .slice(p.protocol === "responses" && !marked ? 1 : 0, n)
        .reduce((v, x) => v + tokens(x.content), 0)
    }
    if (previous) row.cachePrefix = length(same)
    const min = kind ? 1024 : p.protocol === "vertex" && row.model === "gemini-helium" ? 4096 : 0
    return () => {
      if (row.status !== "成功") return
      const at = row.time
      const latest = this.last.get(key)
      if (!latest || latest.at <= at) {
        this.last.delete(key)
        if (this.last.size >= 96) this.last.delete(this.last.keys().next().value!)
        this.last.set(key, { parts: digest, at })
      }
      if (row.cached > 0) return
      row.cacheHint =
        min && row.input < min && !row.estimated
          ? "总输入低于 " + min + " tokens"
          : !previous
            ? "本次启动后还没有可比较的上次请求"
            : !same
              ? "开头的角色或成员信息变化"
              : same < Math.min(previous.parts.length, digest.length)
                ? "历史开头或中途内容变化"
                : digest.length < previous.parts.length
                  ? "历史窗口缩短"
                  : min && length(same) < min
                    ? "共同前缀估算不足 " + min + " tokens"
                    : marked && kind === "openai" && at - previous.at > 1800000
                      ? "间隔超过 30 分钟"
                      : "相同开头仍在，服务端未确认命中"
    }
  }
}
