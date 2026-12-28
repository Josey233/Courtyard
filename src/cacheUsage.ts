import type { Usage } from "./types"

export const modelKey = (u: Usage) => JSON.stringify([u.provider, u.model])

export function usageSince(days: number, now = new Date()) {
  if (!days) return 0
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - days + 1)
  return d.getTime()
}

function percent(n: number, total: number) {
  if (!total) return "—"
  const v = (100 * n) / total
  if (n > 0 && v < 0.05) return "<0.1%"
  if (n < total && v >= 99.95) return ">99.9%"
  return v.toFixed(1) + "%"
}

// Legacy zeroes mixed missing fields and real misses. Only trust positive legacy counts.
export function cacheStats(rows: readonly Usage[]) {
  let hits = 0,
    input = 0,
    reported = 0,
    total = 0,
    hitRequests = 0
  for (const u of rows) {
    if (u.units != null || u.status !== "成功" || u.task === "模型列表") continue
    total++
    if (
      !(u.cacheReported ?? (u.cached > 0 && !u.estimated)) ||
      !Number.isSafeInteger(u.input) ||
      u.input <= 0 ||
      !Number.isSafeInteger(u.cached) ||
      u.cached < 0 ||
      u.cached > u.input
    )
      continue
    hits += u.cached
    input += u.input
    reported++
    if (u.cached > 0) hitRequests++
  }
  return {
    hits,
    input,
    misses: input - hits,
    reported,
    total,
    unknown: total - reported,
    hitRequests,
    rate: percent(hits, input),
    requestRate: percent(hitRequests, reported),
  }
}

export function modelGroups(rows: readonly Usage[]) {
  const map = new Map<string, Usage[]>()
  for (const row of rows) {
    const key = modelKey(row)
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(row)
  }
  return [...map]
    .map(([key, items]) => ({
      key,
      model: items[0].model || "未指定模型",
      connection:
        (items[0].connection || "其他") + (items[0].provider ? " · " + items[0].provider.slice(0, 6) : ""),
      stats: cacheStats(items.filter((x) => x.task === "聊天")),
    }))
    .sort((a, b) => b.stats.total - a.stats.total || a.model.localeCompare(b.model))
}
