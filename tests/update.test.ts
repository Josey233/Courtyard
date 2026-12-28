import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { createHash } from "node:crypto"
import { spawn, spawnSync } from "node:child_process"
import { setTimeout as pause } from "node:timers/promises"
import { release, download, installer, Updater } from "../src/core/update"

const name = "Courtyard-1.10.0-win-x64.zip"
const data = {
  tag_name: "v1.10.0",
  assets: [
    {
      name,
      size: 3,
      digest: "sha256:" + createHash("sha256").update("abc").digest("hex"),
      browser_download_url: "https://github.com/Josey233/Courtyard/releases/download/v1.10.0/" + name,
    },
  ],
}
function temporary() {
  mkdirSync(".work/tests", { recursive: true })
  return mkdtempSync(resolve(".work/tests/更新 test-"))
}
test("更新 · 正式版排序、来源与校验", async () => {
  const asset = release(data, "1.9.9")!
  assert.equal(asset.version, "1.10.0")
  assert.equal(release(data, "1.10.0"), null)
  assert.equal(release(data, "2.0.0"), null)
  for (const bad of [
    { draft: true },
    { prerelease: true },
    { assets: [] },
    { assets: [{ ...data.assets[0], browser_download_url: "https://example.org" }] },
  ])
    assert.throws(() => release({ ...data, ...bad }, "1.0.0"))
  const dir = temporary()
  for (const bad of ["ab", "xxxx", "abd"])
    await assert.rejects(download(new Response(bad), join(dir, bad), asset, () => {}))
  await download(new Response("abc"), join(dir, "ok"), asset, () => {})
  const u = new Updater()
  await assert.rejects(
    u.run(fetch, "1.0.0", dir, "1.10.0", async () => {}),
    /重新检查/,
  )
  const check = u.run(
    (_, init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", reject)),
    "1.0.0",
    dir,
    undefined,
    async () => {},
  )
  u.cancel()
  await assert.rejects(check, /已取消/)
})
test("Windows 更新助手 · 原地替换、回退与数据隔离", { skip: process.platform !== "win32" }, async () => {
  for (const mode of ["ok", "blocked", "unsafe"]) {
    const root = temporary(),
      work = join(root, "stage")
    mkdirSync(work)
    const old = join(root, "庭院.exe")
    writeFileSync(old, "before")
    mkdirSync(join(root, "数据"))
    writeFileSync(join(root, "数据", "local.json"), "private")
    const folder = join(work, "source", "庭院"),
      app = join(folder, "resources", "app")
    mkdirSync(app, { recursive: true })
    writeFileSync(join(folder, "庭院.exe"), "after")
    for (const f of ["icudtl.dat", "vulkan-1.dll", "LICENSE-Courtyard.txt"]) writeFileSync(join(folder, f), "fixture")
    for (const f of ["main.cjs", "ui.css", "ui.js", "preload.cjs", "index.html"])
      writeFileSync(join(app, f), "new")
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({ name: "courtyard-desktop", version: "1.10.0", main: "main.cjs" }),
    )
    if (mode === "blocked") mkdirSync(join(root, "resources", "app", "ui.js"), { recursive: true })
    if (mode === "unsafe") writeFileSync(join(folder, "local.json"), "invalid")
    const packed = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName System.IO.Compression.FileSystem;[IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $pwd 'source'),(Join-Path $pwd 'package.zip'))",
      ],
      { cwd: work, windowsHide: true },
    )
    assert.equal(packed.status, 0)
    const parent = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { windowsHide: true })
    const script = installer.replaceAll(
      "Start-Process -FilePath $exe -WorkingDirectory $root",
      "[IO.File]::WriteAllText((Join-Path $work 'restart'),'ok')",
    )
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      cwd: work,
      windowsHide: true,
      env: {
        ...process.env,
        COURTYARD_PARENT: String(parent.pid),
        COURTYARD_VERSION: "1.10.0",
        COURTYARD_STAGE: work,
        COURTYARD_HASH: createHash("sha256")
          .update(readFileSync(join(work, "package.zip")))
          .digest("hex"),
      },
    })
    let error = ""
    child.stderr.on("data", (x) => (error += x))
    const done = new Promise((resolve) => child.on("close", resolve))
    for (let i = 0; i < 100 && !existsSync(join(work, "ready")) && child.exitCode === null; i++)
      await pause(100)
    writeFileSync(join(work, "install"), "ok")
    parent.kill()
    const code = await done
    assert.equal(code, mode === "ok" ? 0 : 1, error)
    assert.equal(readFileSync(old, "utf8"), mode === "ok" ? "after" : "before")
    assert.equal(existsSync(join(work, "restart")), mode !== "unsafe", error)
    assert.equal(readFileSync(join(root, "数据", "local.json"), "utf8"), "private")
  }
})
