import { test } from "node:test"
import assert from "node:assert/strict"
import { classifyLimit, retryDelay } from "../src/core/limits"
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici"
import { Store } from "../src/core/db"
import { Service } from "../src/core/service"
import { providerDefaults, charDefaults } from "../src/types"
import { mkdtempSync, mkdirSync } from "node:fs"
import { setTimeout as pause } from "node:timers/promises"

test("Google 429 · distinguish quota and billing from short throttling and capacity", () => {
  for (const [raw, kind] of [
    ["Resource exhausted. Please try again later.", "busy"],
    ['{"error":{"message":"Rate limit","details":[{"metadata":{"quota_limit_value":"0"}}]}}', "quota"],
    ["Resource has been exhausted (e.g. check quota).", "unknown"],
    ["RESOURCE_EXHAUSTED", "unknown"],
    ["GenerateRequestsPerDayPerProjectPerModel", "quota"],
    ["prepayment credits depleted", "balance"],
    ["credit_balance_exhausted", "balance"],
    ["BILLING_DISABLED", "billing"],
    ["Quota exceeded for metric requests per minute, limit: 0", "quota"],
    ["RequestsPerMinutePerProject", "rate"],
    ["You exceeded your current quota, please check your plan and billing details.", "quota"],
  ]) {
    const l = classifyLimit(429, raw)
    assert.equal(l.kind, kind, raw)
    assert.equal(l.retry, ["rate", "busy"].includes(kind))
  }
  const limited = classifyLimit(
    429,
    JSON.stringify({ error: { details: [{ retryDelay: "16.5s" }] } }),
    "12",
  )
  assert.equal(retryDelay(limited, 0), 16500)
  assert.ok(classifyLimit(429, "", new Date(Date.now() + 5000).toUTCString()).wait > 3000)
  assert.equal(classifyLimit(503, "").kind, "busy")
})
test("Vertex · zero ordinary retries, two busy responses, then one reply. Cancel, hard limits, partial SSE, request caps", async () => {
  mkdirSync(".work/tests", { recursive: true })
  const db = new Store(mkdtempSync(".work/tests/limits-"))
  const saved = getGlobalDispatcher(),
    mock = new MockAgent()
  mock.disableNetConnect()
  setGlobalDispatcher(mock)
  const seen: string[] = []
  const service = new Service(
    db,
    { seal: async (x) => x, open: async (x) => x, confirm: async () => true },
    (id) => {
      seen.push(service.scheduler.live.get(id)?.who || "")
    },
  )
  try {
    const provider = await service.save("providers", {
      ...providerDefaults,
      name: "Google",
      vertexMode: "key",
      protocol: "vertex",
      project: "test-project",
      model: "gemini-helium",
      key: "mock",
    })
    const profile = db.all("profiles")[0]
    const actor = await service.save("characters", {
      ...charDefaults,
      name: "北辰",
      profile: profile.id,
      flashFallback: true,
    })
    const room = await service.save("rooms", { name: "test", kind: "group", members: [actor] })
    const path =
      "/v1/projects/test-project/locations/global/publishers/google/models/gemini-helium:streamGenerateContent?alt=sse"
    const next = () => mock.get("https://aiplatform.googleapis.com").intercept({ method: "POST", path })
    const busy = () =>
      next().reply(429, { error: { message: "Resource exhausted. Please try again later." } })
    busy()
    busy()
    const chunk = JSON.stringify({
      candidates: [{ content: { parts: [{ text: "喵" }] }, finishReason: "STOP" }],
    })
    next().reply(200, JSON.parse(chunk))
    const run = () => service.scheduler.run(room, { text: "@北辰 你好" })
    const start = Date.now()
    const result = await run()
    assert.ok(Date.now() - start >= 12000)
    assert.equal(result.requests, 3)
    assert.equal(result.spoken.length, 1)
    assert.ok(seen.some((s) => s.includes("重试（2/2）")))
    assert.ok(db.history(room).at(-1)!.firstMs! < 12000)
    assert.equal(db.get("providers", provider)?.retries, 0)
    busy()
    const waiting = run()
    await pause(120)
    service.scheduler.stop(room)
    await waiting
    assert.equal(db.usages().length, 4)
    next().reply(429, { error: { message: "Credit balance exhausted. SENSITIVE" } })
    assert.match((await run()).errors.join(), /可用额度不足/)
    assert.ok(!JSON.stringify(db.usages()).includes("SENSITIVE"))
    next().reply(429, { error: { message: "high demand" } }, { headers: { "retry-after": "120" } })
    assert.match((await run()).errors.join(), /120 秒后再试/)
    next().reply(
      200,
      "data: " +
        chunk +
        "\n\ndata: " +
        JSON.stringify({ error: { code: 429, message: "server busy" } }) +
        "\n\n",
      { headers: { "content-type": "text/event-stream" } },
    )
    assert.equal((await run()).requests, 1)
    assert.equal(db.history(room).at(-1)?.state, "partial")
    busy()
    busy()
    next().reply(429, { error: { status: "RESOURCE_EXHAUSTED" } })
    mock
      .get("https://aiplatform.googleapis.com")
      .intercept({ method: "POST", path: path.replace("gemini-helium", "gemini-3.8-flash") })
      .reply(200, JSON.parse(chunk))
    const switched = await run()
    assert.equal(switched.requests, 4)
    assert.deepEqual(switched.spoken, [actor])
    assert.equal(db.history(room).at(-1)?.model, "gemini-3.8-flash")
    assert.equal(
      db.usages().filter((x) => x.round === switched.id && x.model === "gemini-3.8-flash").length,
      1,
    )
    assert.equal(db.get("profiles", profile.id)?.model, "gemini-helium")
    next().reply(200, JSON.parse(chunk))
    assert.equal((await run()).requests, 1)
    assert.equal(db.history(room).at(-1)?.model, "gemini-helium")
    db.configure({ requests: 1 })
    busy()
    assert.match((await run()).errors.join(), /次数已用尽/)
    mock.assertNoPendingInterceptors()
  } finally {
    await service.close()
    setGlobalDispatcher(saved)
    await mock.close()
  }
})
