import {
  app,
  clipboard,
  net,
  BrowserWindow,
  Tray,
  Menu,
  dialog,
  shell,
  safeStorage,
  ipcMain,
  nativeImage,
  session,
} from "electron"
import {
  mkdirSync,
  existsSync,
  appendFileSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  renameSync,
  statSync,
  constants,
} from "node:fs"
import { join, dirname } from "node:path"
import { windowsVoice } from "./core/mediaTransport"
import { Store, verify, stamp } from "./core/db"
import { searchURL } from "./search"
import { readTranscript, insertTranscript, type ImportRow } from "./core/import"
import { Service } from "./core/service"
import { defaults, charDefaults, type Settings } from "./types"
import { Updater } from "./core/update"
import { transcript } from "./core/transcript"
const updater = new Updater()
const root = app.isPackaged ? dirname(process.execPath) : join(process.cwd(), ".work", "dev")
const home = join(root, "数据"),
  config = join(home, "local.json"),
  logs = join(home, "日志")
mkdirSync(logs, { recursive: true })
const cache = join(home, "缓存")
mkdirSync(cache, { recursive: true })
app.setPath("userData", cache)
app.setPath("sessionData", cache)
app.setPath("crashDumps", join(cache, "Crashpad"))
app.commandLine.appendSwitch("disable-background-networking")
app.setAppUserModelId("Courtyard.Desktop")
app.setName("庭院")
const icon = join(__dirname, "logo.png")
let dir = join(home, "资料"),
  prefs: Partial<Settings> = {},
  error = "",
  tray: Tray,
  launcher: BrowserWindow,
  chat: BrowserWindow | undefined,
  svc: Service | undefined,
  quitting = false,
  busy = false
try {
  if (existsSync(config)) {
    const c = JSON.parse(readFileSync(config, "utf8"))
    dir = c.dir || dir
    prefs = c.prefs || {}
  }
} catch {
  error = "本地配置读取失败，请检查数据目录"
}
const log = (event: string) =>
  appendFileSync(join(logs, "庭院.log"), new Date().toISOString() + " " + event + "\n")
function persist(s: Partial<Settings>) {
  const { auto, tray, minTray, theme, backup, scene, wallpaper } = { ...defaults, ...prefs, ...s }
  prefs = { auto, tray, minTray, theme, backup, scene, wallpaper }
  writeFileSync(
    config + ".new",
    JSON.stringify({ dir: dir === join(home, "资料") ? "" : dir, prefs }, null, 2),
  )
  renameSync(config + ".new", config)
}
function show(w?: BrowserWindow) {
  if (w && !w.isDestroyed()) {
    if (w.isMinimized()) w.restore()
    w.show()
    w.focus()
  }
}
function changed(key = "") {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("changed", key)
}
import { roomView, markRead, warning, checkpoint } from "./core/comfort"
function snapshot() {
  const db = svc?.db
  return {
    views: db ? Object.fromEntries(db.all("rooms").map((r) => [r.id, roomView(db, r)])) : {},
    warning:
      db && db.settings.surge
        ? warning(db.reportedUsages(Date.now() - 300000), db.settings.surge)
        : undefined,
    media: svc?.scheduler.media.view,
    ready: !!svc && !svc.closing,
    version: app.getVersion(),
    path: dir,
    error,
    settings: db?.settings || { ...defaults, ...prefs },
    providers: db?.all("providers") || [],
    profiles: db?.all("profiles") || [],
    characters: db?.all("characters") || [],
    retained: db?.all("retained").sort((a, b) => b.updated - a.updated) || [],
    dissolved: db?.all("dissolved").sort((a, b) => b.updated - a.updated) || [],
    rooms: db?.all("rooms").sort((a, b) => b.updated - a.updated) || [],
    running: svc ? Object.fromEntries(Array.from(svc.scheduler.live, ([k, v]) => [k, v.who])) : {},
    clocks: svc ? Object.fromEntries(Array.from(svc.scheduler.live, ([k, v]) => [k, v.clock])) : {},
  }
}
function windowFor(kind: "launcher" | "chat") {
  const main = kind === "chat"
  const w = new BrowserWindow({
    show: false,
    title: main ? "庭院" : "庭院 · 启动器",
    width: main ? 1320 : 914,
    height: main ? 866 : 612,
    minWidth: main ? 860 : 804,
    minHeight: main ? 570 : 550,
    frame: false,
    resizable: main,
    maximizable: main,
    backgroundColor: "#fff9f8",
    icon,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  })
  w.webContents.on("will-navigate", (e) => e.preventDefault())
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  w.webContents.on("render-process-gone", () => {
    log("页面异常，重新加载")
    if (!quitting && !w.isDestroyed()) w.reload()
  })
  w.on("minimize", () => {
    if (prefs.minTray) w.hide()
  })
  w.on("close", (e) => {
    if (quitting) return
    e.preventDefault()
    if (prefs.tray) {
      w.hide()
      return
    }
    if (main) {
      w.hide()
      show(launcher)
    } else if (chat?.isVisible()) w.hide()
    else app.quit()
  })
  w.once("ready-to-show", () => {
    show(w)
    if (main) launcher.hide()
    else if (prefs.auto) void start().catch(() => changed())
  })
  void w.loadFile(join(__dirname, "index.html"), { hash: kind })
  return w
}
function enter() {
  if (!svc || svc.closing) throw Error("请先启动服务")
  if (chat && !chat.isDestroyed()) {
    show(chat)
    launcher.hide()
  } else chat = windowFor("chat")
}
function daily(db: Store) {
  if (!db.settings.backup) return
  const day = new Date().toLocaleDateString("sv-SE")
  if (day !== db.meta("lastBackup") && (db.all("rooms").length || db.all("providers").length)) {
    db.backup("自动")
    db.set("lastBackup", day)
  }
}
async function start(open = true) {
  if (svc) {
    if (open) enter()
    return
  }
  let db: Store | undefined
  try {
    mkdirSync(dir, { recursive: true })
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error("当前 Windows 用户无法启用安全存储")
    db = new Store(dir)
    if (db.meta("appVersion") && db.meta("appVersion") !== app.getVersion()) db.backup("升级前")
    db.set("appVersion", app.getVersion())
    db.configure(prefs)
    persist(db.settings)
    daily(db)
    svc = new Service(
      db,
      {
        seal: async (s) => (await safeStorage.encryptStringAsync(s)).toString("base64"),
        open: async (v) => (await safeStorage.decryptStringAsync(Buffer.from(v, "base64"))).result,
        confirm: async (detail) =>
          (
            await dialog.showMessageBox({
              type: "question",
              message: "确认调用高费用模型？",
              detail,
              buttons: ["取消", "允许本次"],
              defaultId: 0,
              cancelId: 0,
            })
          ).response === 1,
      },
      changed,
    )
    error = ""
    svc.scheduler.media.emit = (event) => {
      if (chat && !chat.isDestroyed()) chat.webContents.send("audio", event)
    }
    log("服务已启动")
    changed()
    if (open) enter()
  } catch (e) {
    if (!svc) db?.close()
    error = (e as Error).message + "。请检查目录权限、可用空间和数据库完整性后重试。"
    log("启动失败 " + error)
    show(launcher)
    changed()
    throw Error(error)
  }
}
async function stop() {
  const old = svc
  imported = []
  if (old) {
    await old.close()
    svc = undefined
    log("服务已停止")
  }
  if (chat) {
    chat.destroy()
    chat = undefined
  }
  if (!quitting) {
    show(launcher)
    changed()
  }
}
async function lifecycle(fn: () => Promise<unknown>) {
  if (busy) throw Error("正在切换服务，请稍候")
  busy = true
  try {
    return await fn()
  } finally {
    busy = false
  }
}
async function choose(title: string, ext: string) {
  const result = await dialog.showOpenDialog({
    title,
    filters: [{ name: title, extensions: [ext] }],
    properties: ["openFile"],
  })
  return result.filePaths[0]
}
async function switchData(restore: boolean) {
  const s = svc!,
    prev = dir,
    prevPrefs = { ...prefs }
  let target = ""
  if (restore) {
    target = await choose("选择庭院备份", "sqlite")
    if (!target) return
    verify(target)
    if (
      (
        await dialog.showMessageBox({
          message: "恢复备份将替换当前资料，操作前会自动备份。",
          buttons: ["取消", "恢复"],
          defaultId: 0,
          cancelId: 0,
        })
      ).response !== 1
    )
      return
  } else {
    const result = await dialog.showOpenDialog({
      title: "选择资料根目录，将在里面新建独立子目录",
      properties: ["openDirectory", "createDirectory"],
    })
    if (result.canceled) return
    target = join(result.filePaths[0], "庭院资料-" + stamp())
    mkdirSync(target)
  }
  s.cancel()
  await Promise.allSettled([...s.pending])
  const backup = s.db.backup(restore ? "恢复前" : "迁移前")
  const dest = join(restore ? dir : target, "courtyard.sqlite"),
    tmp = dest + ".new-" + stamp()
  copyFileSync(restore ? target : backup, tmp, constants.COPYFILE_EXCL)
  verify(tmp)
  if (existsSync(config)) copyFileSync(config, join(home, "local-" + stamp() + ".bak"))
  await stop()
  try {
    renameSync(tmp, dest)
    dir = dirname(dest)
    const check = new Store(dir)
    prefs = check.settings
    check.close()
    persist(prefs)
    await start()
  } catch (e) {
    dir = prev
    prefs = prevPrefs
    if (restore) copyFileSync(backup, join(prev, "courtyard.sqlite"))
    persist(prefs)
    await start(false)
    throw e
  }
}
let imported: ImportRow[] = []
async function command(w: BrowserWindow, op: string, a: any) {
  switch (op) {
    case "updateStatus":
      return updater.status
    case "cancelUpdate":
      return updater.cancel()
    case "checkUpdate":
      return updater.run(
        net.fetch.bind(net) as typeof fetch,
        app.getVersion(),
        root,
        undefined,
        async () => {},
      )
    case "installUpdate":
      if (
        !app.isPackaged ||
        process.platform !== "win32" ||
        process.arch !== "x64" ||
        typeof a !== "string" ||
        !a
      )
        throw Error("请使用 Windows x64 便携版")
      return lifecycle(async () => {
        await updater.run(net.fetch.bind(net) as typeof fetch, app.getVersion(), root, a, async () => {
          if (quitting || svc?.scheduler.live.size) throw Error("请等当前回复结束再更新")
          if (svc) svc.db.backup("更新前")
          await stop()
        })
        app.quit()
      })
    case "state":
      return snapshot()
    case "copyText":
      if (w !== chat || typeof a !== "string") throw Error("复制请求无效")
      try {
        await clipboard.writeText(a)
      } catch {
        throw Error("无法写入剪贴板，请稍后重试")
      }
      return
    case "start":
      return lifecycle(() => start())
    case "restart":
      return lifecycle(async () => {
        await stop()
        await start()
      })
    case "stop":
      return lifecycle(stop)
    case "enter":
      return enter()
    case "launcher":
      return show(launcher)
    case "quit":
      app.quit()
      return
    case "close":
      w.close()
      return
    case "min":
      w.minimize()
      return
    case "max":
      if (w.isMaximized()) w.unmaximize()
      else w.maximize()
      return
    case "folder": {
      const path = a === "log" ? logs : a === "backup" ? join(dir, "备份") : dir
      mkdirSync(path, { recursive: true })
      const result = await shell.openPath(path)
      if (result) throw Error(result)
      return
    }
    case "prefs":
      persist(a)
      svc?.db.configure(prefs)
      changed()
      return
  }
  const s = svc
  if (!s || s.closing || busy) throw Error("服务未就绪")
  const db = s.db,
    media = s.scheduler.media
  switch (op) {
    case "getDraft":
      return db.settings.drafts ? db.meta("draft:" + a.key + ":" + (a.story || "")) || "" : ""
    case "draft": {
      const r = db.get("rooms", a.key)
      if (r && typeof a.text === "string" && db.settings.drafts)
        db.set("draft:" + r.id + ":" + (a.story || ""), a.text)
      return
    }
    case "readPosition":
      if (db.get("rooms", a.key) && markRead(db, a.key, a.last, a.anchor)) changed(a.key)
      return
    case "slots": {
      if (a.op !== "list" && s.scheduler.live.has(a.key)) throw Error("请先等本轮结束")
      const result = checkpoint(db, a.key, a.op, a.value)
      if (a.op !== "list") changed()
      return result
    }
    case "keyHint": {
      if (!db.get("providers", a)) return ""
      const key = (await s.api.secret(a)).key
      return key && key.length >= 12 ? "••••" + key.slice(-6) : ""
    }
    case "charges": {
      const m = db.message(a)
      if (!m?.round) return []
      return db.reportedUsages(0, m.round)
    }
    case "capabilities":
      return media.saveActor(a.key, a.value)
    case "mediaRoom":
      return media.saveRoom(a.key, a.value)
    case "mediaLimits":
      return media.configure(a)
    case "mediaAsset":
      return media.asset(a.key, a.kind)
    case "mediaFile":
      return media.storeAsset(a.data, a.kind, true)
    case "mediaProbe":
      return s.track(media.test(a.key, a.kind, a.value))
    case "mediaStop":
      if (a?.kind === "voice" && !a.message && !a.actor && !a.room && !a.id)
        for (const l of s.scheduler.live.values()) if (l.current) media.block(l.current.id)
      return media.stop(a || {})
    case "mediaReplay":
      return media.replay(a)
    case "mediaDismiss":
      media.errors = []
      changed()
      return
    case "mediaClear":
      if (media.jobs.size) throw Error("请先停止媒体任务")
      return media.prune(0)
    case "mediaVoices":
      return s.track(windowsVoice(AbortSignal.timeout(12000)).then((b) => JSON.parse(b.toString())))

    case "save": {
      const key = await s.track(s.save(a.kind, a.value))
      changed()
      return key
    }
    case "eraseChat":
      s.eraseChat(a.key, a.history, a.memories)
      changed()
      return
    case "dissolve":
    case "restoreGroup":
      s.groupLifecycle(a, op === "restoreGroup")
      changed()
      return
    case "remove":
      s.remove(a.kind, a.key)
      changed()
      return
    case "settings":
      s.saveSettings(a)
      persist(a)
      changed()
      return
    case "mural": {
      const r = db.get("rooms", a.room)
      if (!r || typeof a.value !== "string") throw Error("请先选择聊天室")
      db.put("rooms", { ...r, mural: a.value })
      changed(a.room)
      return
    }
    case "history":
      return s.history(a.key, a.count, a.anchor)
    case "story":
      return s.story(a.key, a.op, a.actor, a.state)
    case "send":
      s.track(s.scheduler.run(a.key, a.action)).catch(() => changed())
      return
    case "cancel":
      if (a) {
        s.scheduler.stop(a)
        media.stop({ room: a })
      } else s.cancel()
      changed()
      return
    case "test":
      try {
        return await s.track(s.test(a.provider, a.model, a.manual))
      } finally {
        changed()
      }
    case "cancelTest":
      s.tests.get(a)?.abort()
      return
    case "edit":
      s.edit(a.key, a.text)
      changed()
      return
    case "branch": {
      const dest = s.branch(a)
      changed()
      return dest
    }
    case "search":
      return db.search(a.key, a.query)
    case "debug":
      if (!db.settings.debug) return []
      if (a?.clear) {
        s.scheduler.debug.delete(a.clear)
        return []
      }
      return await s.scheduler.api.diagnosticEvents(a)
    case "versions":
      return db
        .all("versions")
        .filter((x) => x.cid === a)
        .reverse()
    case "usage":
      return db.reportedUsages()
    case "quality":
      return s.quality.state()
    case "runQuality":
      return s.track(s.quality.run(a.profile, a.extended === true))
    case "stopQuality":
      s.quality.stop()
      return
    case "memories":
      return db.all("memories").sort((x, y) => Number(y.pinned) - Number(x.pinned) || y.updated - x.updated)
    case "source":
      return db.message(a)
    case "extract":
      await s.track(s.extract(a))
      changed()
      return
    case "index":
      db.rebuild()
      return
    case "openSource": {
      const ref = db.message(a.id)?.search
      if (ref?.suggestions && typeof a.suggestion === "string") {
        const target = searchURL(a.suggestion)
        if (
          target &&
          ["www.google.com", "vertexaisearch.cloud.google.com"].includes(new URL(target).hostname) &&
          ref.suggestions.replaceAll("&amp;", "&").includes(a.suggestion)
        )
          return shell.openExternal(target)
        throw Error("无效的搜索建议")
      }
      const link = ref?.links[a.index]
      const query = ref?.queries?.[a.google]
      const raw =
        typeof query === "string" ? "https://www.google.com/search?q=" + encodeURIComponent(query) : link?.url
      const url = searchURL(raw)
      if (!url) throw Error("该来源不可用")
      if (typeof query === "string") return shell.openExternal(url)
      const answer = await dialog.showMessageBox(w, {
        message: "在默认浏览器打开 " + new URL(url).hostname + "？",
        detail: url,
        buttons: ["取消", "打开"],
        defaultId: 0,
        cancelId: 0,
      })
      if (answer.response === 1) await shell.openExternal(url)
      return
    }
    case "cleanDeleted":
      return lifecycle(async () => {
        s.checkCleanup()
        const result = await dialog.showMessageBox(w, {
          type: "warning",
          title: "清理已删除内容",
          message: "同时清理当前资料目录中庭院生成的旧备份？",
          detail:
            "这会永久清理本版起删除的聊天、单条消息及相关残留，压缩数据库并清空共享朗读缓存。已保留的记录和记忆、现有聊天、独立分支、游戏存档、角色设置和费用都保留。\n\n其他目录、手动导出和改名的备份不在范围内。操作无法撤销。",
          buttons: ["取消", "确认清理"],
          defaultId: 0,
          cancelId: 0,
        })
        if (result.response !== 1 || quitting) return
        const done = s.cleanDeleted()
        changed()
        return done
      })
    case "backup":
      return db.backup()
    case "check":
      return db.db.prepare("PRAGMA integrity_check").get()?.integrity_check
    case "migrate":
    case "restore":
      return lifecycle(() => switchData(op === "restore"))
    case "export": {
      const room = a.kind === "room" ? db.get("rooms", a.key) : undefined
      if (a.kind === "room" && !room) throw Error("找不到这条聊天")
      const format = room && (a.format === "txt" || a.format === "md") ? a.format : "json"
      const body = room
        ? transcript(room, db.history(room.id), { ...a, format })
        : JSON.stringify(s.exportData(a.kind, a.key), null, 2)
      const f = await dialog.showSaveDialog(w, {
        defaultPath: "庭院-" + stamp() + "." + format,
        filters: [{ name: format === "md" ? "Markdown" : format.toUpperCase(), extensions: [format] }],
      })
      if (f.filePath) {
        if (!f.filePath.toLowerCase().endsWith("." + format)) throw Error("请保存为 ." + format + " 文件")
        writeFileSync(f.filePath, body, "utf8")
        return true
      }
      return false
    }
    case "readHistory": {
      const result = await dialog.showOpenDialog({
        title: "导入外部聊天记录",
        filters: [{ name: "聊天记录", extensions: ["json", "jsonl"] }],
        properties: ["openFile"],
      })
      const f = result.filePaths[0]
      if (!f) return
      if (statSync(f).size > 32e6) throw Error("请将文件分为小于 32 MB 的部分")
      imported = readTranscript(readFileSync(f, "utf8"))
      return { count: imported.length, authors: [...new Set(imported.map((x) => x.who))] }
    }
    case "importHistory": {
      if (!imported.length) throw Error("请重新选择文件")
      const key = insertTranscript(db, imported, a.name, a.map, a.priv)
      imported = []
      changed()
      return key
    }
    case "import": {
      const f = await choose("选择庭院角色卡", "json")
      if (!f) return
      if (statSync(f).size > 6e6) throw Error("文件过大")
      const data = JSON.parse(readFileSync(f, "utf8"))
      if (typeof data.name !== "string" || typeof data.persona !== "string") throw Error("请选择庭院角色卡")
      const result: any = { ...charDefaults }
      for (const [k, v] of Object.entries(charDefaults))
        if (typeof data[k] === typeof v && k !== "override" && k !== "profile") result[k] = data[k]
      if (!/^data:image\/(png|webp|jpeg);base64,/.test(result.avatar)) result.avatar = ""
      return result
    }
    default:
      throw Error("未知操作")
  }
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on("second-instance", () => show(chat || launcher))
  app.on("before-quit", (e) => {
    if (quitting) return
    e.preventDefault()
    quitting = true
    void stop().finally(() => {
      tray?.destroy()
      app.quit()
    })
  })
  app.whenReady().then(() => {
    const failed = join(home, "update-failed")
    if (existsSync(failed)) {
      error = "上次更新未能替换程序文件，已恢复旧版。请检查文件是否被占用。"
      try {
        renameSync(failed, join(logs, "update-" + Date.now() + ".log"))
      } catch {}
    }
    Menu.setApplicationMenu(null)
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    ipcMain.handle("command", async (event, op, a) => {
      const w = BrowserWindow.fromWebContents(event.sender)
      if (!w || event.senderFrame !== event.sender.mainFrame || ![chat, launcher].includes(w))
        return { error: "请求来源无效" }
      try {
        return { value: await command(w, op, a) }
      } catch (e) {
        return { error: (e as Error).message }
      }
    })
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 32, height: 32 }))
    tray.setToolTip("庭院 · Courtyard")
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "打开庭院", click: () => show(chat || launcher) },
        { label: "启动器", click: () => show(launcher) },
        { label: "完全退出", click: () => app.quit() },
      ]),
    )
    tray.on("double-click", () => show(chat || launcher))
    launcher = windowFor("launcher")
    setInterval(() => {
      if (svc && !svc.closing) {
        try {
          daily(svc.db)
        } catch {
          log("自动备份失败，请检查空间")
        }
      }
    }, 3600000).unref()
  })
}
