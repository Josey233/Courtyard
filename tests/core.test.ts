import { test, type TestContext } from "node:test"
import { DatabaseSync } from "node:sqlite"
import { readFileSync, writeFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { forbidsSearch, parseSources, searchKind } from "../src/search"
import { transcript } from "../src/core/transcript"

test("阅读导出范围与隐私 · 不导出范围外引文、内部字段、图片路径与搜索载荷", async (t) => {
  const { room } = await setup(t)
  const stub = { room: room.id, author: "", name: "我", round: "R", state: "done" as const }
  const time = new Date(2026, 3, 2, 10).getTime()
  const rows = [
    { ...stub, id: "prior", text: "范围之外", time: time - 86400000 },
    { ...stub, id: "current", reply: "prior", text: "原文\n\n```js\n  a()\n```", time,
      model: "hidden-model", attachments: [{ kind: "image", path: "internal-path" }],
      search: { model: "hidden-model", queries: ["internal-query"], suggestions: "<script>secret</script>",
        links: [{ title: "网页", url: "https://example.org" }] } },
  ]
  const md = transcript(room, rows, { format: "md", time: true, quotes: true, scope: "recent" })
  assert.ok(md.includes(rows[1].text))
  assert.match(md, /2026-04-02.*\n.*\n.*10:00/)
  assert.match(md, /\[图片\]/)
  assert.doesNotMatch(md, /范围之外|hidden|internal|script|example.org/)
  const text = transcript(room, rows, { format: "txt", scope: "dates", from: "2026-04-02", links: true })
  assert.match(text, /example.org/)
  assert.doesNotMatch(text, /范围之外|hidden|internal|script|10:00/)
  assert.deepEqual(JSON.parse(transcript(room, rows, { format: "json", scope: "all" })).messages, rows)
})

test("常驻与话题检索独立计数，过滤账号及纯连接词，明确指代仍能找回", async (t) => {
  const { db, sch, room, chars } = await setup(t)
  db.configure({ recall: 1, embed: "" })
  const add = (text: string, fixed = false) => db.put("memories", {
    ...memoryDefaults, id: id(), room: room.id, text, pinned: fixed, always: fixed,
    auto: !fixed, provenance: fixed ? "" : "extract", updated: Date.now(), created: Date.now(),
  })
  add("说话习惯", true)
  add("共同约定", true)
  add("我常去集市看老式风车")
  add("如果还有什么之类的东西就好了")
  add("我常用的账号是example_4422")
  const recall = async (q: string) => (await sch.memory.recall({
    room, actor: chars[0], signal: new AbortController().signal,
  }, q, new Set())).map((x) => x.text)
  assert.equal((await recall("如果还有什么之类的结尾呢")).length, 2)
  assert.equal((await recall("我的账号是example_4422")).length, 2)
  assert.ok((await recall("集市里的风车怎么样")).includes("我常去集市看老式风车"))
  db.configure({ recall: 0 })
  assert.deepEqual(await recall("集市里的风车怎么样"), [])
})

test("自动摘录 · 跨话题可联想独特词，对话里的普通连接词不能拉回旧事", async (t) => {
  const { db, room, chars, sch, servers } = await setup(t)
  db.configure({ embed: "", digest: "", autoMemory: false })
  const put = (text: string, extra: Partial<typeof memoryDefaults> = {}) =>
    db.put("memories", {
      ...memoryDefaults, id: id(), created: 1, updated: 1, room: room.id,
      text, auto: true, provenance: "extract", ...extra,
    })
  put("用户说过「我小时候学校的铃声是老爷爷拿木勺敲搪瓷杯。」")
  put("用户说过「过节的时候大部分明信片都寄给外婆了。」")
  put("用户说过「只要看当时的情况就知道了。」")
  put("用户说过「我有一个紫色的风筝。」")
  put("用户说过「铃声是三声口哨。」", { room: "other-room" })
  put("用户说过「铃声是电吉他。」", { expires: 1 })
  put("用户说过「铃声是雨滴。」", { owner: chars[1].id })
  put("用户说过「铃声是海螺。」", { valid: false })
  const run = async (text: string) => {
    db.write({ id: id(), author: "", name: "用户", round: id(), room: room.id, state: "done", time: Date.now(), text })
    const x = await buildContext(db, sch.memory, {
      room, actor: chars[0], signal: new AbortController().signal,
    }, db.get("profiles", "m0")!)
    return x.facts
  }
  const matched = await run("想给深海列车设计一套铃声。你有什么脑洞？")
  assert.match(matched, /木勺敲搪瓷杯/)
  assert.doesNotMatch(matched, /口哨|电吉他|雨滴|海螺|明信片|风筝/)
  assert.equal(await run("如果潜水站大部分灯都坏了，怎么给它临时照明？"), "")
  assert.equal(await run("结合目前的情况，春天有什么好玩的？"), "")
  assert.equal(await run("晚饭想吃点热乎的"), "")
  assert.equal(servers.flatMap((s) => s.logs).length, 0)
})

test("自动回看 · 不凭偶然的几个字翻出旧话，直接引用和明确回忆仍有效", async (t) => {
  const { db, room, run, servers, sch } = await setup(t)
  db.configure({ autoMemory: false })
  const original = "这是我拼出来的旧钟表，报时会跳出一只松鼠。"
  await run(original, ["c0"])
  const [source, reply] = db.history(room.id)
  for (const m of [source, reply]) db.write({ ...m, time: Date.now() - 8 * 3600000 })
  const last = () => JSON.stringify(servers[0].logs.at(-1)!.body)
  await run("这些都是烤箱做出来的糕点，你觉得怎么样？", ["c0"])
  assert.doesNotMatch(last(), /跳出一只松鼠/)
  await run("还记得旧钟表吗？", ["c0"])
  assert.match(last(), /跳出一只松鼠/)
  await sch.run(room.id, { text: "这个呢", only: ["c0"], reply: source.id })
  assert.match(last(), /跳出一只松鼠/)
})

test("讨论原文时优先保留长文中段，换话题后释放，预算不增加", async (t) => {
  const { db, sch, room, chars } = await setup(t)
  db.configure({ input: 8500, recent: 5100, memory: 512, digest: "", embed: "" })
  const m = { ...db.get("profiles", "m0")!, context: 32768, max: 1024 }
  const add = (text: string, author = "") => db.write({
    room: room.id, id: id(), round: id(), author, name: author || "我", text, time: Date.now(), state: "done",
  })
  const source = add("木屋窗边的黑猫沿着花墙散步。".repeat(68) + "纸条编码ZK721" + "河滩上的小屋里挂着一串铜铃。".repeat(68))
  const get = () => buildContext(db, sch.memory, {
    room, actor: chars[0], signal: new AbortController().signal,
  }, m)
  for (let i = 0; i < 5; i++) {
    add("木屋窗边的黑猫在看什么？")
    add("我猜是河滩上的小屋，还有铜铃。".repeat(56), "c1")
  }
  add("黑猫沿着花墙看见的那张纸到底写着什么？")
  const x = await get()
  assert.ok(x.prompt.history.some((h) => h.content.includes("纸条编码ZK721")))
  assert.ok(x.selection.some((o) => o.id === source.id && !o.clipped))
  assert.ok(x.counts.近况 + x.counts.记忆 + x.counts.人格环境 <= 8500)
  for (let i = 0; i < 3; i++) {
    add("换个话题，明天准备吃什么？")
    add("来碗小馄饨。".repeat(155), "c1")
  }
  add("再来点水果怎么样？")
  assert.ok(!(await get()).prompt.history.some((h) => h.content.includes("纸条编码ZK721")))
})

test("清理 · 单条和整段删除同步到相应快照，不碰留存聊天、存档、参考图、账单和角色", async (t) => {
  const { db, api, room, run } = await setup(t)
  const s = new Service(db, api.vault, () => {})
  const untouched = db.backup()
  const key = await s.save("rooms", { kind: "group", name: "已移除会话名_8891", members: ["c0"] })
  const cards = JSON.stringify(db.all("characters"))
  const ownHash = "7".repeat(64),
    shared = "2".repeat(64),
    role = "a".repeat(64)
  const post = (room: string, text: string, hash?: string) =>
    db.write({
      room,
      id: id(),
      round: id(),
      text,
      author: "",
      name: "我",
      state: "done",
      time: 1,
      attachments: hash ? [{ kind: "image", path: hash }] : [],
    })
  const del = post(room.id, "SINGLE_DELETED_PRIVATE_7993", ownHash)
  const other = post(key, "ROOM_DELETED_PRIVATE_42683", shared)
  const keep = post(room.id, "独立保留_5729", shared)
  db.set("asset:image:" + ownHash, "UNUSED_IMAGE_9667")
  db.set("asset:image:" + shared, "SHARED_IMAGE_965")
  db.set("asset:image:" + role, "REFERENCE_IMAGE_34")
  db.set("mediaActors", { c0: { image: { ref: role } } })
  db.set("slot:example", { rows: [keep] })
  db.set("draft:" + key + ":", "DRAFT_OLD_23489")
  db.set("summary:" + room.id, { text: "SINGLE_DELETED_PRIVATE_7993" })
  db.set("secret:demo", "KEEP-SECRET")
  db.put("memories", {
    ...memoryDefaults,
    id: "erase",
    text: "MEMORY_PURGE_84729",
    auto: true,
    source: del.id,
    room: room.id,
    created: 1,
    updated: 1,
  })
  db.put("memories", {
    ...memoryDefaults,
    id: "pin",
    text: "KEEP-MEM",
    scope: "global",
    source: other.id,
    created: 1,
    updated: 1,
  })
  await s.scheduler.run(key, { text: "查一下", only: ["c0"] })
  const bill = db.usages()[0]
  db.usage({ ...bill, id: "live", room: room.id, roomName: room.name, message: keep.id })
  const before = db.backup("自动")
  const custom = db.backup("我的手动归档")
  s.edit(del.id)
  s.eraseChat(key, false, false)
  const after = db.backup()
  const original = readFileSync(untouched)
  assert.ok(readFileSync(before).includes(Buffer.from("ROOM_DELETED_PRIVATE_42683")))
  assert.deepEqual(s.cleanDeleted(), { count: 2, backups: 2 })
  assert.deepEqual(readFileSync(untouched), original)
  assert.ok(readFileSync(custom).includes(Buffer.from("ROOM_DELETED_PRIVATE_42683")))
  assert.equal(db.usages().length, 2)
  assert.equal(db.usages().find((x) => x.id === bill.id)?.roomName, "")
  assert.equal(db.usages().find((x) => x.id === "live")?.message, keep.id)
  assert.equal(db.usages().find((x) => x.id === bill.id)?.cost, bill.cost)
  assert.equal(db.meta("secret:demo"), "KEEP-SECRET")
  assert.equal(db.matches("MEMORY_PURGE_84729").size, 0)
  for (const path of [before, after, join(db.dir, "courtyard.sqlite")]) {
    verify(path)
    const buf = readFileSync(path)
    for (const token of [
      "SINGLE_DELETED_PRIVATE_7993",
      "ROOM_DELETED_PRIVATE_42683",
      "MEMORY_PURGE_84729",
      "DRAFT_OLD_23489",
      "UNUSED_IMAGE_9667",
      "已移除会话名_8891",
    ])
      assert.equal(buf.includes(Buffer.from(token)), false, token)
    const file = new DatabaseSync(path, { readOnly: true })
    try {
      const snap = new Store(db.dir, file)
      assert.equal(JSON.stringify(snap.all("characters")), cards)
      assert.equal(snap.meta("asset:image:" + role), "REFERENCE_IMAGE_34")
      assert.equal(snap.meta("asset:image:" + shared), "SHARED_IMAGE_965")
      assert.deepEqual(snap.meta("slot:example").rows[0], keep)
      assert.deepEqual(snap.message(keep.id), keep)
      assert.equal(snap.get("memories", "pin")?.text, "KEEP-MEM")
      assert.equal(snap.get("rooms", key), undefined)
    } finally {
      file.close()
    }
  }
  assert.deepEqual(s.cleanDeleted(), { count: 0, backups: 0 })
  await run("现在还可以聊吗", ["c1"])
  assert.equal(db.history(room.id).at(-1)?.author, "c1")
})
test("清理 · 取消、忙碌与损坏快照安全失败，重试尊重保留选择", async (t) => {
  const { db, room, api } = await setup(t)
  const s = new Service(db, api.vault, () => {})
  const kept = db.write({
    room: room.id,
    id: id(),
    round: id(),
    author: "",
    name: "我",
    text: "留存原件",
    time: 1,
    state: "done",
  })
  const f = db.backup(),
    b = readFileSync(f)
  s.eraseChat(room.id, true, false)
  s.pending.add(Promise.resolve())
  assert.throws(() => s.cleanDeleted(), /任务结束/)
  s.pending.clear()
  writeFileSync(f, "bad")
  assert.throws(() => s.cleanDeleted(), /清理未完成/)
  assert.equal(readFileSync(f, "utf8"), "bad")
  assert.equal(readdirSync(join(db.dir, "备份")).length, 1)
  writeFileSync(f, b)
  assert.equal(s.cleanDeleted().backups, 1)
  assert.equal(db.message(kept.id)?.text, "留存原件")
  assert.equal(db.get("retained", room.id)?.history, true)
  assert.ok(readFileSync(f).includes(Buffer.from("留存原件")))
  s.eraseChat(room.id, false, false)
  assert.equal(s.cleanDeleted().backups, 1)
  assert.ok(!readFileSync(f).includes(Buffer.from("留存原件")))
})
test("全员问候与明确征集，不误触泛指、引用、禁止或私下点名", async (t) => {
  const { run, db, servers } = await setup(t)
  db.configure({ judge: "m2", autoMemory: false, replies: 1, requests: 2 })
  for (const q of ["大家好~", "各位好", "大家都说说自己的想法", "你们分别说一下", "大家一起回答"])
    assert.ok(callsEveryone(q), q)
  for (const q of [
    "大家好奇吗",
    "大家好像已经说过了",
    "不用大家都说",
    "我觉得大家都说得很对",
    "「大家好」",
    "大家好，只有甲回复",
  ])
    assert.ok(!callsEveryone(q), q)
  assert.deepEqual((await run("大家好~")).spoken, ["c0", "c1", "c2"])
  assert.equal(servers[2].logs.length, 1)
})
test("发言附带可选工具，不改地址、不强制检索，不授予辅助任务", () => {
  const m = { ...profileDefaults, id: "m", provider: "p", model: "gpt-6.3-astra" }
  const t = { system: "聊天", history: [{ role: "user" as const, content: "嗨" }], web: true }
  const p = { ...providerDefaults, id: "p", protocol: "responses" as const, url: "https://api.openai.com/v1" }
  const b = { ...p, protocol: "chat" as const, url: "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1" }
  for (const provider of [p, b]) {
    const { path, body } = encode(provider, m, t, "聊天")
    assert.equal(path, "/responses")
    assert.deepEqual((body as any).tools, [{ type: "web_search" }])
    assert.equal((body as any).tool_choice, undefined)
    assert.equal((body as any).store, false)
    for (const job of ["调度", "提取", "摘要", "主持", "测试"] as const)
      assert.equal((encode(provider, m, t, job).body as any).tools, undefined)
  }
  assert.equal(encode(b, m, { ...t, web: false }, "聊天").path, "/chat/completions")
  const other = { ...p, url: "https://api.openai.com.untrusted.test/v1" }
  assert.equal(searchKind(other), undefined)
  assert.equal((encode(other, m, t, "聊天").body as any).tools, undefined)
  const g = { ...p, protocol: "vertex" as const, url: "https://aiplatform.googleapis.com/v1/publishers/google" }
  assert.deepEqual((encode(g, m, t, "聊天").body as any).tools, [{ googleSearch: {} }])
})
test("原生事件与来源去重，搜索词不跨厂商转交，拒绝伪链接", () => {
  const info: import("../src/types").SearchInfo = { model: "test", links: [] }
  parseSources({ type: "response.web_search_call.in_progress" }, info)
  assert.ok(info.called)
  const url = "https://example.org/official"
  parseSources({ item: { type: "web_search_call", action: { query: "q", sources: [{ url }] } } }, info)
  parseSources({ annotation: { type: "url_citation", url: "javascript:alert(1)" } }, info)
  parseSources({ annotation: { type: "url_citation", url } }, info)
  assert.equal(info.links.length, 1)
  assert.equal(info.queries, undefined)
  parseSources({ candidates: [{ groundingMetadata: { webSearchQueries: ["词", "词"] } }] }, info)
  assert.deepEqual(info.queries, ["词"])
})
test("同一回合两人各自决定，来源只跟随发言，单人关闭和全局关闭生效", async (t) => {
  const { db, room, run } = await setup(t)
  assert.equal(db.settings.autoSearch, false)
  db.configure({ autoMemory: false, autoSearch: true })
  db.put("providers", { ...db.get("providers", "p0")!, url: "https://api.openai.com/v1", protocol: "responses" })
  db.put("providers", { ...db.get("providers", "p1")!, url: "https://generativelanguage.googleapis.com/v1beta" })
  db.put("profiles", { ...db.get("profiles", "m1")!, stream: false })
  const old = getGlobalDispatcher(), agent = new MockAgent()
  agent.disableNetConnect()
  setGlobalDispatcher(agent)
  t.after(async () => {
    setGlobalDispatcher(old)
    await agent.close()
  })
  const packets: any[] = []
  const openai = () => agent.get("https://api.openai.com")
    .intercept({ path: "/v1/responses", method: "POST" })
    .reply(200, (o) => {
      const body = JSON.parse(String(o.body))
      packets.push(body)
      return {
        output: [{ type: "message", content: [{
          type: "output_text", text: "收到这张车票。",
          annotations: body.tools ? [{ type: "url_citation", url: "https://example.org/a" }] : [],
        }] }],
      }
    })
  openai()
  agent.get("https://generativelanguage.googleapis.com")
    .intercept({ path: "/v1beta/models/model-1:generateContent", method: "POST" })
    .reply(200, (o) => {
      packets.push(JSON.parse(String(o.body)))
      return { candidates: [{ content: { parts: [{ text: "它的颜色真好看。" }] } }] }
    }).times(2)
  const round = await run("给你们看车票", ["c0", "c1"])
  assert.equal(round.spoken.length, 2, JSON.stringify(round.errors))
  assert.equal(db.usages().length, 2)
  for (const packet of packets) {
    assert.match(JSON.stringify(packet), /给你们看车票/)
    assert.match(JSON.stringify(packet), /工具范围/)
    assert.doesNotMatch(JSON.stringify(packet), /example.org/)
    assert.deepEqual(packet.tools, packet.contents ? [{ googleSearch: {} }] : [{ type: "web_search" }])
  }
  const withSources = db.history(room.id).filter(x => x.search)
  assert.equal(withSources.length, 1)
  assert.equal(withSources[0].model, "model-0")
  await run("另一位觉得呢？", ["c1"])
  assert.match(JSON.stringify(packets.at(-1)), /附网页来源/)
  assert.doesNotMatch(JSON.stringify(packets.at(-1)), /example.org/)
  for (const settings of [{ offlineActors: ["c0"] }, { autoSearch: false, offlineActors: [] }]) {
    db.configure(settings)
    openai()
    const next = await run("帮我查查", ["c0"])
    assert.equal(next.spoken.length, 1, JSON.stringify(next.errors))
    assert.equal(packets.at(-1).tools, undefined)
    assert.doesNotMatch(JSON.stringify(packets.at(-1)), /工具范围/)
    assert.equal(db.history(room.id).at(-1)?.search, undefined)
  }
})
test("明确要求本轮不搜索时不提供工具，忽略引号内的转述，下一轮恢复", async (t) => {
  for (const yes of [
    "本轮不准上网搜索，请根据题面作答。",
    "别联网",
    "这轮不要搜",
    "不许偷偷百度",
    "禁止联网",
    "先关掉 web_search",
  ])
    assert.equal(forbidsSearch(yes), true, yes)
  for (const no of [
    "帮我上网搜一下",
    "我刚才说「不准上网搜索」，现在可以查了",
    "别客气，帮我查一下天气",
  ])
    assert.equal(forbidsSearch(no), false, no)
  const { db, room, run } = await setup(t)
  db.configure({ autoMemory: false, autoSearch: true })
  db.put("providers", { ...db.get("providers", "p0")!, url: "https://api.openai.com/v1", protocol: "responses" })
  const old = getGlobalDispatcher(),
    agent = new MockAgent()
  agent.disableNetConnect()
  setGlobalDispatcher(agent)
  t.after(async () => {
    setGlobalDispatcher(old)
    await agent.close()
  })
  const packets: any[] = []
  const reply = () =>
    agent
      .get("https://api.openai.com")
      .intercept({ path: "/v1/responses", method: "POST" })
      .reply(200, (opts) => {
        packets.push(JSON.parse(String(opts.body)))
        return {
          output: [{ type: "message", content: [{ type: "output_text", text: "收到" }] }],
          usage: { input_tokens: 10, output_tokens: 2 },
        }
      })
  reply()
  const blocked = await run("本轮不准上网搜索，请根据题面作答。", ["c0"])
  assert.equal(blocked.spoken.length, 1, JSON.stringify(blocked.errors))
  assert.equal(packets.at(-1).tools, undefined)
  assert.doesNotMatch(JSON.stringify(packets.at(-1)), /工具范围/)
  assert.equal(db.history(room.id).at(-1)?.search, undefined)
  reply()
  const next = await run("现在请查一下公开资料。", ["c0"])
  assert.equal(next.spoken.length, 1, JSON.stringify(next.errors))
  assert.deepEqual(packets.at(-1).tools, [{ type: "web_search" }])
  assert.match(JSON.stringify(packets.at(-1)), /工具范围/)
})
test("询问绑定型号保留实际发言型号", async (t) => {
  const { run, servers, db, room } = await setup(t)
  await run("你的型号是什么", ["c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)?.body), /本条请求型号 model-1/)
  assert.equal(db.history(room.id).at(-1)?.model, "model-1")
})

import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { mock } from "./mock"
import { Store, id, verify, tokens } from "../src/core/db"
import { Gateway } from "../src/core/gateway"
import { Scheduler, mentionsAll, callsEveryone } from "../src/core/scheduler"
import { QualityCenter } from "../src/core/quality"
import { Service } from "../src/core/service"
import { controlStory, replay, advance, newStory, opensStory, closesStory } from "../src/core/story"
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici"
import { providerDefaults, profileDefaults, charDefaults, type Protocol, memoryDefaults } from "../src/types"
async function setup(t: TestContext) {
  mkdirSync(".work/tests", { recursive: true })
  const dir = mkdtempSync(".work/tests/case-")
  const db = new Store(dir)
  const api = new Gateway(db, { seal: async (x) => x, open: async (x) => x, confirm: async () => true })
  const sch = new Scheduler(db, api)
  const servers = await Promise.all(["甲", "乙", "丙"].map(mock))
  t.after(() => {
    sch.stop()
    db.close()
    servers.forEach((x) => x.close())
  })
  const chars = servers.map((server, i) => {
    const protocol: Protocol = (["chat", "gemini", "claude"] as const)[i]
    const p = db.put("providers", {
      ...providerDefaults,
      name: protocol,
      id: "p" + i,
      url: server.url,
      protocol,
    })
    db.set("secret:" + p.id, JSON.stringify({ key: "fake-" + i, headers: "{}", proxy: "" }))
    const m = db.put("profiles", {
      ...profileDefaults,
      id: "m" + i,
      name: "m" + i,
      model: "model-" + i,
      provider: p.id,
      temperature: "0." + i,
    })
    return db.put("characters", {
      ...charDefaults,
      id: "c" + i,
      profile: m.id,
      name: ["甲", "乙", "丙"][i],
      persona: "PERSONA-" + i,
    })
  })
  const room = db.put("rooms", {
    id: id(),
    name: "测试群",
    kind: "group",
    members: chars.map((x) => x.id),
    muted: [],
    updated: 0,
  })
  return {
    db,
    sch,
    api,
    room,
    chars,
    servers,
    run: (text: string, only?: string[]) => sch.run(room.id, { text, only }),
  }
}
test("场景事实、否定、推测、合流、复活和别名", async (t) => {
  const { chars } = await setup(t)
  const roster = chars.map((c, i) => ({
    ...c,
    name: ["北辰", "南星", "白桦树"][i],
    aliases: i === 2 ? "白桦,小白" : "",
  }))
  const story = newStory()
  const say = (s: string, a = "") => advance(story, roster, s, a)
  const state = () => roster.map((c) => story.cast[c.id] || "在场")
  assert.ok(opensStory("我们现在来玩一个解谜游戏吧"))
  assert.ok(!closesStory("她轻声说，游戏结束了"))
  say("北辰没有死，南星是不是失踪了？「白桦树死亡」。如果小白消失了怎么办？")
  assert.deepEqual(state(), ["在场", "在场", "在场"])
  say("分头行动，我和北辰一组，南星和白桦树一组。")
  assert.deepEqual(state(), ["在场", "分头行动", "分头行动"])
  say("小白在观测站突然失踪了。大家重新集合。")
  assert.deepEqual(state(), ["在场", "在场", "失踪"])
  say("找到白桦树的背包。")
  assert.equal(state()[2], "失踪")
  say("我们找到了白桦树。南星被怪物杀死。")
  assert.deepEqual(state(), ["在场", "死亡", "在场"])
  say("南星归队了。南星复活了。", "c0")
  assert.equal(state()[1], "死亡")
  say("南星复活了。")
  assert.equal(state()[1], "在场")
  say("分头行动，北辰和我一组，其他人去鬼屋")
  assert.deepEqual(state(), ["在场", "分头行动", "分头行动"])
  say("两队汇合。北辰被鬼拖进了地下室。")
  assert.deepEqual(state(), ["失踪", "在场", "在场"])
  say("我和南星去找北辰")
  assert.equal(state()[0], "失踪")
})
test("模拟中同轮拦截离场者，隔离见闻和记忆，退出后恢复", async (t) => {
  const { db, room, servers, run, sch } = await setup(t)
  const now = () => db.get("rooms", room.id)!
  db.configure({ extract: "m2", embed: "m2", digest: "m2", onEnd: true, autoMemory: true })
  await run("开始情景模拟")
  assert.ok(now().story)
  servers[0].state.answer = "乙消失了。"
  const r = await run("甲你先走，乙你走最后")
  assert.deepEqual(r.spoken, ["c0"])
  assert.equal(now().story!.cast.c1, "失踪")
  assert.equal((await run("@乙 在吗")).requests, 0)
  assert.equal((await sch.run(room.id, { only: ["c1"], limit: 1 })).requests, 0)
  servers[0].state.answer = "藏好"
  await run("甲你记住我的代号是秘密档案007")
  assert.equal(db.all("memories").length, 0)
  assert.equal(servers[2].logs.length, 0)
  assert.deepEqual((await run("乙归队了，乙你看看")).spoken, ["c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs), /秘密档案007/)
  assert.match(JSON.stringify(servers[1].logs), /情景模拟/)
  await run("乙死亡，丙失踪，甲独自离队")
  assert.equal((await run("打开大门")).requests, 0)
  assert.equal((await run("游戏结束")).requests, 0)
  assert.equal(now().story, undefined)
  assert.deepEqual((await run("乙你说说")).spoken, ["c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)), /秘密档案007|情景模拟|乙死亡/)
  assert.ok(!db.all("memories").some((m) => m.text.includes("秘密档案007")))
})
test("模拟控制 · 手动修正、编辑回滚、分支和原始禁言", async (t) => {
  const { db, room, run, api } = await setup(t)
  const svc = new Service(db, api.vault, () => {})
  const now = () => db.get("rooms", room.id)!
  db.put("rooms", { ...room, muted: ["c2"] })
  svc.story(room.id, "start")
  await run("乙失踪，甲你先去")
  const first = db.history(room.id)[0]
  assert.equal(now().story?.cast.c1, "失踪")
  svc.edit(first.id, "甲你先去")
  assert.equal(now().story?.cast.c1, undefined)
  svc.story(room.id, "adjust", "c1", "死亡")
  await run("甲你继续")
  assert.equal(db.get("rooms", svc.branch(db.history(room.id).at(-1)!.id))!.story?.cast.c1, "死亡")
  svc.story(room.id, "end")
  assert.deepEqual(now().muted, ["c2"])
  assert.equal(now().story, undefined)
})
test("自选备用 · 只切一条，按实际模型计费，拒绝跨连接或重复绑定", async (t) => {
  const { db, api, chars, run, room, servers } = await setup(t)
  const svc = new Service(db, api.vault, () => {})
  const backup = db.put("profiles", {
    ...db.get("profiles", "m0")!,
    id: "spare",
    name: "备用",
    model: "lite",
    temperature: "0.7",
    priced: true,
    priceIn: 2,
  })
  const actor = { ...chars[0], fallbackProfile: backup.id, fallbackRetries: 0 }
  for (const bad of ["m0", "m1", "missing"])
    await assert.rejects(svc.save("characters", { ...actor, fallbackProfile: bad }), /同一连接/)
  await svc.save("characters", actor)
  assert.throws(() => svc.remove("profiles", backup.id), /绑定/)
  await assert.rejects(svc.save("profiles", { ...backup, provider: "p1" }), /主备/)
  assert.equal((svc.exportData("card", actor.id) as any).fallbackProfile, "")
  const ask = () => run("@甲 你的模型型号是什么", ["c0"])
  servers[0].state.busyOnce = true
  const res = await ask()
  assert.equal(res.requests, 2, JSON.stringify(res))
  assert.deepEqual(
    servers[0].logs.map((x) => x.body.model),
    ["model-0", "lite"],
  )
  assert.equal(servers[0].logs[1].body.temperature, 0.7)
  assert.match(JSON.stringify(servers[0].logs[1].body), /本条请求型号 lite（临时备用）/)
  assert.equal(db.history(room.id).at(-1)?.temporary, true)
  assert.ok(db.usages().some((x) => x.model === "lite" && x.cost > 0))
  assert.equal((await ask()).requests, 1)
  assert.equal(db.history(room.id).at(-1)?.model, "model-0")
  assert.match(JSON.stringify(servers[0].logs.at(-1)!.body), /本条请求型号 model-0/)
  assert.equal(db.history(room.id).at(-1)?.temporary, false)
  servers[0].state.failure = "503"
  const failed = await ask()
  assert.equal(failed.requests, 2)
  assert.match(failed.errors.join(), /备用模型/)
  servers[0].state.failure = "401"
  assert.equal((await ask()).requests, 1)
  assert.equal(servers[1].logs.length, 0)
})
test("01 独立 HTTP 服务 · 三协议/三地址/三密钥/参数", async (t) => {
  const { run, servers, db } = await setup(t)
  const r = await run("@甲 你好", ["c0", "c1", "c2"])
  assert.equal(r.spoken.length, 3, JSON.stringify(r))
  servers.forEach(({ logs }, i) => {
    assert.equal(logs.length, 1)
    const { headers, body, url } = logs[0]
    assert.equal(
      headers[["authorization", "x-goog-api-key", "x-api-key"][i]],
      (i === 0 ? "Bearer " : "") + "fake-" + i,
    )
    assert.equal(JSON.stringify(headers).match(/fake-/g)?.length, 1)
    assert.equal(
      url,
      ["/v1/chat/completions", "/v1/models/model-1:streamGenerateContent?alt=sse", "/v1/messages"][i],
    )
    if (i !== 1) assert.equal(body.model, "model-" + i)
    assert.equal((body.generationConfig || body).temperature, i / 10)
    assert.ok(JSON.stringify(body).includes("PERSONA-" + i))
    assert.equal(JSON.stringify(body).match(/PERSONA-/g)?.length, 1)
  })
  assert.ok(db.usages().every((u) => u.input === 10 && u.output === 5 && !u.estimated))
})
test("02 同连接不同模型与人格；Responses 和 Compatible 非流式", async (t) => {
  const { db, servers, run } = await setup(t)
  db.put("profiles", { ...db.get("profiles", "m1")!, provider: "p0" })
  for (const protocol of ["compatible", "responses"] as const) {
    db.put("providers", { ...db.get("providers", "p0")!, protocol })
    for (let i = 0; i < 2; i++) db.put("profiles", { ...db.get("profiles", "m" + i)!, stream: false })
    const { spoken } = await run("@甲 发言", ["c0", "c1"])
    assert.deepEqual(spoken, ["c0", "c1"])
    const requests = servers[0].logs.splice(0)
    assert.equal(requests.length, spoken.length)
    requests.forEach(({ body, url }, i) => {
      assert.equal(url, protocol === "responses" ? "/v1/responses" : "/v1/chat/completions")
      assert.equal(body.model, "model-" + i)
      assert.ok(JSON.stringify(body).includes("PERSONA-" + i))
    })
  }
})
test("手动选人限制发言范围，范围内点名优先开场，不越过禁言", async (t) => {
  const { db, chars, run, room } = await setup(t)
  db.put("characters", { ...chars[0], active: 0, interrupt: 0, priority: 0 })
  db.put("characters", { ...chars[1], active: 100, interrupt: 100, priority: 100 })
  assert.deepEqual((await run("@甲 发言", ["c1", "c0"])).spoken, ["c0", "c1"])
  assert.deepEqual((await run("@乙 发言", ["c0", "c1"])).spoken, ["c1", "c0"])
  assert.deepEqual((await run("@甲 发言", ["c1"])).spoken, ["c1"])
  db.put("rooms", { ...room, muted: ["c0"] })
  assert.deepEqual((await run("@甲 发言", ["c0", "c1"])).spoken, ["c1"])
})
test("03 自然接话 · 第二个服务器收到首条已发布回复", async (t) => {
  const { db, servers, run, room } = await setup(t)
  db.put("rooms", { ...room, members: ["c0", "c1"] })
  servers[0].state.answer = "刚到的答案 9527，@乙 你怎么看？"
  const r = await run("@甲 你怎么看")
  assert.deepEqual(r.spoken, ["c0", "c1"])
  assert.match(JSON.stringify(servers[1].logs[0].body.contents), /甲：.*9527/)
})
test("自然点名 · 依次发言，空回复、沉默或禁言都不拉失踪成员补位", async (t) => {
  const { db, chars, servers, room, run } = await setup(t)
  for (const [i, name] of ["小岚", "白桦树", "南星"].entries())
    db.put("characters", {
      ...chars[i],
      name,
      aliases: i === 0 ? "岚岚,岚岚同学" : "",
      active: i === 1 ? 100 : 0,
      interrupt: 100,
    })
  db.configure({ mode: "高自主", each: 3 })
  const order = "南星你跟着  我拿着灯，小岚你走最后。"
  servers[2].state.answer = "光落在小岚身后。@白桦树"
  servers[0].state.answer = ""
  const a = await run(order)
  assert.deepEqual(a.spoken, ["c2"])
  assert.equal(a.requests, 2)
  assert.match(a.errors.join(), /小岚/)
  assert.doesNotMatch(servers[0].logs[0].body.messages[0].content, /SILENT/)
  servers[0].state.answer = "我在。"
  assert.deepEqual((await run(order)).spoken, ["c2", "c0"])
  assert.deepEqual((await run("南星和小岚，你们先走")).spoken, ["c2", "c0"])
  assert.deepEqual((await run("小岚，你听到「白桦树你来」了吗？")).spoken, ["c0"])
  assert.deepEqual((await run("岚岚，你看看白桦树的绳子")).spoken, ["c0"])
  servers[0].state.answer = "[[SILENT]]"
  assert.deepEqual((await run("小岚你跟着")).spoken, [])
  db.put("rooms", { ...room, muted: ["c0"] })
  assert.equal((await run("小岚你来")).requests, 0)
  assert.equal(servers[1].logs.length, 0)
})
test("硅基千问仅推理未给正文时补答一次，不修改原模型、不让其他人顶替", async (t) => {
  const { db, run, servers } = await setup(t)
  const prev = getGlobalDispatcher(),
    agent = new MockAgent()
  agent.disableNetConnect()
  setGlobalDispatcher(agent)
  t.after(async () => {
    setGlobalDispatcher(prev)
    await agent.close()
  })
  db.put("providers", { ...db.get("providers", "p0")!, url: "https://api.siliconflow.cn/v1" })
  db.put("profiles", {
    ...db.get("profiles", "m0")!,
    model: "Qwen/Qwen3.8-27B",
    reason: "low",
    caps: ["reason", "max"],
  })
  const hit = () =>
    agent.get("https://api.siliconflow.cn").intercept({ path: "/v1/chat/completions", method: "POST" })
  const empty = {
    choices: [{ delta: {}, finish_reason: "stop" }],
    usage: { completion_tokens: 503, completion_tokens_details: { reasoning_tokens: 503 } },
  }
  const blank = () =>
    hit().reply(200, "data: " + JSON.stringify(empty) + "\n\ndata: [DONE]\n\n", {
      headers: { "content-type": "text/event-stream" },
    })
  blank()
  let retry: any
  hit().reply(200, (opts) => {
    retry = JSON.parse(String(opts.body))
    return { choices: [{ message: { content: "跟上了" } }] }
  })
  const r = await run("甲你走最后")
  assert.equal(r.requests, 2)
  assert.equal(retry.enable_thinking, false)
  assert.equal(retry.reasoning_effort, undefined)
  assert.deepEqual(r.spoken, ["c0"])
  assert.equal(db.get("profiles", "m0")?.reason, "low")
  blank()
  blank()
  const second = await run("甲你走最后")
  assert.equal(second.requests, 2)
  assert.match(second.errors.join(), /补答失败/)
  assert.equal(servers[1].logs.length + servers[2].logs.length, 0)
  db.configure({ requests: 1 })
  blank()
  assert.equal((await run("甲你走最后")).requests, 1)
  agent.assertNoPendingInterceptors()
})
test("04 分片沉默标记不进入数据库，单独点名", async (t) => {
  const { run, servers, db, room } = await setup(t)
  servers[1].state.answer = "[[SILENT]]"
  assert.deepEqual((await run("@甲 事情", ["c0", "c1"])).spoken, ["c0"])
  assert.equal(db.history(room.id).length, 2)
  assert.deepEqual((await run("只让@丙 单独回答")).spoken, ["c2"])
})
test("05 互相提问达到人数和硬上限后停止", async (t) => {
  const { servers, room, db, run } = await setup(t)
  db.put("rooms", { ...room, members: ["c0", "c1"] })
  servers[0].state.answer = "@乙 继续？"
  servers[1].state.answer = "@甲 继续？"
  const r = await run("@甲 开始")
  assert.equal(r.spoken.length, 2)
  await delay(60)
  assert.equal(db.usages().length, 2)
  db.configure({ each: 10 })
  assert.equal((await run("@甲 开始")).spoken.length, 3)
})
test("06 打断保留部分内容，迟到数据不写入", async (t) => {
  const { servers, run, room, db } = await setup(t)
  servers[0].state.delay = 100
  servers[0].state.answer = "已见迟到"
  const old = run("@甲 说", ["c0"])
  for (let i = 0; i < 80 && !db.history(room.id).some((x) => x.state === "writing"); i++) await delay(10)
  await run("新的", ["c1"])
  assert.equal((await old).state, "已中断")
  await delay(220)
  assert.equal(db.history(room.id)[1].state, "partial")
  assert.ok(!JSON.stringify(db.history(room.id)).includes("迟到"))
  assert.equal(db.history(room.id).at(-1)?.author, "c1")
})
test("质量检测 · 独立合成对话、费用、失败停止、取消和记录", async (t) => {
  const { api, db, servers } = await setup(t)
  const q = new QualityCenter(api, new Map(), () => {})
  const server = servers[0]
  server.state.answer = "馆长，已登记。"
  const a = await q.run("m0")
  assert.equal(a.limit, 96)
  assert.equal(a.samples[0].reasoning, 0)
  assert.equal(a.samples.length, 2)
  assert.ok(a.samples[0].pass && !a.samples[1].pass && !a.samples[1].error)
  assert.equal(db.usages().filter((u) => u.task === "质量检测").length, 2)
  assert.equal(server.logs[1].body.messages.length, 4)
  assert.equal(server.logs[1].body.max_tokens, 96)
  assert.doesNotMatch(JSON.stringify(server.logs.map((l) => l.body)), /PERSONA/)
  assert.doesNotMatch(JSON.stringify(q.state()), /fake-|已登记/)
  const extended = await q.run("m0", true)
  assert.equal(extended.samples.length, 4)
  assert.ok(server.logs.at(-1)!.body.messages.length === 8)
  db.put("providers", { ...db.get("providers", "p1")!, retries: 3 })
  servers[1].state.busyOnce = true
  const b = await q.run("m1")
  assert.equal(b.samples.length, 1)
  assert.match(b.samples[0].error!, /429/)
  assert.equal(servers[1].logs.length, 1)
  server.state.firstDelay = 400
  const running = q.run("m0")
  await assert.rejects(q.run("m0"), /正在检测/)
  await delay(80)
  q.stop()
  assert.ok((await running).cancelled)
  assert.equal(q.state().history.length, 4)
  assert.equal(q.state().live, undefined)
  assert.equal(db.db.prepare("select count(*) n from messages").get()!.n, 0)
})
test("07 私聊记忆与群聊隔离 · 08 切换模型保留身份关系", async (t) => {
  const { db, chars, run, sch, room, servers } = await setup(t)
  const priv = db.put("rooms", { ...room, id: id(), kind: "private", members: ["c0"] })
  await sch.run(priv.id, { text: "记住我的代号是月台47" })
  assert.equal(db.all("memories")[0].scope, "private")
  await run("@甲 提到代号", ["c0", "c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs), /月台47/)
  assert.doesNotMatch(JSON.stringify(servers[0].logs[1]), /月台47/)
  db.put("characters", { ...chars[0], relations: "旧关系", profile: "m1" })
  await sch.run(priv.id, { text: "还记得我的代号吗" })
  assert.equal(db.history(priv.id).length, 4)
  const last = JSON.stringify(servers[1].logs.at(-1))
  assert.match(last, /旧关系/)
  assert.match(last, /月台47/)
  assert.equal(db.all("memories")[0].owner, "c0")
})
test("独立试用私聊只发本会话资料，不调用额外模型", async (t) => {
  const { db, chars, sch, room, servers } = await setup(t)
  const priv = db.put("rooms", { ...room, id: id(), kind: "private", members: ["c0"] })
  db.put("characters", { ...chars[0], isolatedPrivate: true })
  db.configure({
    extract: "m1",
    digest: "m1",
    embed: "m1",
    onEnd: true,
    autoMemory: true,
    recent: 60,
    summary: 200,
  })
  for (const [text, scope, origin] of [
    ["全局暗号", "global", ""],
    ["别处暗号", "private", room.id],
    ["本地暗号", "private", priv.id],
  ] as const)
    db.put("memories", {
      ...memoryDefaults,
      scope,
      owner: "c0",
      room: origin,
      text,
      id: id(),
      created: 1,
      updated: 1,
      pinned: true,
      always: true,
    })
  for (let i = 0; i < 4; i++) await sch.run(priv.id, { text: "记住我的代号是星星" + "月".repeat(100) })
  assert.equal(servers[0].logs.length, 4)
  assert.equal(servers[1].logs.length, 0)
  assert.match(JSON.stringify(servers[0].logs), /本地暗号/)
  assert.doesNotMatch(JSON.stringify(servers[0].logs), /全局暗号|别处暗号/)
})
test("09 1200 条历史 · 人格/摘要/检索/预算", async (t) => {
  const { db, run, room, sch } = await setup(t)
  db.configure({ debug: true, input: 4000, recent: 1500, summary: 600 })
  db.put("memories", {
    ...memoryDefaults,
    room: room.id,
    text: "蓝莓派偏好",
    created: 1,
    updated: 1,
    id: id(),
    pinned: true,
  })
  db.transaction(() => {
    for (let i = 0; i < 1200; i++)
      db.write({
        room: room.id,
        id: id(),
        round: id(),
        time: Date.now() - 1200 + i,
        name: "我",
        author: "",
        text: i === 1100 ? "蓝莓派上放了一枚杏仁" : i === 1101 ? "能不能带上雨衣" : "旧消息".repeat(50) + i,
        state: "done",
      })
  })
  await run("上回蓝莓派放了什么？", ["c0"])
  const x = sch.debug.get(room.id) as any
  assert.match(x.summary, /杏仁/)
  assert.doesNotMatch(x.summary, /旧消息/)
  assert.ok(x.facts.includes("蓝莓派") && x.base.includes("PERSONA-0"))
  assert.match(JSON.stringify(x.实际请求), /杏仁.*旧消息.*【当前对话】.*上回蓝莓派放了什么/)
  assert.ok(tokens(JSON.stringify(x.实际请求)) < 4000)
  assert.equal(db.history(room.id).length, 1202)
  await run("能不能只靠听觉辨别方向？", ["c0"])
  assert.doesNotMatch(JSON.stringify((sch.debug.get(room.id) as any).实际请求), /带上雨衣/)
})
test("群聊正文引用控制标记时保留原文与限定语，后两位看到完整上文", async (t) => {
  const { db, room, servers, run } = await setup(t)
  db.configure({ autoMemory: false, replies: 3 })
  const answer = "可以单独发 `[[SILENT]]` 旁听。\n但这只是备选，首要目标还得问作者。"
  servers[0].state.answer = answer
  servers[1].state.answer = "[[HISTORY]] 在这里是文字。"
  servers[2].state.answer = "明白了。"
  const round = await run("@甲 @乙 @丙 聊聊你们看到的选项")
  assert.equal(db.history(room.id)[1].text, answer)
  assert.deepEqual(round.spoken, ["c0", "c1", "c2"])
  for (const i of [1, 2]) {
    const packet = JSON.stringify(servers[i].logs[0].body)
    assert.ok(packet.includes(JSON.stringify(answer).slice(1, -1)))
  }
  assert.ok(JSON.stringify(servers[2].logs[0].body).includes(servers[1].state.answer))
  servers[0].state.answer = "  [[SILENT]]\n"
  assert.deepEqual((await run("这次呢？", ["c0"])).spoken, [])
})

test("流式聊天 · 连续正文允许超过连接时长，停住则保存半条且不补发", async (t) => {
  const { db, servers, room, run } = await setup(t)
  db.put("providers", { ...db.get("providers", "p0")!, timeout: 0.5, retries: 1 })
  servers[0].state.answer = "分段发来的正文"
  servers[0].state.delay = 320
  const complete = await run("展开讲讲", ["c0"])
  assert.deepEqual(complete.errors, [])
  assert.equal(db.history(room.id).at(-1)?.text, servers[0].state.answer)
  servers[0].state.delay = 750
  const stalled = await run("还有吗", ["c0"])
  assert.match(stalled.errors.join(), /请求超时/)
  assert.equal(db.history(room.id).at(-1)?.state, "partial")
  assert.equal(servers[0].logs.length, 2)
})
test("10 超时/断网/401/429/500/404/错误格式/流中断；崩溃状态恢复与备份", async (t) => {
  const { db, servers, room, run } = await setup(t)
  for (const failure of ["超时", "断开", "401", "429", "500", "404", "格式", "流断"]) {
    servers[0].state.failure = failure
    db.put("providers", { ...db.get("providers", "p0")!, timeout: failure === "超时" ? 0.06 : 3 })
    const r = await run("@甲 继续", ["c0", "c1"])
    assert.deepEqual(r.spoken, ["c1"], failure)
    assert.ok(r.errors.length)
    assert.doesNotMatch(JSON.stringify(r), /secret-do-not-log/)
  }
  db.write({ ...db.history(room.id).at(-1)!, id: id(), state: "writing" })
  verify(db.backup())
  const other = new Store(db.dir)
  assert.equal(other.history(room.id).at(-1)?.state, "partial")
  other.close()
})
test("09b 可选摘要、缺失 usage 的估算、最新提问在超长接话时仍保留", async (t) => {
  const { db, room, servers, run, sch } = await setup(t)
  db.put("profiles", { ...profileDefaults, name: "摘要", model: "digest", id: "digest", provider: "p0" })
  db.configure({ digest: "digest", recent: 120, summary: 300, debug: true, input: 1800 })
  await run("历史".repeat(270), ["c0"])
  await run("新问题", ["c0"])
  assert.ok(db.usages().some((x) => x.task === "摘要" && x.estimated))
  assert.equal((sch.debug.get(room.id) as any).summary, "压缩完成")
  servers[0].state.answer = "非常长".repeat(900)
  await run("@甲 仍要保留的用户问题", ["c0", "c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)), /仍要保留的用户问题/)
})
test("12 调度、向量、记忆统一统计；费用和请求限额", async (t) => {
  const { db, run, servers } = await setup(t)
  for (const name of ["judge", "embed", "extract"])
    db.put("profiles", { ...profileDefaults, name, model: name, id: name, provider: "p0" })
  db.configure({ judge: "judge", extract: "extract", embed: "embed" })
  await run("我喜欢散步")
  db.put("memories", { ...db.all("memories")[0], pinned: true })
  await run("散步", ["c0"])
  const usage = db.usages()
  for (const job of ["调度", "向量", "提取", "聊天"])
    assert.ok(
      usage.some((x) => x.task === job),
      job,
    )
  db.configure({ dayRequests: usage.length })
  await run("更多", ["c0"])
  assert.equal(db.usages().length, usage.length)
  db.put("providers", { ...db.get("providers", "p0")!, priceIn: 10, priceOut: 100 })
  db.configure({ dayRequests: 0, roundCost: 0.001, extract: "", embed: "" })
  const n = servers[0].logs.length
  assert.match((await run("收费", ["c0"])).errors.join(), /预算/)
  assert.equal(servers[0].logs.length, n)
})
test("GM 只读本局，安排发言，禁止队友擅改状态，结束后退出", async (t) => {
  const { db, servers, room, run } = await setup(t)
  await run("日常秘密", ["c1"])
  const old = db.history(room.id)[0]
  controlStory(db, room, "start")
  controlStory(db, room, "adjust", "c0", "失踪")
  db.write({ ...old, id: id(), story: room.story!.id, excluded: true, text: "剧情外秘密" })
  controlStory(db, room, "gm", "m0", "保持恐怖")
  assert.equal(servers[0].logs.length, 0)
  servers[0].state.answer = JSON.stringify({
    scene: "雾笛响了。",
    speakers: [1, 3, 3, 2],
    changes: [],
    recap: "灯塔门口",
  })
  servers[2].state.answer = "乙死了。"
  const first = await run("四周有什么？")
  assert.deepEqual(first.spoken, ["c2", "c1"], JSON.stringify(first.errors))
  const sent = JSON.stringify(servers[0].logs[0].body)
  assert.match(sent, /保持恐怖/)
  assert.match(sent, /只按剧情计时/)
  assert.doesNotMatch(sent, /用户本地时间|UTC[+-]/)
  assert.doesNotMatch(sent, /秘密|PERSONA|fake-|测试群/)
  assert.match(JSON.stringify(servers[1].logs.at(-1)?.body), /GM 旁白.*雾笛响了/)
  servers[0].state.answer = JSON.stringify({
    scene: "门关上，丙留在外面。",
    speakers: [3, 2],
    changes: [{ id: 3, state: "分头行动" }],
  })
  assert.deepEqual((await run("门关了")).spoken, ["c1"])
  assert.match(JSON.stringify(servers[0].logs.at(-1)?.body), /灯塔门口/)
  const current = db.get("rooms", room.id)!
  replay(db, current)
  assert.deepEqual(current.story?.cast, { c0: "失踪", c2: "分头行动" })
  await run("结束游戏")
  await run("日常", ["c1"])
  assert.equal(servers[0].logs.length, 2)
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)?.body), /雾笛响了|灯塔门口/)
  assert.equal(db.get("rooms", room.id)?.story, undefined)
})
test("GM 点名优先、拒绝复活、无效响应回退、切换连接停止外发", async (t) => {
  const { db, servers, room, run } = await setup(t)
  controlStory(db, room, "start")
  controlStory(db, room, "adjust", "c0", "死亡")
  controlStory(db, room, "gm", "m0")
  servers[0].state.answer = JSON.stringify({ scene: "来了", speakers: [3], changes: [] })
  assert.deepEqual((await run("@乙 你怎么看？")).spoken, ["c1"])
  servers[0].state.answer = JSON.stringify({
    scene: "甲复活",
    speakers: [1],
    changes: [{ id: 1, state: "在场" }],
  })
  assert.match((await run("继续", ["c1"])).errors.join(), /GM/)
  assert.equal(db.get("rooms", room.id)?.story?.cast.c0, "死亡")
  servers[0].state.answer = "garbage"
  assert.deepEqual((await run("丙失踪了", ["c1"])).spoken, ["c1"])
  assert.equal(db.get("rooms", room.id)?.story?.cast.c2, "失踪")
  db.put("profiles", { ...db.get("profiles", "m0")!, provider: "p2" })
  await run("继续", ["c1"])
  assert.equal(servers[2].logs.length, 0)
  assert.equal(servers[0].logs.length, 3)
})

import { normalizeCaps, mediaRoom, isImageRequest, withoutDraw } from "../src/media"
import { segments, Clauses } from "../src/core/speech"
import { encode } from "../src/core/protocol"
import { WorkQueue } from "../src/core/mediaQueue"
import { windowsVoice } from "../src/core/mediaTransport"
const artKey = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
const caps = () => {
  const c = normalizeCaps()
  Object.assign(c.image, {
    enabled: true,
    provider: "p0",
    adapter: "openai",
    model: "drawing",
    price: "0.04",
    style: "水彩",
  })
  Object.assign(c.voice, {
    enabled: true,
    provider: "p0",
    model: "speech",
    adapter: "openai",
    voice: "aria",
    price: "0.1",
  })
  return c
}
test("媒体 · 分句不重读，跳过代码、动作、表格、链接和画图指令", () => {
  const code = "\x60\x60\x60"
  const s =
    "（抬起头。）你好！**今天**下雨。\n" +
    code +
    "js\nconsole.log(42);\n" +
    code +
    "\n*点头*去散步吗？\n|语音|图片|\n|---|---|\n|是|否|\n[[DRAW:小猫]]"
  const x = new Clauses(),
    out: string[] = []
  for (let i = 1; i < s.length; i++) out.push(...x.take(withoutDraw(s.slice(0, i))))
  out.push(...x.take(withoutDraw(s), true))
  assert.deepEqual(out, ["你好！", "今天下雨。", "去散步吗？"])
  assert.deepEqual(segments("hello, world. hello"), ["hello, world.", "hello"])
  assert.equal(isImageRequest("讨论画风"), false)
  assert.equal(isImageRequest("不要画图"), false)
  assert.equal(isImageRequest("请帮我画一张海报"), true)
})
test("媒体 · 配置独立，默认不调用，按需与自主作画，视觉只给已启用的角色", async (t) => {
  const { sch, room, run, db, servers } = await setup(t),
    media = sch.media
  media.saveActor("c0", caps())
  const vision = normalizeCaps()
  vision.vision = true
  media.saveActor("c1", vision)
  await run("画一张", ["c0"])
  assert.equal(servers[0].logs.length, 1)
  media.saveRoom(room.id, { ...mediaRoom, mode: "按需" })
  servers[0].state.answer = "画好了。[[DRAW:两只小猫]]"
  await run("晚安", ["c0"])
  assert.equal(servers[0].logs.length, 2)
  const turn = await run("请画一张小猫", ["c0"])
  assert.deepEqual(turn.errors, [])
  const m = db.history(room.id).at(-1)!
  assert.equal(m.text, "画好了。")
  assert.ok(m.attachments?.[0])
  assert.equal(servers[0].logs.at(-1)?.body.prompt, "两只小猫\n水彩")
  assert.equal(db.usages().find((u) => u.task === "生图")?.cost, 0.04)
  await run("你看见了什么", ["c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /inlineData.*iVBOR/)
  await run("图片呢", ["c2"])
  assert.doesNotMatch(JSON.stringify(servers[2].logs.at(-1)!.body), /iVBOR/)
  media.saveRoom(room.id, { ...mediaRoom, mode: "自主" })
  await run("继续", ["c0"])
  assert.equal(db.usages().filter((u) => u.task === "生图").length, 2)
  const r = db.get("rooms", room.id)!
  controlStory(db, r, "start")
  await run("新的一局", ["c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)!.body), /iVBOR/)
})
test("媒体 · 离场期间的图片隔离，引用可见图片，多协议视觉编码", async (t) => {
  const { sch, db, run, room, servers } = await setup(t)
  const cfg = caps()
  cfg.vision = true
  sch.media.saveActor("c1", cfg)
  controlStory(db, room, "start")
  const path = sch.media.storeAsset("data:image/png;base64," + artKey, "image")
  const image = db.write({
    id: id(),
    state: "done",
    room: room.id,
    story: room.story?.id,
    round: "r",
    name: "甲",
    author: "c0",
    text: "画",
    time: Date.now(),
    audience: ["c0"],
    attachments: [{ kind: "image", path }],
  })
  await sch.run(room.id, { text: "看看", reply: image.id, only: ["c1"] })
  assert.doesNotMatch(JSON.stringify(servers[1].logs[0].body), /iVBOR/)
  db.write({ ...image, audience: ["c1"] })
  await sch.run(room.id, { text: "看看", reply: image.id, only: ["c1"] })
  assert.match(JSON.stringify(servers[1].logs.at(-1)?.body), /iVBOR/)
  for (const protocol of ["gemini", "claude", "responses", "chat", "vertex", "compatible"] as const) {
    const p = { ...db.get("providers", "p0")!, protocol }
    const m = db.get("profiles", "m0")!
    const body = encode(
      p,
      m,
      { system: "test", history: [{ role: "user", content: "ok", image: sch.media.asset(path, "image") }] },
      "聊天",
    ).body
    assert.match(JSON.stringify(body), /iVBOR/)
  }
})
test("媒体 · 首句在文本结束前送出，原生流、语音缓存、静音与重播", async (t) => {
  const { sch, room, db, run, servers } = await setup(t)
  const media = sch.media,
    events: any[] = []
  media.emit = (e) => {
    events.push({ ...e, writing: db.message(e.message)?.state })
  }
  media.saveActor("c0", caps())
  media.saveRoom(room.id, { ...mediaRoom, auto: true })
  servers[0].state.answer = "嗨。你好。"
  servers[0].state.delay = 220
  await run("hi", ["c0"])
  await Promise.all([...media.pending])
  const m = db.history(room.id).at(-1)!
  const parts = events.filter((e) => e.type === "part")
  assert.ok(parts.length >= 4)
  assert.equal(
    parts.reduce((n, e) => n + e.bytes.length, 0),
    192000,
  )
  assert.equal(parts[0].writing, "writing")
  assert.equal(parts[0].bytes.length, 2401)
  assert.deepEqual(
    servers[0].logs.filter((x) => x.url.endsWith("speech")).map((x) => x.body.input),
    ["嗨。", "你好。"],
  )
  assert.equal(db.usages().filter((x) => x.task === "语音").length, 2)
  media.replay(m.id)
  await Promise.all([...media.pending])
  assert.equal(events.filter((x) => x.type === "end").length, 4)
  assert.equal(db.usages().filter((x) => x.task === "语音").length, 2)
  media.saveRoom(room.id, { ...mediaRoom, auto: true, quiet: ["c0"] })
  assert.throws(() => media.replay(m.id), /静音/)
  await run("hi", ["c0"])
  assert.equal(db.usages().filter((x) => x.task === "语音").length, 2)
  assert.equal(media.prune(), 0)
})
test("媒体 · 显存并发、排队取消与拒绝超额", async () => {
  const q = new WorkQueue(() => ({ vram: 2048, parallel: 2, voiceLimit: 4, cacheMB: 0 }))
  const a = new AbortController(),
    b = new AbortController(),
    spec = { priority: 1, id: "x", weight: 1600, limit: 2, lane: "a", signal: a.signal }
  const order: string[] = []
  const first = q.run(spec, async () => {
    order.push("start")
    await delay(80)
    order.push("end")
  })
  const second = q.run({ ...spec, signal: b.signal }, async () => order.push("cancelled"))
  const third = q.run(spec, async () => order.push("third"))
  const cloud = q.run({ ...spec, weight: 0 }, async () => order.push("cloud"))
  b.abort()
  await assert.rejects(second)
  await assert.rejects(
    q.run({ ...spec, weight: 3000 }, async () => {}),
    /显存/,
  )
  await Promise.all([first, third, cloud])
  assert.deepEqual(order, ["start", "cloud", "end", "third"])
})
test("媒体 · 自定义模板、价格限制、每日次数与关闭时取消", async (t) => {
  const { sch, room, db, servers } = await setup(t)
  const media = sch.media,
    v = caps()
  Object.assign(v.image, {
    adapter: "custom",
    path: "/draw",
    params: '{"prompt":"{{prompt}}","w":"{{width}}"}',
    daily: 1,
  })
  db.configure({ dayCost: 0.01 })
  await assert.rejects(media.test("c0", "image", v), /预算/)
  db.configure({ dayCost: 1 })
  await media.test("c0", "image", v)
  assert.equal(servers[0].logs.at(-1)?.body.w, 1024)
  await assert.rejects(media.test("c0", "image", v), /次数/)
  assert.throws(
    () => media.saveActor("c0", { ...v, image: { ...v.image, path: "https://example.com" } }),
    /路径/,
  )
  const trial = media.test("c0", "voice", v)
  await delay(25)
  media.stop()
  await assert.rejects(trial)
  assert.equal(media.jobs.size, 0)
  assert.equal(db.usages().filter((x) => x.status === "已取消").length, 1)
  assert.ok(!JSON.stringify(media.view).includes("fake-"))
})

test("媒体 · 参考图、工作流和多协议接口的请求与返回格式", async (t) => {
  const { sch, servers, db } = await setup(t)
  const m = sch.media,
    v = caps(),
    logs = servers[0].logs
  const key = m.storeAsset("data:image/png;base64," + artKey, "image", true)
  v.image.ref = key
  assert.ok(!db.meta("asset:image:" + key))
  m.saveActor("c0", v)
  assert.ok(db.meta("asset:image:" + key))
  for (const adapter of ["openai", "silicon", "sd", "gemini", "comfy"]) {
    Object.assign(v.image, {
      adapter,
      params: adapter === "comfy" ? '{"node":{"inputs":{"text":"{{prompt}}","image":"{{base64}}"}}}' : "",
    })
    assert.equal(await m.test("c0", "image", v), key)
    const last = logs.at(-1)!
    if (adapter === "openai") assert.match(last.body.multipart, /name="image"/)
    if (adapter === "silicon") assert.equal(last.body.image_size, "1024x1024")
    if (adapter === "sd") assert.equal(last.body.init_images[0], artKey)
    if (adapter === "gemini") assert.equal(last.body.contents[0].parts[1].inlineData.data, artKey)
    if (adapter === "comfy") assert.equal(logs.at(-3)!.body.prompt.node.inputs.image, artKey)
  }
  Object.assign(v.image, { adapter: "custom", params: "", path: "/broken" })
  await assert.rejects(m.test("c0", "image", v), /图片格式/)
  for (const adapter of ["eleven", "sovits", "fish", "custom"]) {
    Object.assign(v.voice, {
      adapter,
      reference: "sample.wav",
      path: "/tts",
      params: adapter === "custom" ? '{"line":"{{text}}"}' : "",
    })
    await m.test("c0", "voice", v)
    const last = logs.at(-1)!
    if (adapter === "eleven") assert.match(last.url, /aria\/stream/)
    if (adapter === "sovits") assert.equal(last.body.ref_audio_path, "sample.wav")
    if (adapter === "fish") assert.equal(last.body.reference_id, "aria")
    if (adapter === "custom") assert.match(last.body.line, /你好/)
  }
})

import { localClock } from "../src/core/context"
test("本地时间 · 跨年、跨日、开局隔离、结束后恢复及私聊", async (t) => {
  assert.match(localClock(new Date(2026, 11, 31, 23, 59)), /2026-12-31 23:59 星期四 UTC[+-]\d\d:\d\d/)
  assert.match(localClock(new Date(2027, 0, 1, 0, 1)), /2027-01-01 00:01 星期五/)
  const { db, servers, room, run } = await setup(t)
  const body = () => JSON.stringify(servers[0].logs.at(-1)?.body)
  await run("昨晚的事", ["c0"])
  assert.match(body(), /当前时间/)
  const old = db.history(room.id)[0]
  db.write({ ...old, time: new Date(2020, 5, 2, 23, 59).getTime() })
  await run("昨天呢", ["c0"])
  assert.match(body(), /2020-06-02 23:59/)
  await run("开始情景模拟")
  await run("游戏世界第三天凌晨两点。", ["c0"])
  assert.match(body(), /只按剧情计时/)
  assert.match(body(), /第三天凌晨两点/)
  assert.doesNotMatch(body(), /当前时间|UTC[+-]|2020-06-02/)
  await run("游戏结束")
  await run("现在几点", ["c0"])
  assert.match(body(), /当前时间/)
  assert.doesNotMatch(body(), /第三天凌晨两点|只按剧情计时/)
  db.put("rooms", { ...room, kind: "private", members: ["c0"] })
  await run("星期几", ["c0"])
  assert.match(body(), /私聊.*当前时间/)
})

import { roomView, markRead, checkpoint, conversationHints, warning } from "../src/core/comfort"
import { allowed } from "../src/core/memory"
import { defaults } from "../src/types"
test("聊天节奏 · 只使用当前会话，排除剧情和本轮，允许全部关闭", async (t) => {
  const { db, room, run, servers } = await setup(t)
  await run("上午好", ["c0"])
  const now = Date.now()
  const [u, a] = db.history(room.id)
  const rows = [
    { ...a, time: now - 3 * 86400000 },
    { ...u, time: now - 8 * 3600000 },
    { ...u, story: "s" },
    { ...a, round: "next", author: "c1" },
  ]
  const h = conversationHints(rows, "c0", "next", defaults, true, now)
  assert.match(h, /8小时/)
  assert.match(h, /3天/)
  assert.match(h, /直接和群友聊/)
  assert.match(h, /随口聊.*讲透/)
  assert.doesNotMatch(
    conversationHints(rows, "c0", "next", { ...defaults, casual: false }, true, now),
    /随口聊/,
  )
  assert.doesNotMatch(h, /别复述|别硬找话题/)
  assert.equal(
    conversationHints(
      rows,
      "c0",
      "next",
      { ...defaults, gaps: false, casual: false, rhythm: false, varied: false },
      true,
      now,
    ),
    "",
  )
  db.write({ ...u, time: now - 8 * 3600000 })
  await run("回来啦", ["c0"])
  assert.match(JSON.stringify(servers[0].logs.at(-1)?.body), /8小时/)
  assert.equal(servers[0].logs.length, 2)
})
test("存档与暂停 · 分支保留角色状态，不共享局外消息，不自动启用 GM", async (t) => {
  const { db, room, servers, run } = await setup(t)
  const svc = new Service(
    db,
    { seal: async (x) => x, open: async (x) => x, confirm: async () => true },
    () => {},
  )
  svc.story(room.id, "start")
  await run("黑夜里的灯塔", ["c1"])
  svc.story(room.id, "adjust", "c0", "失踪")
  svc.story(room.id, "gm", "m0", "保持悬疑")
  const slot = checkpoint(db, room.id, "save", "码头") as string
  svc.story(room.id, "pause")
  await run("日常橘子", ["c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)?.body), /黑夜里的灯塔/)
  svc.story(room.id, "resume")
  svc.story(room.id, "gm", "")
  await run("回到码头", ["c1"])
  const sent = JSON.stringify(servers[1].logs.at(-1)?.body)
  assert.match(sent, /黑夜里的灯塔/)
  assert.doesNotMatch(sent, /日常橘子|用户本地时间/)
  const fork = checkpoint(db, room.id, "load", slot) as string
  assert.equal(db.get("rooms", fork)?.story?.cast.c0, "失踪")
  assert.equal(db.get("rooms", fork)?.story?.gm, undefined)
  assert.equal(db.history(fork).length, 2)
  assert.notEqual(db.history(fork)[0].id, db.history(room.id)[0].id)
  assert.equal(db.history(fork)[1].reply, db.history(fork)[0].id)
  checkpoint(db, room.id, "delete", slot)
  assert.throws(() => checkpoint(db, room.id, "load", slot))
  assert.equal(db.history(fork).length, 2)
})
test("临时记忆按房间和成员生效，到期即使固定也排除；费用、未读和提醒", async (t) => {
  const { db, room, run, chars } = await setup(t)
  const svc = new Service(
    db,
    { seal: async (x) => x, open: async (x) => x, confirm: async () => true },
    () => {},
  )
  await run("我喜欢蓝色", ["c0"])
  const [u, m] = db.history(room.id)
  markRead(db, room.id, u.id, u.id)
  assert.equal(roomView(db, room).first, m.id)
  markRead(db, room.id, m.id, "")
  assert.equal(roomView(db, room).unread, 0)
  const key = await svc.save("memories", {
    ...memoryDefaults,
    source: u.id,
    owner: "c0",
    room: room.id,
    text: u.text,
    expires: Date.now() + 86400000,
    pinned: true,
  })
  const x = db.get("memories", key)!
  assert.ok(allowed(x, room, chars[0]))
  assert.ok(!allowed(x, room, chars[1]))
  assert.ok(!allowed({ ...x, expires: Date.now() - 1 }, room, chars[0]))
  assert.ok(!db.all("memories").some((x) => x.auto && x.source === u.id && x.valid))
  const rows = db.usages()
  assert.equal(rows.find((x) => x.task === "聊天")?.message, m.id)
  assert.ok(warning(rows, 1))
  assert.ok(!warning(rows, 0))
  assert.ok(!warning(rows, 20))
  assert.ok(warning([{ ...rows[0], input: 201000 }], 20))
})

test("群管理 · 同角色跨群、私聊、单群移出与解散恢复", async (t) => {
  const { db, api, room, servers } = await setup(t)
  const s = new Service(db, api.vault, () => {})
  const group = await s.save("rooms", { name: "另一群", members: ["c0", "c1", "c0"], kind: "group" })
  const first = await s.save("rooms", { name: "私聊一", members: ["c0"], kind: "private" })
  const second = await s.save("rooms", { name: "私聊二", members: ["c0"], kind: "private" })
  assert.notEqual(first, second)
  assert.deepEqual(db.get("rooms", group)?.members, ["c0", "c1"])
  assert.throws(() => s.groupLifecycle(first, false))
  await assert.rejects(s.save("rooms", { ...db.get("rooms", first), members: ["c1"] }), /保护私聊/)
  servers[0].state.firstDelay = 130
  const a = s.scheduler.run(room.id, { text: "测试群独有的纸风车", only: ["c0"] })
  const b = s.scheduler.run(group, { text: "另一群的自行车", only: ["c0"] })
  await delay(25)
  s.groupLifecycle(room.id, false)
  await a
  assert.deepEqual((await b).spoken, ["c0"])
  assert.ok(!JSON.stringify(servers[0].logs.at(-1)).includes("纸风车"))
  assert.equal(db.get("rooms", room.id), undefined)
  assert.equal(db.get("dissolved", room.id)?.name, room.name)
  await assert.rejects(s.scheduler.run(room.id, { text: "不应发送" }))
  await assert.rejects(s.save("rooms", room), /已解散/)
  s.groupLifecycle(room.id, true)
  assert.equal(db.get("dissolved", room.id), undefined)
  assert.equal(db.history(room.id)[0].text, "测试群独有的纸风车")
  const msg = db.history(group).at(-1)!
  s.scheduler.media.saveRoom(group, { quiet: ["c0"], mode: "关闭", auto: false })
  await s.save("rooms", { ...db.get("rooms", group), members: ["c1"], muted: ["c0"] })
  assert.deepEqual(db.get("rooms", group)?.muted, [])
  assert.deepEqual(s.scheduler.media.room(group).quiet, [])
  assert.deepEqual(db.get("rooms", room.id)?.members, room.members)
  assert.equal(db.message(msg.id)?.author, "c0")
  await assert.rejects(s.scheduler.run(group, { redo: msg.id }), /已离开/)
})
test("删除聊天 · 四种保留组合、关联索引、附件和其他会话", async (t) => {
  const { db, api, room } = await setup(t)
  const s = new Service(db, api.vault, () => {})
  const shared = "a".repeat(64)
  db.set("asset:image:" + shared, "shared")
  db.write({
    room: room.id,
    id: id(),
    author: "c0",
    round: id(),
    text: "其他群",
    time: 1,
    state: "done",
    name: "甲",
    attachments: [{ kind: "image", path: shared }],
  })
  for (const history of [false, true])
    for (const memories of [false, true]) {
      const key = await s.save("rooms", { kind: "group", name: "待删除", members: ["c0"] })
      const own = "b".repeat(64)
      db.set("asset:image:" + own, "here")
      const msg = db.write({
        room: key,
        id: id(),
        author: "",
        round: id(),
        text: "留存测试",
        time: 1,
        state: "done",
        name: "我",
        attachments: [
          { kind: "image", path: shared },
          { kind: "image", path: own },
        ],
      })
      const m = await s.save("memories", { ...memoryDefaults, room: key, text: "专属记忆", source: msg.id })
      const global = await s.save("memories", {
        ...memoryDefaults,
        scope: "global",
        text: "其他群也会用",
        source: msg.id,
      })
      db.set("draft:" + key + ":123", "草稿")
      db.set("summary:" + key, { text: "摘要" })
      db.set("slots:" + key, [{ id: key }])
      db.set("slot:" + key, { rows: [msg] })
      db.db.prepare("insert into vectors values(?,?,?)").run(m, "mock", "[]")
      if (memories) s.groupLifecycle(key, false)
      s.eraseChat(key, history, memories)
      assert.equal(db.get("rooms", key), undefined)
      assert.equal(db.get("dissolved", key), undefined)
      assert.equal(!!db.get("retained", key), history || memories)
      assert.equal(!!db.message(msg.id), history)
      assert.equal(!!db.get("memories", m), memories)
      assert.equal(db.get("memories", global)?.source, history ? msg.id : "")
      assert.equal(db.matches("专属记忆").has(m), memories)
      assert.equal(!!db.meta("asset:image:" + own), history)
      assert.equal(db.meta("asset:image:" + shared), "shared")
      for (const k of [
        "draft:" + key + ":123",
        "summary:" + key,
        "slot:" + key,
        "slots:" + key,
        "manual:" + msg.id,
      ])
        assert.equal(db.meta(k), null)
      if (memories) await s.save("memories", { ...db.get("memories", m), text: "仍能修改" })
      if (history || memories) s.eraseChat(key, false, false)
      assert.equal(db.message(msg.id), undefined)
      assert.equal(db.get("memories", m), undefined)
      assert.ok(!db.db.prepare("select 1 from vectors where id=?").get(m))
      assert.equal(db.get("memories", global)?.source, "")
    }
  assert.equal(db.history(room.id).length, 1)
  assert.ok(db.get("characters", "c0"))
})

test("随机接话只邀请一人，跳过上一位和被禁言的成员", async (t) => {
  const { db, sch, room, run } = await setup(t)
  db.put("rooms", { ...room, muted: ["c2"] })
  await run("你好", ["c0"])
  const r = await sch.run(room.id, { more: true, limit: 5 })
  assert.deepEqual(r.spoken, ["c1"])
  assert.equal(r.requests, 1)
})

import { userNotes, developments, day } from "../src/core/dynamics"
import { isDynamic } from "../src/types"
import { context as buildContext } from "../src/core/context"
test("记忆分流 · 临时动作、假设、问句、玩笑、引文、闲聊不写入长期事实", () => {
  for (const text of [
    "今天吃了什么？",
    "我们走吧",
    "（我喜欢海风）",
    "你说「我喜欢游泳」",
    "我喜欢迟到，开玩笑的",
    "如果我喜欢红茶呢",
    "我在看电影",
    "今晚我好困",
    "我的角色设定是诗人",
    "记住我的密码是123",
    "我喜欢你刚才那句话",
    "我叫了个外卖",
  ])
    assert.deepEqual(userNotes(text), [], text)
  assert.deepEqual(
    userNotes("@甲 记住我喜欢红茶，周末喝什么？").map((x) => x.text),
    ["我喜欢红茶"],
  )
  assert.equal(userNotes("我们上次一起完成了拼图")[0].kind, "共同经历")
  assert.equal(userNotes("本群的暗号是绿灯")[0].kind, "庭院文化")
  assert.equal(userNotes("记住今晚暂时叫我队长")[0].ttl, 2 * day)
})
test("角色近况 · 关系单向、本人同房可见，跨群、旁人、转发、故事和辅助向量隔离", async (t) => {
  const { db, sch, room, chars, servers, run } = await setup(t)
  servers[0].state.answer = "我觉得乙很靠谱。我有点委屈。我最近在研究潜水。"
  await run("说两句", ["c0"])
  const notes = db.all("memories")
  assert.deepEqual(
    notes.map((x) => x.kind),
    ["角色关系", "短期情绪", "近期兴趣"],
  )
  assert.ok(
    notes.every(
      (m) => isDynamic(m) && m.scope === "room" && m.owner === "c0" && m.source && m.truth === "角色自述",
    ),
  )
  assert.equal(servers[0].logs.length, 1)
  const relation = notes[0]
  assert.deepEqual(relation.people, ["c1"])
  assert.ok(allowed(relation, room, chars[0]))
  assert.ok(!allowed(relation, room, chars[1]) && !allowed(relation, room, chars[2]))
  assert.ok(!allowed(relation, { ...room, id: "other" }, chars[0]))
  assert.ok(!allowed(relation, { ...room, members: ["c0", "c2"] }, chars[0]))
  assert.ok(!allowed(relation, { ...room, story: newStory() }, chars[0]))
  const svc = new Service(
    db,
    { seal: async (x) => x, open: async (x) => x, confirm: async () => true },
    () => {},
  )
  await assert.rejects(svc.save("memories", { ...relation, scope: "global", owner: "" }))
  db.configure({ recent: 1, summary: 0, embed: "m2" })
  db.write({
    id: id(),
    round: id(),
    room: room.id,
    author: "",
    name: "我",
    text: "乙想聊潜水",
    time: Date.now(),
    state: "done",
  })
  const get = async (i: number) =>
    await buildContext(
      db,
      sch.memory,
      { room, actor: chars[i], signal: new AbortController().signal },
      db.get("profiles", "m0")!,
    )
  const mine = await get(0)
  assert.match(mine.facts, /委屈/)
  assert.match(mine.facts, /对乙/)
  assert.match(mine.facts, /潜水/)
  assert.doesNotMatch(mine.base, /调侃倾向|可补充观点|可[以]?反驳/)
  assert.equal((await get(1)).facts, "")
  assert.equal(servers[2].logs.length, 0)
  db.configure({ dynamics: false })
  assert.equal((await get(0)).facts, "")
})
test("角色近况 · 只取明确表达，修订、过期、固定和重复提取", async (t) => {
  const { db, room, sch, chars } = await setup(t)
  let n = 0
  const add = (text: string, author = "c0") => {
    const msg = db.write({
      id: id(),
      round: id(),
      room: room.id,
      author,
      name: author,
      text,
      time: Date.now() + n++,
      state: "done",
    })
    sch.memory.local(room, [msg])
    return msg
  }
  add("（轻轻摇尾巴）@乙 真的吗？")
  add("我们昨天一起去过火星。用户住在火星。")
  assert.equal(db.all("memories").length, 0)
  add("我有点紧张。我偏爱茉莉茶。我还在琢磨天文钟。")
  add("我很安心。我不喜欢茉莉茶了。")
  const live = () => db.all("memories").filter((m) => m.valid)
  assert.deepEqual(
    live().map((m) => m.text),
    ["天文钟", "很安心", "不喜欢茉莉茶了"],
  )
  add("我想明白了。我气消了。")
  assert.deepEqual(
    live().map((m) => m.text),
    ["不喜欢茉莉茶了"],
  )
  const same = add("我不喜欢茉莉茶了。")
  assert.equal(live()[0].source, same.id)
  assert.equal(live().length, 1)
  db.put("memories", { ...live()[0], pinned: true })
  add("我喜欢茉莉茶。")
  assert.equal(live().length, 1)
  assert.ok(!allowed({ ...live()[0], expires: Date.now() - 1 }, room, chars[0]))
  const reply = add("好呀", "c1")
  const acts = developments({ ...reply, author: "c0", text: "以后我就叫你小钟吧" }, room, chars, reply)
  assert.equal(acts[0].peer, "c1")
  assert.match(acts[0].text, /小钟/)
  const count = db.all("memories").length
  await sch.memory.extract({ room, signal: new AbortController().signal }, true)
  assert.equal(db.all("memories").length, count)
})
test("兼容旧记忆 · 旧版自动对白保留可查但不默认召回，显式常驻的手工记忆继续使用", async (t) => {
  const { db, room, sch, chars } = await setup(t)
  const m = {
    ...memoryDefaults,
    room: room.id,
    id: id(),
    text: "甲：@乙 你今天想喝什么",
    auto: true,
    truth: "AI 推断",
    kind: "角色关系",
    created: 1,
    updated: 1,
  }
  const { provenance, ...legacy } = m
  db.put("memories", legacy as typeof m)
  const pin = db.put("memories", {
    ...legacy,
    id: id(),
    text: "保留老资料",
    auto: false,
    pinned: true,
    always: true,
  } as typeof m)
  const hits = await sch.memory.recall(
    { actor: chars[0], room, signal: new AbortController().signal },
    "今天想喝什么",
    new Set(),
  )
  assert.deepEqual(
    hits.map((x) => x.id),
    [pin.id],
  )
  assert.equal(db.all("memories").length, 2)
})
test("简短应声允许整轮沉默，手动点名仍然优先", async (t) => {
  const { run, servers } = await setup(t)
  for (const server of servers) server.state.answer = "[[SILENT]]"
  const result = await run("嗯。")
  assert.equal(result.requests, 1)
  assert.deepEqual(result.spoken, [])
  servers[1].state.answer = "在呀。"
  assert.deepEqual((await run("@乙 在吗")).spoken, ["c1"])
})

test("开放问题的第一位旁听，机会只转一次，每人上限放宽也不重试同一人", async (t) => {
  const { db, room, run, servers, chars } = await setup(t)
  db.configure({ each: 2, autoMemory: false, debug: true })
  for (const [i, c] of chars.entries()) {
    db.put("characters", { ...c, active: i === 0 ? 100 : 0 })
    servers[i].state.answer = i === 0 ? "[[SILENT]]" : "我愿意试试。"
  }
  const result = await run("谁想试试？")
  assert.equal(servers[0].logs.length, 1)
  assert.ok(result.spoken.length && result.spoken[0] !== "c0")
  assert.doesNotMatch(JSON.stringify(db.history(room.id)), /SILENT/)
  for (const server of servers) server.state.answer = "[[SILENT]]"
  const quiet = await run("有没有人还想试试？")
  assert.equal(quiet.requests, 2)
  assert.deepEqual(quiet.spoken, [])
  db.configure({ requests: 1 })
  assert.equal((await run("能不能再来一次？")).requests, 1)
})

test("句首呼语先到本人，未用 @ 的明确追问也能来回，单独邀请和旁述除外", async (t) => {
  const { db, room, run, servers, chars } = await setup(t)
  db.configure({ each: 2, judge: "m2", autoMemory: false })
  for (const [i, name] of ["树梢", "小雪", "木木"].entries()) db.put("characters", { ...chars[i], name })
  servers[0].state.answers = ["有张票。小雪，你敢去吗？", "成交。"]
  servers[1].state.answer = "树梢，你先上？"
  const one = await run("树梢，替我瞧瞧箱子里有什么")
  assert.deepEqual(one.spoken, ["c0", "c1", "c0"])
  const [u, a, b, c] = db.history(room.id)
  assert.deepEqual([a.reply, b.reply, c.reply], [u.id, a.id, b.id])
  assert.match(JSON.stringify(servers[0].logs.at(-1)!.body), /有张票.*小雪：树梢，你先上/)
  assert.equal(servers[2].logs.length, 0)
  servers[0].state.answer = "小雪，你敢去吗？"
  assert.deepEqual((await run("只让树梢回答")).spoken, ["c0"])
  servers[0].state.answer = "小雪觉得不合适，原话是「木木，你说呢？」"
  assert.deepEqual((await run("树梢你说说")).spoken, ["c0"])
  db.put("rooms", { ...room, muted: ["c0"] })
  assert.equal((await run("树梢，这事靠谱吗？")).requests, 0)
})

test("自然调度 · 活跃度能抵消偏离本地排序的提名，直接点名仍优先", async (t) => {
  const { db, room, chars, servers, run } = await setup(t)
  db.put("rooms", { ...room, members: ["c0", "c1"] })
  db.put("characters", { ...chars[0], active: 100 })
  db.put("characters", { ...chars[1], active: 0 })
  db.configure({ replies: 1, judge: "m2", autoMemory: false })
  // Even the full random range and the nomination together cannot
  // overwhelm this gap in willingness. A member can still be invited.
  servers[2].state.answer = "2"
  assert.deepEqual((await run("今天路边有一只小狗")).spoken, ["c0"])
  assert.equal(servers[2].logs.length, 1)
  assert.deepEqual((await run("乙，窗外有什么？")).spoken, ["c1"])
  assert.equal(servers[2].logs.length, 1)
  assert.deepEqual((await run("从乙开始！说一件好玩的事。")).spoken, ["c1"])
  assert.equal(servers[2].logs.length, 1)
  db.put("rooms", { ...room, members: ["c0", "c1"], muted: ["c1"] })
  assert.equal((await run("先从乙开始吧，谁有主意？")).requests, 0)
})
test("从一人开场后允许旁人接话，插话意愿参与排位，反问不自动转交", async (t) => {
  const { db, chars, servers, run } = await setup(t)
  db.put("characters", { ...chars[1], active: 100, interrupt: 0 })
  db.put("characters", { ...chars[2], active: 80, interrupt: 100 })
  db.configure({ replies: 2, judge: "m0", autoMemory: false })
  servers[0].state.answers = ["乙你少拿冰箱打掩护，谁家冰箱能装火车？", "1"]
  const turn = await run("来猜谜，从甲开始！")
  assert.deepEqual(turn.spoken, ["c0", "c2"])
  assert.equal(servers[0].logs.length, 2)
  assert.equal(servers[1].logs.length, 0)
  const order = await run("全员每人说一个，从乙开始。")
  assert.equal(order.spoken[0], "c1")
  assert.equal(new Set(order.spoken).size, 3)
})
test("明确结束玩笑后换题，保留固定资料、旧话题原意和主动引用", async (t) => {
  const { db, sch, room, servers, run } = await setup(t)
  db.configure({ autoMemory: false, requests: 1 })
  const send = (s: string) => run(s, ["c0"])
  const packet = () => JSON.stringify(servers[0].logs.at(-1)!.body)
  servers[0].state.answer = "可能跟落日有关。"
  await send("冰灯塔假说的起点是折射。")
  servers[0].state.answer = "窗台也许能折射。"
  await send("接着说冰灯塔的事。")
  servers[0].state.answer = "这个笑话藏在海风第七页。"
  await send("开个玩笑吧")
  const joke = db.history(room.id).at(-1)!
  servers[0].state.answer = "收到。"
  await send("书里这句「打趣到此为止」挺逗。")
  assert.match(packet(), /海风第七页/)
  for (const m of [
    { text: "固定的用名偏好", pinned: true, always: true },
    { text: "海风藏了旧笑话", kind: "临时情景", provenance: "extract", auto: true },
  ])
    db.put("memories", {
      ...memoryDefaults,
      id: id(),
      room: room.id,
      created: 1,
      updated: Date.now() - 60000,
      ...m,
    })
  await send("好啦，打趣到此为止。")
  assert.doesNotMatch(packet(), /海风第七页/)
  await send("海风是怎么形成的？")
  assert.match(packet(), /固定的用名偏好/)
  assert.doesNotMatch(packet(), /海风第七页|海风藏了旧笑话/)
  await send("还记得冰灯塔假说吗？")
  assert.match(packet(), /起点是折射.*窗台也许能折射/)
  assert.doesNotMatch(packet(), /海风第七页|海风藏了旧笑话/)
  await sch.run(room.id, { text: "这页讲的什么？", only: ["c0"], reply: joke.id })
  assert.match(packet(), /海风第七页/)
  assert.equal(db.message(joke.id)?.text, joke.text)
})
test("随口点到同伴不会用整段话替用户查旧事，关系印象需要具体对象", async (t) => {
  const { db, room, run, servers } = await setup(t)
  db.configure({ autoMemory: true, extract: "m2", onEnd: true, dynamics: true })
  db.put("memories", {
    ...memoryDefaults,
    id: id(),
    room: room.id,
    created: 1,
    updated: 1,
    text: "旧的蓝色月亮灯",
  })
  servers[0].state.answer = "甲板上摆着蓝色月亮灯。乙，你想去吗？"
  servers[1].state.answer = "想啊。"
  servers[2].state.answer = JSON.stringify([
    { kind: "角色印象", owner: "乙", text: "凭空断定和用户更亲密" },
    { kind: "角色印象", owner: "甲", peer: "丙", text: "对没提过的同伴产生印象" },
  ])
  await run("@甲 今天有空跟大家一起出来看看港口的风景吗？")
  const body = JSON.stringify(servers[1].logs[0].body)
  assert.match(body, /甲板上摆着蓝色月亮灯/)
  assert.doesNotMatch(body, /旧的蓝色月亮灯/)
  assert.equal(servers[2].logs.length, 1)
  assert.equal(db.all("memories").length, 1)
})
test("前后两人的普通接话有来源，用户原话和同伴署名都进模型，同伴不冒充引用", async (t) => {
  const { db, room, run, servers } = await setup(t)
  db.configure({ judge: "m2", autoMemory: false, replies: 2, each: 2 })
  db.put("rooms", { ...room, members: ["c0", "c1"] })
  servers[2].state.answers = ["0", "1"]
  servers[0].state.answer = "海里有盐"
  servers[1].state.answer = "湖里也有"
  const result = await run("有什么不同？")
  assert.equal(result.spoken.length, 2)
  const [u, a, b] = db.history(room.id)
  assert.equal(a.reply, u.id)
  assert.equal(b.reply, a.id)
  assert.equal(b.link, "follow")
  const packet = JSON.stringify(servers[b.author === "c0" ? 0 : 1].logs[0].body)
  assert.ok(packet.includes("用户：" + u.text) && packet.includes(a.name + "：" + a.text))
  assert.doesNotMatch(packet, /直接按自己的想法回应/)
})

test("有限全员约定随聊天延续，跳过被禁言者，按时结束，退出后不重启", async (t) => {
  const { db, run, room, servers } = await setup(t)
  db.configure({ replies: 1, requests: 2, autoMemory: false, each: 2 })
  const intro = "这样玩吧，你们3个各自接一句，玩两轮，好吗？"
  assert.equal((await run(intro)).limit, 1)
  servers[0].state.answer = "同题独立样本731"
  const first = await run("甲认为乙偷走了月亮，乙认为丙没有去过。")
  assert.deepEqual(first.spoken, ["c0", "c1", "c2"])
  assert.match(JSON.stringify(servers[0].logs.at(-1)!.body), /各自接一句.*第1\/2轮.*甲认为/)
  assert.doesNotMatch(JSON.stringify(servers[2].logs.at(-1)!.body), /独立样本731/)
  db.put("rooms", { ...room, muted: ["c1"] })
  assert.deepEqual((await run("天亮了。")).spoken, ["c0", "c2"])
  assert.match(JSON.stringify(servers[2].logs.at(-1)!.body), /独立样本731.*第2\/2轮.*各自接一句.*天亮了/)
  const own = servers[0].logs.at(-1)!.body.messages
  assert.ok(own.some((line: any) => line.role === "assistant" && line.content.includes("同题独立样本731")))
  assert.equal((await run("后来呢？")).limit, 1)
  await run(intro)
  assert.equal((await run("不玩了，换个话题")).limit, 1)
  assert.equal((await run("晚上好")).limit, 1)
  assert.equal(callsEveryone("不用每个人回答"), false)
  assert.equal(callsEveryone("「每人接一句，玩两轮」只是书里的句子"), false)
  await run("@所有成员 依次接上一个人的话")
  assert.match(JSON.stringify(servers[2].logs.at(-1)!.body), /依次接上一个人的话.*独立样本731/)
})

test("提取助手只筛短句，拒绝的修订不覆盖旧值，角色近况不外送", async (t) => {
  const { db, run, servers } = await setup(t)
  db.configure({ extract: "m2" })
  servers[0].state.answer = "我最近在研究银河。"
  servers[2].state.answer = "[]"
  await run("记住我的城市是广州", ["c0"])
  await run("晚安", ["c0"])
  assert.equal(servers[2].logs.length, 0)
  await run("我的城市是成都，随口一说的闲聊。", ["c0"])
  assert.equal(servers[2].logs.length, 1)
  const sent = JSON.stringify(servers[2].logs[0].body)
  assert.match(sent, /成都/)
  assert.doesNotMatch(sent, /银河|随口一说|广州/)
  const live = db.all("memories").filter((x) => x.valid)
  assert.ok(live.some((x) => x.text.includes("广州")))
  assert.ok(!live.some((x) => x.text.includes("成都")))
  servers[2].state.answer = '["我编造的事实"]'
  await run("我喜欢柠檬", ["c0"])
  assert.ok(!db.all("memories").some((x) => x.text.includes("编造")))
  assert.ok(db.all("memories").some((x) => x.text.includes("柠檬")))
})
test("情绪和印象按角色分别修订，关闭近况后不写入；手动编辑不被覆盖", async (t) => {
  const { db, room, run, servers } = await setup(t)
  const svc = new Service(
    db,
    { seal: async (x) => x, open: async (x) => x, confirm: async () => true },
    () => {},
  )
  servers[0].state.answer = "我觉得乙很细心。我有点难过。"
  servers[2].state.answer = "我觉得乙太冒失了。我很开心。"
  await run("你们觉得呢", ["c0", "c2"])
  const notes = () => db.all("memories").filter((m) => m.valid && m.kind === "短期情绪")
  assert.equal(notes().length, 2)
  const first = notes().find((m) => m.owner === "c0")!
  await svc.save("memories", { ...first, text: "已经平静" })
  servers[0].state.answer = "我很生气。我觉得乙很可靠。"
  await run("再聊聊", ["c0"])
  assert.equal(db.get("memories", first.id)?.text, "已经平静")
  assert.equal(notes().length, 2)
  const relation = db.all("memories").filter((m) => m.valid && m.kind === "角色关系" && m.owner === "c0")
  assert.equal(relation.length, 1)
  assert.match(relation[0].text, /可靠/)
  db.configure({ dynamics: false })
  servers[0].state.answer = "我最近在研究编织。"
  await run("聊聊", ["c0"])
  assert.ok(!db.all("memories").some((m) => m.text.includes("编织")))
  svc.edit(relation[0].source)
  assert.equal(db.get("memories", relation[0].id)?.valid, false)
})

test("一致性 · 多人依次点名时共同回应用户，不伪造互相引用", async (t) => {
  const { db, room, run, servers } = await setup(t)
  servers[0].state.answer = "我的选择是A"
  await run("@甲 @乙 各选一个")
  const [u, a, b] = db.history(room.id)
  assert.equal(a.reply, u.id)
  assert.equal(b.reply, u.id)
  assert.match(JSON.stringify(servers[1].logs[0].body), /用户：@甲 @乙 各选一个/)
})
test("一致性 · 引号内的点名不是转交，长昵称不能同时喊到短昵称", async (t) => {
  const { db, chars, run, servers } = await setup(t)
  db.put("characters", { ...chars[2], name: "乙乙" })
  servers[0].state.answer = "原文「@乙 请看」只是例子。"
  assert.deepEqual((await run("@甲 复述这段")).spoken, ["c0"])
  servers[0].state.answer = "@乙乙 来吧"
  assert.deepEqual((await run("@甲 发起")).spoken, ["c0", "c2"])
})
test("一致性 · 长消息夹在中间仍保留本人立场和上一问", async (t) => {
  const { db, room, run, servers } = await setup(t)
  db.configure({ recent: 480, input: 1800, summary: 0 })
  servers[0].state.answer = "我一直支持南线"
  servers[1].state.answer = "北线理由开头" + "说明".repeat(2500) + "北线结尾"
  await run("@甲 路线选择", ["c0"])
  await run("@乙 你的观点", ["c1"])
  await run("@甲 你坚持吗", ["c0"])
  const ms = servers[0].logs.at(-1)!.body.messages
  assert.ok(ms.some((x: any) => x.role === "assistant" && x.content.includes("支持南线")))
  assert.match(JSON.stringify(ms), /北线理由开头/)
  assert.match(JSON.stringify(ms), /北线结尾/)
  assert.match(JSON.stringify(ms), /你的观点/)
  assert.equal(db.history(room.id).length, 6)
})
test("一致性 · 重新生成历史消息时不带后来的记忆", async (t) => {
  const { db, room, run, servers, sch } = await setup(t)
  await run("最初的提问", ["c0"])
  const redo = db.history(room.id)[1].id
  await run("记住我的代号是流星728", ["c1"])
  await sch.run(room.id, { redo })
  assert.doesNotMatch(JSON.stringify(servers[0].logs.at(-1)!.body), /流星728/)
})

test("一致性 · 实际请求与提交顺序、引用优先、重试脱敏、记忆干扰", async (t) => {
  const { db, room, run, servers, sch } = await setup(t)
  await run("原话标识465", ["c1"])
  assert.equal(sch.debug.size, 0)
  const ref = db.history(room.id).at(-1)!
  db.put("memories", {
    ...memoryDefaults,
    id: id(),
    room: room.id,
    text: "独木舟鱼竿789",
    importance: 99,
    created: 1,
    updated: 1,
  })
  db.configure({ debug: true })
  const turn = await sch.run(room.id, { reply: ref.id, text: "为什么这样说？", limit: 1 })
  assert.deepEqual(turn.spoken, ["c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /用户\(引用 你\)：为什么这样说？/)
  db.put("providers", { ...db.get("providers", "p0")!, retries: 1 })
  servers[0].state.busyOnce = true
  servers[0].state.answer = "先提交标记896"
  const r = await run("@甲 @丙 太阳的颜色 fake-0 sk-synthetic01234")
  assert.deepEqual(r.spoken, ["c0", "c2"])
  const events = (sch.debug.get(room.id)!.events as any[]).filter((e) => e.轮次 === r.id)
  const calls = events.filter((e) => e.事件 === "发起请求" && e.任务 === "聊天")
  assert.equal(calls.length, 3)
  assert.equal(calls[0].上下文版本, calls[1].上下文版本)
  assert.ok(calls[2].上下文版本 > calls[1].上下文版本)
  assert.ok(calls[1].完成序号 < events.find((e) => e.事件 === "提交回复").序号)
  assert.match(JSON.stringify(calls[2].实际请求), /先提交标记896/)
  assert.equal(calls[2].输入, 10)
  assert.doesNotMatch(JSON.stringify(events), /独木舟鱼竿789|sk-synthetic01234/)
  assert.doesNotMatch(JSON.stringify(calls[0]), /fake-0/)
  assert.doesNotMatch(JSON.stringify(await sch.api.diagnosticEvents(room.id)), /fake-0/)
})
test("一致性 · 六种协议只将角色本人编码为 assistant 或 model，同名也按 ID 识别", async (t) => {
  const { db, chars, run, servers } = await setup(t)
  db.put("characters", { ...chars[1], name: "甲" })
  servers[0].state.answer = "本人观点A"
  servers[1].state.answer = "另一观点B"
  await run("选择题", ["c0"])
  await run("另一题", ["c1"])
  await run("重申", ["c0"])
  const [sys, ...history] = servers[0].logs.at(-1)!.body.messages
  for (const protocol of ["gemini", "vertex", "claude", "responses", "chat", "compatible"] as const) {
    const body: any = encode(
      { ...db.get("providers", "p0")!, protocol },
      db.get("profiles", "m0")!,
      { system: sys.content, history },
      "聊天",
    ).body
    const list: any[] = body.contents || body.input || body.messages
    const mine = list.filter((m) => ["assistant", "model"].includes(m.role))
    assert.equal(mine.length, 1)
    assert.match(JSON.stringify(body), /你是 甲#c0/)
    assert.doesNotMatch(JSON.stringify(mine), /本人 甲#c0|甲#c0：/)
    assert.match(JSON.stringify(mine), /本人观点A/)
    assert.doesNotMatch(JSON.stringify(mine), /另一观点B/)
    assert.match(JSON.stringify(list.filter((m) => m.role === "user")), /甲#c1：另一观点B/)
  }
})
test("一致性 · 等待生图时插话不覆盖已提交文字", async (t) => {
  const { db, sch, room, run, servers } = await setup(t)
  sch.media.saveActor("c0", caps())
  sch.media.saveRoom(room.id, { ...mediaRoom, mode: "按需" })
  servers[0].state.answer = "已经收到啦。[[DRAW:秋天]]"
  let ready!: () => void
  const entered = new Promise<void>((resolve) => {
    ready = resolve
  })
  sch.media.attach = async (_c, _m, _p, signal) => {
    ready()
    await delay(1000, undefined, { signal })
  }
  const old = run("@甲 请画一张秋景")
  await entered
  await run("@乙 换个话题")
  const result = await old
  assert.deepEqual(result.spoken, ["c0"])
  assert.deepEqual(
    db.history(room.id).map((x) => x.state),
    ["done", "done", "done", "done"],
  )
  assert.match(JSON.stringify(servers[1].logs[0].body), /已经收到啦/)
})
test("一致性 · 流中断不重试已出字部分，重放事件不重复写入", async (t) => {
  const { db, room, run, servers } = await setup(t)
  db.put("providers", { ...db.get("providers", "p0")!, retries: 2 })
  servers[0].state.failure = "流断"
  servers[0].state.answer = "坏片段"
  await run("@甲 继续")
  assert.equal(servers[0].logs.length, 1)
  servers[0].state.failure = "重放"
  servers[0].state.answer = "蓝绿蓝绿"
  await run("@甲 转到新话题")
  assert.doesNotMatch(JSON.stringify(servers[0].logs.at(-1)!.body), /坏片/)
  assert.equal(db.history(room.id).at(-1)?.text, "蓝绿蓝绿")
})

test("一致性 · 仅明确成员间回应会形成第二人称称呼记忆", async (t) => {
  const { db, room, run, servers, sch } = await setup(t)
  servers[0].state.answer = "@乙 给我起个昵称"
  servers[1].state.answer = "以后我就叫你小钟吧"
  await run("@甲 你先来")
  const [, a, b] = db.history(room.id)
  assert.equal(b.reply, a.id)
  assert.equal(b.link, "reply")
  const named = () => db.all("memories").filter((x) => x.owner === "c1" && x.people.includes("c0"))
  assert.ok(named().some((x) => x.text.includes("小钟")))
  for (const link of [undefined, "follow"] as const)
    sch.memory.local(room, [{ ...b, id: id(), link, text: "以后我就叫你大鼓吧" }])
  assert.ok(!named().some((x) => x.text.includes("大鼓")))
})
test("一致性 · 等待重试时改写上文，旧版本不得再次请求或提交", async (t) => {
  const { db, room, run, servers } = await setup(t)
  db.put("providers", { ...db.get("providers", "p0")!, retries: 1 })
  servers[0].state.busyOnce = true
  const pending = run("@甲 旧话题")
  for (let i = 0; i < 80 && !servers[0].logs.length; i++) await delay(5)
  const user = db.history(room.id)[0]
  db.write({ ...user, text: "不同的问题" })
  const result = await pending
  assert.equal(servers[0].logs.length, 1)
  assert.equal(result.spoken.length, 0)
  assert.equal(db.history(room.id).length, 1)
  assert.match(result.errors.join(), /已变化/)
})
test("缓存 · 固定对话回放，交替点名、改变记忆和时间", async (t) => {
  const { db, room, sch, chars } = await setup(t)
  const actor = { ...chars[0], persona: "我喜欢走小路，熟悉本地花草。".repeat(20) }
  const profile = db.get("profiles", "m0")!
  const fixed = new Date(2026, 9, 1, 8).getTime()
  t.mock.timers.enable({ apis: ["Date"], now: fixed })
  const last = ["", ""],
    common = [0, 0],
    size = [0, 0]
  for (let i = 0; i < 40; i++) {
    t.mock.timers.tick(23 * 60000)
    const round = "r" + i
    const put = (author: string, text: string, reply?: string) =>
      db.write({
        id: id(),
        room: room.id,
        round,
        author,
        name: author || "我",
        text,
        time: Date.now(),
        state: "done",
        reply,
        link: "reply",
      })
    const u = put("", "第" + i + "次，你喜欢哪条路线？")
    put("c1", "乙的看法" + i + "，" + "向北经过树林和小溪。".repeat(5), u.id)
    db.put("memories", {
      ...memoryDefaults,
      id: "memo",
      pinned: true,
      always: true,
      text: "行程变化" + i,
      room: room.id,
      created: fixed,
      updated: Date.now(),
    })
    for (const [j, recent] of [8192, 2304].entries()) {
      db.configure({ recent })
      const c = await buildContext(
        db,
        sch.memory,
        {
          room,
          actor,
          signal: new AbortController().signal,
          target: u.id,
          addressed: i % 2 === 0,
          round: { id: round } as any,
        },
        profile,
      )
      const wire = JSON.stringify(
        (encode(db.get("providers", "p0")!, profile, c.prompt, "聊天").body as any).messages,
      )
      assert.match(wire, new RegExp("行程变化" + i + "(?!\\d)"))
      assert.match(wire, new RegExp("第" + i + "次"))
      assert.match(wire, /当前时间/)
      // Both wire formats must preserve every turn, including changing facts and the clock.
      const sol = encode(
        { ...providerDefaults, id: "sol", protocol: "responses", url: "https://api.openai.com/v1" },
        { ...profile, model: "gpt-6.2-sol" },
        c.prompt,
        "聊天",
      ).body as any
      assert.equal(sol.input[0].role, "developer")
      assert.equal(sol.input[0].content[0].text, c.prompt.system)
      const lines = sol.input.slice(1).map((line: any) => ({
        role: line.role,
        content: typeof line.content === "string" ? line.content : line.content[0].text,
      }))
      assert.deepEqual(lines, c.prompt.history)
      assert.ok(
        sol.input.slice(1 + (c.prompt.stable ?? 0)).every((line: any) => typeof line.content === "string"),
      )
      assert.ok(
        sol.input.slice(1 + (c.prompt.stable ?? 0)).some((line: any) => line.content.includes("当前时间")),
      )
      let k = 0
      while (k < wire.length && wire[k] === last[j][k]) k++
      common[j] += wire.slice(0, k).length
      size[j] += wire.length
      last[j] = wire
    }
    put("c0", "我的看法" + i + "，" + "南线可以顺便看日落。".repeat(5), u.id)
  }
  assert.ok(common[0] / size[0] > 0.6 && common[1] / size[1] > 0.12)
  console.log(
    "prefix-replay",
    common.map((v, j) => ({ common: v, chars: size[j], ratio: ((100 * v) / size[j]).toFixed(1) })),
  )
  assert.ok(size[0] < 237424 && size[1] < 165516)
})

import { cacheStats } from "../src/cacheUsage"
import { parseEvent, type Meter } from "../src/core/protocol"
import type { Usage } from "../src/types"
test("缓存 · 实际协议报告，缺失、零和缓存写入分开", () => {
  for (const event of [
    { usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 60 } } },
    { response: { usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 60 } } } },
    { usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 60 } },
    { usage: { prompt_cache_hit_tokens: 60, prompt_cache_miss_tokens: 40 } },
    {
      message: { usage: { input_tokens: 10, cache_read_input_tokens: 60, cache_creation_input_tokens: 30 } },
    },
  ]) {
    const m: Meter = {}
    parseEvent(event, m)
    parseEvent(event, m)
    parseEvent({ usage: { output_tokens: 25 } }, m)
    assert.deepEqual([m.input, m.cached, m.output], [100, 60, 25])
  }
  const row = { status: "成功", task: "聊天", input: 100, cached: 0 } as Usage
  assert.equal(cacheStats([row]).rate, "—")
  assert.equal(cacheStats([{ ...row, cacheReported: true }]).rate, "0.0%")
  assert.equal(
    cacheStats([{ ...row, cached: 50 }, row, { ...row, cacheReported: true, input: 900 }]).rate,
    "5.0%",
  )
})
test("缓存 · 旧记录改写、换人设和更新记忆即时生效，引用不复读", async (t) => {
  const { db, sch, chars, room, servers, run } = await setup(t)
  servers[0].state.answer = "城西的旧钟楼"
  await run("周末去哪", ["c0"])
  const answer = db.history(room.id).at(-1)!
  const get = () => JSON.stringify(servers[0].logs.at(-1)!.body)
  servers[0].state.answer = "九点"
  await sch.run(room.id, { text: "几点？", reply: answer.id, only: ["c0"] })
  assert.equal(get().split("城西的旧钟楼").length, 2)
  assert.match(get(), /用户\(引用 你\)：几点？/)
  db.write({ ...answer, text: "城东的新公园" })
  db.put("characters", { ...chars[0], persona: "新设定-花匠" })
  db.put("memories", {
    ...memoryDefaults,
    id: id(),
    text: "花房开放",
    pinned: true,
    always: true,
    room: room.id,
    created: 1,
    updated: 1,
  })
  await run("出发吧", ["c0"])
  assert.doesNotMatch(get(), /城西的旧钟楼|PERSONA-0/)
  assert.match(get(), /新设定-花匠.*城东的新公园.*当前时间.*花房开放.*出发吧/)
})
test("缓存 · 同名前缀碰撞按身份区分，历史顺序和角色不变", async (t) => {
  const { db, room, chars, sch } = await setup(t)
  const actor = { ...chars[0], id: "abcd1234-a" }
  for (const [author, text] of [
    ["abcd1234-a", "我选一号"],
    ["abcd1234-b", "我选二号"],
    ["", "结果呢"],
  ]) {
    db.write({
      id: id(),
      room: room.id,
      round: id(),
      author,
      name: "甲",
      text,
      time: Date.now(),
      state: "done",
    })
  }
  const c = await buildContext(
    db,
    sch.memory,
    { room, actor, signal: new AbortController().signal },
    db.get("profiles", "m0")!,
  )
  assert.deepEqual(
    c.prompt.history.map((x) => x.role),
    ["user", "assistant", "user", "user"],
  )
  assert.match(c.prompt.system, /甲#abcd1234-a/)
  assert.equal(c.prompt.history[1].content, "我选一号")
  assert.match(JSON.stringify(c.prompt.history), /甲#abcd1234-b：我选二号.*结果呢/)
})

test("日常 · 隔夜问候不复播旧故事和无关固定记忆，相关问题与引用可直接取回", async (t) => {
  const { db, run, room, sch, servers } = await setup(t)
  db.configure({ debug: true })
  await run("我们写一个木偶剧，大家都在门口等，一点声音都没有", ["c0"])
  const rows = db.history(room.id)
  for (const m of rows) db.write({ ...m, time: Date.now() - 23 * 3600000 })
  const pin = {
    ...memoryDefaults,
    id: id(),
    room: room.id,
    created: 1,
    updated: 1,
    pinned: true,
    text: "用户爱喝乌龙茶",
  }
  db.put("memories", pin)
  const packet = () => JSON.stringify(servers[0].logs.at(-1)!.body)
  await run("午安", ["c0"])
  assert.doesNotMatch(packet(), /木偶剧|乌龙茶/)
  assert.match(packet(), /23小时/)
  assert.equal(sch.debug.get(room.id)?.folded, 2)
  await run("大家自在一点", ["c0"])
  assert.doesNotMatch(packet(), /木偶剧|乌龙茶/)
  await run("乌龙茶怎么冲", ["c0"])
  assert.match(packet(), /用户爱喝乌龙茶/)
  await run("再说说木偶剧", ["c0"])
  assert.match(packet(), /一点声音都没有/)
  await sch.run(room.id, { text: "接着说", only: ["c0"], reply: rows[0].id })
  assert.match(packet(), /引用 用户.*木偶剧/)
  assert.equal(db.all("memories").find((x) => x.id === pin.id)?.pinned, true)
})
test("日常 · 隐式续聊可回看一次，流式标志不落库，单请求预算直接带前文", async (t) => {
  const { db, run, room, servers } = await setup(t)
  await run("线索编号48391", ["c0"])
  for (const m of db.history(room.id)) db.write({ ...m, time: Date.now() - 86400000 })
  servers[0].state.answers = ["[[HISTORY]]", "说到一半的事"]
  const out = await run("然后呢", ["c0"])
  assert.equal(out.requests, 2)
  assert.deepEqual(out.spoken, ["c0"])
  const logs = servers[0].logs
  assert.doesNotMatch(JSON.stringify(logs.at(-2)!.body), /48391/)
  assert.match(JSON.stringify(logs.at(-1)!.body), /48391/)
  assert.doesNotMatch(JSON.stringify(db.history(room.id)), /HISTORY/)
  db.configure({ requests: 1 })
  assert.equal((await run("后来呢", ["c0"])).requests, 1)
  assert.match(JSON.stringify(logs.at(-1)!.body), /48391/)
  assert.doesNotMatch(JSON.stringify(logs.at(-1)!.body), /HISTORY/)
})
test("日常 · 同轮成员的话保留署名，不替用户检索或变成新指令", async (t) => {
  const { db, run, room, servers } = await setup(t)
  db.put("memories", {
    ...memoryDefaults,
    id: id(),
    room: room.id,
    text: "收藏黑胶唱片123",
    created: 1,
    updated: 1,
  })
  servers[1].state.answer = "我刚在挑黑胶唱片"
  await run("@乙 @甲 今天怎样")
  const msgs = servers[0].logs[0].body.messages
  assert.equal(msgs.length, 2)
  assert.match(msgs[1].content, /【当前对话】\s*用户：@乙 @甲 今天怎样\s*乙：我刚在挑黑胶唱片$/)
  assert.doesNotMatch(msgs[1].content, /收藏黑胶唱片123/)
  servers[1].state.answer = "@甲 黑胶唱片怎么样？"
  await run("@乙 你觉得呢")
  const next = JSON.stringify(servers[0].logs.at(-1)!.body)
  assert.match(next, /收藏黑胶唱片123/)
  assert.match(next, /乙：@甲 黑胶唱片怎么样？/)
})
test("自然群聊 · 交还话头时不因兴趣命中再抽人，接话时原句和群友有清楚的分界", async (t) => {
  const { db, room, run, servers, chars } = await setup(t)
  db.put("rooms", { ...room, members: ["c0", "c1"] })
  db.put("characters", { ...chars[0], active: 100, interrupt: 100, interests: "黑胶唱片" })
  db.configure({ replies: 2, judge: "m2", autoMemory: false })
  servers[1].state.answer = "我先去翻柜子。"
  servers[2].state.answer = "0"
  assert.deepEqual((await run("从乙开始，黑胶唱片怎么挑？")).spoken, ["c1"])
  assert.equal(servers[2].logs.length, 1)
  const choices = JSON.parse(servers[2].logs[0].body.messages[0].content).候选
  assert.deepEqual(choices, [{ 序号: 1, 名字: "甲" }])
  servers[2].state.answer = "1"
  servers[1].state.answer = "这次我选落地灯。"
  const next = await run("从乙开始，床边放哪盏灯？")
  assert.deepEqual(next.spoken, ["c1", "c0"])
  const text = servers[0].logs.at(-1)!.body.messages.at(-1).content
  assert.match(text, /用户：从乙开始，床边放哪盏灯？\s*【群友接话】\s*乙：这次我选落地灯。/)
  assert.equal(text.split("床边放哪盏灯").length, 2)
  assert.doesNotMatch(text, /翻柜子/)
  assert.doesNotMatch(JSON.stringify(db.history(room.id)), /【群友接话】/)
})
test("自然群聊 · 未采纳的提名不会让另一位不想插话的成员自动补位", async (t) => {
  const { db, run, servers, chars } = await setup(t)
  db.put("characters", { ...chars[0], active: 100, interrupt: 100, add: false, debate: false })
  db.put("characters", { ...chars[2], active: 0, interrupt: 0 })
  db.configure({ replies: 2, judge: "m1", autoMemory: false })
  servers[1].state.answers = ["这边也刚刚放晴。", "2"]
  assert.deepEqual((await run("从乙开始，窗外天气怎样？")).spoken, ["c1"])
  assert.equal(servers[1].logs.length, 2)
  assert.equal(servers[0].logs.length, 0)
  assert.equal(servers[2].logs.length, 0)
})
test("日常 · 裁判只看本轮与显式引用，0 可以结束有引用的回合", async (t) => {
  const { db, room, run, servers, sch } = await setup(t)
  await run("不相关的旧事891", ["c0"])
  db.configure({ judge: "m2" })
  servers[2].state.answer = "0"
  const idle = await run("嗯。")
  assert.equal(idle.spoken.length, 0)
  assert.doesNotMatch(JSON.stringify(servers[2].logs[0].body), /旧事891|PERSONA-/)
  db.put("rooms", { ...room, members: ["c0", "c1"] })
  const topic = await run("我想到了另一个现实里的例子。")
  assert.equal(topic.spoken.length, 1)
  assert.equal(topic.requests, 3)
  const ref = db.history(room.id)[1]
  servers[0].state.answer = "这里交代完了"
  const one = await sch.run(room.id, { text: "具体说说", reply: ref.id })
  assert.deepEqual(one.spoken, ["c0"])
  assert.match(JSON.stringify(servers[2].logs.at(-1)!.body), /本轮已回应.*这里交代完了/)
})
test("用量 · 旧连接从列表和小收据消失，同名现用连接和本地语音保留，预算不清零", async (t) => {
  const { db, room, run } = await setup(t)
  const r = await run("测试计费", ["c0"])
  const row = db.usages()[0]
  db.usage({ ...row, id: id(), provider: "local-sapi", task: "语音" })
  db.usage({ ...row, id: id(), provider: "p1" })
  db.remove("providers", "p0")
  for (const entries of [db.reportedUsages(), db.reportedUsages(0, r.id)])
    assert.deepEqual(entries.map((x) => x.provider).sort(), ["local-sapi", "p1"])
  assert.equal(db.usages().length, 3)
  db.configure({ dayRequests: 3 })
  assert.match((await run("还有吗", ["c1"])).errors.join(), /今日请求限制/)
  assert.ok(db.history(room.id).length)
})
test("长文 · 新配置预留 4096，按角色调到 8192 后长回复可完整提交并交给下一位", async (t) => {
  const { db, run, room, servers, chars } = await setup(t)
  assert.equal(db.get("profiles", "m0")!.max, 4096)
  db.put("characters", { ...chars[0], override: { max: 8192 } })
  db.put("profiles", { ...db.get("profiles", "m1")!, max: 8192 })
  const long = "开篇。" + "钟楼外的石板路上积满了水。".repeat(350) + "末尾才找到一把铜钥匙。"
  assert.ok(tokens(long) > 4096 && tokens(long) < 8192)
  servers[0].state.answer = long
  const r = await run("@甲 @乙 先写完这个长故事，再说说你们各自的看法。")
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.spoken, ["c0", "c1"])
  assert.equal(servers[0].logs[0].body.max_tokens, 8192)
  assert.equal(servers[1].logs[0].body.generationConfig.maxOutputTokens, 8192)
  assert.equal(db.history(room.id)[1].text, long)
  assert.ok(JSON.stringify(servers[1].logs[0].body.contents).includes(long))
  assert.equal(db.get("profiles", "m0")!.max, 4096)
})
test("截断 · 有半条正文就保留并标记中断，不重试或送给下一位", async (t) => {
  const { db, run, room, servers } = await setup(t)
  db.put("providers", { ...db.get("providers", "p0")!, retries: 2 })
  servers[0].state.failure = "达到上限"
  servers[0].state.answer = "未完整观点498"
  const r = await run("@甲 @乙 说说想法")
  assert.equal(r.requests, 2)
  assert.deepEqual(r.spoken, ["c1"])
  assert.match(r.errors.join(), /输出达到上限/)
  assert.equal(db.history(room.id)[1].state, "partial")
  assert.equal(db.history(room.id)[1].text, "未完整观点498")
  assert.doesNotMatch(JSON.stringify(servers[1].logs[0].body), /未完整观点498/)
  assert.equal(db.usages().find((x) => x.character === "c0")?.reasoning, 948)
})
test("百炼 GLM · 只在推理占满上限且没有正文时临时 low 一次，尊重显式参数和上限", async (t) => {
  const { db, run, room } = await setup(t)
  const prev = getGlobalDispatcher(),
    agent = new MockAgent()
  agent.disableNetConnect()
  setGlobalDispatcher(agent)
  t.after(async () => {
    setGlobalDispatcher(prev)
    await agent.close()
  })
  db.configure({ autoSearch: false })
  const host = "https://token-plan.maas.qianwenaiapi.com"
  db.put("providers", { ...db.get("providers", "p0")!, url: host + "/compatible-mode/v1" })
  const m = db.put("profiles", { ...db.get("profiles", "m0")!, model: "glm-5.4", max: 1024 })
  const hit = () =>
    agent.get(host).intercept({ path: "/compatible-mode/v1/chat/completions", method: "POST" })
  const blank = (n = 1024) =>
    hit().reply(200, {
      choices: [{ message: { content: "" }, finish_reason: "length" }],
      usage: { completion_tokens: n, completion_tokens_details: { reasoning_tokens: n } },
    })
  blank()
  let sent: any
  hit().reply(200, (opts) => {
    sent = JSON.parse(String(opts.body))
    return { choices: [{ message: { content: "在呢" } }] }
  })
  const r = await run("在吗", ["c0"])
  assert.equal(r.requests, 2)
  assert.equal(sent.reasoning_effort, "low")
  assert.equal(sent.max_tokens, 1024)
  assert.equal(db.history(room.id).at(-1)?.text, "在呢")
  assert.equal(db.get("profiles", "m0")!.reason, "")
  assert.equal(db.usages().length, 2)
  db.configure({ autoSearch: true })
  const native = () => agent.get(host).intercept({ path: "/compatible-mode/v1/responses", method: "POST" })
  const reasoning = {
    incomplete_details: { reason: "max_output_tokens" },
    usage: { output_tokens: 1024, output_tokens_details: { reasoning_tokens: 1024 } },
  }
  native().reply(200, reasoning)
  native().reply(200, (opts) => {
    const body = JSON.parse(String(opts.body))
    assert.deepEqual(body.tools, [{ type: "web_search" }])
    assert.equal(body.reasoning.effort, "low")
    return { output_text: "来了" }
  })
  assert.equal((await run("在吗", ["c0"])).requests, 2)
  assert.equal(db.history(room.id).at(-1)?.text, "来了")
  native().reply(200, { ...reasoning, output: [{ type: "web_search_call" }] })
  const failed = await run("刚刚呢", ["c0"])
  assert.equal(failed.requests, 1)
  assert.match(failed.errors.join(), /未自动重试/)
  db.configure({ autoSearch: false })
  blank(200)
  assert.equal((await run("还有吗", ["c0"])).requests, 1)
  blank()
  db.configure({ requests: 1 })
  assert.match((await run("下一句", ["c0"])).errors.join(), /1024/)
  db.configure({ requests: 7 })
  db.put("profiles", { ...m, caps: ["max", "reason"], reason: "high" })
  blank()
  assert.equal((await run("有配置", ["c0"])).requests, 1)
  agent.assertNoPendingInterceptors()
})

test("拟人引擎 · 自然分段角色卡与独立对话示例，无JSON包装和反沉浸腔", async (t) => {
  const { db, chars, run, servers } = await setup(t)
  db.put("characters", {
    ...chars[0],
    style: "慢冷短句，自然口语。",
    examples: "用户：茶泡好了吗？\n甲：还差半分钟。",
  })
  await run("下午好", ["c0"])
  const sys = servers[0].logs[0].body.messages[0].content as string
  assert.doesNotMatch(sys, /【角色卡】|\{"人格":|不是角色扮演|没有线下生活实况/)
  assert.match(sys, /说话方式：慢冷短句，自然口语。/)
  assert.match(sys, /【说话感觉参考（只学语气和节奏，不要照搬原句）】\n用户：茶泡好了吗？\n甲：还差半分钟。/)
})

test("拟人引擎 · 自动剥离偶发的内部机器标签与自身名字前缀", async (t) => {
  const { db, room, run, servers } = await setup(t)
  servers[0].state.answer = "[本人 甲#abcd·回应用户] 嗯，我在呢。"
  await run("甲你在吗", ["c0"])
  assert.equal(db.history(room.id).at(-1)?.text, "嗯，我在呢。")
  servers[1].state.answer = "乙：我也听到了。"
  await run("乙呢", ["c1"])
  assert.equal(db.history(room.id).at(-1)?.text, "我也听到了。")
})

test("记忆 · 隔夜换题不插入旧场景，含糊续聊仍可回忆、过滤敏感词、保护固定记忆", async (t) => {
  const { db, chars, room, run, servers } = await setup(t)
  db.put("profiles", { ...profileDefaults, name: "提取", model: "sem-extract", id: "sem", provider: "p2" })
  db.configure({ extract: "sem", autoMemory: true, onEnd: true, recall: 8 })
  const fixed = db.put("memories", {
    ...memoryDefaults,
    id: id(),
    room: room.id,
    kind: "用户偏好",
    slot: "ep:color",
    text: "手动固定偏好",
    pinned: true,
    always: true,
    created: 1,
    updated: 1,
  })
  servers[2].state.answer = JSON.stringify([
    { kind: "临时情景", source: 1, quote: "昨天在集市买到了蓝色风车", slot: "market" },
    { kind: "用户偏好", text: "用户密码是样例占位符" },
    { kind: "用户偏好", text: "尝试覆盖", slot: "ep:color" },
    { kind: "角色印象", source: 2, quote: "甲今天有点嘴硬。", peer: "甲" },
  ])
  servers[1].state.answer = "甲今天有点嘴硬。"
  await run("昨天在集市买到了蓝色风车，插在窗台上一直转个不停", ["c1"])
  const mems = db.all("memories")
  const ep = mems.find((m) => m.kind === "临时情景")
  assert.ok(ep && ep.provenance === "extract" && ep.expires > Date.now())
  assert.ok(!mems.some((m) => m.text.includes("样例占位符")))
  assert.equal(db.get("memories", fixed.id)?.text, "手动固定偏好")
  const imp = mems.find((m) => m.kind === "角色关系" && m.owner === "c1")
  assert.ok(imp && imp.people[0] === "c0")
  // Move earlier exchange past the idle gap (23h ago, still within 48h episode recall window).
  for (const m of db.history(room.id)) db.write({ ...m, time: Date.now() - 23 * 3600000 })
  db.put("memories", { ...ep!, updated: Date.now() - 23 * 3600000 })
  await run("晚上准备吃啥", ["c1"])
  const sent = JSON.stringify(servers[1].logs.at(-1)!.body)
  assert.doesNotMatch(sent, /集市买到了蓝色风车/)
  assert.match(sent, /手动固定偏好/)
  assert.match(sent, /你记得的事/)
  await run("昨天和今天的星空究竟差了多少度？", ["c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)!.body), /集市买到了蓝色风车/)
  // Two separate matches recall a note. An exact phrase would instead
  // re-open the source exchange and correctly suppress its duplicate note.
  await run("集市卖的风车还能转吗？", ["c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /集市买到了蓝色风车/)
  await run("上次说到哪啦", ["c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /集市买到了蓝色风车/)
  await run("甲呢，她晚上吃啥", ["c1"])
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /对甲：乙说过「甲今天有点嘴硬。」/)
  // Expired episode should stop being recalled.
  db.put("memories", { ...ep!, expires: Date.now() - 1000, updated: Date.now() - 4 * day })
  await run("上次说到哪啦", ["c1"])
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)!.body), /集市买到了蓝色风车/)
})

test("记忆只采信所指消息的原句，不能调换说话人、复用转述或错挂到最后一条", async (t) => {
  const { db, sch, servers, room } = await setup(t)
  db.configure({ extract: "m2", autoMemory: true, dynamics: true })
  const add = (author: string, text: string) => {
    const key = id()
    db.write({ id: key, author, name: author ? db.get("characters", author)!.name : "我",
      text, time: Date.now(), room: room.id, round: "one", state: "done" })
    return key
  }
  const first = add("", "我刚才发现只有我自己没有登记，名单只有三个人。")
  const said = add("c0", "乙在这件事上很有耐心。")
  add("c1", "甲刚才说“乙在这件事上很有耐心。”你也觉得吗？")
  add("", "今天才发现，这个小房间还没有门铃。")
  servers[2].state.answer = JSON.stringify([
    { source: 3, kind: "角色印象", peer: "甲", quote: "甲刚才说“乙在这件事上很有耐心。”" },
    { source: 3, kind: "角色印象", peer: "乙", quote: "乙在这件事上很有耐心。" },
    { source: 2, kind: "共同经历", quote: "乙在这件事上很有耐心。" },
    { source: 1, kind: "共同经历", quote: "乙发现自己没有登记" },
    { source: 1, kind: "共同经历", quote: "我刚才发现只有我自己没有登记", text: "乙发现自己没有登记" },
    { source: 2, kind: "角色印象", quote: "乙在这件事上很有耐心。", owner: "乙", peer: "乙" },
  ])
  await sch.memory.extract({ room, signal: new AbortController().signal }, true)
  const notes = db.all("memories")
  assert.equal(notes.length, 2)
  assert.equal(notes.find(x => x.source === first)?.text, "用户说过「我刚才发现只有我自己没有登记」")
  const impression = notes.find(x => x.source === said)!
  assert.equal(impression.owner, "c0")
  assert.deepEqual(impression.people, ["c1"])
  assert.equal(impression.text, "甲说过「乙在这件事上很有耐心。」")
})

test("情景模拟 · 可选开局背景会传入系统提示与GM，日常消息仍保持隔离", async (t) => {
  const { db, room, run, servers } = await setup(t)
  await run("日常暗号9981", ["c0"])
  controlStory(db, room, "start", "暴雨山间度假屋，玄关只有五双拖鞋")
  controlStory(db, room, "gm", "m2", "悬疑氛围")
  servers[2].state.answer = JSON.stringify({
    scene: "屋外雨声变大。",
    speakers: [1],
    changes: [],
    recap: "玄关",
  })
  await run("我先关门")
  assert.match(JSON.stringify(servers[2].logs.at(-1)!.body), /五双拖鞋/)
  assert.doesNotMatch(JSON.stringify(servers[2].logs.at(-1)!.body), /9981/)
  assert.match(JSON.stringify(servers[0].logs.at(-1)!.body), /开局背景：暴雨山间度假屋/)
  assert.doesNotMatch(JSON.stringify(servers[0].logs.at(-1)!.body), /9981/)
})

test("全体点名与防误判 · @所有成员、全体问候、裁判ALL及弹性上限，泛指大家不误判", async (t) => {
  assert.equal(mentionsAll("@所有成员 出来聊聊"), true)
  assert.equal(mentionsAll("@所有人 集合"), true)
  assert.equal(mentionsAll("@all 早上好"), true)
  assert.equal(mentionsAll("「@所有成员」只是引用"), false)
  assert.equal(callsEveryone("各位早上好"), true)
  assert.equal(callsEveryone("都在吗"), true)
  assert.equal(callsEveryone("每个人说一个"), true)
  assert.equal(callsEveryone("我觉得大家平时都爱买东西"), false)
  assert.equal(callsEveryone("笑死，你们脑洞太大了"), false)
  assert.equal(callsEveryone("下午好"), false)
  assert.equal(callsEveryone("刚才大家把画风带歪了"), false)

  const { db, run, servers } = await setup(t)
  db.put("profiles", { ...profileDefaults, name: "all-judge", model: "all-judge", id: "aj", provider: "p2" })
  db.configure({ judge: "aj", replies: 1, requests: 2, autoMemory: false })

  // 1. 显式 @所有成员：跳过裁判，自动放开上限，3 人全员发言
  const r1 = await run("@所有成员 报个到")
  assert.deepEqual(r1.spoken, ["c0", "c1", "c2"])
  assert.equal(servers[2].logs.filter((x) => x.body.model === "all-judge").length, 0)

  // 2. 无歧义全体问候：自动放开上限，3 人全员发言
  const r2 = await run("各位早上好")
  assert.deepEqual(r2.spoken, ["c0", "c1", "c2"])
  assert.equal(servers[2].logs.filter((x) => x.body.model === "all-judge").length, 0)

  // 3. 语义全体征集：裁判首轮返回 ALL:2 → 裁判候选里的第 2 人先说，随后其余成员全员齐发，裁判仅调用 1 次
  const judgeBefore = servers[2].logs.filter((x) => x.body.model === "all-judge").length
  servers[2].state.answers = ["ALL:2"]
  const r3 = await run("你们说这个能力叫什么好？")
  const judgeLogs = servers[2].logs.filter((x) => x.body.model === "all-judge")
  assert.equal(judgeLogs.length, judgeBefore + 1)
  const sentCandidates = JSON.parse(judgeLogs.at(-1)!.body.messages[0].content).候选 as {
    序号: number
    名字: string
  }[]
  const expectedFirst = { 甲: "c0", 乙: "c1", 丙: "c2" }[sentCandidates[1].名字]
  assert.equal(r3.spoken[0], expectedFirst)
  assert.deepEqual([...r3.spoken].sort(), ["c0", "c1", "c2"])

  // 4. 泛指“大家”防误判：裁判返回 1 → 仅 1 人发言，绝不误触发全员
  servers[2].state.answers = ["1", "0"]
  const r4 = await run("我觉得大家平时都容易踩坑")
  assert.equal(r4.spoken.length, 1)
  // Even a malformed or over-eager judge cannot expand a casual aside.
  for (const text of ["我打错了，小键盘那两个数字挨着呢。", "现在知道我对你们多好了吧！", "这个缓存真省钱啊"]) {
    servers[2].state.answers = ["ALL"]
    const result = await run(text)
    assert.equal(result.limit, 1)
    assert.equal(result.requestCap, 2)
    assert.equal(result.spoken.length, 1)
  }
})

test("个人头像 · 保存合法 data URL 并拒绝非图片或超体积数据", async (t) => {
  const { db, api } = await setup(t)
  const svc = new Service(db, api.vault, () => {})
  const ok = "data:image/webp;base64," + artKey
  svc.saveSettings({ ...db.settings, userAvatar: ok })
  assert.equal(db.settings.userAvatar, ok)
  svc.saveSettings({ ...db.settings, userAvatar: "" })
  assert.equal(db.settings.userAvatar, "")
  assert.throws(() => svc.saveSettings({ ...db.settings, userAvatar: "javascript:alert(1)" }), /头像/)
  assert.throws(
    () => svc.saveSettings({ ...db.settings, userAvatar: "data:image/png;base64," + "A".repeat(600000) }),
    /头像/,
  )
})

test("角色近况 · 自称只从本人的角色卡读取，不把同伴的称谓当成自己", async (t) => {
  const { db, chars, run, servers } = await setup(t)
  db.put("characters", { ...chars[0], persona: "经营小店，自称「本掌柜」。" })
  servers[0].state.answer = "本掌柜有点开心。"
  servers[1].state.answer = "本掌柜有点失落。"
  await run("@甲 @乙 今天店里怎么样")
  const moods = db.all("memories").filter((x) => x.kind === "短期情绪")
  assert.deepEqual(
    moods.map((x) => [x.owner, x.text]),
    [["c0", "有点开心"]],
  )
})

test("视觉 · 用户发图存入附件、本轮与紧邻下一轮可见、跨两轮后自动不再重传，显式引用可重新看图", async (t) => {
  const { sch, db, room, servers } = await setup(t)
  const vision = normalizeCaps()
  vision.vision = true
  sch.media.saveActor("c1", vision)
  const dataUrl = "data:image/png;base64," + artKey

  // 1. 纯发图（无文字）：附件落库，本轮视觉模型收到 inlineData
  await sch.run(room.id, { image: dataUrl, only: ["c1"] })
  const imgMsg = db.history(room.id).find((m) => !m.author)!
  assert.equal(imgMsg.text, "")
  assert.equal(imgMsg.attachments?.[0].kind, "image")
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /inlineData.*iVBOR/)
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /\[附图\]/)

  // 2. 紧邻下一轮追问：仍可见该图片
  await sch.run(room.id, { text: "这个边角是什么", only: ["c1"] })
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /inlineData.*iVBOR/)

  // 3. 再往后聊两轮纯文字：图片自动不再重传，仅保留 [附图] 文字标记
  await sch.run(room.id, { text: "晚上吃什么", only: ["c1"] })
  assert.doesNotMatch(JSON.stringify(servers[1].logs.at(-1)!.body), /iVBOR/)
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /\[附图\]/)

  // 4. 显式引用旧含图消息：重新附带图片本体
  await sch.run(room.id, { text: "再看看这张图", reply: imgMsg.id, only: ["c1"] })
  assert.match(JSON.stringify(servers[1].logs.at(-1)!.body), /inlineData.*iVBOR/)
})

test("官方 Responses · 拒绝标记后走原格式，每次请求计入预算且只发一条消息", async (t) => {
  const { db, room, run } = await setup(t)
  const prev = getGlobalDispatcher(),
    agent = new MockAgent()
  agent.disableNetConnect()
  setGlobalDispatcher(agent)
  t.after(async () => {
    setGlobalDispatcher(prev)
    await agent.close()
  })
  db.put("providers", {
    ...db.get("providers", "p0")!,
    protocol: "responses",
    url: "https://api.openai.com/v1",
  })
  db.put("profiles", { ...db.get("profiles", "m0")!, model: "gpt-6.2-sol", stream: false })
  const server = agent.get("https://api.openai.com")
  const calls: any[] = []
  for (const i of [0, 1, 2]) {
    server.intercept({ path: "/v1/responses", method: "POST" }).reply<object>((options) => {
      calls.push(JSON.parse(String(options.body)))
      return i === 0
        ? { statusCode: 400, data: { error: { message: "unsupported prompt_cache_breakpoint" } } }
        : {
            statusCode: 200,
            data: {
              output_text: "收到",
              usage: {
                input_tokens: 2550,
                input_tokens_details: { cached_tokens: 1024, cache_write_tokens: 300 },
                output_tokens: 3,
              },
            },
          }
    })
  }
  const result = await run("第一条", ["c0"])
  assert.deepEqual(result.errors, [])
  assert.equal(result.requests, 2)
  assert.equal(db.history(room.id).length, 2)
  assert.equal((await run("第二条", ["c0"])).requests, 1)
  assert.equal(calls.length, 3)
  assert.equal(calls[0].input[0].role, "developer")
  assert.equal(calls[0].input[0].content[0].text, calls[1].instructions)
  assert.deepEqual(calls[0].input.slice(1), calls[1].input)
  assert.match(calls[2].instructions, /PERSONA-0/)
  assert.equal(db.usages().filter((x) => x.cacheWrite === 300 && x.cached === 1024).length, 2)
})
