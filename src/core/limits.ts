// Only keep the classification and delay. Google error bodies can contain project identifiers.
export type Limit = {
  status: number
  kind: "busy" | "rate" | "balance" | "billing" | "quota" | "unknown"
  label: string
  wait: number
  retry: boolean
}
function retryAfter(value: string | null) {
  if (!value) return 0
  if (/^\d+(\.\d+)?$/.test(value.trim())) return Math.ceil(Number(value) * 1000)
  return Math.max(0, (Date.parse(value) || 0) - Date.now())
}
export function classifyLimit(status: number, raw: string, after: string | null = null): Limit {
  let error: any
  try {
    const body = JSON.parse(raw)
    error = body?.error ?? body
  } catch {}
  const details = Array.isArray(error?.details) ? error.details : []
  const msg = String(error?.message ?? raw)
  const info = (msg + " " + JSON.stringify([error?.reason, error?.code, error?.type, details]))
    .toLowerCase()
    .replace(/[_-]/g, " ")
  let wait = retryAfter(after)
  for (const d of details) {
    const delay = d?.retryDelay
    if (typeof delay === "string" && /^\d+(\.\d+)?s$/.test(delay))
      wait = Math.max(wait, Math.ceil(parseFloat(delay) * 1000))
  }
  const hint = msg.match(/retry (?:in|after) (\d+(?:\.\d+)?)s/i)
  if (hint) wait = Math.max(wait, Math.ceil(Number(hint[1]) * 1000))
  const result = (kind: Limit["kind"], label: string, retry = false) => ({ status, kind, label, wait, retry })
  if (
    /insufficient (?:quota|balance|credits?|funds)|(?:credits?|balance|prepayment|prepaid).{0,32}(?:exhausted|depleted|insufficient|too low|ran out)|out of credits|余额不足|赠金耗尽/.test(
      info,
    )
  )
    return result("balance", "可用额度不足，请核对余额及赠金")
  if (
    /billing (?:disabled|not enabled|account|hard limit)|spend(?:ing)? (?:cap|limit)|payment required|budget exceeded|billing required|费用上限/.test(
      info,
    )
  )
    return result("billing", "计费受限，请核对账单或支出上限")
  if (/(?:limit(?:\s*value)?|quota\s*value)[" ]*:\s*"?0\b/.test(info))
    return result("quota", "项目配额为零，请检查模型权限和配额")
  if (/per\s*(day|month|week|hour)|daily|monthly|\/d\/|\/day|\/month|\brpd\b|每天|每日|每月/.test(info))
    return result("quota", "时段配额已达上限，请等待重置或检查配额")
  if (
    /per\s*(minute|second)|\/min\/|\/minute|\b(rpm|tpm|qps)\b|rate limit|too many requests|每分钟|每秒/.test(
      info,
    )
  )
    return result("rate", "短期限流", true)
  if (/quotafailure|quota exceeded|exceeded.{0,30}quota|quota limit|quota exhausted|配额已耗尽/.test(info))
    return wait > 0 && wait <= 60000
      ? result("rate", "配额暂时受限", true)
      : result("quota", "项目配额受限，请核对模型配额")
  if (
    status === 503 ||
    /overload|capacity|high demand|server busy|temporarily unavailable|service unavailable|资源紧张|服务繁忙/.test(
      info,
    )
  )
    return result("busy", "服务繁忙", true)
  if (/resource (?:has been )?exhausted[., ]+please try again later/.test(info))
    return result("busy", "疑似共享容量繁忙", true)
  if (/try again later|please retry|try again in|retry later/.test(info) || wait > 0)
    return result("rate", "暂时受限，服务端建议稍后重试", true)
  return result("unknown", "限流原因未明，请检查服务容量和配额")
}
export function retryDelay(limit: Limit, attempt: number) {
  return Math.max(
    limit.wait,
    Math.ceil((limit.kind === "busy" ? 4000 : 6000) * 2 ** attempt * (1 + Math.random() * 0.25)),
  )
}
