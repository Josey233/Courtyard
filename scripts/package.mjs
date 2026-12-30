import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, unlinkSync } from "node:fs"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import * as ResEdit from "resedit"
const sha = "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3"
const runtime = ".work/runtime.zip",
  target = process.env.COURTYARD_PREVIEW === "yes" ? ".work/visual-preview" : "运行"
mkdirSync(".work", { recursive: true })
if (!existsSync(runtime) || createHash("sha256").update(readFileSync(runtime)).digest("hex") !== sha)
  execFileSync("curl.exe", [
    "-fLsS",
    "--retry",
    "3",
    "https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-win32-x64.zip",
    "-o",
    runtime,
  ])
if (createHash("sha256").update(readFileSync(runtime)).digest("hex") !== sha)
  throw Error("Electron zip hash mismatch")
mkdirSync(target, { recursive: true })
execFileSync("tar.exe", ["-xf", runtime, "-C", target])
const exe = ResEdit.NtExecutable.from(readFileSync(target + "/electron.exe"), { ignoreCert: true })
const res = ResEdit.NtExecutableResource.from(exe)
const icons = ResEdit.Data.IconFile.from(readFileSync("dist/logo.ico"))
for (const entry of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    entry.id,
    entry.lang,
    icons.icons.map((x) => x.data),
  )
}
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0]
const { version } = JSON.parse(readFileSync("dist/package.json", "utf8"))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid release version")
const [major, minor, patch] = version.split(".").map(Number)
vi.setFileVersion(major, minor, patch, 0, 1033)
vi.setProductVersion(major, minor, patch, 0, 1033)
vi.setStringValues(
  { lang: 1033, codepage: 1200 },
  {
    FileDescription: "庭院 · Courtyard",
    ProductName: "庭院",
    CompanyName: "Courtyard",
    OriginalFilename: "庭院.exe",
    InternalName: "Courtyard",
  },
)
vi.outputToResourceEntries(res.entries)
res.outputResource(exe)
writeFileSync(target + "/庭院.exe", Buffer.from(exe.generate()))
unlinkSync(target + "/electron.exe")
if (existsSync(target + "/resources/default_app.asar")) unlinkSync(target + "/resources/default_app.asar")
cpSync("dist", target + "/resources/app", { recursive: true })
console.log("Packaged", target + "/庭院.exe")
