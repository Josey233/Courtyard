import test from "node:test"
import assert from "node:assert/strict"
import { cacheStats, modelGroups, modelKey, usageSince } from "../src/cacheUsage"
import type { Usage } from "../src/types"

const row = (changes: Partial<Usage> = {}) =>
  ({
    task: "聊天",
    input: 100,
    cached: 60,
    cacheReported: true,
    status: "成功",
    model: "demo",
    provider: "abcdef1",
    connection: "线路一",
    ...changes,
  }) as Usage

test("缓存明细 · 同名不同连接与备用模型分别记账，辅助调用不混入", () => {
  const first = row(),
    second = row({ provider: "abcdef2", connection: "线路二", cached: 0 }),
    backup = row({ model: "backup", cached: 99 })
  const groups = modelGroups([
    first,
    second,
    backup,
    row({ task: "测试", cached: 100 }),
    row({ status: "已取消" }),
  ])
  assert.equal(groups.length, 3)
  const rate = (x: Usage) => groups.find((g) => g.key === modelKey(x))?.stats.rate
  assert.equal(rate(first), "60.0%")
  assert.equal(rate(second), "0.0%")
  assert.equal(rate(backup), "99.0%")
})

test("缓存明细 · 区分按输入加权与按请求统计，不将缺失或异常值计为零", () => {
  const x = cacheStats([
    row(),
    row({ cached: 0, input: 900 }),
    row({ cacheReported: false }),
    row({ cached: 101 }),
    row({ cached: -1 }),
    row({ cached: 0, cacheReported: undefined }),
    row({ status: "超时" }),
    row({ units: 2 }),
  ])
  assert.deepEqual(x, {
    total: 6,
    reported: 2,
    unknown: 4,
    hitRequests: 1,
    requestRate: "50.0%",
    input: 1000,
    hits: 60,
    misses: 940,
    rate: "6.0%",
  })
  assert.equal(cacheStats([row({ cached: 1, input: 50000 })]).rate, "<0.1%")
  assert.equal(cacheStats([row({ cached: 49999, input: 50000 })]).rate, ">99.9%")
  assert.equal(cacheStats([]).rate, "—")
})
test("缓存明细 · 近七天含今天，按本地零点跨年筛选", () => {
  const now = new Date(2027, 0, 2, 23, 59)
  assert.equal(usageSince(1, now), new Date(2027, 0, 2).getTime())
  assert.equal(usageSince(7, now), new Date(2026, 11, 27).getTime())
  assert.equal(usageSince(0, now), 0)
})
