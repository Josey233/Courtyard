import { useState, useEffect, type RefObject } from "react"
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Images,
  Palette,
  RefreshCw,
  ZoomIn,
} from "lucide-react"
import { Modal, Header, call, type UI } from "./kit"
import { cast, residents, guests, Face, findPortrait, Charm } from "./portraits"
import type { Room } from "../types"
export const scenes = [
  { key: "picnic", name: "玫瑰茶会", people: [3, 5, 0, 1, 2, 4], charm: "cake" as const },
  { key: "night", name: "星夜书房", people: [6, 8, 10, 12], charm: "moon" as const },
  { key: "snow", name: "冬日面包房", people: [7, 9, 11], charm: "penguin" as const },
  { key: "tide", name: "鲸海漫游", people: [3, 0, 1], charm: "whale" as const },
  { key: "lantern", name: "花灯夜游", people: [4, 6, 2, 8], charm: "fan" as const },
  { key: "maple", name: "枫林写生", people: [7, 5, 9], charm: "quill" as const },
]
export function sceneOf(key?: string) {
  return scenes.find((x) => x.key === key) || scenes[0]
}
export const setScene = (scene: string) => call("prefs", { scene })
export function Banner({
  scene,
  choose = setScene,
  controls = true,
}: {
  scene: string
  choose?: (v: string) => void
  controls?: boolean
}) {
  const current = sceneOf(scene),
    pos = scenes.indexOf(current)
  const [zoom, see] = useState(false)
  const turn = (inc: number) => choose(scenes[(pos + inc + scenes.length) % scenes.length].key)
  const image = (
    <img
      className="sceneArt"
      key={current.key}
      src={"art/" + current.key + ".png"}
      alt={current.name + " · " + current.people.map((n) => cast[n].label).join("、")}
    />
  )
  return (
    <div className="sceneBanner">
      {image}
      {controls && (
        <>
          <button className="cycle before" title="上一幅" onClick={() => turn(-1)}>
            <ChevronLeft />
          </button>
          <button className="cycle after" title="下一幅" onClick={() => turn(1)}>
            <ChevronRight />
          </button>
          <div className="sceneControl">
            <button className="zoom" title="放大合照" onClick={() => see(true)}>
              <ZoomIn />
              {current.name}
            </button>
            <span />
            {scenes.map((s) => (
              <button key={s.key} title={s.name} aria-pressed={s === current} onClick={() => choose(s.key)}>
                <b />
              </button>
            ))}
          </div>
        </>
      )}
      {zoom && (
        <Modal title={current.name} close={() => see(false)} wide>
          <div className="zoomArt">{image}</div>
          <div className="galleryFoot">
            <button title="上一幅" onClick={() => turn(-1)}>
              <ArrowLeft />
            </button>
            <small>{current.people.map((n) => cast[n].label).join("　·　")}</small>
            <button title="下一幅" onClick={() => turn(1)}>
              <ArrowRight />
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
export function SceneOptions({ value, choose }: { value: string; choose: (key: string) => void }) {
  return (
    <div className="sceneOptions full">
      {scenes.map((s) => (
        <button key={s.key} aria-pressed={value === s.key} onClick={() => choose(s.key)}>
          <img src={"art/" + s.key + ".png"} />
          <b>
            {value === s.key && <Check />}
            {s.name}
          </b>
        </button>
      ))}
    </div>
  )
}
export function PortraitSelector({ value, choose }: { value: string; choose: (v: string) => void }) {
  const [open, show] = useState(false),
    [index, set] = useState(findPortrait(value)?.index ?? 0)
  const currentGuest = guests.find((x) => x.index === findPortrait(value)?.index)
  const choices = currentGuest ? [...residents, currentGuest] : residents
  return (
    <>
      <button
        className="outline"
        onClick={() => {
          set(findPortrait(value)?.index ?? 0)
          show(true)
        }}
      >
        <Images />
        庭院头像
      </button>
      {open && (
        <Modal title="选择头像" close={() => show(false)} wide>
          <div className="roster selector">
            {choices.map((c) => (
              <button key={c.file} aria-pressed={c.index === index} onClick={() => set(c.index)}>
                <Face at={c.index} size={52} />
                {c.label}
              </button>
            ))}
          </div>
          <p className="guestHint">更多头像可从「画册 → 特别来宾」创建。</p>
          <div className="expressions">
            {cast[index].poses.split(" ").map((label, i) => (
              <button
                key={i}
                onClick={() => {
                  choose(index + ":" + i)
                  show(false)
                }}
              >
                <Face at={index} pose={i} size={92} />
                {label}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
function snapStyle(index: number) {
  return {
    backgroundImage: "url(art/snaps.png)",
    backgroundSize: "505% 202%",
    backgroundPosition: (index % 5) * 25 + "% " + (index < 5 ? 0 : 100) + "%",
  }
}
export function Album({ ui }: { ui: UI }) {
  const [index, set] = useState<number | null>(null)
  const [photo, showPhoto] = useState<number | null>(null)
  const scene = sceneOf(ui.data.settings.scene)
  return (
    <div className="page album">
      <Header title="庭院画册" desc="选择一幅合照，换上喜欢的庭院风景。" />
      <Banner scene={scene.key} />
      <div className="albumBar">
        {scenes.map((s) => (
          <button key={s.key} className={scene === s ? "chosen" : ""} onClick={() => setScene(s.key)}>
            <Charm kind={s.charm} size={30} />
            {s.name}
            {scene === s && <Check />}
          </button>
        ))}
      </div>
      {(
        [
          ["常驻成员", residents],
          ["特别来宾", guests],
        ] as const
      ).map(([name, people]) => (
        <section key={name} className="albumGroup" aria-label={name}>
          <h3>
            {name} <small>{people.length}</small>
          </h3>
          <div className="roster">
            {people.map((c) => (
              <button key={c.file} onClick={() => set(c.index)}>
                <Face at={c.index} size={68} />
                {c.label}
              </button>
            ))}
          </div>
        </section>
      ))}
      <section className="albumGroup">
        <h3>
          庭院拍立得 <small>{residents.length}</small>
        </h3>
        <div className="photoGrid">
          {residents.map((c, i) => (
            <button key={c.file} title={"放大拍立得 · " + c.label} onClick={() => showPhoto(i)}>
              <span style={snapStyle(c.index)} />
              <b>{c.label}</b>
            </button>
          ))}
        </div>
      </section>
      {photo !== null && (
        <Modal title={residents[photo].label + " · 庭院拍立得"} close={() => showPhoto(null)}>
          <div className="photoLarge" style={snapStyle(residents[photo].index)} />
          <div className="galleryFoot">
            <button
              title="上一张"
              onClick={() => showPhoto((photo + residents.length - 1) % residents.length)}
            >
              <ArrowLeft />
            </button>
            <small>
              {photo + 1} / {residents.length}
            </small>
            <button title="下一张" onClick={() => showPhoto((photo + 1) % residents.length)}>
              <ArrowRight />
            </button>
          </div>
        </Modal>
      )}
      <details className="artCredits">
        <summary>美术署名与使用范围 · 非商业二创</summary>
        <p>
          角色参考设计来自 ZipZipPipe。鲸鱼娘「溟月」原型由上善无形创作，DeepSeek 女仆版由 ZipZipPipe
          设计。庭院利用 AI 改绘了表情、服装和群像场景。
        </p>
        <p>
          鲸鱼娘相关改作遵循 CC BY-NC-SA
          4.0，分享时请署名、注明修改并沿用相同协议。其他角色按署名、非商业范围使用。程序的 MIT
          许可不涵盖这些插画。
        </p>
        <p>出处与协议见 ARTWORK.md · creativecommons.org/licenses/by-nc-sa/4.0/</p>
      </details>
      {index !== null && (
        <Modal wide title={cast[index].label} close={() => set(null)}>
          <img className="sheetArt" alt={cast[index].label} src={"art/cards/" + cast[index].file + ".jpg"} />
          <div className="galleryFoot">
            <button title="上一位" onClick={() => set((index + cast.length - 1) % cast.length)}>
              <ArrowLeft />
            </button>
            <button
              className="primary"
              onClick={() => {
                set(null)
                ui.open("characters", { portrait: index + ":0" })
              }}
            >
              用此头像创建角色
            </button>
            <button title="下一位" onClick={() => set((index + 1) % cast.length)}>
              <ArrowRight />
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
export function DecorPicker({ ui, r }: { ui: UI; r: Room }) {
  const [open, show] = useState(false)
  const select = async (value: string) => {
    await call("mural", { room: r.id, value })
    show(false)
  }
  return (
    <>
      <button title="聊天背景" onClick={() => show(true)}>
        <Palette />
      </button>
      {open && (
        <Modal wide title="聊天背景" close={() => show(false)}>
          <p>只更改「{r.name}」的背景</p>
          <SceneOptions value={r.mural || ""} choose={select} />
          <div className="chips">
            {[
              ["", "跟随画册"],
              ["paper", "手绘信纸"],
              ["plain", "纯色"],
            ].map(([k, n]) => (
              <button
                key={k}
                className={(r.mural || "") === k ? "chosen" : "outline"}
                onClick={() => select(k)}
              >
                {n}
              </button>
            ))}
          </div>
          <h3 className="sub">角色专属背景</h3>
          <div className="roster selector">
            {cast.map((x, i) => (
              <button aria-pressed={r.mural === "cast" + i} key={i} onClick={() => select("cast" + i)}>
                <Face at={i} size={52} />
                {x.label}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
const hues = [
  "#8965d9",
  "#af87ce",
  "#bc854f",
  "#4184cb",
  "#7163cd",
  "#c76d38",
  "#7f688b",
  "#b64756",
  "#8c85d8",
  "#dc6663",
  "#4d61bb",
  "#538cd4",
  "#5597c3",
]
export function roomArt(r: Room, ui: UI) {
  const key = r.mural || (ui.data.settings.wallpaper ? ui.data.settings.scene : "plain")
  const index = /^cast\d+$/.test(key) ? Number(key.slice(4)) : -1
  const at = cast[index] ? index : -1
  const shade =
    hues[at] ||
    (
      {
        picnic: "#8965d9",
        snow: "#c45161",
        night: "#5157b5",
        tide: "#218798",
        lantern: "#b54c55",
        maple: "#ab6323",
      } as Record<string, string>
    )[key]
  return { key, at, shade }
}
type Art = ReturnType<typeof roomArt>
function closeup(at: number, pose: number) {
  const c = cast[at],
    width = 448
  return {
    backgroundImage: "url(art/cards/" + c.file + ".jpg)",
    backgroundSize: (1536 / width) * 100 + "% auto",
    backgroundPosition: ((c.x[pose] - width / 2) / (1536 - width)) * 100 + "% 17%",
  }
}
export function Postcard({ art, members }: { art: Art; members: { portrait?: string }[] }) {
  const [step, flip] = useState(0)
  if (!art.shade) return <i />
  const present = [
    ...new Set(
      members.flatMap((c) => {
        const portrait = findPortrait(c.portrait)
        return portrait ? [portrait.index] : []
      }),
    ),
  ]
  const group = art.at >= 0 ? [art.at] : present.length ? present : sceneOf(art.key).people
  const at = group[step % group.length],
    pose = at < 10 ? (Math.floor(step / group.length) % 4) - 1 : Math.floor(step / group.length) % 3
  const person = cast[at]
  return (
    <div className="postcardSlot">
      <button
        className="postcard"
        title={
          "换一张贴画 · " + person.label + " · " + (pose < 0 ? "庭院拍立得" : person.poses.split(" ")[pose])
        }
        onClick={() => flip(step + 1)}
      >
        <span key={step} style={pose < 0 ? snapStyle(at) : closeup(at, pose)} />
        <b>
          ✧　{person.label}　<RefreshCw />
        </b>
      </button>
    </div>
  )
}
export function Watermark({
  art,
  scroll,
  more,
}: {
  art: Art
  scroll: RefObject<HTMLDivElement | null>
  more: boolean
}) {
  const [visible, reveal] = useState(false)
  useEffect(() => {
    const root = scroll.current,
      cover = root?.querySelector(".miniScene")
    if (!root || !cover || !art.shade || art.at >= 0) {
      reveal(more)
      return
    }
    const observer = new IntersectionObserver(([entry]) => reveal(entry.intersectionRatio < 0.35), {
      root,
      threshold: [0, 0.35],
    })
    observer.observe(cover)
    return () => observer.disconnect()
  }, [scroll, more, art.at, art.key])
  if (!art.shade) return null
  if (art.at >= 0) return <div aria-hidden="true" className="watermark" style={closeup(art.at, 1)} />
  return visible ? (
    <img aria-hidden="true" alt="" className="panorama" src={"art/" + sceneOf(art.key).key + ".png"} />
  ) : null
}
export function RoomCover({ art }: { art: Art }) {
  const { key, at } = art
  if (!art.shade) return null
  if (cast[at])
    return (
      <div className="miniScene solo">
        <span>{cast[at].label}</span>
        <div>
          {[0, 1, 2].map((x) => (
            <Face at={at} key={x} pose={x} size={84} />
          ))}
        </div>
        <span>✦</span>
      </div>
    )
  return (
    <div className="miniScene">
      <Banner scene={key} controls={false} />
    </div>
  )
}
