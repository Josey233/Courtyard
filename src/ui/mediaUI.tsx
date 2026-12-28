import { useState, useEffect } from "react"
import {
  AudioLines,
  ImagePlus,
  Eye,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Square,
  X,
  Settings2,
  Plus,
  Play,
} from "lucide-react"
import { call, form, Avatar, Modal, toast, type UI, type Item } from "./kit"
import {
  mediaRoom,
  mediaModes,
  normalizeCaps,
  adapters,
  type Kind,
  type Caps,
  type MediaRoom,
} from "../media"
import type { Room } from "../types"

export function MediaImage({ asset }: { asset: string }) {
  const [url, set] = useState(""),
    [open, show] = useState(false)
  useEffect(() => {
    let alive = true
    call("mediaAsset", { key: asset, kind: "image" }).then((x) => {
      if (alive) set(x)
    })
    return () => {
      alive = false
    }
  }, [asset])
  if (!url) return <small>正在载入图片…</small>
  return (
    <>
      <button className="drawn" title="查看大图" onClick={() => show(true)}>
        <img loading="lazy" alt="生成的图片" src={url} />
      </button>
      {open && (
        <Modal title="查看大图" wide close={() => show(false)}>
          <img className="mediaZoom" src={url} />
        </Modal>
      )}
    </>
  )
}
function Asset({ kind, id, onChange }: { kind: Kind; id: string; onChange: (key: string) => void }) {
  const [src, set] = useState("")
  useEffect(() => {
    if (id && kind === "voice") void call("mediaAsset", { key: id, kind }).then(set)
    else set("")
  }, [id, kind])
  return (
    <div className="full attachment">
      <label>
        {kind === "image" ? "角色参考图 · PNG / JPEG / WebP" : "参考音频 · WAV / MP3 / FLAC / Ogg"}
        <input
          type="file"
          accept={kind === "image" ? "image/png,image/jpeg,image/webp" : "audio/*"}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (!file) return
            if (file.size > 12 * 1024 * 1024) {
              toast("请选择 12 MB 以内的文件")
              return
            }
            const r = new FileReader()
            r.onload = async () => onChange(await call("mediaFile", { kind, data: r.result }))
            r.readAsDataURL(file)
          }}
        />
      </label>
      {id && (
        <>
          {kind === "image" ? <MediaImage asset={id} /> : src && <audio controls src={src} />}
          <button title="移除参考" onClick={() => onChange("")}>
            <X />
          </button>
        </>
      )}
    </div>
  )
}
function Tasks({ ui, room }: { ui: UI; room?: string }) {
  const m = ui.data.media
  const jobs = m.jobs.filter((x) => room == null || room === x.room)
  const errors = m.errors.filter((x) => room == null || room === x.room)
  return (
    <>
      {jobs.map((j) => (
        <div className="taskLine" key={j.id}>
          <span>
            {j.name} · {j.status}
            {j.mb > 0 ? " · " + j.mb + " MiB" : ""}
          </span>
          <button
            title="取消任务"
            onClick={() =>
              call(
                "mediaStop",
                j.kind === "voice" ? { message: j.message, kind: "voice" } : { id: j.id, kind: "image" },
              )
            }
          >
            <Square />
          </button>
        </div>
      ))}
      {errors.length > 0 && (
        <div className="taskLine warn">
          <span>
            {errors[0].name} · {errors[0].kind === "voice" ? "语音" : "生图"} · {errors[0].status}
          </span>
          <button title="清除媒体提示" onClick={() => call("mediaDismiss")}>
            <X />
          </button>
        </div>
      )}
    </>
  )
}

function Limits({ ui }: { ui: UI }) {
  const [v, set] = useState(ui.data.media.resources)
  const { f } = form(v, set)
  return (
    <div className="capBody">
      <h3>队列与本机资源</h3>
      <p>
        显存按各角色填写的预留量排队。两项相加超过预算就分开运行。云端或 CPU 任务填
        0。这里只控制庭院发起的媒体请求。
      </p>
      <div className="grid">
        {f("vram", "可用显存 MiB · 0 不限", "number")}
        {f("parallel", "并发任务数 · 1–8", "number")}
        {f("cacheMB", "语音缓存 MB · 0 关闭", "number")}
        {f("voiceLimit", "每条消息最多朗读几段", "number")}
      </div>
      <div className="mediaActions">
        <button
          className="outline"
          onClick={async () => {
            await call("mediaClear")
            toast("语音缓存已清空")
          }}
        >
          清空缓存
        </button>
        <button
          className="primary"
          onClick={async () => {
            await call("mediaLimits", v)
            toast("资源设置已保存")
          }}
        >
          保存资源设置
        </button>
      </div>
      <Tasks ui={ui} />
    </div>
  )
}
const examples: Record<string, string> = {
  openai: "填写连接的版本根路径，例如 https://你的服务/v1。模型 ID 由服务商提供。",
  windows: "直接使用 Windows 已安装的语音，无需 API。留空使用系统默认音色。",
  sd: "启动 WebUI 的 API。连接示例 http://127.0.0.1:7860，模型留空使用当前检查点。有参考图时走图生图。",
  comfy:
    "连接示例 http://127.0.0.1:8188。粘贴 API 格式工作流，用 {{prompt}} 替换正向提示，参考图使用支持 {{base64}} 的节点。",
  gemini: "使用 Gemini 或 Vertex 连接，填写支持图片输出的模型。高级参数会并入 generationConfig。",
  silicon: "根路径包含 /v1。请按所选模型填写支持的尺寸和参数。",
  sovits: "连接示例 http://127.0.0.1:9880。使用服务端的参考音频路径，默认 raw 流为单声道，请核对实际采样率。",
  eleven: "根地址 https://api.elevenlabs.io/v1，认证头用 xi-api-key。音色处填 voice ID。",
  fish: "根地址 https://api.fish.audio，填写参考 ID 或上传参考音频。自定义请求头可指定模型。",
  custom:
    "向指定路径 POST JSON。模板留空发送全部变量。返回图片或音频字节，也可返回 image / audio 字段的 Base64。",
}
function Fields({ kind, value, set, ui }: { kind: Kind; value: Caps; set: (v: Caps) => void; ui: UI }) {
  const v = value[kind],
    img = kind === "image"
  const patch = (next: any) => set({ ...value, [kind]: next })
  const { f } = form(v, (next: any) => {
    if (next.provider !== v.provider) next.origin = ""
    if (next.adapter !== v.adapter) {
      next.price = ""
      next.reference = ""
      next.transcript = ""
      next.vram = 0
      next.params = ""
      next.ref = ""
      next.origin = ""
      next.model = ""
      next.path = ""
      if (!img) {
        next.voice = ""
        next.format = ["eleven", "fish"].includes(next.adapter) ? "mp3" : "pcm"
        next.sample = next.adapter === "sovits" ? 32000 : 24000
      }
    }
    patch(next)
  })
  const a = v.adapter,
    win = a === "windows"
  const [voices, list] = useState<string[]>([])
  const providers: Item[] = [
    ["", "选择连接"],
    ...ui.data.providers.filter((x) => x.enabled).map((x) => [x.id, x.name] as Item),
  ]
  const refAllowed = img || a === "fish" || a === "custom"
  return (
    <div className="grid">
      {f("enabled", img ? "允许这个角色画图" : "允许朗读这个角色的回复", "bool", "", true)}
      {f("adapter", img ? "生图接口" : "语音接口", Object.entries(adapters[kind]))}
      {!win && f("provider", "服务连接", providers)}
      <p className="full">
        {examples[a]} {!win && "密钥在「连接」里设置。"}
      </p>
      {!win &&
        !["sovits", "fish"].includes(a) &&
        f("model", "模型 ID", "text", a === "sd" ? "留空沿用当前模型" : "服务端的模型名")}
      {a === "custom" && f("path", "接口路径", "text", img ? "/draw" : "/tts")}
      {img ? (
        <>
          {f("style", "画风与形象描述", "area", "例如 水彩、银色长发，柔和的自然光")}
          {["sd", "silicon", "comfy", "custom"].includes(a) && f("negative", "反向提示词", "text")}
          {!["gemini"].includes(a) && (
            <>
              {f("width", "宽度", "number")}
              {f("height", "高度", "number")}
            </>
          )}
          {["sd", "silicon", "custom", "comfy"].includes(a) && (
            <>
              {f("steps", "采样步数", "number")}
              {f("seed", "种子 · -1 随机", "number")}
            </>
          )}
          {a === "sd" && f("strength", "重绘幅度 · 0–1", "number")}
        </>
      ) : (
        <>
          {a !== "sovits" &&
            f(
              "voice",
              "专属音色",
              win && voices.length ? [["", "系统默认"], ...voices.map((x) => [x, x] as Item)] : "text",
              "音色名称或 ID",
            )}
          {win && (
            <button className="outline" onClick={async () => list(await call("mediaVoices"))}>
              读取本机音色
            </button>
          )}
          {f("speed", "语速 · 默认 1", "number")}
          {f("pitch", "播放音高 · ±12 半音", "number")}
          {!win && f("emotion", "情绪与说话方式", "text", "由支持指令的模型或模板使用", true)}
          {a === "sovits" && (
            <>
              {f("reference", "服务端参考音频路径", "text", "例如 D:/voices/sample.wav", true)}
              {f("lang", "语言", "text", "zh / en / ja")}
            </>
          )}
          {["sovits", "fish", "custom"].includes(a) && f("transcript", "参考音频对应文字", "area")}
          {!win && (
            <>
              {f("format", "音频格式", [
                ["pcm", "PCM · 16 位单声道"],
                ["mp3", "MP3"],
                ...(a === "eleven" ? [] : [["wav", "WAV"]]),
              ] as Item[])}
              {value.voice.format === "pcm" && f("sample", "PCM 采样率 Hz", "number")}
            </>
          )}
          {f("cache", "缓存朗读片段", "bool")}
          <p className="full">
            音高在播放端调整，也会改变时长。语速、情绪和格式取决于所选服务。只使用获得授权的声音。
          </p>
        </>
      )}
      {refAllowed && <Asset kind={kind} id={v.ref} onChange={(ref) => patch({ ...v, ref })} />}
      {!win && (
        <>
          {f(
            "params",
            a === "comfy" ? "工作流 JSON" : a === "custom" ? "请求模板 JSON" : "附加参数 JSON · 可不填",
            "area",
            a === "custom"
              ? img
                ? '{"prompt":"{{prompt}}","image":"{{image}}"}'
                : '{"text":"{{text}}","speaker":"{{voice}}","emotion":"{{emotion}}"}'
              : "{}",
          )}
          {["custom", "comfy"].includes(a) && (
            <p className="full">
              可用变量 ·{" "}
              {img
                ? "prompt, model, image, base64, negative, width, height, steps, seed, strength"
                : "text, model, voice, audio, base64, transcript, reference, speed, pitch, emotion, lang, format, rate"}
            </p>
          )}
          {f("price", img ? "每张预估费用" : "每千字预估费用", "number", "留空未知，免费填 0")}
          {f("vram", "本机显存预留 MiB", "number")}
        </>
      )}
      {f("daily", img ? "每日请求数 · 0 不限" : "每日合成段数 · 0 不限", "number")}
    </div>
  )
}
function ActorSettings({ ui, id, close }: { ui: UI; id: string; close: () => void }) {
  const [v, set] = useState(() => normalizeCaps(ui.data.media.actors[id]))
  const [tab, choose] = useState<Kind>("image"),
    [busy, run] = useState(false),
    [pic, preview] = useState("")
  async function test() {
    run(true)
    preview("")
    try {
      const result = await call("mediaProbe", { key: id, kind: tab, value: v })
      if (result) preview(result)
      toast(tab === "image" ? "已生成测试图片" : "试听已发送")
    } finally {
      run(false)
    }
  }
  return (
    <Modal
      wide
      title={(ui.data.characters.find((c) => c.id === id)?.name || "") + " · 角色能力"}
      close={close}
      save={async () => {
        await call("capabilities", { key: id, value: v })
        toast("角色能力已保存")
        close()
      }}
    >
      <div className="capBody">
        <label className="visionChoice">
          <Eye />
          <span>
            允许当前聊天模型看图<small>会发送最近的一张可见图片或引用的图片。仅为支持视觉的模型开启。</small>
          </span>
          <input
            type="checkbox"
            aria-label="允许当前聊天模型看图"
            checked={v.vision}
            onChange={(e) => set({ ...v, vision: e.target.checked })}
          />
        </label>
        <div className="mediaTabs">
          {(["image", "voice"] as const).map((k) => (
            <button
              key={k}
              disabled={busy}
              aria-pressed={tab === k}
              onClick={() => {
                choose(k)
                preview("")
              }}
            >
              {k === "image" ? <ImagePlus /> : <AudioLines />}
              {k === "image" ? "生图" : "语音"} · {v[k].enabled ? "开" : "关"}
            </button>
          ))}
        </div>
        <Fields ui={ui} kind={tab} key={tab} value={v} set={set} />
        <p>保存后在聊天输入框旁打开「图像与语音」。测试会使用当前配置和参考文件，可能计费。</p>
        <div className="mediaActions">
          <button className="outline" disabled={busy || !v[tab].enabled} onClick={test}>
            <Play />
            {busy ? "请求中…" : tab === "image" ? "测试生图" : "试听语音"}
          </button>
          {(busy || tab === "voice") && (
            <button onClick={() => call("mediaStop", { actor: id, room: "" })}>
              {busy ? "取消测试" : "停止试听"}
            </button>
          )}
        </div>
        <Tasks ui={ui} room="" />
        {pic && <MediaImage asset={pic} />}
      </div>
    </Modal>
  )
}
function Members({ ui, ids }: { ui: UI; ids: string[] }) {
  const [actor, select] = useState("")
  return (
    <>
      {ui.data.characters
        .filter((c) => ids.includes(c.id))
        .map((c) => {
          const x = ui.data.media.actors[c.id]
          return (
            <button className="mediaMember" key={c.id} onClick={() => select(c.id)}>
              <Avatar c={c} size={32} />
              <strong>{c.name}</strong>
              <span>
                {[x?.vision && "视觉", x?.image.enabled && "生图", x?.voice.enabled && "语音"]
                  .filter(Boolean)
                  .join(" · ") || "纯文字"}
              </span>
              <Settings2 />
            </button>
          )
        })}
      {actor && <ActorSettings key={actor} id={actor} ui={ui} close={() => select("")} />}
    </>
  )
}
export function CapButton({ ui, id }: { ui: UI; id?: string }) {
  const [open, show] = useState(false)
  return (
    <>
      <button className="outline" onClick={() => show(true)} title={id ? "角色能力" : "媒体服务与任务"}>
        <AudioLines />
        {id ? "能力" : "图像与语音"}
      </button>
      {open &&
        (id ? (
          <ActorSettings ui={ui} id={id} close={() => show(false)} />
        ) : (
          <Modal title="图像与语音" close={() => show(false)}>
            <div className="capBody">
              <p>
                本地服务、云端和自定义接口都复用「连接」中的地址与凭据。只用于生图或语音时，选兼容协议并留空默认模型，回到这里为角色指定接口。本机
                Windows 语音无需额外连接。
              </p>
              <button
                className="outline"
                onClick={() => {
                  show(false)
                  ui.open("providers")
                }}
              >
                <Plus />
                添加服务连接
              </button>
              <h3>角色能力</h3>
              {!ui.data.characters.length && <p>先创建并保存一个聊天角色。</p>}
              <Members ui={ui} ids={ui.data.characters.map((c) => c.id)} />
              <Limits ui={ui} />
            </div>
          </Modal>
        ))}
    </>
  )
}
export function RoomMedia({ ui, room }: { ui: UI; room: Room }) {
  const [open, show] = useState(false)
  const r = ui.data.media.rooms[room.id] || mediaRoom
  const save = (patch: Partial<MediaRoom>) => call("mediaRoom", { key: room.id, value: { ...r, ...patch } })
  const jobs = ui.data.media.jobs.filter((x) => x.room === room.id).length
  return (
    <>
      <button
        title="图像与语音"
        aria-label="图像与语音"
        className={r.auto || r.mode !== "关闭" ? "mediaActive" : ""}
        onClick={() => show(true)}
      >
        <AudioLines />
        {jobs || ""}
      </button>
      {open && (
        <Modal title="图像与语音 · 当前聊天" close={() => show(false)}>
          <div className="capBody">
            <h3>图片生成</h3>
            <div className="mediaTabs">
              {mediaModes.map((m, i) => (
                <button key={m} aria-pressed={m === r.mode} onClick={() => save({ mode: m })}>
                  {["关闭", "仅明确要求", "允许自主"][i]}
                </button>
              ))}
            </div>
            <p>
              {r.mode === "关闭"
                ? "只发送文字，不调用生图服务。"
                : r.mode === "按需"
                  ? "试试「@角色 帮我画一张下雪的街道」或 /draw 加描述。"
                  : "允许角色主动配图。每轮最多一张，图片描述和参考图会发给所选服务。"}
            </p>
            <label className="visionChoice">
              <AudioLines />
              <span>
                自动朗读<small>按发言顺序播放。对白会发给相应的语音服务。</small>
              </span>
              <input
                aria-label="自动朗读"
                type="checkbox"
                checked={r.auto}
                onChange={(e) => save({ auto: e.target.checked })}
              />
            </label>
            {room.members.map((k) => {
              const c = ui.data.characters.find((x) => x.id === k)
              if (!c || !ui.data.media.actors[k]?.voice.enabled) return null
              const mute = r.quiet.includes(k)
              return (
                <button
                  key={k}
                  className="mediaMember"
                  aria-label={c.name + (mute ? "取消语音静音" : "语音静音")}
                  onClick={() => save({ quiet: mute ? r.quiet.filter((x) => x !== k) : [...r.quiet, k] })}
                >
                  <Avatar c={c} size={28} />
                  {c.name}
                  <span>{mute ? "语音已静音" : "允许朗读"}</span>
                  {mute ? <VolumeX /> : <Volume2 />}
                </button>
              )
            })}
            <h3>选择成员配置能力</h3>
            <Members ui={ui} ids={room.members} />
            <Tasks ui={ui} room={room.id} />
          </div>
        </Modal>
      )}
    </>
  )
}
export function MediaStatus({ ui, room }: { ui: UI; room: string }) {
  const current = ui.data.media.jobs.find((x) => x.room === room)
  const error = ui.data.media.errors.find((x) => x.room === room)
  if (!current && !error) return null
  return (
    <div className="taskLine">
      {current ? (
        <>
          <span>
            {current.name} · {current.status}
          </span>
          <button
            title="取消当前媒体任务"
            onClick={() =>
              call(
                "mediaStop",
                current.kind === "voice"
                  ? { message: current.message, kind: "voice" }
                  : { id: current.id, kind: "image" },
              )
            }
          >
            <Square />
          </button>
        </>
      ) : (
        <>
          <span>
            {error!.name} · {error!.status}
          </span>
          <button title="关闭提示" onClick={() => call("mediaDismiss")}>
            <X />
          </button>
        </>
      )}
    </div>
  )
}
