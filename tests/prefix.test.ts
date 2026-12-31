import test from "node:test"
import assert from "node:assert/strict"
import {
  profileDefaults,
  providerDefaults,
  type Prompt,
  type Provider,
  type Profile,
  type Usage,
} from "../src/types"
import { encode, marked, parseEvent, type Meter } from "../src/core/protocol"
import { CacheProbe } from "../src/core/cacheProbe"
import { price } from "../src/core/gateway"
import { cacheDetails, cacheNote } from "../src/cacheUsage"
const p: Provider = { ...providerDefaults, id: "a", protocol: "responses", url: "https://api.openai.com/v1" }
const m: Profile = { ...profileDefaults, id: "main", provider: p.id, model: "gpt-6.2-sol" }
const prompt: Prompt = {
  system: "固定设定",
  stable: 2,
  history: [
    { role: "user", content: "问题" },
    { role: "assistant", content: "我的回答" },
    { role: "user", content: "现在的时间、记忆、引文和同伴发言" },
  ],
}
const body = (a = p, b = m, c = prompt) => encode(a, b, c, "聊天").body as any
test("Astra 自动缓存只在历史窗口滑动时省去历史写入，保留消息和手动选择", () => {
  const profile = { ...m, model: "gpt-6.3-astra" }
  const rolling = { ...prompt, sliding: true }
  const result = body(p, profile, rolling)
  assert.ok(marked(result))
  assert.deepEqual(result.input.slice(1), prompt.history)
  assert.equal(JSON.stringify(result).split("prompt_cache_breakpoint").length - 1, 1)
  assert.equal(result.sliding, undefined)
  assert.ok(body(p, profile).input[1].content[0].prompt_cache_breakpoint)
  assert.ok(body(p, { ...profile, cachePolicy: "marked" }, rolling).input[1].content[0].prompt_cache_breakpoint)
  assert.ok(!marked(body(p, { ...profile, cachePolicy: "standard" }, rolling)))
})
test("Sol · 固定开发者消息、可复用的旧轮次与每轮重建的动态尾段", () => {
  const frozen = JSON.stringify(prompt)
  const a = body()
  assert.equal(a.store, false)
  assert.ok(marked(a))
  assert.equal(a.input[0].role, "developer")
  assert.equal(a.input[0].content[0].text, prompt.system)
  assert.equal(a.input[1].content[0].text, "问题")
  assert.deepEqual(a.input.slice(-2), prompt.history.slice(-2))
  assert.equal(a.instructions, undefined)
  const b = body(p, m, {
    ...prompt,
    stable: 4,
    history: [
      ...prompt.history.slice(0, 2),
      { role: "user", content: "同伴发言" },
      { role: "assistant", content: "后续" },
      { role: "user", content: "新时间和记忆" },
    ],
  })
  assert.deepEqual(a.input.slice(0, 3), b.input.slice(0, 3))
  assert.ok(!JSON.stringify(b).includes("现在的时间"))
  assert.equal(JSON.stringify(prompt), frozen)
  const many = body(p, m, { ...prompt, stable: 9, history: Array(10).fill(prompt.history[0]) })
  assert.equal(JSON.stringify(many).split("prompt_cache_breakpoint").length - 1, 4)
})
test("扩展参数、转发、图像、旧模型、辅助任务和模拟剧情保留原请求", () => {
  const baseline = body(p, m, { system: prompt.system, history: prompt.history })
  for (const a of [body({ ...p, url: "https://example.org/v1" }), body(p, { ...m, cachePolicy: "standard" })])
    assert.deepEqual(a, baseline)
  for (const a of [
    body(p, { ...m, model: "other" }),
    body(p, { ...m, caps: ["extra"], extra: '{"prompt_cache_options":{"mode":"implicit"}}' }),
    body(p, m, {
      ...prompt,
      history: [{ role: "user", content: "图", image: "data:image/png;base64,eA==" }, ...prompt.history],
    }),
    encode(p, m, prompt, "主持").body as any,
  ]) {
    assert.equal(marked(a), false)
    assert.equal(a.instructions, prompt.system)
  }
  for (const protocol of ["chat", "compatible", "claude", "gemini", "vertex"] as const) {
    const c = { ...p, protocol }
    assert.deepEqual(body(c), body(c, m, { system: prompt.system, history: prompt.history }))
  }
})
test("百炼 · 千问只在选择标记后发送断点，其他模型与用户原文不变", () => {
  const a: Provider = {
    ...p,
    protocol: "chat",
    url: "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1",
  }
  const b = { ...m, model: "qwen4-max", caps: ["max", "usage"] }
  assert.equal(marked(body(a, b)), false)
  const wire = body(a, { ...b, cachePolicy: "marked" })
  assert.ok(marked(wire))
  assert.equal(wire.messages[1].content[0].type, "text")
  assert.deepEqual(wire.messages.at(-1), prompt.history.at(-1))
  assert.ok(wire.stream_options.include_usage)
  for (const model of ["glm-5.4", "deepseek-v4.1-flash-1214"])
    assert.deepEqual(body(a, { ...b, model, cachePolicy: "marked" }), body(a, { ...b, model }))
})
test("流式读写 · 缺失与零、重复事件、缓存费用和写入溢价", () => {
  const u: Meter = {}
  for (const e of [
    {
      response: {
        usage: { input_tokens: 1244, input_tokens_details: { cached_tokens: 1199, cache_write_tokens: 17 } },
      },
    },
    {
      usage: { prompt_tokens: 1244, prompt_tokens_details: { cached_tokens: 1199, cache_write_tokens: 17 } },
    },
    { usage: { input_tokens: 28, cache_creation_input_tokens: 17, cache_read_input_tokens: 1199 } },
  ]) {
    for (let i = 0; i < 2; i++) parseEvent(e, u)
    parseEvent({ usage: { output_tokens: 5 } }, u)
    assert.deepEqual([u.input, u.cached, u.cacheWrite, u.output], [1244, 1199, 17, 5])
  }
  const x: Meter = {}
  parseEvent({ usage: { input_tokens: 30, input_tokens_details: { cache_write_tokens: 0 } } }, x)
  assert.equal(x.cached, undefined)
  assert.equal(x.cacheWrite, 0)
  const rates = { ...m, priced: true, priceIn: 10, priceOut: 20 }
  const row = price(p, rates, u, [])
  assert.ok(Math.abs(row.gross - (28 * 10 + 1199 * 0.5 + 17 * 12.5 + 100) / 1e6) < 1e-10)
  const premium = price(p, { ...rates, priceWrite: "15" }, { input: 100, cached: 0, cacheWrite: 100 }, [])
  assert.equal(premium.cacheSaving, -0.0005)
  assert.equal(price(p, m, u, []).cacheSaving, undefined)
  const detail = cacheDetails([
    {
      ...u,
      cacheSaving: row.cacheSaving,
      cacheEquivalent: 1199 * 0.95 - 17 * 0.25,
      status: "成功",
      task: "聊天",
    } as Usage,
  ])
  assert.equal(detail.writes, 17)
  assert.equal(detail.priced, 1)
  assert.ok(detail.relative.includes("少花"))
})
test("前缀观察 · 隔离群、角色和模型，失败不覆盖，不留正文", () => {
  const probe = new CacheProbe()
  let time = 100
  function next(changes: Partial<Usage> = {}, t = prompt) {
    const r = {
      time: ++time,
      status: "成功",
      room: "r",
      character: "actor",
      task: "聊天",
      input: 2000,
      cached: 0,
      model: m.model,
      ...changes,
    } as Usage
    probe.observe(p, t, r, true)?.()
    return r
  }
  const first = next()
  assert.equal(first.cachePrefix, undefined)
  for (const changes of [{ room: "r2" }, { character: "other" }, { model: "fallback" }])
    assert.equal(next(changes).cachePrefix, undefined)
  next({ status: "已取消" }, { ...prompt, system: "变动" })
  assert.ok(next().cachePrefix! > 0)
  assert.equal(next({}, { ...prompt, system: "改了" }).cachePrefix, 0)
  assert.ok(!JSON.stringify(probe).includes("固定设定"))
  assert.ok(!cacheNote(first).includes("问题"))
})

test("Astra · 6.3 与快照使用固定前缀、正确计价，并保留原格式选项", () => {
  for (const model of ["gpt-6.3-astra", "gpt-6.3-astra-2026-12-01", "gpt-6.2-sol", "gpt-6.2-astra"]) {
    const profile = { ...m, model, priced: true, priceIn: 10 }
    const wire = body(p, profile)
    assert.equal(marked(wire), true)
    assert.deepEqual(wire.input.at(-1), prompt.history.at(-1))
    assert.equal(wire.store, false)
    assert.equal(marked(body(p, { ...profile, cachePolicy: "standard" })), false)
    assert.equal(marked(body({ ...p, url: "https://example.org/v1" }, profile)), false)
    assert.equal(marked(body({ ...p, protocol: "chat" }, profile)), false)
    assert.equal(price(p, profile, { input: 1000, cached: 800, cacheWrite: 100 }, []).gross, 2650 / 1e6)
  }
})
test("其他 Responses 文本模型 · 5.6 起可手选，默认不改历史格式", () => {
  for (const model of ["gpt-5.6", "gpt-5.10", "gpt-6.1-sol", "gpt-6.4-astra"]) {
    assert.ok(!marked(body(p, { ...m, model })))
    assert.ok(marked(body(p, { ...m, model, cachePolicy: "marked" })))
    assert.equal(
      price(p, { ...m, model, priced: true, priceIn: 10 }, { input: 1000, cached: 800, cacheWrite: 100 }, [])
        .cacheSaving,
      undefined,
    )
  }
  for (const model of ["gpt-5.5", "gpt-4.1", "gpt-6.3-astra-fake", "gpt-6.3-realtime"])
    assert.ok(!marked(body(p, { ...m, model, cachePolicy: "marked" })))
})
