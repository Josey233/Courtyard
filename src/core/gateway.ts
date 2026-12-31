import { setTimeout as delay } from "node:timers/promises"
import type { Character, Profile, Prompt, Provider, Room, Round, Secret, Usage } from "../types"
import { id, Store, tokens } from "./db"
import { CacheProbe } from "./cacheProbe"
import { autoPrefix, cacheAdapter } from "../cachePolicy"
import {
  encode,
  send,
  marked,
  UnsupportedCache,
  RemoteError,
  ReasoningOnly,
  type Job,
  type Meter,
} from "./protocol"
import { Diagnostics } from "./diagnostics"
import { allowsSearch } from "../search"
import { retryDelay } from "./limits"
export type Context = {
  onSearch?: () => void
  noSearch?: boolean
  modelInfo?: boolean
  search?: import("../types").SearchInfo
  version?: number
  validate?: () => void
  snapshot?: Record<string, unknown>
  target?: string
  game?: { rule: string; index: number; total: number }
  separate?: boolean
  message?: string
  onUsage?: (row: Usage) => void
  addressed?: boolean
  room?: Room
  round?: Round
  actor?: Character
  signal: AbortSignal
  deadline?: number
  notifyWait?: (msg: string, until: number) => void
  onAttempt?: (start: number, model?: string, recovering?: boolean, temporary?: boolean) => void
}
export interface Vault {
  seal: (v: string) => Promise<string>
  open: (v: string) => Promise<string>
  confirm: (s: string) => Promise<boolean>
}
export const blank: Secret = { key: "", headers: "", proxy: "" }
function midnight(month = false) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  if (month) d.setDate(1)
  return d.getTime()
}
const sum = (rows: Usage[]) => rows.reduce((v, x) => v + x.cost, 0)
export function price(p: Provider, m: Profile, u: Meter, used: Usage[]) {
  const input = u.input || 0,
    output = u.output || 0,
    cached = Math.min(input, u.cached || 0)
  const same = used.filter((x) => x.provider === p.id),
    inRate = m.priced ? m.priceIn : p.priceIn,
    outRate = m.priced ? m.priceOut : p.priceOut
  const free = Math.max(
    0,
    m.freeTokens - same.filter((x) => x.model === m.model).reduce((v, x) => v + x.input + x.output, 0),
  )
  const write = Math.min(input - cached, u.cacheWrite ?? 0)
  const auto = cacheAdapter(p, m.model) === "openai" && autoPrefix(m.model) && !/cache/i.test(m.extra || "")
  const readPrice = String(m.priceCache ?? "").trim()
    ? Number(m.priceCache)
    : auto
      ? inRate * 0.05
      : undefined
  const writePrice = String(m.priceWrite ?? "").trim()
    ? Number(m.priceWrite)
    : auto
      ? inRate * 1.25
      : undefined
  const saving = (cached * (inRate - (readPrice ?? inRate)) - write * ((writePrice ?? inRate) - inRate)) / 1e6
  const raw =
    ((input - cached - write) * inRate +
      cached * (readPrice ?? inRate) +
      write * (writePrice ?? inRate) +
      output * outRate) /
    1e6
  // Signed, before gifts and credits. Never invent a discount when rates are missing.
  const comparable =
    (cached > 0 || write > 0) &&
    inRate > 0 &&
    (!cached || readPrice != null) &&
    (!write || writePrice != null) &&
    u.cached != null &&
    (!cacheAdapter(p, m.model) ||
      u.cacheWrite != null ||
      (cacheAdapter(p, m.model) === "qwen" && m.cachePolicy !== "marked"))
  const gross = raw * Math.max(0, 1 - free / Math.max(1, input + output))
  const credit = Math.max(0, p.credit - same.reduce((v, x) => v + ((x as any).gross ?? x.cost), 0))
  return {
    ...(comparable ? { cacheSaving: saving } : {}),
    gross,
    cost: Math.max(0, gross - credit),
    unknown: !m.priced && !inRate && !outRate,
  }
}
export class Gateway {
  readonly debug = new Diagnostics()
  private prefixes = new CacheProbe()
  private unsupported = new Set<string>()
  async diagnosticEvents(key: string) {
    const rows = this.debug.get(key)?.events
    if (!rows || !this.db.settings.debug) return []
    // A key pasted in a previous turn may belong to a different connection.
    const hidden: string[] = []
    for (const p of this.db.all("providers")) {
      const secret = await this.secret(p.id)
      if (secret.key) hidden.push(secret.key)
    }
    return this.db.settings.debug && this.debug.has(key)
      ? JSON.parse(
          JSON.stringify(rows, (_, v) =>
            typeof v === "string" ? hidden.reduce((s, k) => s.replaceAll(k, "[已隐藏]"), v) : v,
          ),
        )
      : []
  }
  active = new Map<string, number>()
  constructor(
    public db: Store,
    public vault: Vault,
  ) {}
  async secret(key: string): Promise<Secret> {
    const raw = this.db.meta("secret:" + key)
    if (!raw) return { ...blank }
    try {
      return JSON.parse(await this.vault.open(raw))
    } catch {
      throw Error("Windows 无法解密，请重新填写此连接的凭据")
    }
  }
  reserve(
    m: Profile,
    p: Provider,
    c: Context,
    job: Job,
    t: Prompt,
    charge?: { price: string; units: number; round?: string; cap?: number },
    temporary = false,
  ) {
    const s = this.db.settings,
      now = Date.now(),
      r = c.round
    const all = this.db.usages(),
      today = all.filter((x) => x.time >= midnight()),
      month = all.filter((x) => x.time >= midnight(true))
    if (r && r.requests >= (r.requestCap || s.requests)) throw Error("已达回合请求限制")
    if (s.dayRequests && today.length >= s.dayRequests) throw Error("已达今日请求限制")
    const input = charge
      ? 0
      : job === "模型列表"
        ? 0
        : tokens(
            JSON.stringify(encode(p, m, t, job).body, (key, val) =>
              key === "image_url" || (key === "data" && typeof val === "string" && val.length > 4096)
                ? "[图片]"
                : val,
            ),
          ) +
          t.history.filter((l) => l.image).length * 1024
    const output = charge ? 0 : job === "向量" || job === "模型列表" ? 0 : m.max
    if (temporary && input + output > m.context) throw Error("备用模型上下文不足，请选择更大上下文的模型")
    const estimate = charge
      ? { gross: Number(charge.price), cost: Number(charge.price), unknown: charge.price === "" }
      : price(
          p,
          m,
          {
            input,
            output,
            cacheWrite:
              (m.priceWrite && Number(m.priceWrite) > (m.priced ? m.priceIn : p.priceIn)) ||
              (cacheAdapter(p, m.model) === "openai" &&
                autoPrefix(m.model) &&
                !m.priceWrite &&
                !/cache/i.test(m.extra || ""))
                ? input
                : 0,
          },
          all,
        )
    if (job === "模型列表") estimate.unknown = false
    const limit = (max: number, rows: Usage[], label: string) => {
      if (!max || job === "模型列表") return
      if (estimate.unknown) throw Error("已设预算，请先配置模型价格或明确标为免费")
      if (sum(rows) >= max || sum(rows) + estimate.cost > max + 1e-12)
        throw Error(label + "预算不足，已停止新请求")
    }
    limit(s.dayCost, today, "今日")
    limit(s.monthCost, month, "本月")
    if (r)
      limit(
        r.costCap || s.roundCost,
        all.filter((x) => x.round === r.id),
        "本回合",
      )
    if (charge?.round && !r)
      limit(
        charge.cap || s.roundCost,
        all.filter((x) => x.round === charge.round),
        "本回合",
      )
    if (c.actor)
      limit(
        c.actor.budget,
        today.filter((x) => x.character === c.actor!.id),
        "角色今日",
      )
    if (r) {
      r.requests++
      this.db.put("rounds", r)
    }
    const u: Usage = {
      id: id(),
      time: now,
      provider: p.id,
      connection: p.name,
      vendor: p.vendor || p.protocol,
      model: m.model,
      character: c.actor?.id || "",
      actor: c.actor?.name || "",
      room: c.room?.id || "",
      roomName: c.room?.name || "",
      round: r?.id || charge?.round || "",
      ...(charge ? { units: charge.units } : {}),
      message: charge || job === "聊天" || job === "主持" ? c.message : undefined,
      task: job,
      input,
      output,
      cached: 0,
      reasoning: 0,
      ...estimate,
      estimated: true,
      latency: 0,
      first: 0,
      status: "请求中",
    }
    this.db.usage(u)
    return u
  }
  async call(m: Profile, c: Context, job: Job, t: Prompt, delta: (s: string) => void = () => {}) {
    const p = this.db.get("providers", m.provider)
    const sealed = this.db.meta("secret:" + m.provider)
    if (!p?.enabled) throw Error("连接已禁用或不存在")
    c.signal.throwIfAborted()
    if (
      m.confirm &&
      job !== "模型列表" &&
      !(await this.vault.confirm(p.name + " / " + m.model + " · " + job))
    )
      throw Error("已放弃本次高费用调用")
    const secret = await this.secret(p.id)
    const active = () => this.active.get(p.id) || 0
    while (active() >= p.parallel) await delay(35, undefined, { signal: c.signal })
    c.signal.throwIfAborted()
    this.active.set(p.id, active() + 1)
    try {
      const actor = job === "聊天" ? c.actor : undefined
      const backup = actor?.fallbackProfile ? this.db.get("profiles", actor.fallbackProfile) : undefined
      const preset =
        actor?.flashFallback &&
        !actor.fallbackProfile &&
        p.protocol === "vertex" &&
        m.model.trim() === "gemini-helium"
      const target = preset
        ? {
            ...m,
            model: "gemini-3.8-flash",
            priced: false,
            freeTokens: 0,
            priceCache: "",
            priceWrite: "",
            cachePolicy: "auto",
            priceIn: 0,
            priceOut: 0,
          }
        : backup && backup.provider === p.id && backup.model.trim() !== m.model.trim()
          ? backup
          : undefined
      const retries = actor?.fallbackRetries ?? 2
      let temporary = false,
        throttled = 0
      let recovering = false
      let waitMs = 0,
        notice = ""
      for (let i = 0; ; i++) {
        if (temporary && target && actor) {
          m = target
          if (m.confirm && !(await this.vault.confirm(p.name + " / " + m.model + " · 临时回复")))
            throw Error("已放弃备用模型调用")
          const current = this.db.get("characters", actor.id)
          if (
            !current ||
            current.profile !== actor.profile ||
            current.fallbackProfile !== actor.fallbackProfile ||
            current.flashFallback !== actor.flashFallback ||
            (backup && JSON.stringify(this.db.get("profiles", backup.id)) !== JSON.stringify(backup))
          )
            throw Error("备用配置已变更，请重试")
          if (Date.now() >= (c.deadline ?? Infinity)) throw Error("本轮时间已用尽")
        } else if (i) {
          const ms = waitMs || Math.min(5000, 300 * 2 ** i)
          if (job === "聊天") c.notifyWait?.(notice || "重试（" + i + "/" + p.retries + "）", Date.now() + ms)
          await delay(ms, undefined, { signal: c.signal })
          waitMs = 0
          notice = ""
        }
        c.signal.throwIfAborted()
        if (
          this.db.meta("secret:" + p.id) !== sealed ||
          this.db.get("providers", p.id)?.url !== p.url ||
          !this.db.get("providers", p.id)?.enabled
        )
          throw Error("连接配置已变更，请重试")
        c.validate?.()
        const policyKey = JSON.stringify([p.id, p.revision, m.model, m.cachePolicy])
        const unmarked = this.unsupported.has(policyKey)
        let request = unmarked ? { ...t, stable: undefined } : t
        if (actor) {
          const web = !c.room?.story && !c.noSearch && allowsSearch(this.db.settings, actor.id, p)
          request = { ...request, web }
          c.search = undefined
        }
        if (actor && !c.room?.story && c.modelInfo) {
          // Resolve the routing fact at each attempt, including a temporary fallback.
          const at = request.history.findLastIndex((x) => x.role === "user")
          if (at >= 0) {
            const history = request.history.slice()
            const line = history[at]
            history[at] = {
              ...line,
              content: "本条请求型号 " + m.model + (temporary ? "（临时备用）" : "") + "。\n" + line.content,
            }
            request = { ...request, history }
          }
        }
        const row = this.reserve(m, p, c, job, request, undefined, temporary),
          meter: Meter = request.web ? { search: { model: m.model, links: [] }, onSearch: c.onSearch } : {},
          timeout = new AbortController()
        const timer = setTimeout(() => timeout.abort(), Math.max(1, p.timeout * 1000))
        const signal = AbortSignal.any([c.signal, timeout.signal])
        let finishProbe: (() => void) | undefined
        let finishTrace: (() => void) | undefined
        let text = ""
        try {
          if (job === "聊天") c.onAttempt?.(row.time, m.model, recovering, temporary)
          const answer = await send(
            p,
            m,
            secret,
            request,
            job,
            signal,
            (s) => {
              // Only visible progress extends the idle timeout. The scheduler
              // still owns the absolute round deadline and cancellation.
              if (s && job === "聊天" && c.round && m.stream && !signal.aborted) timer.refresh()
              if (!text) row.first = Date.now() - row.time
              text += s
              delta(s)
            },
            meter,
            !!target,
            (body) => {
              c.validate?.()
              finishProbe = this.prefixes.observe(p, request, row, marked(body))
              if (unmarked) row.cacheMode = "兼容回退"
              if (c.room && this.db.settings.debug)
                finishTrace = this.debug.begin(c, row, body, p.protocol, secret)
            },
          )
          signal.throwIfAborted()
          row.status = "成功"
          const info = meter.search
          if (info?.called) c.search = info
          return answer
        } catch (e) {
          const reason = c.signal.aborted ? "已取消" : timeout.signal.aborted ? "请求超时" : (e as Error).message
          row.status = reason
          if (
            e instanceof UnsupportedCache &&
            !text &&
            !signal.aborted &&
            request.stable != null &&
            !temporary &&
            !recovering &&
            !this.unsupported.has(policyKey)
          ) {
            this.unsupported.add(policyKey)
            notice = "接口不支持缓存标记，正在切回原格式"
            waitMs = 1
            row.status = "接口拒绝缓存标记，改用原格式"
            continue
          }
          if (meter.search?.called) throw Error(reason + "（已调用检索，未自动重试）")
          if (job === "质量检测" || job === "主持") throw Error(reason)
          if (temporary) throw Error("备用模型 " + m.model + " 回复失败 · " + reason)
          if (recovering) throw Error("补答失败 · " + reason)
          const silicon = m.model === "Qwen/Qwen3.8-27B" && new URL(p.url).hostname === "api.siliconflow.cn"
          const bailian =
            m.model === "glm-5.4" &&
            p.url.replace(/\/+$/, "") === "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1" &&
            (m.caps.includes("max") || m.caps.includes("newMax")) &&
            meter.output === m.max &&
            !(m.caps.includes("reason") && m.reason) &&
            !(m.caps.includes("extra") && m.extra.trim())
          if (
            e instanceof ReasoningOnly &&
            job === "聊天" &&
            ((c.addressed && silicon) || bailian) &&
            !text &&
            !signal.aborted &&
            p.protocol === "chat" &&
            (!c.round || c.round.requests < (c.round.requestCap || this.db.settings.requests)) &&
            Date.now() + 1000 < (c.deadline ?? Infinity)
          ) {
            recovering = true
            notice = "仅收到推理，正在准备补答"
            waitMs = 500
            row.status = bailian ? "推理占满输出，临时用 low 补答一次" : reason + "，临时关闭思考补答一次"
            m = bailian
              ? { ...m, reason: "low", caps: [...new Set([...m.caps, "reason"])] }
              : {
                  ...m,
                  reason: "",
                  caps: [...m.caps, "extra"],
                  extra: JSON.stringify({
                    ...(m.caps.includes("extra") ? JSON.parse(m.extra || "{}") : {}),
                    enable_thinking: false,
                  }),
                }
            continue
          }
          if (e instanceof RemoteError && e.limit) {
            const eligible =
              target &&
              (e.limit.status === 429 || (!preset && e.limit.status === 503)) &&
              (e.limit.retry || e.limit.kind === "unknown")
            const maxRetries = eligible ? retries : 2
            if (eligible && !text && !signal.aborted && ++throttled === retries + 1 && i === retries) {
              if (c.round && c.round.requests >= (c.round.requestCap || this.db.settings.requests))
                throw Error(reason + "，本轮请求次数已用尽")
              temporary = true
              row.status = reason + "，本次改用 " + target.model
              continue
            }
            if (signal.aborted || text || (!e.limit.retry && !eligible) || i >= maxRetries)
              throw Error(reason + (i >= 2 && e.limit.retry ? "，已重试两次" : ""))
            if (c.round && c.round.requests >= (c.round.requestCap || this.db.settings.requests))
              throw Error(reason + "，本轮请求次数已用尽")
            waitMs = retryDelay(e.limit, i)
            const seconds = Math.ceil(waitMs / 1000)
            if (waitMs > 60000 || Date.now() + waitMs >= (c.deadline ?? Infinity))
              throw Error(reason + "，建议 " + seconds + " 秒后再试")
            const suffix = seconds + " 秒后重试（" + (i + 1) + "/" + maxRetries + "）"
            notice =
              (e.limit.kind === "unknown" ? "限流原因未明" : e.limit.label) +
              " · 重试（" +
              (i + 1) +
              "/" +
              maxRetries +
              "）"
            row.status = reason + "，" + suffix
            continue
          }
          if (
            c.signal.aborted ||
            text ||
            i >= p.retries ||
            !(timeout.signal.aborted || (e instanceof RemoteError && e.retry))
          )
            throw Error(reason)
        } finally {
          clearTimeout(timer)
          row.latency = Date.now() - row.time
          row.estimated = job !== "模型列表" && (meter.input == null || meter.output == null)
          row.input = meter.input ?? row.input
          row.output = meter.output ?? tokens(text)
          row.reasoning = meter.reasoning || 0
          row.cacheReported = meter.cached != null && meter.input != null && meter.cached <= meter.input
          row.cached = row.cacheReported ? meter.cached! : 0
          if (meter.cacheWrite != null && meter.input != null && meter.cacheWrite + row.cached <= meter.input)
            row.cacheWrite = meter.cacheWrite
          if (
            row.cacheMode === "固定前缀" &&
            cacheAdapter(p, m.model) === "openai" &&
            autoPrefix(m.model) &&
            row.cacheReported &&
            row.cacheWrite != null
          )
            row.cacheEquivalent = row.cached * 0.95 - row.cacheWrite * 0.25
          finishProbe?.()
          if (job !== "模型列表")
            Object.assign(
              row,
              price(
                p,
                m,
                { ...row, cached: row.cacheReported ? row.cached : undefined },
                this.db.usages().filter((x) => x.id !== row.id && x.time <= row.time),
              ),
            )
          this.db.usage(row)
          finishTrace?.()
          c.onUsage?.(row)
        }
      }
    } finally {
      this.active.set(p.id, active() - 1)
    }
  }
}
