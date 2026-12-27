import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { mock } from "./mock"
import { Store, id, verify } from "../src/core/db"
import { Service } from "../src/core/service"
import { readTranscript, insertTranscript } from "../src/core/import"
import { charDefaults, profileDefaults, providerDefaults } from "../src/types"
async function setup(t: TestContext) {
  mkdirSync(".work/tests", { recursive: true })
  const dir = mkdtempSync(".work/tests/extra-"),
    db = new Store(dir),
    s = new Service(db, { seal: async (x) => x, open: async (x) => x, confirm: async () => true }, () => {})
  const a = await mock("甲"),
    b = await mock("乙")
  t.after(async () => {
    await s.close()
    a.close()
    b.close()
  })
  for (const [i, server] of [a, b].entries()) {
    const k = await s.save("providers", {
      ...providerDefaults,
      protocol: i ? "compatible" : "responses",
      name: "连接" + i,
      url: server.url,
      key: "mock-key-" + i,
      parallel: 1,
    })
    const m = await s.save("profiles", {
      ...profileDefaults,
      model: "model-" + i,
      name: "模型" + i,
      provider: k,
      priced: true,
      priceIn: 1,
      priceOut: 3,
    })
    await s.save("characters", { ...charDefaults, name: i ? "乙" : "甲", profile: m, id: "c" + i })
  }
  const key = await s.save("rooms", { name: "房间", members: ["c0", "c1"], kind: "group" })
  return { s, db, key, a, b }
}
test("受限讨论 · 首次各自独立，后续互见；旁听请求上限", async (t) => {
  const { s, key, a, b } = await setup(t)
  a.state.answer = "FIRST_VOICE"
  b.state.answer = "SECOND_VOICE"
  const r = await s.scheduler.run(key, {
    text: "@甲 主题",
    discussion: "独立讨论",
    limit: 4,
    cost: 1,
    requests: 4,
  })
  assert.equal(r.spoken.length, 4, JSON.stringify(r))
  assert.doesNotMatch(JSON.stringify(b.logs[0]), /FIRST_VOICE/)
  assert.match(JSON.stringify(a.logs[1]), /SECOND_VOICE/)
  const listen = await s.scheduler.run(key, {
    text: "讨论",
    discussion: "旁听",
    cost: 1,
    limit: 9,
    requests: 2,
  })
  assert.equal(listen.requests, 2)
  assert.equal(listen.spoken.length, 2)
})
test("多房间并发 · 同一连接的请求上限和预算预占", async (t) => {
  const { s, db, key, a, b } = await setup(t)
  const second = await s.save("rooms", { name: "另一个", members: ["c0", "c1"], kind: "group" })
  db.configure({ dayRequests: 1 })
  const opts = { text: "问题", only: ["c0"] }
  a.state.delay = 50
  const run = s.scheduler.run(key, opts)
  await delay(25)
  await Promise.all([run, s.scheduler.run(second, { text: "另一条", only: ["c1"] })])
  assert.equal(a.logs.length + b.logs.length, 1)
  db.configure({ dayRequests: 0 })
  a.logs.length = 0
  const tasks = Promise.all([s.scheduler.run(key, opts), s.scheduler.run(second, opts)])
  await delay(80)
  assert.equal(a.logs.length, 1)
  await tasks
  assert.equal(a.logs.length, 2)
  assert.ok(db.usages().every((x) => x.status === "成功"))
})
test("外部 JSONL 身份映射、私聊校验、仅手动确认后重新提取", async (t) => {
  const { db, s } = await setup(t)
  const src = readTranscript('{"name":"原作者","mes":"我喜欢猫"}\n{"name":"原助手","mes":"好的"}')
  assert.throws(() => insertTranscript(db, src, "", { 原作者: "c0", 原助手: "c1" }, true))
  const key = insertTranscript(db, src, "", { 原作者: "user", 原助手: "c1" }, true)
  await s.scheduler.memory.extract({ room: db.get("rooms", key)!, signal: new AbortController().signal })
  assert.equal(db.all("memories").length, 0)
  await s.extract(key)
  assert.equal(db.all("memories")[0].owner, "c1")
  assert.equal(db.history(key)[1].author, "c1")
  const branch = s.branch(db.history(key).at(-1)!.id)
  assert.equal(db.history(branch).length, 2)
})
test("角色恢复、记忆冲突、索引重建、编辑删除与凭据跨地址保护", async (t) => {
  const { s, db, key, a, b } = await setup(t)
  const c = db.get("characters", "c0")!
  await s.save("characters", { ...c, persona: "新版" })
  assert.equal(db.all("versions")[0].persona, c.persona)
  await s.scheduler.run(key, { only: ["c0"], text: "我的城市是青岛" })
  await s.scheduler.run(key, { only: ["c0"], text: "我的城市是西安" })
  db.rebuild()
  const [first, second] = db.all("memories")
  assert.ok(!first.valid && second.valid)
  assert.ok(db.matches("西安").has(second.id))
  s.edit(second.source, "新消息")
  assert.equal(db.get("memories", second.id)?.valid, false)
  s.edit(second.source)
  assert.equal(db.message(second.source), undefined)
  const p = db.all("providers")[0]
  await s.save("providers", { ...p, url: b.url })
  assert.equal((await s.api.secret(p.id)).key, "")
  assert.equal(a.logs.length, 2)
})
test("SQLite v1 → v2 升级前备份与完整性检查", () => {
  const dir = mkdtempSync(".work/tests/upgrade-")
  const db = new Store(dir)
  db.set("check", "旧版内容")
  db.db.exec("pragma user_version=1")
  db.close()
  const next = new Store(dir)
  const files = readdirSync(dir + "/备份")
  assert.equal(files.length, 1)
  verify(dir + "/备份/" + files[0])
  assert.equal(next.meta("check"), "旧版内容")
  next.close()
})
test("重试次数、回合超时、禁用和禁言不替换模型", async (t) => {
  const { s, db, key, a, b } = await setup(t)
  const p = db.all("providers")[0]
  db.put("providers", { ...p, retries: 3 })
  db.configure({ requests: 2 })
  a.state.failure = "500"
  await s.scheduler.run(key, { text: "只让@甲 回答" })
  assert.equal(a.logs.length, 2)
  assert.equal(b.logs.length, 0)
  db.put("providers", { ...p, enabled: false })
  await s.scheduler.run(key, { text: "仅@甲 回答" })
  assert.equal(b.logs.length, 0)
  db.put("providers", p)
  db.configure({ seconds: 0.05 })
  a.state.failure = ""
  a.state.delay = 150
  assert.equal((await s.scheduler.run(key, { text: "只让@甲 回答" })).state, "回合超时")
  const r = db.get("rooms", key)!
  await s.save("rooms", { ...r, muted: ["c0"] })
  assert.equal((await s.scheduler.run(key, { text: "只让@甲 回答" })).requests, 0)
})
