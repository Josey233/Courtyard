import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { open, statfs, mkdtemp, rm, writeFile, copyFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as pause } from "node:timers/promises"

export const latest = "https://api.github.com/repos/Josey233/Courtyard/releases/latest"
const repo = "https://github.com/Josey233/Courtyard/releases/download/"
const version = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/
export function release(data: any, current: string) {
  const v = String(data.tag_name || "").replace(/^v/, "")
  if (data.draft || data.prerelease || !version.test(v) || !version.test(current))
    throw Error("未找到有效的正式版本")
  const rank = (s: string) => s.split(".").reduce((n, x) => n * 100000 + Number(x), 0)
  if (rank(v) <= rank(current)) return null
  const name = "Courtyard-" + v + "-win-x64.zip"
  const url = repo + data.tag_name + "/" + name
  const asset = data.assets?.find((a: any) => a.name === name)
  if (
    !asset ||
    asset.browser_download_url !== url ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 600 * 1024 ** 2
  )
    throw Error("发布包或校验信息不完整，请稍后再试")
  return { version: v, url, size: Number(asset.size), hash: String(asset.digest).slice(7) }
}
type Asset = NonNullable<ReturnType<typeof release>>
export async function download(
  response: Response,
  file: string,
  asset: Asset,
  progress: (n: number) => void,
) {
  if (!response.ok || !response.body) throw Error("下载失败，HTTP " + response.status)
  const hash = createHash("sha256"),
    out = await open(file, "wx")
  let n = 0
  try {
    for await (const chunk of response.body) {
      n += chunk.byteLength
      if (n > asset.size) throw Error("下载大小异常")
      hash.update(chunk)
      await out.writeFile(chunk)
      progress(Math.floor((n * 100) / asset.size))
    }
  } finally {
    await out.close()
  }
  if (n !== asset.size || hash.digest("hex") !== asset.hash) throw Error("安装包校验失败，已停止更新")
}

// Fixed local helper. The archive supplies files only, never commands or destination paths.
export const installer = String.raw`
$ErrorActionPreference='Stop'
$work=$env:COURTYARD_STAGE
$root=[IO.Path]::GetDirectoryName($work)
$zip=Join-Path $work 'package.zip'
$new=Join-Path $work 'new'
$old=Join-Path $work 'old'
$exe=Join-Path $root '庭院.exe'
$parent=Get-Process -Id ([int]$env:COURTYARD_PARENT)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream=[IO.File]::OpenRead($zip)
$sha=[Security.Cryptography.SHA256]::Create()
try{
 if([BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') -ne $env:COURTYARD_HASH){throw 'digest'}
}finally{$sha.Dispose();$stream.Dispose()}
$z=[IO.Compression.ZipFile]::OpenRead($zip)
$files=@{}
$size=0
try{
 foreach($entry in $z.Entries){
  $path=$entry.FullName.Replace('\','/')
  if($path -notmatch '^庭院/([a-z0-9_./ -]+|庭院\.exe|使用说明\.md)\z'){throw 'name'}
  $f=$Matches[1]
  if($f -notmatch '^(庭院\.exe|使用说明\.md|ARTWORK\.md|icudtl\.dat|vulkan-1\.dll|LICENSE|LICENSE-Courtyard\.txt|LICENSES\.chromium\.html|version|vk_swiftshader_icd\.json|[a-z0-9_]+\.(dll|pak|bin)|locales/[a-z0-9-]+\.pak|resources/app/(art/(cards/)?[a-z0-9_]+\.(jpg|png)|[a-z0-9_-]+\.(cjs|js|css|html|svg|ico|png|txt|md)|package\.json|LICENSE))\z'){throw 'unexpected file'}
  $size+=$entry.Length
  if($files.ContainsKey($f) -or $size -gt 1500MB -or $files.Count -ge 800){throw 'archive'}
  $dest=Join-Path $root $f
  $check=$dest
  while($check -ne $root){
   if((Test-Path -LiteralPath $check) -and ((Get-Item -LiteralPath $check -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'link'}
   $check=[IO.Path]::GetDirectoryName($check)
  }
  $src=Join-Path $new $f
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($src))
  [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$src)
  $files[$f]=$src
 }
}finally{$z.Dispose()}
foreach($f in @('庭院.exe','resources/app/main.cjs','resources/app/preload.cjs','resources/app/index.html','resources/app/ui.js','resources/app/ui.css','resources/app/package.json')){
 if(!$files.ContainsKey($f)){throw 'missing file'}
}
$pkg=Get-Content -LiteralPath $files['resources/app/package.json'] -Raw -Encoding UTF8|ConvertFrom-Json
if($pkg.name -ne 'courtyard-desktop' -or $pkg.version -ne $env:COURTYARD_VERSION -or $pkg.main -ne 'main.cjs'){throw 'version'}
[IO.File]::WriteAllText((Join-Path $work 'ready'),'ok')
if(!$parent.WaitForExit(120000) -or !(Test-Path -LiteralPath (Join-Path $work 'install'))){exit 1}
$done=[Collections.Stack]::new()
try{
 foreach($f in $files.Keys){
  $dest=Join-Path $root $f
  $bak=Join-Path $old $f
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($bak))
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
  if([IO.File]::Exists($dest)){
   [IO.File]::Replace($files[$f],$dest,$bak)
  }else{[IO.File]::Move($files[$f],$dest)}
  $done.Push($f)
 }
 Start-Process -FilePath $exe -WorkingDirectory $root
}catch{
 while($done.Count){
  $f=$done.Pop()
  $bak=Join-Path $old $f
  $dest=Join-Path $root $f
  [IO.File]::Move($dest,$files[$f])
  if([IO.File]::Exists($bak)){[IO.File]::Move($bak,$dest)}
 }
 [IO.File]::WriteAllText((Join-Path $root '数据\update-failed'),'rollback')
 Start-Process -FilePath $exe -WorkingDirectory $root
 exit 1
}
[IO.File]::Delete($zip)
`
export function helper(work: string, asset: Asset, parent = process.pid) {
  return spawn(
    join(process.env.SystemRoot!, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", installer],
    {
      windowsHide: true,
      detached: true,
      stdio: "ignore",
      cwd: work,
      env: {
        ...process.env,
        COURTYARD_STAGE: work,
        COURTYARD_HASH: asset.hash,
        COURTYARD_VERSION: asset.version,
        COURTYARD_PARENT: String(parent),
      },
    },
  )
}

export class Updater {
  private candidate: Asset | null = null
  private job?: AbortController
  status = ""
  cancel() {
    this.job?.abort()
  }
  async run(
    fetcher: typeof fetch,
    current: string,
    root: string,
    install: string | undefined,
    beforeExit: () => Promise<void>,
  ) {
    if (this.job) throw Error("已有更新任务")
    const ctrl = (this.job = new AbortController())
    let work = "",
      started = false,
      child: ReturnType<typeof helper> | undefined
    try {
      if (!install) {
        this.status = "正在检查 GitHub 上的正式版…"
        this.candidate = null
        const res = await fetcher(latest, {
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(20000)]),
          credentials: "omit",
          redirect: "error",
          headers: { "Cache-Control": "no-cache" },
        })
        if (!res.ok) throw Error("检查失败，HTTP " + res.status + "，请稍后再试")
        this.candidate = release(await res.json(), current)
        return this.candidate
      }
      const asset = this.candidate
      if (!asset || asset.version !== install) throw Error("请重新检查更新")
      const disk = await statfs(root)
      if (disk.bavail * disk.bsize < asset.size + 1600 * 1024 ** 2) throw Error("请先腾出约 2 GB 空间")
      work = await mkdtemp(join(root, ".courtyard-update-"))
      this.status = "正在连接 GitHub…"
      const response = await fetcher(asset.url, {
        credentials: "omit",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(900000)]),
      })
      await download(response, join(work, "package.zip"), asset, (n) => (this.status = "下载中 " + n + "%"))
      ctrl.signal.throwIfAborted()
      this.status = "正在检查安装包和版本…"
      child = helper(work, asset)
      let failed = false
      child.on("error", () => (failed = true))
      const deadline = Date.now() + 120000
      while (!existsSync(join(work, "ready"))) {
        if (failed || child.exitCode !== null || Date.now() > deadline)
          throw Error("无法准备更新，请检查 Windows PowerShell、文件权限和安装包")
        await pause(150, undefined, { signal: ctrl.signal })
      }
      ctrl.signal.throwIfAborted()
      this.status = "正在保存并重启…"
      await beforeExit()
      if (existsSync(join(root, "数据/local.json")))
        await copyFile(join(root, "数据/local.json"), join(root, "数据", "更新前-" + Date.now() + ".json"))
      if (child.exitCode !== null) throw Error("更新助手已退出")
      await writeFile(join(work, "install"), "ok", { flag: "wx" })
      child.unref()
      started = true
    } catch (e) {
      if (child && !started && child.exitCode === null) {
        child.kill()
        await pause(250)
      }
      if (work && !started) await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
      if (ctrl.signal.aborted) throw Error("已取消更新")
      if (e instanceof TypeError || (e instanceof Error && /net::|timeout|aborted/i.test(e.message)))
        throw Error("连接 GitHub 失败，请检查网络或系统代理")
      throw e
    } finally {
      this.job = undefined
      this.status = ""
    }
  }
}
