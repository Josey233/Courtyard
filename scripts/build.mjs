import { build } from "esbuild"
import {
  cpSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
} from "node:fs"
import { Resvg } from "@resvg/resvg-js"
const out = "dist/"
mkdirSync(out, { recursive: true })
for (const f of ["index.html", "garden.svg"]) copyFileSync("src/" + f, out + f)
cpSync("src/art", out + "art", { recursive: true })
for (const file of ["LICENSE", "ARTWORK.md"]) copyFileSync(file, out + file)
const meta = JSON.parse(readFileSync("package.json", "utf8"))
delete meta.devDependencies
delete meta.scripts
writeFileSync(out + "package.json", JSON.stringify(meta))
const logo = readFileSync("src/logo.svg", "utf8")
const png = (n) => new Resvg(logo, { fitTo: { mode: "width", value: n } }).render().asPng()
writeFileSync(out + "logo.png", png(256))
const sizes = [16, 24, 32, 48, 64, 128, 256],
  header = Buffer.alloc(6 + sizes.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
const parts = sizes.map((n, i) => {
  const img = png(n),
    k = 6 + i * 16
  header[k] = header[k + 1] = n % 256
  header.writeUInt16LE(1, k + 4)
  header.writeUInt16LE(32, k + 6)
  header.writeUInt32LE(img.length, k + 8)
  header.writeUInt32LE(offset, k + 12)
  offset += img.length
  return img
})
writeFileSync(out + "logo.ico", Buffer.concat([header, ...parts]))
const common = {
  bundle: true,
  minify: true,
  metafile: true,
  legalComments: "eof",
  define: { "process.env.NODE_ENV": '"production"' },
}
const results = await Promise.all([
  build({
    ...common,
    entryPoints: ["src/main.ts", "src/preload.ts"],
    platform: "node",
    external: ["electron"],
    outdir: out,
    format: "cjs",
    target: "node24",
    outExtension: { ".js": ".cjs" },
  }),
  build({
    ...common,
    entryPoints: ["src/ui/index.tsx"],
    platform: "browser",
    external: ["art/*"],
    outfile: out + "ui.js",
    loader: { ".svg": "file" },
    assetNames: "[name]",
    target: "chrome140",
  }),
])
const packages = new Set(
  results
    .flatMap((r) => Object.keys(r.metafile.inputs))
    .map((k) => k.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1])
    .filter(Boolean),
)
const notices = []
for (const name of [...packages].sort()) {
  const dir = "node_modules/" + name
  const pkg = JSON.parse(readFileSync(dir + "/package.json", "utf8"))
  const license = readdirSync(dir).filter((x) => /^(licen[sc]e|copying|notice)(\.|$)/i.test(x))
  notices.push(
    [
      name + " " + pkg.version + " · " + pkg.license,
      ...license.map((f) => readFileSync(dir + "/" + f, "utf8")),
    ].join("\n"),
  )
}
writeFileSync(out + "THIRD-PARTY.txt", notices.join("\n\n-------------------------\n\n"))
