import { generateKeyPairSync } from "node:crypto"
import { _electron as electron, type Page } from "playwright-core"
import { mkdirSync, cpSync, existsSync, readFileSync, mkdtempSync, writeFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { mock } from "./mock"
import assert from "node:assert/strict"
import { setTimeout as pause } from "node:timers/promises"
async function main() {
  const dir = resolve(".work/desktop")
  mkdirSync(dir, { recursive: true })
  const test = mkdtempSync(join(dir, "test-"))
  let privacyBackup = ""
  cpSync(process.env.COURTYARD_PREVIEW === "yes" ? ".work/visual-preview" : "运行", test, {
    recursive: true,
    filter: (src) => !src.endsWith("数据"),
  })
  const servers = await Promise.all([mock("西窗"), mock("东篱")])
  servers[0].state.cache = 6
  const exe = join(test, "庭院.exe")
  const env = {
    SystemRoot: process.env.SystemRoot!,
    USERPROFILE: process.env.USERPROFILE!,
    TEMP: process.env.TEMP!,
    APPDATA: process.env.APPDATA!,
    LOCALAPPDATA: process.env.LOCALAPPDATA!,
    PATH: process.env.SystemRoot + "\\System32",
  }
  const launch = () =>
    electron.launch({
      executablePath: exe,
      cwd: test,
      env,
      timeout: 15000,
      args: ["--disable-gpu", "--force-device-scale-factor=" + (process.argv[2] || "1")],
    })
  let app = await launch()
  let p: Page = await app.firstWindow()
  const snap = async (name: string) =>
    p.screenshot({ path: join(dir, name + ".png"), animations: "disabled" })
  const button = (name: string) => p.getByRole("button", { name, exact: true }).first().click()
  const label = (s: string) =>
    p.locator("dialog label").filter({ hasText: s }).first().locator("input,textarea,select").first()
  const cmd = (op: string, a?: any) => p.evaluate(([op, a]) => (window as any).courtyard.call(op, a), [op, a])
  const wait = (s: string) => p.getByText(s, { exact: true }).first().waitFor({ timeout: 6000 })
  async function enter() {
    p.setDefaultTimeout(5000)
    p.on("pageerror", (err) => console.error("Error", err.message))
    await wait("启动服务并进入聊天")
    assert.ok(await p.getByRole("button", { name: "检查更新", exact: true }).isVisible())
    await button("新手指引")
    await wait("第一次来庭院")
    await snap("guide")
    await button("知道了")
    await p.locator(".sceneArt").evaluate((el: any) => el.decode())
    await snap(
      "launcher-" +
        (process.argv[2] || "1") +
        (p === app.windows()[0] && (await p.evaluate(() => document.documentElement.dataset.theme)) === "深色"
          ? "-dark"
          : ""),
    )
    const next = app.waitForEvent("window", { timeout: 8000 })
    await button("启动服务并进入聊天")
    p = await next
    p.setDefaultTimeout(6500)
    p.on("pageerror", (err) => console.error("Error", err.message))
    await wait("聊天")
    await pause(180)
  }
  try {
    console.log(
      "Executable",
      await app.evaluate(({ app }) => ({
        packaged: app.isPackaged,
        db: app.getPath("userData"),
        app: app.getAppPath(),
        runtime: process.versions.node,
      })),
    )
    await enter()
    await snap("empty")
    const scale = Number(process.argv[2] || 1)
    for (const [width, height] of [
      [1920, 1080],
      [2560, 1440],
      [1290, 876],
    ]) {
      const w = Math.round(width / scale),
        h = Math.round(height / scale)
      await app.evaluate(
        ({ BrowserWindow }, size) =>
          BrowserWindow.getAllWindows()
            .find((b) => b.webContents.getURL().endsWith("#chat"))!
            .setContentSize(size[0], size[1]),
        [w, h],
      )
      await pause(120)
      const metrics = await p.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
        dpi: devicePixelRatio,
        overflow: [...document.querySelectorAll("main,nav,.welcome,.rooms")].some(
          (n) => n.scrollWidth > n.clientWidth + 2 || n.scrollHeight > n.clientHeight + 2,
        ),
      }))
      console.log("Layout", width, height, metrics)
      assert(!metrics.overflow)
      assert(Math.abs(metrics.dpi - scale) < 0.03)
    }
    await app.evaluate(
      ({ BrowserWindow }, h) =>
        BrowserWindow.getAllWindows()
          .find((b) => b.webContents.getURL().endsWith("#chat"))!
          .setContentSize(1250, h),
      Math.round(960 / scale),
    )
    await pause(100)
    let state = (await cmd("state")).value
    assert.ok(state.path.startsWith(test))
    assert.equal(state.rooms.length + state.characters.length + state.providers.length, 0)
    console.log("11 empty first run passed")
    await button("画册")
    assert.equal(await p.locator('[aria-label="常驻成员"] .roster button').count(), 10)
    const guestRoster = p.locator('[aria-label="特别来宾"] .roster button')
    assert.deepEqual(await guestRoster.allTextContents(), ["NovelAI", "SEED", "Zcode"])
    await guestRoster.last().scrollIntoViewIfNeeded()
    await snap("album-groups")
    assert.equal(await p.locator(".roster button").count(), 13)
    await p.locator(".roster button").first().click()
    await p.waitForSelector(".sheetArt")
    const sheets = new Set<string>()
    for (let i = 0; i < 13; i++) {
      sheets.add(
        await p.locator(".sheetArt").evaluate(async (el: HTMLImageElement) => {
          await el.decode()
          if (el.naturalWidth !== 1536 || el.naturalHeight !== 1024) throw Error("Sheet size mismatch")
          return el.src
        }),
      )
      await p.getByTitle("下一位").click()
    }
    assert.equal(sheets.size, 13)
    await p.keyboard.press("Escape")
    await p.locator("dialog").waitFor({ state: "detached" })
    console.log("13 local character sheets decoded and cycled OK")
    await p.locator(".albumBar button").nth(1).click()
    await p.waitForSelector('.sceneArt[src*="night"]')
    await pause(300)
    await p.locator(".artCredits summary").click()
    await p
      .locator(".artCredits")
      .getByText(/上善无形/)
      .waitFor()
    await p.locator(".artCredits summary").click()
    await snap("album")
    await p.getByTitle("放大合照").click()
    await p.waitForSelector("dialog .zoomArt")
    await p.keyboard.press("Escape")
    await p.locator("dialog").waitFor({ state: "detached" })
    await p.locator(".albumBar button").nth(2).click()
    await p.waitForSelector('.sceneArt[src*="snow"]')
    await p.locator(".sceneArt").evaluate((el: any) => el.decode())
    await snap("winter")
    for (const [i, key] of ["tide", "lantern", "maple"].entries()) {
      await p
        .locator(".albumBar button")
        .nth(i + 3)
        .click()
      await p.waitForSelector('.sceneArt[src*="' + key + '"]')
      await p.locator(".sceneArt").evaluate((el: any) => el.decode())
    }
    await p.locator(".photoGrid button").first().click()
    await p.waitForSelector("dialog .photoLarge")
    await p.keyboard.press("Escape")
    await p.locator("dialog").waitFor({ state: "detached" })
    await p.locator(".albumBar button").first().click()
    await p.waitForSelector('.sceneArt[src*="picnic"]')
    console.log("All six scene selections OK")
    await button("连接")
    for (let i = 0; i < 2; i++) {
      await button("添加连接")
      await label("连接名称").fill("测试连接 " + i)
      if (!i) {
        const protocol = label("协议");
        await protocol.click();
        assert.ok(
          await protocol.evaluate(
            (el) =>
              el.matches(":open") &&
              getComputedStyle(el).appearance === "base-select",
          ),
        );
        await p.keyboard.press("Escape")
        assert.ok(await protocol.isVisible())
      }
      await label("协议").selectOption(i ? "gemini" : "chat")
      await label("API Base").fill(servers[i].url)
      await label("API Key").fill("fake-ui-secret-" + i)
      await label("默认模型").fill("mock-ui-" + i)
      await button("保存")
      await p.locator("dialog").waitFor({ state: "detached" })
    }
    await button("测试并获取模型")
    await wait("已连接 · 2 个模型")
    await button("添加模型")
    const modelId = label("模型 ID")
    await modelId.fill("mock-b")
    await p.locator(".modelChoices [role=option]").first().waitFor()
    assert.equal(await p.locator(".modelChoices [role=option]").count(), 1)
    await modelId.press("ArrowDown")
    await modelId.press("Enter")
    assert.equal(await modelId.inputValue(), "mock-b")
    await modelId.click()
    await p.locator(".modelChoices [role=option]").first().click()
    assert.equal(await modelId.inputValue(), "mock-a")
    await modelId.click()
    await modelId.press("Escape")
    assert.ok(await modelId.isVisible())
    await modelId.fill("custom-model")
    await modelId.press("Tab")
    assert.equal(await modelId.inputValue(), "custom-model")
    await button("取消")
    await button("调用测试")
    await wait("模型调用成功")
    await p.locator(".connection").getByText("••••cret-0", { exact: false }).first().waitFor()
    assert.ok(!(await p.locator(".connection").allInnerTexts()).join("").includes("fake-ui"))
    await snap("connections")
    await button("画册")
    await guestRoster.last().click()
    await button("用此头像创建角色")
    await button("庭院头像")
    assert.equal(await p.locator("dialog .selector button[aria-pressed=true]").textContent(), "Zcode")
    await p.locator("dialog .expressions button").last().click()
    await p.keyboard.press("Escape")
    await p.locator("dialog").waitFor({ state: "detached", timeout: 3000 })
    await button("角色")
    const offers = p.locator(".roleOffer .roster button")
    const residentNames = await offers.allTextContents()
    assert.deepEqual(residentNames, [
      "Gemini",
      "ChatGPT",
      "Grok",
      "DeepSeek",
      "Qwen",
      "Claude",
      "GLM",
      "Hunyuan",
      "Kimi",
      "MiniMax",
    ])
    await snap("role-offer")
    for (let i = 0; i < 2; i++) {
      await button("创建角色")
      await button("庭院头像")
      assert.deepEqual(await p.locator("dialog .selector button").allTextContents(), residentNames)
      await p
        .locator("dialog .selector button")
        .nth(i === 0 ? 0 : 5)
        .click()
      if (i === 1) {
        await p.locator(".toast").waitFor({ state: "hidden" })
        await snap("avatars")
      }
      await p.locator("dialog .expressions button").first().click()
      await label("角色名").fill(i ? "东篱" : "西窗")
      await label("如何称呼你").fill("友人")
      await label("API 连接").selectOption({ index: i + 1 })
      assert.equal(await label("备用模型").inputValue(), "")
      await label("人格与系统提示词").fill("测试人格 " + i)
      if (i === 1) await snap("profile")
      await button("保存")
      await p.locator("dialog").waitFor({ state: "detached" })
    }
    await button("聊天")
    await p.getByTitle("新建聊天").click()
    await label("聊天名称").fill("庭院测试群")
    await p.locator(".memberPick").nth(0).click()
    await p.locator(".memberPick").nth(1).click()
    await button("保存")
    servers[0].state.answer = "我最近在研究红茶。可以先从 **一杯热茶** 开始。@东篱 觉得呢？"
    servers[1].state.answer = "同意，配上刚烤好的点心吧。"
    servers[0].state.firstDelay = 1700
    servers[1].state.busyOnce = true
    const input = p.locator(".composer textarea"),
      list = p.locator(".mentionList")
    await input.fill("左右")
    const selection = await input.evaluate(async (el) => {
      const field = el as HTMLTextAreaElement
      field.setSelectionRange(1, 1)
      document.querySelector<HTMLButtonElement>('button[title="@所有成员"]')!.click()
      await Promise.resolve()
      const inserted = [field.value, field.selectionStart]
      field.select()
      await new Promise<void>((done) => requestAnimationFrame(() => done()))
      return { inserted, range: [field.selectionStart, field.selectionEnd] }
    })
    assert.deepEqual(selection, { inserted: ["左@所有成员 右", 7], range: [0, 8] })
    await input.press("Backspace")
    assert.equal(await input.inputValue(), "")
    await input.fill("你好世界")
    await input.press("ArrowLeft")
    await input.press("ArrowLeft")
    await p.keyboard.insertText("@")
    await list.waitFor()
    const names = await list.getByRole("option").locator("b").allTextContents()
    assert.deepEqual(names.slice(0, 2).sort(), ["东篱", "西窗"])
    assert.deepEqual(names.slice(2), ["所有成员"])
    await input.press("ArrowDown")
    await snap("mentions")
    await input.press("Enter")
    assert.equal(await input.inputValue(), "你好@" + names[1] + " 世界")
    await input.fill("＠西")
    await input.press("Tab")
    assert.equal(await input.inputValue(), "@西窗 ")
    await input.fill("@")
    assert.equal(await input.inputValue(), "@")
    await input.press("ArrowUp")
    assert.equal(await list.locator("[aria-selected=true] b").innerText(), "所有成员")
    await input.press("Enter")
    assert.equal(await input.inputValue(), "@所有成员 ")
    await input.fill("")
    assert.equal(await input.inputValue(), "")
    await p.getByTitle("@所有成员", { exact: true }).click()
    assert.equal(await input.inputValue(), "@所有成员 ")
    await input.fill("@")
    assert.equal(await input.inputValue(), "@")
    await input.press("Escape")
    await list.waitFor({ state: "hidden" })
    await input.fill("")
    await p.getByTitle("提到成员", { exact: true }).click()
    await list.getByRole("option").first().click()
    assert.equal(await input.inputValue(), "@" + names[0] + " ")
    console.log("Mention all, keyboard, cursor, fullwidth filter and mouse OK")
    await p.locator(".composer textarea").fill("@西窗 记住我喜欢红茶，周末喝点什么？")
    await p.locator(".composer textarea").press("Enter")
    const title = p.locator(".chatTitle .grow small")
    await title.filter({ hasText: "等待首字 1 秒" }).waitFor({ timeout: 5000 })
    await title.filter({ hasText: "3 秒后重试" }).waitFor({ timeout: 7000 })
    await title.filter({ hasText: "1 秒后重试" }).waitFor({ timeout: 4000 })
    await wait(servers[1].state.answer)
    await p
      .locator(".by")
      .filter({ hasText: /首字 1\.\d 秒/ })
      .first()
      .waitFor({ timeout: 3000 })
    servers[0].state.firstDelay = 0
    console.log("First visible token timer and live retry countdown OK")
    await p.getByTitle("聊天背景").click()
    await p.locator("dialog .selector").waitFor()
    await snap("wallpaper")
    assert.ok(
      await p
        .locator("dialog .selector button, dialog .sceneOptions button, dialog .chips button")
        .evaluateAll(
          (btns) =>
            btns.length >= 12 &&
            btns.every((b) => b.scrollHeight <= b.clientHeight + 1 && b.scrollWidth <= b.clientWidth + 1),
        ),
    )
    await p.locator(".sceneOptions button").nth(1).click()
    await p.waitForSelector('.miniScene .sceneArt[src*="night"]')
    assert.equal((await cmd("state")).value.settings.scene, "picnic")
    await p.getByTitle("聊天背景").click()
    await p.locator(".selector button").nth(0).click()
    await p.waitForSelector(".solo")
    await p.waitForSelector(".watermark")
    await p.locator(".toast").waitFor({ state: "hidden" })
    await snap("personal")
    await p.getByTitle("聊天背景").click()
    await button("纯色")
    await p.waitForSelector(".minimal")
    assert.equal(await p.locator(".postcard,.watermark,.miniScene").count(), 0)
    await p.getByTitle("聊天背景").click()
    await button("跟随画册")
    await p.waitForSelector('.miniScene .sceneArt[src*="picnic"]')
    await pause(450)
    if (scale === 1.5) await p.waitForSelector(".panorama")
    assert.equal(await p.locator(".member .face").count(), 2)
    console.log("Room-specific art and built-in portraits OK")
    await snap("chat")
    if (scale === 1.5) await snap("scroll")
    if (await p.locator(".postcard").isVisible()) {
      await p.locator(".postcard").click()
      await p.waitForSelector('.postcard[title*="Claude"]')
      console.log("Postcard switched")
    }
    assert.ok(JSON.stringify(servers[1].logs.at(-1)).includes("一杯热茶"))
    assert.equal(servers[1].logs.at(-1)?.headers["x-goog-api-key"], "fake-ui-secret-1")
    state = (await cmd("state")).value
    assert.ok(!JSON.stringify(state).includes("fake-ui-secret"))
    assert.equal((await cmd("history", { key: state.rooms[0].id, count: 20 })).value.messages.length, 3)
    console.log("UI created 2 providers and characters, native DPAPI, list, probe, chat, follow-up OK")
    await p.locator(".historyDay").first().waitFor()
    // Give short mock replies the same scroll range as a long conversation.
    const historyBox = p.locator(".history")
    const tall = await p.addStyleTag({ content: ".history article {min-height: 480px !important}" })
    const gap = () => historyBox.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
    await historyBox.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await pause(300)
    await input.focus()
    await historyBox.evaluate((el) => {
      el.dataset.jumps = "0"
      el.addEventListener("scroll", () => {
        if (el.dataset.jumps != null) el.dataset.jumps = String(Number(el.dataset.jumps) + 1)
      })
    })
    await input.pressSequentially("abcdef", { delay: 40 })
    await pause(300)
    console.log("Typing at bottom, gap", await gap())
    assert.equal(await historyBox.getAttribute("data-jumps"), "0")
    await historyBox.evaluate((el) => {
      delete el.dataset.jumps
    })
    assert.ok(Math.abs(await gap()) < 2)
    await input.fill("边写边看\n".repeat(6))
    await pause(300)
    assert.ok(Math.abs(await gap()) < 2)
    await historyBox.evaluate((el) => (el.scrollTop -= 330))
    await pause(300)
    const top = () => historyBox.evaluate((el) => el.scrollTop)
    const position = await top()
    assert.ok(position > 0)
    await input.fill("看上面的消息")
    await input.pressSequentially("abc", { delay: 40 })
    await input.fill("换行\n".repeat(7))
    await pause(300)
    assert.ok(Math.abs((await top()) - position) < 2)
    await input.fill("")
    await historyBox.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await pause(250)
    await tall.evaluate((el) => el.parentNode?.removeChild(el))
    console.log("Typing, composer resize and reading history OK")
    await input.fill("还没写完\n".repeat(8))
    assert.ok(await input.evaluate((e) => e.clientHeight > 65))
    await button("角色")
    await button("聊天")
    await pause(250)
    assert.equal(await input.inputValue(), "还没写完\n".repeat(8))
    await input.fill("")
    await p.locator("article").last().hover()
    await p.getByTitle("费用与调用来源").last().click()
    await p.locator(".receipt").waitFor()
    assert.ok((await p.locator(".receipt").innerText()).includes("本条"))
    await snap("receipt")
    await p.keyboard.press("Escape")
    await p.locator("article").last().hover()
    await p.getByTitle("记住这条").last().click()
    await label("保留多久").selectOption("1")
    await label("谁能回忆").selectOption({ index: 1 })
    await snap("memo")
    await button("保存")
    await p.locator("dialog").waitFor({ state: "detached" })
    console.log("Guide, date, draft, expanding textarea, receipt and timed memory OK")
    await p.getByTitle("情景模拟", { exact: true }).click()
    await button("开始情景模拟")
    await p.getByTitle("调整在场状态").click()
    await p.getByLabel("东篱的剧情状态").selectOption("失踪")
    await p.locator(".storyStrip").getByText("东篱 · 失踪").waitFor()
    const director = p.getByLabel("本局主持", { exact: true })
    assert.equal(await director.inputValue(), "")
    await director.selectOption({ index: 1 })
    await button("确认启用本局 GM")
    await wait("保存主持设置")
    await snap("story-panel")
    await director.selectOption("")
    await button("切回本地判断")
    await p.getByText("本局主持 · 本地判断", { exact: false }).first().waitFor()
    await p.keyboard.press("Escape")
    await p.getByTitle("调整在场状态").click()
    await p.locator(".gameSlots summary").click()
    await button("保存进度")
    await p.getByRole("button", { name: "读取", exact: true }).waitFor()
    await snap("saves")
    await p.keyboard.press("Escape")
    await input.fill("剧情专用草稿")
    await p.getByTitle("调整在场状态").click()
    await button("暂停游戏，回日常聊天")
    await wait("日常聊天 · 游戏已暂停")
    await pause(150)
    assert.equal(await input.inputValue(), "")
    await input.fill("日常草稿")
    await p.getByTitle("情景模拟", { exact: true }).click()
    await button("继续上次游戏")
    await p.locator(".storyStrip").getByText("东篱 · 失踪").waitFor()
    await pause(150)
    assert.equal(await input.inputValue(), "剧情专用草稿")
    console.log("Save, pause and resume OK")
    await snap("story-active")
    await button("结束游戏")
    await p.locator(".storyStrip").waitFor({ state: "detached" })
    await pause(150)
    assert.equal(await input.inputValue(), "日常草稿")
    await input.fill("")
    console.log("Story controls, presence and exit OK")
    {
      const q = p.locator("dialog").last()
      await button("角色")
      await p.locator(".line").filter({ hasText: "西窗" }).getByTitle("角色能力").click()
      await p.getByLabel("允许这个角色画图").check()
      await label("服务连接").selectOption({ index: 1 })
      await label("模型 ID").fill("image-model")
      await snap("media-image")
      await button("语音 · 关")
      await p.getByLabel("允许朗读这个角色的回复").check()
      await label("语音接口").selectOption("openai")
      await label("服务连接").selectOption({ index: 1 })
      await label("模型 ID").fill("test-audio")
      await snap("media-voice")
      await button("保存")
      await q.waitFor({ state: "detached" })
      await button("聊天")
      await p.getByTitle("图像与语音", { exact: true }).click()
      await button("仅明确要求")
      await p.getByRole("button", { name: "仅明确要求", pressed: true }).waitFor()
      await p.getByLabel("自动朗读", { exact: true }).click()
      await p.getByLabel("自动朗读", { exact: true }).isChecked()
      await pause(200)
      assert.ok(
        await q
          .locator(".visionChoice small")
          .first()
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      )
      await snap("media-mode")
      await q.getByTitle("关闭", { exact: true }).click()
      servers[0].state.answer = "好。给你看。[[DRAW:杯子]]"
      await p.locator(".composer textarea").fill("@西窗 帮我画一张杯子")
      await p.locator(".composer textarea").press("Enter")
      await p.getByTitle("暂停播放").click()
      await p.getByTitle("继续播放").waitFor()
      await p.locator(".bubble + .drawn img, .drawn img").first().waitFor()
      await p
        .locator(".drawn img")
        .first()
        .evaluate((img: HTMLImageElement) => img.decode())
      await snap("media-chat")
      await p.getByTitle("继续播放").click()
      await p.getByTitle("跳过这条").click()
      await p.getByTitle("朗读或重播").last().click()
      await p.getByTitle("停止全部朗读").click()
      await p.getByTitle("图像与语音", { exact: true }).click()
      await q.locator(".mediaTabs button").first().click()
      await pause(150)
      await p.getByLabel("自动朗读", { exact: true }).click()
      await pause(150)
      await q.getByTitle("关闭", { exact: true }).click()
      servers[0].state.answer = "回到普通聊天。"
      console.log("Media role settings, image generation, playback pause/skip/replay OK")
    }
    {
      const confirmBefore = await p.evaluateHandle(() => globalThis.confirm)
      await p.evaluate(() => {
        globalThis.confirm = () => true
      })
      await p.getByTitle("新建聊天").click()
      await label("聊天名称").fill("第二个群")
      await p.locator("dialog .memberPick").first().click()
      await button("保存")
      await p.locator(".roomRow.selected").filter({ hasText: "第二个群" }).waitFor()
      await button("角色")
      await p.locator(".line").filter({ hasText: "东篱" }).getByText("加入群聊", { exact: true }).click()
      const row = p.locator("dialog .line").filter({ hasText: "第二个群" })
      await row.getByText("加入", { exact: true }).click()
      await row.getByText("打开群聊", { exact: true }).click()
      if (!(await p.locator(".members").isVisible())) await p.getByTitle("成员与设置").click()
      await p.locator(".roomRow:not(.selected)").first().click({ button: "right" })
      await p.getByRole("menuitem", { name: "解散群聊" }).waitFor()
      await snap("menu")
      await p.keyboard.press("Escape")
      await p.locator(".roomRow.selected").filter({ hasText: "第二个群" }).waitFor()
      await button("管理成员")
      await p.getByTitle("将东篱移出群聊").click()
      await button("保存")
      await p.locator(".members .member").filter({ hasText: "东篱" }).waitFor({ state: "detached" })
      assert.equal(
        (await cmd("state")).value.rooms.find((x: any) => x.name === "庭院测试群").members.length,
        2,
      )
      await p.locator(".roomRow.selected").click({ button: "right" })
      await p.getByRole("menuitem", { name: "解散群聊" }).click()
      await p.getByTitle("已解散的群聊").click()
      await button("恢复群聊")
      await p.locator(".roomRow.selected").filter({ hasText: "第二个群" }).waitFor()
      if (!(await p.locator(".members").isVisible())) await p.getByTitle("成员与设置").click()
      await cmd("settings", { ...(await cmd("state")).value.settings, debug: true })
      assert.equal(await p.getByTitle("本轮联网查证").count(), 0)
      await input.fill("保留测试原文")
      await input.press("Enter")
      await wait("保留测试原文")
      await pause(450)
      await button("上下文预览")
      const events = p.getByLabel("诊断事件")
      await events.waitFor()
      const idx = (await events.locator("option").allTextContents()).findIndex((x) => x.includes("发起请求"))
      assert.ok(idx >= 0)
      await events.selectOption({ index: idx })
      const trace = await p.locator("dialog pre").innerText()
      assert.match(trace, /保留测试原文/)
      assert.doesNotMatch(trace, /fake-ui-secret/)
      await button("清空诊断")
      await wait("还没有记录，发一条消息后再来看。")
      await p.keyboard.press("Escape")
      await cmd("settings", { ...(await cmd("state")).value.settings, debug: false })
      console.log("Diagnostics: real request body, masked key and clear OK")
      const visual = [
        "|成员|提供的型号|实际型号|核验结果|",
        "|---|---|---|---|",
        "|小岚|Example 4.1|Example-" + "Flash".repeat(12) + "|日期后缀有出入，详情请见下文。|",
        "",
        "```svg",
        '<svg viewBox="0 0 200 60"><rect width="200" height="60" rx="12" fill="#367864"/><text x="15" y="38" fill="white">庭院图形</text></svg>',
        "```",
        "```mermaid",
        "mindmap",
        "  root((周末))",
        "    散步",
        "      小河边",
        "    看书",
        "```",
        "```js",
        "const value = 42",
        "// " + "ExampleLongToken".repeat(12),
        "return value",
        "```",
        "```svg",
        '<svg onload="alert(1)"></svg>',
        "```",
      ].join("\n")
      await input.fill(visual)
      await input.press("Enter")
      await p.locator(".tree").getByText("小河边").waitFor()
      const img = p.locator(".diagram img")
      assert.equal(await img.count(), 1)
      await img.evaluate((x: any) => x.decode())
      await p.locator(".richBlock .number").filter({ hasText: "42" }).first().waitFor()
      const sample = p.locator("article.mine").filter({ hasText: "Example 4.1" }).last()
      const insets = await sample.evaluate((el) => {
        const history = el.closest(".history")!.getBoundingClientRect()
        const bubble = el.querySelector(".bubble")!.getBoundingClientRect()
        return [bubble.left - history.left, history.right - bubble.right]
      })
      assert.ok(Math.abs(insets[0] - insets[1]) < 1, JSON.stringify(insets))
      assert.ok(await sample.locator(".bubble, th, td, .listing").evaluateAll(
        (nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1),
      ))
      await snap("rich")
      await p.locator(".richBlock").filter({ has: img }).first().getByText("源码").click()
      await p.locator(".richBlock pre").filter({ hasText: "庭院图形" }).waitFor()
      await p.locator(".bar").getByText("停止", { exact: true }).waitFor({ state: "hidden" })
      const code = Array.from({ length: 180 }, (_, i) => "  <p>示例行 " + i + "</p>").join("\n")
      const full = ["长消息测试", "```html", code, "```", "消息正文。".repeat(320)].join("\n")
      await input.fill(full)
      await input.press("Enter")
      const article = p.locator("article.mine").filter({ hasText: "示例行 179" }).last()
      const block = article.locator("pre.listing")
      await block.waitFor()
      assert.equal(await article.locator(".folded").count(), 0)
      await article.getByText("收起", { exact: true }).click()
      await article.locator(".bubble.folded").waitFor()
      await article.getByText("展开全文", { exact: true }).click()
      await p.locator(".bar").getByText("停止", { exact: true }).waitFor({ state: "hidden" })
      await block.evaluate((el) => el.scrollIntoView({ block: "center" }))
      await block.hover()
      await p.mouse.wheel(0, 400)
      await pause(350)
      const position = await block.evaluate((el) => el.scrollTop)
      assert.ok(position > 0)
      await input.fill("草稿")
      await pause(300)
      assert.equal(await block.evaluate((el) => el.scrollTop), position)
      await input.fill("")
      await block.evaluate((el) => { el.scrollTop = el.scrollHeight })
      assert.ok(await block.evaluate((el) => {
        const last = el.querySelector(".codeLine:last-child")!
        return last.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1
      }))
      // Capture the native call in this test process without touching the system clipboard.
      await app.evaluate(({ clipboard }) => {
        const writes: string[] = []
        Object.assign(globalThis, { writes, originalWrite: clipboard.writeText })
        clipboard.writeText = async (value) => { writes.push(value) }
      })
      try {
        await article.getByTitle("复制代码").click()
        await article.getByText("已复制", { exact: true }).waitFor()
        await article.getByTitle("放大查看").click()
        const zoom = article.locator("dialog[open]")
        await zoom.getByTitle("复制代码").click()
        await zoom.getByText("已复制", { exact: true }).waitFor()
        await p.keyboard.press("Escape")
        await article.getByTitle("复制", { exact: true }).click()
        await p.locator(".msgActions").last().waitFor()
        await pause(100)
        assert.deepEqual(await app.evaluate(() => (globalThis as any).writes), [code, code, full])
      } finally {
        await app.evaluate(({ clipboard }) => {
          clipboard.writeText = (globalThis as any).originalWrite
          delete (globalThis as any).writes
          delete (globalThis as any).originalWrite
        })
      }
      console.log("Long message, code scroll, draft refresh and inline, zoom, message copy OK")
      const exportFile = join(test, "reading.md")
      await app.evaluate(({ dialog }, filePath) => {
        const original = dialog.showSaveDialog
        dialog.showSaveDialog = async () => {
          dialog.showSaveDialog = original
          return { canceled: false, filePath }
        }
      }, exportFile)
      await p.getByTitle("导出聊天", { exact: true }).click()
      assert.equal(await label("文件格式").inputValue(), "md")
      await snap("export")
      await button("另存为")
      await p.getByText("聊天已导出", { exact: true }).waitFor()
      const reading = readFileSync(exportFile, "utf8")
      assert.ok(reading.includes(full))
      assert.doesNotMatch(reading, /"firstMs"|"suggestions"|"hosted"|fake-ui-secret/)
      privacyBackup = (await cmd("backup")).value
      await p.locator(".roomRow.selected").click({ button: "right" })
      await p.getByRole("menuitem", { name: "彻底删除" }).click()
      await p.getByLabel("保留聊天记录", { exact: false }).check()
      assert.ok(await p.getByLabel("保留聊天记录", { exact: false }).isChecked())
      await button("删除并保留所选项")
      await p.locator(".roomRow.selected").filter({ hasText: "庭院测试群" }).waitFor()
      await p.getByTitle("已解散的群聊与保留记录").click()
      await button("查看记录")
      await p.locator("dialog p").filter({ hasText: "保留测试原文" }).waitFor()
      await p.keyboard.press("Escape")
      await p.locator("dialog .line").getByTitle("彻底删除").click()
      await p.locator("dialog dialog").getByText("彻底删除", { exact: true }).click()
      await pause(250)
      assert.equal((await cmd("state")).value.retained.length, 0)
      await p.keyboard.press("Escape")
      console.log("Read-only retained history and permanent purge OK")
      await p.evaluate((fn) => {
        globalThis.confirm = fn
      }, confirmBefore)
      console.log("Multiple groups, join, remove, dissolve and restore OK")
    }
    await button("记忆")
    await wait("我喜欢红茶")
    await button("角色近况")
    await p.getByLabel("筛选角色").selectOption({ index: 1 })
    await p.locator(".mem").filter({ hasText: "近期兴趣" }).first().waitFor()
    await snap("states")
    await button("记忆库")
    await snap("memory")
    await button("用量")
    await pause(200)
    await p.getByText("聊天缓存命中率", { exact: false }).first().waitFor()
    const report = p.locator(".cacheReport")
    await report.locator(".cachePick").filter({ hasText: "mock-ui-0" }).first().waitFor()
    await snap("usage")
    await report.locator(".cachePick").filter({ hasText: "mock-ui-0" }).first().click()
    await report.locator(".cacheMetrics strong").filter({ hasText: "60.0%" }).first().waitFor()
    assert.ok(await p.getByLabel("只看聊天").isChecked())
    await p.getByLabel("统计时间").selectOption("7")
    await report.locator("summary").filter({ hasText: "命中率怎么算" }).click()
    await report.getByText("输入命中率 =", { exact: false }).waitFor()
    await snap("cacheModel")
    await button("重置筛选")
    assert.equal(await p.getByLabel("筛选模型和连接").inputValue(), "")
    await report.locator(".cachePick").filter({ hasText: "mock-ui-1" }).first().click()
    await report.getByText("暂时无法判断命中率", { exact: false }).waitFor()
    console.log("Model cache drill-down, unreported usage, period filter and reset OK")
    await button("检测")
    await wait("API 质量检测中心")
    await button("开始检测")
    await p.locator(".qcReport .qcNote").waitFor({ timeout: 5000 })
    assert.equal(await p.locator(".qcGrid").count(), 3)
    await snap("quality")
    console.log("Quality center: 2 synthetic probes and saved report OK")
    await button("设置")
    await p.getByText("日常聊天", { exact: true }).first().click()
    const autoSearch = p.getByLabel("允许角色自主联网")
    assert.equal(await autoSearch.isChecked(), false)
    await autoSearch.check()
    const firstActor = p.getByRole("button", { name: /^允许.+联网$/ }).first()
    assert.equal(await firstActor.getAttribute("aria-pressed"), "true")
    await firstActor.click()
    assert.equal(await firstActor.getAttribute("aria-pressed"), "false")
    await autoSearch.uncheck()
    await p.getByLabel("允许闲聊短评", { exact: false }).first().uncheck()
    await button("深色")
    await button("保存设置")
    await pause(200)
    assert.equal((await cmd("state")).value.settings.casual, false)
    assert.equal((await cmd("state")).value.settings.autoSearch, false)
    assert.equal((await cmd("state")).value.settings.offlineActors.length, 1)
    await snap("settings")
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
    })
    await button("一键清理已删内容")
    await pause(150)
    assert.ok(readFileSync(privacyBackup).includes(Buffer.from("保留测试原文")))
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    })
    await button("一键清理已删内容")
    await p.locator(".toast").filter({ hasText: "清理完成" }).waitFor()
    assert.equal(readFileSync(privacyBackup).includes(Buffer.from("保留测试原文")), false)
    assert.equal((await cmd("check")).value, "ok")
    console.log("Delete, cancel, selective backup cleanup, safe SVG, code, map and native search settings OK")
    await button("聊天")
    await p.locator(".toast").waitFor({ state: "hidden" })
    await snap("dark")
    const backup = (await cmd("backup")).value
    assert.ok(existsSync(backup))
    assert.equal(readFileSync(backup).includes(Buffer.from("fake-ui-secret")), false)
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
    }, backup)
    await cmd("edit", {
      key: (await cmd("history", { key: state.rooms[0].id, count: 20 })).value.messages[0].id,
    })
    const next = app.waitForEvent("window", { timeout: 8000 })
    await cmd("restore").catch(() => {})
    p = await next
    p.setDefaultTimeout(5500)
    await wait(servers[1].state.answer)
    const restored = (await cmd("history", { key: state.rooms[0].id, count: 20 })).value.messages
    assert.equal(restored.length, 5)
    {
      const key = restored.at(-1).attachments[0].path
      assert.match((await cmd("mediaAsset", { key, kind: "image" })).value, /^data:image\/png/)
    }
    console.log("Verified SQLite backup, no clear secret, restore OK")
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, test)
    const migrated = app.waitForEvent("window", { timeout: 8000 })
    await cmd("migrate").catch(() => {})
    p = await migrated
    p.setDefaultTimeout(5500)
    await wait(servers[1].state.answer)
    const moved = (await cmd("state")).value
    assert.notEqual(moved.path, state.path)
    assert.ok(existsSync(join(state.path, "courtyard.sqlite")))
    assert.equal((await cmd("check")).value, "ok")
    console.log("Custom data directory migration, original preserved OK")
    await app.close()
    app = await launch()
    p = await app.firstWindow()
    await enter()
    await wait(servers[1].state.answer)
    await button("连接")
    await button("调用测试")
    await wait("模型调用成功")
    await pause(250)
    assert.equal(servers[0].logs.at(-1)?.headers.authorization, "Bearer fake-ui-secret-0")
    console.log("Clean restart and encrypted key roundtrip OK")
    await button("聊天")
    servers[0].state.delay = 1200
    servers[0].state.answer = "中断之前"
    await p.locator(".composer textarea").fill("只让@西窗 单独回答")
    await p.locator(".composer textarea").press("Enter")
    await wait("中断")
    const died = new Promise<void>((ok) => app.process().once("exit", () => ok()))
    const pid = await app.evaluate(() => process.pid)
    console.log("Isolated crash PID", pid, app.process().pid)
    process.kill(pid, "SIGKILL")
    await Promise.race([died, pause(2100)])
    await pause(1300)
    app = await launch()
    p = await app.firstWindow()
    await enter()
    await wait("已中断")
    const recovered = await cmd("history", { key: state.rooms[0].id, count: 20 })
    assert.equal(recovered.value.messages.at(-1).state, "partial")
    assert.equal(recovered.value.last.state, "异常退出")
    console.log("Forced interruption and recovery OK")
    await button("启动器")
    const window = app.windows().find((x) => x.url().endsWith("#launcher"))!
    await window.getByTitle("停止服务").click()
    await window.getByText("本地服务未启动", { exact: false }).waitFor({ timeout: 4500 })
    console.log("Service stop OK")
    const nextStart = app.waitForEvent("window", { timeout: 5000 })
    await window.getByText("启动服务并进入聊天").click()
    p = await nextStart
    await wait(servers[1].state.answer)
    await button("启动器")
    const restarted = app.waitForEvent("window", { timeout: 5000 })
    await window.getByTitle("重启服务").click()
    p = await restarted
    await wait("已中断")
    console.log("Service start, restart OK")
    await button("连接")
    await button("添加连接")
    await label("连接名称").fill("Vertex 测试")
    await label("协议").selectOption("vertex")
    const json = JSON.stringify({
      type: "service_account",
      project_id: "demo-vertex",
      client_email: "test@demo-vertex.iam.gserviceaccount.com",
      private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
        format: "pem",
        type: "pkcs8",
      }),
    })
    await p
      .locator("dialog input[type=file]")
      .setInputFiles({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(json) })
    await wait("已选择，保存后加密")
    assert.equal(await label("项目 ID").inputValue(), "demo-vertex")
    assert.equal(await label("默认模型").inputValue(), "gemini-helium")
    await snap("vertex")
    await button("保存")
    await p.locator("dialog").waitFor({ state: "detached" })
    const vertex = (await cmd("state")).value
    assert.ok(
      vertex.providers.find((x: any) => x.protocol === "vertex" && x.secured && x.project === "demo-vertex"),
    )
    assert.ok(!JSON.stringify(vertex).includes("PRIVATE KEY"))
    assert.equal(
      await p.locator(".connection").filter({ hasText: "Vertex 测试" }).getByText("测试并获取模型").count(),
      0,
    )
    console.log("Vertex JSON import, encrypted save and project auto-fill OK")
    await button("添加连接")
    await label("连接名称").fill("Astra 本地表单测试")
    await label("协议").selectOption("responses")
    await label("API Base").fill("https://api.openai.com/v1")
    await label("默认模型").fill("gpt-6.2-sol")
    await button("保存")
    await p.locator("dialog").waitFor({ state: "detached" })
    const editCache = async () => {
      await p
        .locator(".connection")
        .filter({ hasText: "Astra 本地表单测试" })
        .locator(".inset")
        .getByTitle("编辑")
        .click()
      await p.locator("dialog summary").filter({ hasText: "模型能力与推理参数" }).click()
    }
    await editCache()
    const cache = p.getByLabel("聊天缓存", { exact: true })
    assert.ok(await cache.isEnabled())
    await label("模型 ID").fill("gpt-6.3-astra")
    assert.ok((await cache.isVisible()) && (await cache.isEnabled()))
    assert.equal(await cache.inputValue(), "auto")
    await label("模型 ID").fill("gpt-4.1")
    assert.ok((await cache.isVisible()) && (await cache.isDisabled()))
    await label("模型 ID").fill("gpt-6.3-astra")
    await cache.selectOption("standard")
    await snap("astra-cache")
    await button("保存")
    await p.locator("dialog").waitFor({ state: "detached" })
    await editCache()
    assert.equal(await cache.inputValue(), "standard")
    await p.keyboard.press("Escape")
    console.log("Astra cache selector and saved choice OK")
  } catch (e) {
    console.error(
      await p
        .locator("body")
        .innerText({ timeout: 1500 })
        .catch(() => "-"),
    )
    await snap("failure").catch(() => {})
    throw e
  } finally {
    await app.close().catch(() => {})
    servers.forEach((s) => s.close())
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
