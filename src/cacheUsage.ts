import type { Usage } from "./types"

// Legacy zeroes mixed missing fields and real misses. Only trust positive legacy counts.
export function cacheStats(rows: readonly Usage[]) {
  let hits = 0,
    input = 0,
    reported = 0,
    total = 0
  for (const u of rows) {
    if (u.units != null || u.status !== "成功" || !(u.input > 0)) continue
    total++
    if (!(u.cacheReported ?? (u.cached > 0 && !u.estimated)) || !(u.cached >= 0 && u.cached <= u.input))
      continue
    hits += u.cached
    input += u.input
    reported++
  }
  return { hits, input, reported, total, rate: input ? ((100 * hits) / input).toFixed(1) + "%" : "—" }
}
