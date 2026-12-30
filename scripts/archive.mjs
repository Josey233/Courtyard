import { mkdirSync, mkdtempSync, copyFileSync, readFileSync, writeFileSync, cpSync } from "node:fs"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
const stage = mkdtempSync(".work/package-")
const { version } = JSON.parse(readFileSync("package.json", "utf8"))
if (!/^\d+\.\d+\.\d+$/.test(version) || JSON.parse(readFileSync("dist/package.json", "utf8")).version !== version)
  throw Error("Rebuild before archiving this version")
const name = "Courtyard-" + version + "-win-x64.zip"
const folder = stage + "/庭院"
mkdirSync(folder)
if (
  createHash("sha256").update(readFileSync(".work/runtime.zip")).digest("hex") !==
  "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3"
)
  throw Error("Verify the Electron runtime before packaging")
const files = execFileSync("tar.exe", ["-tf", ".work/runtime.zip"], { encoding: "utf8" })
  .split(/\r?\n/)
  .filter((x) => x && !x.endsWith("/") && x !== "resources/default_app.asar" && x !== "electron.exe")
for (const file of files.concat("庭院.exe")) {
  if (file.includes("..") || file.startsWith("/") || file.includes(":")) throw Error("Unsafe path")
  cpSync(
    (process.env.COURTYARD_PREVIEW === "yes" ? ".work/visual-preview/" : "运行/") + file,
    folder + "/" + file,
  )
}
const app = folder + "/resources/app"
mkdirSync(app + "/art/cards", { recursive: true })
const cards = [
  "Claude",
  "Deepseek",
  "GLM",
  "Gemini",
  "Gpt",
  "Grok",
  "HunYuan",
  "Kimi",
  "MiniMax",
  "Nolvelai",
  "Qwen",
  "SEED",
  "Zcode",
]
const bundle = [
  "ARTWORK.md",
  "LICENSE",
  "THIRD-PARTY.txt",
  "garden.svg",
  "index.html",
  "logo.ico",
  "logo.png",
  "main.cjs",
  "package.json",
  "preload.cjs",
  "ui.css",
  "ui.js",
  "art/night.png",
  "art/tide.png",
  "art/lantern.png",
  "art/maple.png",
  "art/snaps.png",
  "art/paper.png",
  "art/picnic.png",
  "art/snow.png",
  ...cards.map((name) => "art/cards/" + name + ".jpg"),
]
for (const file of bundle) copyFileSync("dist/" + file, app + "/" + file)
copyFileSync("ARTWORK.md", folder + "/ARTWORK.md")
copyFileSync("LICENSE", folder + "/LICENSE-Courtyard.txt")
copyFileSync("docs/GUIDE.md", folder + "/使用说明.md")

// Keep Chinese entry names portable across Windows locales and ZIP readers.
const packed = resolve(stage + ".zip")
execFileSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      "[IO.Compression.ZipFile]::CreateFromDirectory($env:COURTYARD_STAGE, $env:COURTYARD_ZIP, [IO.Compression.CompressionLevel]::Optimal, $false, [Text.Encoding]::UTF8)",
      "$zip = [IO.Compression.ZipFile]::OpenRead($env:COURTYARD_ZIP)",
      "try { $names = $zip.Entries.FullName | ForEach-Object { $_.Replace([char]92,[char]47) }; if ($names -notcontains '庭院/庭院.exe' -or $names -notcontains '庭院/使用说明.md' -or $names -match '[.]sqlite|local[.]json|[.]log$|[.]lnk$|/数据/') { throw 'Invalid release contents' } } finally { $zip.Dispose() }",
    ].join("; "),
  ],
  { env: { ...process.env, COURTYARD_STAGE: resolve(stage), COURTYARD_ZIP: packed } },
)
copyFileSync(packed, name)
const hash = createHash("sha256").update(readFileSync(name)).digest("hex")
writeFileSync(name + ".sha256", hash + "  " + name + "\n")
console.log(name, hash)
