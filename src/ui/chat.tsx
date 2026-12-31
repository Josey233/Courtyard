import React, { useEffect, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import Markdown from "react-markdown"
import { RichBlock, Evidence, sourceLink } from "./rich"
import gfm from "remark-gfm"
import {
  Drama,
  Archive,
  Shuffle,
  Plus,
  AtSign,
  ChevronRight,
  ChevronDown,
  Search,
  UsersRound,
  VolumeX,
  Volume2,
  Square,
  SlidersHorizontal,
  Reply,
  Copy,
  CornerDownRight,
  Trash2,
  Pencil,
  RefreshCw,
  GitBranch,
  PanelRight,
  FileDown,
  X,
  Braces,
  Send,
  ArrowDown,
  Settings2,
  MessageCirclePlus,
  Camera,
  ImagePlus,
} from "lucide-react"
import {
  Avatar,
  cropAvatar,
  prepareChatImage,
  call,
  date,
  toast,
  Modal,
  ToggleList,
  options,
  type UI,
} from "./kit"
import type { Room, Retained, Memory, Character, Message, Round, WaitClock } from "../types"
import { RoomMedia, MediaImage, MediaStatus } from "./mediaUI"
import { rolesInStory } from "../types"
import type { ExportOptions } from "../core/transcript"
import { Banner, RoomCover, DecorPicker, sceneOf, Postcard, roomArt, Watermark } from "./art"
import { Charm, Face } from "./portraits"
import { MessageTools, Receipt, Slots, day } from "./comfort"
function LiveStatus({ name, clock }: { name: string; clock?: WaitClock }) {
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!clock) return
    const id = window.setInterval(() => refresh((n) => n + 1), 200)
    return () => window.clearInterval(id)
  }, [clock?.kind, clock?.at])
  if (!clock) return <>{name}…</>
  const diff = Date.now() - clock.at
  const label =
    clock.kind === "retry"
      ? diff < 0
        ? Math.ceil(-diff / 1000) + " 秒后重试"
        : "正在重试"
      : "等待首字 " + Math.max(0, Math.floor(diff / 1000)) + " 秒"
  return (
    <span style={{ fontVariantNumeric: "tabular-nums" }}>
      {name} · {label}
    </span>
  )
}
function Empty({ ui }: { ui: UI }) {
  const d = ui.data
  const steps = [
    {
      title: "添加 API 连接",
      desc: "连接服务并选好模型",
      done: !!d.profiles.length,
      click: () => ui.go("连接"),
    },
    {
      title: "创建角色",
      desc: "写下人格与称呼",
      done: !!d.characters.length,
      click: () => ui.open("characters"),
    },
    {
      title: "新建聊天",
      desc: "邀请一位或多位成员",
      done: false,
      click: () => ui.open("rooms"),
    },
  ]
  return (
    <div className="welcome">
      <div className="invitation">
        <Banner scene={d.settings.scene} />
        <div className="intro">
          <h1>
            <span>✧</span> 欢迎来到庭院 <span>✧</span>
          </h1>
          <p>
            {!steps[0].done
              ? "先点「添加 API 连接」，填入服务商给你的地址、密钥和模型 ID。"
              : !steps[1].done
                ? "写下名字和性格，让你的第一位朋友加入庭院。"
                : "一切就绪，来聊点什么吧。"}
          </p>
          <div className="steps">
            {steps.map((x, i) => (
              <button
                key={x.title}
                className={steps.findIndex((s) => !s.done) === i ? "current" : ""}
                disabled={i > 0 && !steps[i - 1].done}
                onClick={x.click}
              >
                <Charm kind={i === 0 ? "star" : i === 1 ? "whale" : "letter"} size={54} />
                <div>
                  <b>{x.title}</b>
                  <small>{x.done ? "已完成" : x.desc}</small>
                </div>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
function DeleteChat({
  ui,
  room,
  compact = false,
  dismiss,
}: {
  ui: UI
  room: Room | Retained
  compact?: boolean
  dismiss?: () => void
}) {
  const [open, show] = useState(!!dismiss)
  const close = () => {
    show(false)
    dismiss?.()
  }
  const [history, keepHistory] = useState(false)
  const [memories, keepMemories] = useState(false)
  const retained = "history" in room
  const label = history || memories ? "删除并保留所选项" : "彻底删除"
  const confirmDelete = async () => {
    const detail = [
      history ? "保留只读记录" : "删除聊天记录",
      memories ? "保留本聊天记忆" : "删除本聊天记忆",
    ].join("，")
    if (!confirm("确认删除「" + room.name + "」？" + detail + "。删除后无法恢复为可聊天的会话。")) return
    await call("eraseChat", { key: room.id, history, memories })
    if (ui.room === room.id) ui.select(ui.data.rooms.find((x) => x.id !== room.id)?.id || "")
    close()
    toast(history || memories ? "已删除聊天，保留内容可在聊天列表顶部查看" : "已彻底删除")
  }
  return (
    <>
      {!dismiss && (
        <button
          title="彻底删除"
          className="danger"
          onClick={() => {
            keepHistory(false)
            keepMemories(false)
            show(true)
          }}
        >
          <Trash2 />
          {!compact && "彻底删除"}
        </button>
      )}
      {open && (
        <Modal title={"删除「" + room.name + "」"} close={close}>
          <p>
            {retained
              ? "请选择还要留下的内容。"
              : "删除后不能恢复聊天。当前发言会停止，草稿和本局存档会一并删除。"}
            不勾选的内容会被删除。
          </p>
          <div className="grid">
            {(!retained || room.history) && (
              <label className="full toggle">
                保留聊天记录（只读，含附图）
                <input type="checkbox" checked={history} onChange={(e) => keepHistory(e.target.checked)} />
              </label>
            )}
            {(!retained || room.memories) && (
              <label className="full toggle">
                保留本聊天记忆（沿用原可见范围）
                <input type="checkbox" checked={memories} onChange={(e) => keepMemories(e.target.checked)} />
              </label>
            )}
            <small className="full">
              不会删除角色卡、其他聊天、全局记忆、用量账单或共享语音缓存。已有的备份和导出文件不受影响。
            </small>
            <button className="outline" onClick={close}>
              取消
            </button>
            <button className="outline danger" onClick={confirmDelete}>
              {label}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
function SavedMemories({ room }: { room: Retained }) {
  const [rows, show] = useState<Memory[]>()
  return (
    <>
      <button
        className="outline"
        onClick={async () =>
          show((await call<Memory[]>("memories")).filter((m) => m.room === room.id && m.scope !== "global"))
        }
      >
        查看记忆
      </button>
      {rows && (
        <Modal title={room.name + " · 保留的记忆"} close={() => show(undefined)}>
          <p>{rows.length ? "在「记忆」页可以修改或删除这些内容。" : "没有保留的记忆"}</p>
          {rows.map((m) => (
            <div className="line" key={m.id}>
              {m.text}
            </div>
          ))}
        </Modal>
      )}
    </>
  )
}
function Transcript({ room }: { room: Retained }) {
  const [rows, set] = useState<Message[]>([])
  const [more, showMore] = useState(false)
  async function read(count: number) {
    const result = await call("history", { key: room.id, count })
    set(result.messages)
    showMore(result.more)
  }
  return (
    <>
      <button className="outline" onClick={() => read(80)}>
        查看记录
      </button>
      {!!rows.length && (
        <Modal title={room.name + " · 只读"} close={() => set([])}>
          {more && <button onClick={() => read(rows.length + 80)}>载入更早的消息</button>}
          {rows.map((m) => (
            <div key={m.id}>
              <small>
                {m.name} · {date(m.time)}
              </small>
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.text}</p>
              {m.attachments
                ?.filter((a) => a.kind === "image")
                .map((a) => (
                  <MediaImage key={a.path} asset={a.path} />
                ))}
            </div>
          ))}
        </Modal>
      )}
    </>
  )
}
export function Chat({ ui }: { ui: UI }) {
  const [q, set] = useState("")
  const [imported, read] = useState<{ authors: string[]; count: number }>(),
    [priv, toggle] = useState(true),
    [name, rename] = useState(""),
    [map, assign] = useState<Record<string, string>>({})
  const [archived, showArchive] = useState(false)
  const [context, setContext] = useState<{ id: string; x: number; y: number }>()
  const menuRoom = ui.data.rooms.find((x) => x.id === context?.id)
  const [deleting, askDelete] = useState<Room>()
  const menuRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || !context) return
    el.style.left = Math.max(6, Math.min(context.x, window.innerWidth - el.offsetWidth - 8)) + "px"
    el.style.top = Math.max(6, Math.min(context.y, window.innerHeight - el.offsetHeight - 8)) + "px"
    el.querySelector("button")?.focus({ preventScroll: true })
    const close = () => setContext(undefined)
    const outside = (event: Event) => {
      if (!el.contains(event.target as Node)) close()
    }
    window.addEventListener("pointerdown", outside, true)
    window.addEventListener("scroll", outside, true)
    window.addEventListener("blur", close)
    window.addEventListener("resize", close)
    return () => {
      window.removeEventListener("pointerdown", outside, true)
      window.removeEventListener("scroll", outside, true)
      window.removeEventListener("blur", close)
      window.removeEventListener("resize", close)
    }
  }, [context])
  async function dissolve(group: Room) {
    setContext(undefined)
    if (
      !confirm(
        "解散「" +
          group.name +
          "」？当前发言会停止，角色和其他聊天不受影响。记录保留，可在聊天列表顶部恢复。",
      )
    )
      return
    await call("dissolve", group.id)
    if (ui.room === group.id) ui.select(ui.data.rooms.find((x) => x.id !== group.id)?.id || "")
    toast("群聊已解散，可在聊天列表顶部恢复")
  }
  const { rooms, characters } = ui.data
  const r = rooms.find((x) => x.id === ui.room)
  return (
    <div className="chatLayout">
      {menuRoom && (
        <div
          ref={menuRef}
          className="roomMenu"
          role="menu"
          aria-label={menuRoom.name}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setContext(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation()
              setContext(undefined)
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              const buttons = Array.from(e.currentTarget.querySelectorAll("button"))
              buttons[
                (buttons.indexOf(document.activeElement as HTMLButtonElement) +
                  (e.key === "ArrowDown" ? 1 : -1) +
                  buttons.length) %
                  buttons.length
              ].focus()
            }
          }}
        >
          <small>{menuRoom.name}</small>
          <button
            role="menuitem"
            onClick={() => {
              setContext(undefined)
              ui.open("rooms", menuRoom)
            }}
          >
            <Settings2 />
            {menuRoom.kind === "group" ? "管理成员" : "编辑私聊"}
          </button>
          {menuRoom.kind === "group" && (
            <button role="menuitem" onClick={() => dissolve(menuRoom)}>
              <Archive />
              解散群聊
            </button>
          )}
          <button
            role="menuitem"
            className="danger"
            onClick={() => {
              setContext(undefined)
              askDelete(menuRoom)
            }}
          >
            <Trash2 />
            彻底删除
          </button>
        </div>
      )}
      {deleting && (
        <DeleteChat
          key={"delete:" + deleting.id}
          ui={ui}
          room={deleting}
          dismiss={() => askDelete(undefined)}
        />
      )}
      <aside className="rooms">
        <header>
          <h2>聊天</h2>
          <i />
          {(!!ui.data.dissolved.length || !!ui.data.retained.length) && (
            <button
              aria-label="已解散的群聊与保留记录"
              title="已解散的群聊与保留记录"
              onClick={() => showArchive(true)}
            >
              <Archive />
            </button>
          )}
          {archived && (
            <Modal title="已解散的群聊与保留记录" close={() => showArchive(false)}>
              {!!ui.data.dissolved.length && <p>恢复后可以接着聊。已经删除的角色不会重新加入。</p>}
              {ui.data.dissolved.map((group) => (
                <div className="line" key={group.id}>
                  <div className="grow">
                    <b>{group.name}</b>
                    <small>
                      {date(group.updated)} ·{" "}
                      {group.members
                        .map((id) => characters.find((c) => c.id === id)?.name || "已删除")
                        .join("、")}
                    </small>
                  </div>
                  <button
                    className="outline"
                    onClick={async () => {
                      await call("restoreGroup", group.id)
                      showArchive(false)
                      set("")
                      ui.select(group.id)
                      toast("已恢复群聊")
                    }}
                  >
                    恢复群聊
                  </button>
                  <DeleteChat ui={ui} room={group} compact />
                </div>
              ))}
              {!!ui.data.retained.length && <p>已删除聊天保留的内容，不能恢复为群聊。</p>}
              {ui.data.retained.map((item) => (
                <div className="line" key={item.id}>
                  <div className="grow">
                    <b>{item.name}</b>
                    <small>{date(item.updated)}</small>
                  </div>
                  {item.history && <Transcript room={item} />}
                  {item.memories && <SavedMemories room={item} />}
                  <DeleteChat ui={ui} room={item} compact />
                </div>
              ))}
            </Modal>
          )}
          <button
            title="导入聊天记录"
            onClick={async () => {
              const x = await call("readHistory")
              if (x) {
                assign({})
                read(x)
              }
            }}
          >
            <FileDown />
          </button>
          <button className="tile" title="新建聊天" onClick={() => ui.open("rooms")}>
            <Plus />
          </button>
        </header>
        <label className="find">
          <Search />
          <input placeholder="搜索聊天" value={q} onChange={(e) => set(e.target.value)} />
        </label>
        {!rooms.length && (
          <div className="roomHint">
            <Charm kind="cloud" size={83} />
            还没有聊天
          </div>
        )}
        <div className="roomList">
          {rooms
            .filter((x) => x.name.includes(q))
            .map((x) => (
              <button
                className={"roomRow " + (x.id === ui.room ? "selected" : "")}
                key={x.id}
                aria-haspopup="menu"
                onContextMenu={(e) => {
                  e.preventDefault()
                  const rect = e.currentTarget.getBoundingClientRect()
                  setContext({ id: x.id, x: e.clientX || rect.left + 32, y: e.clientY || rect.bottom })
                }}
                onClick={() => ui.select(x.id)}
              >
                {x.kind === "group" ? (
                  <span className="groupTile avatars">
                    {x.members.slice(0, 2).map((k) => (
                      <Avatar key={k} c={characters.find((c) => c.id === k)} size={31} />
                    ))}
                  </span>
                ) : (
                  <Avatar c={characters.find((c) => c.id === x.members[0])} />
                )}
                <div className="grow">
                  <b>{x.name}</b>
                  <small>
                    {x.id !== ui.room && ui.data.views[x.id]?.unread > 0 && (
                      <strong className="unread">{ui.data.views[x.id].unread} 条未读 · </strong>
                    )}
                    {ui.data.running[x.id] ? (
                      <LiveStatus name={ui.data.running[x.id]} clock={ui.data.clocks[x.id]} />
                    ) : x.kind === "group" ? (
                      x.members.length + " 位成员"
                    ) : (
                      "私聊"
                    )}
                  </small>
                </div>
              </button>
            ))}
        </div>
        <button className="albumLink" onClick={() => ui.go("画册")}>
          <span className="duo">
            {sceneOf(ui.data.settings.scene)
              .people.slice(0, 2)
              .map((n, i) => (
                <Face key={n} at={n} size={48} pose={i} />
              ))}
          </span>
          <div>
            <b>庭院画册</b>
            <small>切换风景</small>
          </div>
          <ChevronRight />
        </button>
      </aside>
      {imported && (
        <Modal
          title={"导入 " + imported.count + " 条消息"}
          close={() => read(undefined)}
          label="导入为新聊天"
          save={async () => {
            const key = await call("importHistory", { name, map, priv })
            read(undefined)
            ui.select(key)
            if (confirm("现在从已导入的原文提取长期记忆？已配置的辅助模型可能接收内容及产生费用。"))
              await call("extract", key)
          }}
        >
          <div className="grid">
            <label>
              新聊天名称
              <input value={name} onChange={(e) => rename(e.target.value)} />
            </label>
            <label className="toggle">
              一对一私聊
              <input type="checkbox" checked={priv} onChange={(e) => toggle(e.target.checked)} />
            </label>
            <p className="full">为文件里的每个作者指定身份。群聊全员可见该聊天原文。</p>
            {imported.authors.map((a) => (
              <label key={a}>
                {a}
                <select value={map[a] || ""} onChange={(e) => assign({ ...map, [a]: e.target.value })}>
                  <option value="">请选择</option>
                  <option value="user">我</option>
                  {characters.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </Modal>
      )}
      {r ? <Conversation ui={ui} r={r} key={r.id} /> : <Empty ui={ui} />}
    </div>
  )
}
const MessageReady = React.createContext(false)
// Keep the same element type across draft edits, incoming tokens and completion.
function MessageCode({ children }: React.ComponentProps<"pre">) {
  return <RichBlock ready={React.useContext(MessageReady)}>{children}</RichBlock>
}
const MessageBody = React.memo(function MessageBody({
  id, text, state, search,
}: Pick<Message, "id" | "text" | "state" | "search">) {
  return (
    <MessageReady.Provider value={state === "done"}>
      <Markdown
        remarkPlugins={[gfm]}
        skipHtml
        components={{ img: () => null, a: sourceLink(id, search), pre: MessageCode }}
      >
        {text}
      </Markdown>
    </MessageReady.Provider>
  )
})
function MessageItem({
  m,
  present,
  voice,
  c,
  userAvatar,
  onUserAvatar,
  quoted,
  jump,
  action,
}: {
  present: boolean
  voice: boolean
  m: Message
  c?: Character
  userAvatar?: string
  onUserAvatar?: () => void
  quoted?: Message
  jump: (m: string) => void
  action: (op: string, m: Message) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const own = !m.author,
    long = m.text.length > 1500,
    fold = long && collapsed
  return (
    <article id={"msg" + m.id} className={own ? "mine" : ""}>
      {m.ruling ? (
        <span className="gmIcon">
          <Drama />
        </span>
      ) : own ? (
        <button
          type="button"
          title="点击更换我的头像"
          onClick={onUserAvatar}
          style={{
            background: "transparent",
            border: 0,
            padding: 0,
            cursor: "pointer",
            lineHeight: 0,
            flex: "none",
            alignSelf: "flex-start",
          }}
        >
          <Avatar c={{ name: m.name, avatar: userAvatar }} title={m.name} size={36} />
        </button>
      ) : (
        <Avatar c={c} title={m.name} size={36} />
      )}
      <div className="body">
        <div className="by">
          <b>{m.name}</b>
          <time>{date(m.time)}</time>
          {m.story && (
            <small title="这条消息仅属于本局，不写入日常记忆">{m.excluded ? "剧情外" : "剧情"}</small>
          )}
          {m.firstMs != null && (
            <small title="本次请求到首个可见文字的时间">
              首字 {m.firstMs < 100 ? "<0.1" : (m.firstMs / 1000).toFixed(1)} 秒
            </small>
          )}
          {m.model && (
            <small
              title={m.model}
              style={{ maxWidth: "18em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
              {(m.temporary ?? m.model === "gemini-3.8-flash") ? "临时 · " : ""}
              {m.model.split("/").pop()}
            </small>
          )}
          {m.state !== "done" && <em>{m.state === "writing" ? "正在输入…" : "已中断"}</em>}
        </div>
        {m.reply && m.link !== "follow" && (
          <button className="quote" onClick={() => jump(m.reply!)}>
            <CornerDownRight />
            {quoted ? quoted.name + " · " + quoted.text.slice(0, 75).replace(/[*_~]/g, "") : "定位引用消息"}
          </button>
        )}
        <div className={"bubble " + (fold ? "folded" : "")} inert={fold}>
          <MessageBody id={m.id} text={m.text} state={m.state} search={m.search} />
        </div>
        {m.search && <Evidence id={m.id} info={m.search} />}
        {long && (
          <button className="text" aria-expanded={!fold} onClick={() => setCollapsed(!fold)}>
            {fold ? "展开全文" : "收起"}
            <ChevronDown style={{ transform: fold ? undefined : "rotate(180deg)" }} />
          </button>
        )}
        {m.attachments
          ?.filter((x) => x.kind === "image")
          .map((x) => (
            <MediaImage key={x.path} asset={x.path} />
          ))}
        <div className="msgActions">
          <MessageTools m={m} action={action} />
          {voice && m.state === "done" && (
            <button title="朗读或重播" onClick={() => call("mediaReplay", m.id)}>
              <Volume2 />
            </button>
          )}
          {(
            [
              ["引用", Reply],
              ["复制", Copy],
              own ? ["编辑", Pencil] : ["重新生成", RefreshCw],
              ["从此处分支", GitBranch],
              ["删除", Trash2],
            ] as const
          )
            .filter(([op]) => op !== "重新生成" || (!m.ruling && present))
            .map(([op, Icon]) => (
              <button key={String(op)} title={String(op)} onClick={() => action(String(op), m)}>
                <Icon />
              </button>
            ))}
        </div>
      </div>
    </article>
  )
}
function Director({ r, ui, busy }: { r: Room; ui: UI; busy: boolean }) {
  const gm = r.story?.gm
  const [profile, choose] = useState(gm?.profile || "")
  const [direction, setDirection] = useState(gm?.direction || "")
  const models = ui.data.profiles.filter((m) =>
    ui.data.providers.some((p) => p.id === m.provider && p.enabled),
  )
  const selected = models.find((m) => m.id === profile)
  const provider = ui.data.providers.find((p) => p.id === selected?.provider)
  const save = async () => {
    await call("story", { key: r.id, op: "gm", actor: profile, state: direction })
    toast(profile ? "本局 GM 已启用，下次发消息时介入" : "已切回本地判断")
  }
  return (
    <section className="gmPanel">
      <label>
        本局主持 · {gm ? "AI 已开启" : "本地判断"}
        <select
          aria-label="本局主持"
          value={profile}
          disabled={busy}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">本地判断 · 不额外调用模型</option>
          {profile && !selected && (
            <option value={profile} disabled>
              模型不可用
            </option>
          )}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {ui.data.providers.find((p) => p.id === m.provider)?.name} · {m.model}
            </option>
          ))}
        </select>
      </label>
      {profile && (
        <>
          <label>
            导演要求 · 随时可改
            <textarea
              rows={2}
              maxLength={240}
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
              placeholder="保持灵异恐怖，围绕灯塔失联的原因推进。保留悬念，让玩家自己做决定。"
            />
          </label>
          <p>
            每次发送普通游戏消息，额外请求一次 GM。会向 {provider?.url}{" "}
            发送本局开场、近期剧情、主线摘要、导演要求和角色名及状态。中转站可能留存内容，请勿输入隐私。结束游戏后自动关闭。
          </p>
        </>
      )}
      {(gm || profile) && (
        <button className="outline" disabled={busy || (!!profile && !selected)} onClick={save}>
          {!profile ? "切回本地判断" : gm?.profile === profile ? "保存主持设置" : "确认启用本局 GM"}
        </button>
      )}
    </section>
  )
}
function ExportChat({ room, close }: { room: string; close: () => void }) {
  const [o, set] = useState<ExportOptions>({ format: "md", scope: "all", time: true })
  return (
    <Modal title="导出聊天" close={close} label="另存为" save={async () => {
      if (await call("export", { kind: "room", key: room, ...o })) {
        // Toast targets the open dialog. Unmount it before choosing the destination.
        flushSync(close)
        toast("聊天已导出")
      }
    }}>
      <div className="grid">
        <label>文件格式
          <select value={o.format} onChange={(e) => set({ ...o, format: e.target.value as ExportOptions["format"] })}>
            <option value="md">Markdown</option>
            <option value="txt">纯文本 TXT</option>
            <option value="json">原始 JSON</option>
          </select>
        </label>
        <label>导出范围
          <select value={o.scope} onChange={(e) => set({ ...o, scope: e.target.value as ExportOptions["scope"] })}>
            <option value="all">整个聊天</option>
            <option value="recent">最近一段（间隔 30 分钟分段）</option>
            <option value="dates">指定日期</option>
          </select>
        </label>
        {o.scope === "dates" && <>
          <label>开始日期<input type="date" value={o.from || ""} onChange={(e) => set({ ...o, from: e.target.value })} /></label>
          <label>结束日期<input type="date" value={o.to || ""} onChange={(e) => set({ ...o, to: e.target.value })} /></label>
        </>}
        {o.format === "json" ? (
          <small className="full">包含房间信息、消息标识和联网记录，适合存档。图片只保留引用。</small>
        ) : <>
          {([["time", "日期和时间"], ["model", "模型名称"], ["quotes", "引用摘要"], ["links", "附上网页来源"]] as const)
            .map(([key, label]) => (
              <label className="toggle" key={key}>{label}
                <input type="checkbox" checked={!!o[key]} onChange={(e) => set({ ...o, [key]: e.target.checked })} />
              </label>
            ))}
          <small className="full">保留消息原文，图片仅显示占位符。分享前请检查正文中的私人信息。</small>
        </>}
      </div>
    </Modal>
  )
}
function Conversation({ ui, r }: { ui: UI; r: Room }) {
  const view = ui.data.views[r.id]
  const [firstUnread] = useState(view?.first)
  const [receipt, showReceipt] = useState<Message>()
  const [messages, set] = useState<Message[]>([]),
    [last, status] = useState<Round>(),
    [more, hasMore] = useState(false),
    [count, limit] = useState(70)
  const [members, panel] = useState(window.innerWidth > 1110),
    [input, type] = useState(""),
    [reply, quote] = useState<Message>(),
    [edit, editing] = useState<Message>()
  const [discussion, mode] = useState(""),
    [cost, fee] = useState(ui.data.settings.roundCost),
    [requests, maxReq] = useState(ui.data.settings.requests),
    [seconds, duration] = useState(ui.data.settings.seconds)
  const [only, pick] = useState<string[]>([]),
    [quota, cap] = useState(ui.data.settings.replies),
    [popup, menu] = useState(""),
    [debug, inspect] = useState<any[]>([]),
    [eventIndex, selectEvent] = useState(0),
    [query, search] = useState(""),
    [found, results] = useState<Message[]>([])
  const area = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    bottom = useRef(true),
    loading = useRef(0),
    [anchor, target] = useState(view?.anchor || view?.first || ""),
    prevHeight = useRef(0),
    [away, setAway] = useState(false)
  // The member column becomes an overlay at this breakpoint.
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 1110px)")
    const collapse = () => {
      if (narrow.matches) panel(false)
    }
    narrow.addEventListener("change", collapse)
    return () => narrow.removeEventListener("change", collapse)
  }, [])
  const savedDraft = useRef(input)
  useEffect(() => {
    let live = true
    const start = savedDraft.current
    call("getDraft", { key: r.id, story: r.story?.id }).then((text) => {
      if (live && savedDraft.current === start) {
        savedDraft.current = text
        type(text)
      }
    })
    return () => {
      live = false
    }
  }, [r.id, r.story?.id])
  const draftScene = useRef(r.story?.id)
  // Only follow a real viewport resize when the reader was already at the end.
  useLayoutEffect(() => {
    const el = scroll.current!
    const resize = new ResizeObserver(() => {
      if (bottom.current) el.scrollTop = el.scrollHeight
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  function updateDraft(text: string) {
    type(text)
    if (edit) return
    savedDraft.current = text
    if (ui.data.settings.drafts) void call("draft", { key: r.id, story: r.story?.id, text })
  }
  useLayoutEffect(() => {
    if (draftScene.current === r.story?.id) return
    draftScene.current = r.story?.id
    savedDraft.current = ""
    type(savedDraft.current)
    editing(undefined)
    quote(undefined)
    suggest(undefined)
    setPendingImage("")
  }, [r.story?.id])
  const chars = r.members.map((k) => ui.data.characters.find((c) => c.id === k)!).filter(Boolean)
  const running = ui.data.running[r.id]
  const available = (c: Character) => !r.story || (r.story.cast[c.id] ?? "在场") === "在场"
  const active = chars.filter(available)
  const unmutedActive = active.filter((c) => !r.muted.includes(c.id))
  const [mention, suggest] = useState<{ start: number; end: number; query: string; index: number }>()
  const [myAvatar, showMyAvatar] = useState(false)
  const [pendingImage, setPendingImage] = useState("")
  async function attachImageFile(file?: File) {
    if (!file) return
    try {
      setPendingImage(await prepareChatImage(file))
    } catch (err) {
      toast((err as Error).message)
    }
  }
  const mentionList = useRef<HTMLDivElement>(null)
  function lookup(el: HTMLTextAreaElement) {
    const end = el.selectionStart
    const match = el.value.slice(0, end).match(/[@＠]([^\s@＠，。！？、：；,.!?;:]*)$/u)
    if (!match || end !== el.selectionEnd) return suggest(undefined)
    const start = end - match[0].length
    if (/[\w.+-]$/.test(el.value.slice(0, start))) return suggest(undefined)
    suggest({ start, end, query: match[1].toLowerCase(), index: 0 })
  }
  type MentionItem =
    | { kind: "char"; id: string; char: Character }
    | { kind: "all"; id: "__all__"; name: string; count: number }
  const optionsForMention: MentionItem[] = mention
    ? [
        ...unmutedActive
          .filter((c) => [c.name, c.nick, c.aliases].some((s) => s?.toLowerCase().includes(mention.query)))
          .map((char): MentionItem => ({ kind: "char", id: char.id, char })),
        ...(r.kind === "group" &&
        unmutedActive.length >= 2 &&
        (!mention.query ||
          ["所有成员", "所有人", "全体成员", "全体", "all"].some((k) => k.includes(mention.query)))
          ? [{ kind: "all" as const, id: "__all__" as const, name: "所有成员", count: unmutedActive.length }]
          : []),
      ]
    : []
  const focusIndex = mention && optionsForMention.length ? mention.index % optionsForMention.length : 0
  const highlighted = optionsForMention[focusIndex]
  useLayoutEffect(() => {
    mentionList.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" })
  }, [highlighted?.id, mention?.query])
  function insert(text: string, start: number, end: number) {
    const next = input.slice(0, start) + text + input.slice(end)
    updateDraft(next)
    suggest(undefined)
    const el = area.current!
    el.focus()
    requestAnimationFrame(() => {
      if (el.value !== next) return
      el.setSelectionRange(start + text.length, start + text.length)
      if (text.endsWith("@")) lookup(el)
    })
  }
  function chooseMention(item: MentionItem) {
    if (!mention) return
    const label = item.kind === "all" ? "所有成员" : item.char.name
    insert("@" + label + (/\s/.test(input[mention.end] || "") ? "" : " "), mention.start, mention.end)
  }
  const changeStory = async (op: string, actor?: string, state?: string) => {
    await call("story", { key: r.id, op, actor, state })
    if (op !== "adjust") {
      menu("")
      pick([])
      mode("")
      quote(undefined)
      toast(
        op === "pause"
          ? "已暂停，当前是日常聊天"
          : op === "end" || op === "discard"
            ? "游戏已结束，恢复正常群聊"
            : "情景模拟已开启",
      )
    }
  }
  useEffect(() => {
    let valid = true
    call("history", { key: r.id, count, anchor }).then((x) => {
      if (valid) {
        loading.current = 1
        set(x.messages)
        hasMore(x.more)
        status(x.last)
        if (x.messages.length > count) limit(x.messages.length)
      }
    })
    return () => {
      valid = false
    }
  }, [ui.rev, count, anchor])
  const lastPosition = useRef("")
  const scrollTimer = useRef(0)
  function remember(el: HTMLDivElement) {
    if (document.hidden || !document.hasFocus()) return
    const box = el.getBoundingClientRect()
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    const rows = Array.from(el.querySelectorAll<HTMLElement>("article[id]"))
    const visible = atEnd
      ? rows.slice(-1)
      : rows.filter((n) => {
          const b = n.getBoundingClientRect()
          return b.bottom > box.top && b.top < box.bottom
        })
    const last = visible.at(-1)?.id.slice(3)
    const point = atEnd ? "" : visible[0]?.id.slice(3) || ""
    if (!last || lastPosition.current === last + ":" + point) return
    lastPosition.current = last + ":" + point
    void call("readPosition", { key: r.id, last, anchor: point })
  }
  useLayoutEffect(() => {
    const el = scroll.current!
    const focus = () => remember(el)
    window.addEventListener("focus", focus)
    return () => {
      clearTimeout(scrollTimer.current)
      window.removeEventListener("focus", focus)
      remember(el)
    }
  }, [])
  useLayoutEffect(() => {
    const el = scroll.current!
    if (anchor && !messages.length) {
      if (!loading.current) return
      target("")
      return
    }
    if (anchor) {
      const node = document.getElementById("msg" + anchor)
      if (node) {
        node.scrollIntoView({ block: anchor === view?.anchor || anchor === firstUnread ? "start" : "center" })
        node.animate([{ background: "var(--accent)" }, { background: "transparent" }], 1100)
        target("")
        bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 2
        setAway(!bottom.current)
      } else if (!more) {
        target("")
        toast("无法定位，消息可能已删除")
      }
    } else if (prevHeight.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current
      prevHeight.current = 0
    } else if (bottom.current) el.scrollTop = el.scrollHeight
    if (messages.length) remember(el)
  }, [messages])
  useEffect(() => {
    if (popup === "查找消息") {
      let on = true
      call("search", { key: r.id, query }).then((x) => {
        if (on) results(x)
      })
      return () => {
        on = false
      }
    }
  }, [query, popup])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "f") {
        e.preventDefault()
        menu("查找消息")
      }
      if (e.key === "Escape" && !document.querySelector("dialog")) {
        if (edit) type(savedDraft.current)
        quote(undefined)
        editing(undefined)
        if (running) call("cancel", r.id)
      }
    }
    window.addEventListener("keydown", keys)
    return () => window.removeEventListener("keydown", keys)
  }, [running, edit])
  const submitting = useRef(false)
  async function refreshTrace(clear = false) {
    const rows = await call("debug", clear ? { clear: r.id } : r.id)
    inspect([...rows].reverse())
    selectEvent(0)
  }
  function send(action: any) {
    bottom.current = true
    return call("send", { key: r.id, action })
  }
  async function submit() {
    if (submitting.current) return
    submitting.current = true
    try {
      await submitOnce()
    } finally {
      submitting.current = false
    }
  }
  async function submitOnce() {
    suggest(undefined)
    if (!input.trim() && (edit || !pendingImage)) return
    if (edit) await call("edit", { key: edit.id, text: input })
    else {
      if (discussion && cost <= 0) {
        menu("本回合设置")
        toast("请为讨论设置费用上限")
        return
      }
      await send({
        text: input,
        ...(pendingImage ? { image: pendingImage } : {}),
        reply: reply?.id,
        only,
        limit: quota,
        discussion,
        seconds,
        requests,
        cost,
      })
      mode("")
      setPendingImage("")
    }
    if (edit) type(savedDraft.current)
    else updateDraft("")
    quote(undefined)
    editing(undefined)
    pick([])
    cap(ui.data.settings.replies)
    area.current?.focus()
  }
  function action(op: string, m: Message) {
    if (op === "费用") showReceipt(m)
    if (op === "记住")
      ui.open("memories", {
        text: m.text,
        source: m.id,
        scope: "room",
        room: r.id,
        truth: m.author ? "AI 推断" : "用户陈述",
        kind: m.author ? "事件档案" : "用户偏好",
      })
    if (op === "引用") {
      if (edit) type(savedDraft.current)
      quote(m)
      editing(undefined)
      area.current?.focus()
    }
    if (op === "复制") call("copyText", m.text).then(() => toast("已复制"), () => {})
    if (op === "编辑") {
      editing(m)
      type(m.text)
      quote(undefined)
      setPendingImage("")
      area.current?.focus()
    }
    if (op === "重新生成" && confirm("用此角色当前绑定的模型重新生成？成功后将替换此条回复。"))
      send({ redo: m.id })
    if (op === "从此处分支") call("branch", m.id).then((key) => ui.select(key))
    if (op === "删除" && confirm("删除这条消息？")) call("edit", { key: m.id })
  }
  const memberNames = chars
    .filter((c) => only.includes(c.id))
    .map((c) => c.name)
    .join("、")
  useEffect(() => {
    pick((old) => old.filter((k) => r.members.includes(k) && !r.muted.includes(k)))
  }, [r.members.join(","), r.muted.join(",")])
  const close = () => menu("")
  const recent = messages.findLast((m) => m.state === "done" && !m.excluded && m.story === r.story?.id)
  const canFollow =
    recent &&
    active.some(
      (c) =>
        c.id !== recent.author &&
        !r.muted.includes(c.id) &&
        ui.data.providers.some(
          (p) => p.enabled && p.id === ui.data.profiles.find((m) => m.id === c.profile)?.provider,
        ),
    )
  const art = roomArt(r, ui)
  return (
    <>
      <section
        className={
          "conversation " + (art.key === "plain" ? "minimal" : "illustrated") + (art.shade ? " tinted" : "")
        }
        style={{ "--paint": art.shade } as React.CSSProperties}
      >
        <Watermark art={art} scroll={scroll} more={more} />
        <header className="chatTitle">
          <div className="grow">
            <h3>{r.name}</h3>
            <small>
              {running ? (
                <LiveStatus name={running} clock={ui.data.clocks[r.id]} />
              ) : r.kind === "group" ? (
                r.story ? (
                  "情景模拟 · " + active.length + "/" + chars.length + " 在场"
                ) : r.paused ? (
                  "日常聊天 · 游戏已暂停"
                ) : (
                  chars.length + " 位成员 · " + ui.data.settings.mode + "模式"
                )
              ) : (
                "一对一私聊"
              )}
            </small>
          </div>
          {r.kind === "group" && (
            <button
              className={r.story ? "storyActive" : ""}
              title="情景模拟"
              aria-label="情景模拟"
              onClick={() => menu("情景模拟")}
            >
              <Drama />
            </button>
          )}
          <DecorPicker ui={ui} r={r} />
          <button onClick={() => menu("查找消息")} title="查找消息 Ctrl+F">
            <Search />
          </button>
          <button onClick={() => menu("导出聊天")} title="导出聊天">
            <FileDown />
          </button>
          <button title="成员与设置" onClick={() => panel(!members)}>
            <PanelRight />
          </button>
        </header>
        {r.story && (
          <div className="storyStrip">
            <button title="调整在场状态" onClick={() => menu("情景模拟")}>
              <Drama /> {r.story.gm ? "GM · " : ""}在场 {active.length}/{chars.length}
            </button>
            <div>
              {chars
                .filter((c) => !available(c))
                .map((c) => (
                  <button key={c.id} onClick={() => menu("情景模拟")}>
                    {c.name} · {r.story!.cast[c.id]}
                  </button>
                ))}
              {active.length === chars.length && <small>全员在场</small>}
            </div>
            <button onClick={() => changeStory("end")}>结束游戏</button>
          </div>
        )}
        <div
          className="history"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget
            bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 2
            setAway(!bottom.current)
            clearTimeout(scrollTimer.current)
            scrollTimer.current = window.setTimeout(() => remember(el), 180)
          }}
        >
          {!more && <RoomCover art={art} />}
          {more && (
            <button
              className="load"
              onClick={() => {
                prevHeight.current = scroll.current!.scrollHeight
                limit(count + 100)
              }}
            >
              载入更早的消息
            </button>
          )}
          {!messages.length && (
            <div className="newRoom">
              <div className="assembled">
                {chars.slice(0, 6).map((c) => (
                  <Avatar c={c} key={c.id} size={54} />
                ))}
              </div>
              <h2>{r.name}</h2>
              <p>发一条消息，开始这段对话。</p>
            </div>
          )}
          {messages.map((m, i) => (
            <React.Fragment key={m.id}>
              {(!i || day(messages[i - 1]) !== day(m)) && (
                <div className="historyDay">
                  <span>{day(m)}</span>
                </div>
              )}
              {m.id === firstUnread && (
                <div className="historyDay unread">
                  <span>以下是未读消息</span>
                </div>
              )}
              <MessageItem
                present={r.members.includes(m.author)}
                voice={r.members.includes(m.author) && !!ui.data.media.actors[m.author]?.voice.enabled}
                key={m.id}
                m={m}
                c={ui.data.characters.find((c) => c.id === m.author)}
                userAvatar={ui.data.settings.userAvatar}
                onUserAvatar={() => showMyAvatar(true)}
                quoted={messages.find((x) => x.id === m.reply)}
                jump={target}
                action={action}
              />
            </React.Fragment>
          ))}
        </div>
        {away && (
          <button
            className="down"
            title="回到最新消息"
            onClick={() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: "smooth" })}
          >
            <ArrowDown />
          </button>
        )}
        {last &&
          !running &&
          (last.errors.length > 0 || last.state === "回合超时" || last.state === "异常退出") && (
            <div className="roundError">{last.errors.join(" · ") || last.state}</div>
          )}
        <MediaStatus ui={ui} room={r.id} />
        <div className="composer">
          {(reply || edit) && (
            <div className="replyBox">
              <Reply />
              {edit ? "编辑消息" : reply?.name + " · " + (reply?.text || "[图片]").slice(0, 64)}
              <i />
              <button
                onClick={() => {
                  if (edit) type(savedDraft.current)
                  quote(undefined)
                  editing(undefined)
                }}
              >
                <X />
              </button>
            </div>
          )}
          {pendingImage && !edit && (
            <div className="pendingImage">
              <img src={pendingImage} alt="待发送图片" />
              <span>待发送图片 · 已自动缩放至 1024px 内</span>
              <i />
              <button type="button" title="移除图片" onClick={() => setPendingImage("")}>
                <X />
              </button>
            </div>
          )}
          {highlighted && (
            <div
              ref={mentionList}
              className="mentionList"
              role="listbox"
              id="mention-list"
              aria-label="提到成员"
              onMouseDown={(e) => e.preventDefault()}
            >
              <div>
                提到成员 <small>↑ ↓ 选择　Enter 确定　Esc 关闭</small>
              </div>
              {optionsForMention.map((item, i) => (
                <button
                  type="button"
                  tabIndex={-1}
                  role="option"
                  id={"mention-" + i}
                  key={item.id}
                  aria-selected={i === focusIndex}
                  onClick={() => chooseMention(item)}
                >
                  {item.kind === "all" ? (
                    <>
                      <span className="mentionAll">
                        <UsersRound size={16} />
                      </span>
                      <b>所有成员</b>
                      <small>共 {item.count} 人</small>
                    </>
                  ) : (
                    <>
                      <Avatar c={item.char} size={30} />
                      <b>{item.char.name}</b>
                      {item.char.nick && item.char.nick !== item.char.name && <small>{item.char.nick}</small>}
                    </>
                  )}
                </button>
              ))}
            </div>
          )}
          <textarea
            aria-controls={highlighted ? "mention-list" : undefined}
            aria-autocomplete="list"
            aria-activedescendant={highlighted ? "mention-" + focusIndex : undefined}
            ref={area}
            placeholder="输入消息，@ 提到成员"
            value={input}
            onBlur={() => suggest(undefined)}
            onClick={(e) => lookup(e.currentTarget)}
            onPaste={(e) => {
              if (edit) return
              const items = e.clipboardData?.items
              if (!items) return
              for (const item of Array.from(items)) {
                if (item.type.startsWith("image/")) {
                  e.preventDefault()
                  void attachImageFile(item.getAsFile() || undefined)
                  return
                }
              }
            }}
            onChange={(e) => {
              updateDraft(e.target.value)
              lookup(e.target)
            }}
            onKeyUp={(e) => {
              if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) lookup(e.currentTarget)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                e.stopPropagation()
                return
              }
              if (highlighted && mention && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                if (["ArrowUp", "ArrowDown", "Enter", "Tab", "Escape"].includes(e.key)) {
                  e.preventDefault()
                  e.stopPropagation()
                  if (e.key === "Escape") suggest(undefined)
                  else if (e.key === "Enter" || e.key === "Tab") chooseMention(highlighted)
                  else
                    suggest({
                      ...mention,
                      index:
                        (focusIndex + optionsForMention.length + (e.key === "ArrowDown" ? 1 : -1)) %
                        optionsForMention.length,
                    })
                  return
                }
              }
              if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey && e.keyCode !== 229) {
                e.preventDefault()
                submit()
              }
            }}
          />
          <div className="bar">
            <button
              title="提到成员"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const el = area.current!
                if (highlighted) {
                  suggest(undefined)
                  return
                }
                insert(
                  /[\w.+-]$/.test(input.slice(0, el.selectionStart)) ? " @" : "@",
                  el.selectionStart,
                  el.selectionEnd,
                )
              }}
            >
              <AtSign />
            </button>
            {r.kind === "group" && unmutedActive.length >= 2 && (
              <button
                title="@所有成员"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const el = area.current!
                  const pos = el.selectionStart
                  const prefix = /[\w.+-]$/.test(input.slice(0, pos)) ? " " : ""
                  const suffix = /\s/.test(input[el.selectionEnd] || "") ? "" : " "
                  insert(prefix + "@所有成员" + suffix, pos, el.selectionEnd)
                }}
              >
                <UsersRound />
              </button>
            )}
            {!edit && (
              <label className="iconBtn" title="发送图片（也可直接 Ctrl+V 粘贴截图）">
                <ImagePlus />
                <input
                  hidden
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ""
                    void attachImageFile(file)
                  }}
                />
              </label>
            )}
            <RoomMedia ui={ui} room={r} />
            <button title="本回合设置" onClick={() => menu("本回合设置")}>
              <SlidersHorizontal />
              {only.length || quota !== ui.data.settings.replies ? quota + " 条" : ""}
            </button>
            {discussion && <small>{discussion}</small>}
            {memberNames && <small>仅 {memberNames}</small>}
            <i />
            {running ? (
              <button className="outline danger" onClick={() => call("cancel", r.id)}>
                <Square />
                停止
              </button>
            ) : (
              <small className="tip">Shift + Enter 换行</small>
            )}
            <button
              className="primary send"
              disabled={!input.trim() && (!!edit || !pendingImage)}
              onClick={() => submit()}
              title="发送 Enter"
            >
              <Send />
            </button>
          </div>
        </div>
      </section>
      {members && (
        <aside className="members">
          <header>
            <b>聊天成员</b>
            <i />
            <button title="编辑聊天" onClick={() => ui.open("rooms", r)}>
              <Settings2 />
            </button>
            <button title="收起" onClick={() => panel(false)}>
              <X />
            </button>
          </header>
          <div className="memberList">
            {chars.map((c) => {
              const m = ui.data.profiles.find((x) => x.id === c.profile),
                p = ui.data.providers.find((x) => x.id === m?.provider),
                muted = r.muted.includes(c.id)
              return (
                <div className="member" key={c.id}>
                  <button title="编辑角色" className="memberBio" onClick={() => ui.open("characters", c)}>
                    <Avatar c={c} size={33} />
                    <div className="grow">
                      <b>{c.name}</b>
                      <small title={p?.name + " · " + m?.model}>
                        {!available(c)
                          ? r.story!.cast[c.id]
                          : muted
                            ? "已禁言"
                            : !p?.enabled
                              ? "连接停用"
                              : m?.model}
                      </small>
                    </div>
                  </button>
                  <button
                    title={muted ? "解除禁言" : "暂时禁言"}
                    onClick={() =>
                      call("save", {
                        kind: "rooms",
                        value: {
                          ...r,
                          muted: muted ? r.muted.filter((x) => x !== c.id) : [...r.muted, c.id],
                        },
                      })
                    }
                  >
                    {muted ? <VolumeX /> : <Volume2 />}
                  </button>
                  <button
                    title="邀请这位成员发言"
                    disabled={!available(c) || muted || !p?.enabled || !!running}
                    onClick={() => send({ only: [c.id], limit: 1 })}
                  >
                    <MessageCirclePlus />
                  </button>
                </div>
              )
            })}
          </div>
          <div className="groupTools">
            <button className="outline" onClick={() => ui.open("rooms", r)}>
              <UsersRound />
              {r.kind === "group" ? "管理成员" : "编辑私聊"}
            </button>
            {r.kind === "group" && (
              <button
                className="outline"
                disabled={!!running || !canFollow}
                title="随机邀请一位在场且未禁言的其他成员"
                onClick={() => send({ more: true, limit: 1 })}
              >
                <Shuffle />
                随机接话
              </button>
            )}
          </div>
          <Postcard members={chars} art={art} key={art.key} />
          {ui.data.settings.debug && (
            <button
              onClick={async () => {
                await refreshTrace()
                menu("上下文预览")
              }}
            >
              <Braces />
              上下文预览
            </button>
          )}
        </aside>
      )}
      {receipt && <Receipt message={receipt} close={() => showReceipt(undefined)} />}
      {popup === "导出聊天" ? <ExportChat room={r.id} close={close} /> : popup && (
        <Modal title={popup} close={close} save={popup === "本回合设置" ? close : undefined} label="应用">
          {popup === "情景模拟" ? (
            <div className="storyPanel">
              <div className="storyIntro">
                <Drama />
                <div>
                  <h3>{r.story ? "本局阵容" : "以你所在的队伍为当前场景"}</h3>
                  <p>
                    仅在场成员可以发言。
                    {r.story?.gm
                      ? "GM 推进剧情，裁定在场状态并安排发言。"
                      : "默认本地判断。开局后可选 AI 主持。"}
                    可随时手动纠正。
                  </p>
                </div>
              </div>
              <Slots ui={ui} r={r} busy={!!running} close={close} />
              {r.story && (
                <button className="outline" disabled={!!running} onClick={() => changeStory("pause")}>
                  暂停游戏，回日常聊天
                </button>
              )}
              {r.paused && (
                <>
                  <p>暂停期间的聊天不会带入剧情。{r.paused.gm ? "继续将恢复本局 GM。" : ""}</p>
                  <button className="primary" disabled={!!running} onClick={() => changeStory("resume")}>
                    继续上次游戏
                  </button>
                  <button
                    disabled={!!running}
                    onClick={() => confirm("结束暂停的游戏？已保存的进度仍保留。") && changeStory("discard")}
                  >
                    结束暂停的游戏
                  </button>
                </>
              )}
              {r.story && <Director r={r} ui={ui} busy={!!running} />}
              {r.story ? (
                chars.map((c) => (
                  <label key={c.id} className="storyPerson">
                    <Avatar c={c} size={36} />
                    <b>{c.name}</b>
                    {r.muted.includes(c.id) && <small>已禁言</small>}
                    <select
                      aria-label={c.name + "的剧情状态"}
                      disabled={!!running}
                      value={r.story!.cast[c.id] || "在场"}
                      onChange={(e) => changeStory("adjust", c.id, e.target.value)}
                    >
                      {rolesInStory.map((role) => (
                        <option key={role}>{role}</option>
                      ))}
                    </select>
                  </label>
                ))
              ) : (
                <p>
                  点击下方按钮开启，再发送故事开场。也可以直接在群聊里说「开始情景模拟」或「我们来玩一个恐怖游戏」。
                </p>
              )}
              <p>
                例如「小岚独自去观测站」「白桦树失踪了」「小岚归队了」。集合只召回分队成员，死亡后可手动恢复在场，本地模式也支持明确叙述复活。
              </p>
              <p>
                本局独立记录，不写入日常记忆。说「游戏结束」或点击结束游戏即可恢复群聊，原本的禁言仍然有效。
              </p>
              <button
                hidden={!!r.paused}
                style={r.paused ? { display: "none" } : undefined}
                className={r.story ? "outline" : "primary"}
                disabled={!!running && !r.story}
                onClick={() => changeStory(r.story ? "end" : "start")}
              >
                {r.story ? "结束游戏" : "开始情景模拟"}
              </button>
            </div>
          ) : popup === "本回合设置" ? (
            <div className="grid">
              {r.kind === "group" && (
                <label>
                  本次方式
                  <select value={discussion} onChange={(e) => mode(e.target.value)}>
                    <option value="">日常聊天</option>
                    <option>旁听</option>
                    <option>独立讨论</option>
                  </select>
                </label>
              )}
              <label>
                临时发言上限
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={quota}
                  onChange={(e) => cap(Math.max(1, Math.min(50, Math.floor(+e.target.value))))}
                />
              </label>
              {discussion && (
                <>
                  <label>
                    最长秒数
                    <input
                      type="number"
                      min={1}
                      value={seconds}
                      onChange={(e) => duration(+e.target.value)}
                    />
                  </label>
                  <label>
                    最多请求次数
                    <input type="number" min={1} value={requests} onChange={(e) => maxReq(+e.target.value)} />
                  </label>
                  <label>
                    最高费用（必填）
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={cost}
                      onChange={(e) => fee(+e.target.value)}
                    />
                  </label>
                  <p className="full">
                    输入主题后发送。独立讨论先各自发言，再互相阅读。两种模式允许成员多次发言，仍受总发言数、时间、请求数及预算限制。建议至少给每人一次机会。
                  </p>
                </>
              )}
              <p className="full">只邀请选中的成员，留空交给调度器。</p>
              <ToggleList items={options(active)} values={only} set={pick} />
            </div>
          ) : popup === "查找消息" ? (
            <>
              <label className="find">
                <Search />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder="输入关键词"
                />
              </label>
              {found.map((m) => (
                <button
                  className="result"
                  key={m.id}
                  onClick={() => {
                    target(m.id)
                    close()
                  }}
                >
                  <small>
                    {m.name} · {date(m.time)}
                  </small>
                  {m.text.slice(0, 130)}
                </button>
              ))}
            </>
          ) : (
            ui.data.settings.debug && (
              <>
                <p>本地诊断包含聊天原文和人设，请勿直接分享。每个会话保留最近 32 个事件。</p>
                <button onClick={() => refreshTrace()}>刷新记录</button>{" "}
                <button onClick={() => refreshTrace(true)}>清空诊断</button>
                {debug.length ? (
                  <>
                    <select
                      aria-label="诊断事件"
                      style={{ width: "100%" }}
                      value={eventIndex}
                      onChange={(e) => selectEvent(Number(e.target.value))}
                    >
                      {debug.map((x, i) => (
                        <option key={x.序号} value={i}>
                          #{x.序号} {new Date(x.时间).toLocaleTimeString()} · {x.事件} {x.任务} {x.模型}{" "}
                          {x.状态}
                        </option>
                      ))}
                    </select>
                    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", userSelect: "text" }}>
                      {JSON.stringify(debug[eventIndex], null, 2)}
                    </pre>
                  </>
                ) : (
                  <p>还没有记录，发一条消息后再来看。</p>
                )}
              </>
            )
          )}
        </Modal>
      )}
      {myAvatar && (
        <Modal title="我的头像" close={() => showMyAvatar(false)}>
          <div className="identity full" style={{ justifyContent: "center", padding: "12px 0" }}>
            <Avatar c={{ name: "我", avatar: ui.data.settings.userAvatar }} size={72} />
            <label className="outline button">
              <Camera />
              上传头像
              <input
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ""
                  if (!file) return
                  try {
                    const userAvatar = await cropAvatar(file)
                    await call("settings", { ...ui.data.settings, userAvatar })
                    toast("头像已更新")
                    showMyAvatar(false)
                  } catch (err) {
                    toast((err as Error).message)
                  }
                }}
              />
            </label>
            {ui.data.settings.userAvatar && (
              <button
                onClick={async () => {
                  await call("settings", { ...ui.data.settings, userAvatar: "" })
                  toast("已移除头像")
                  showMyAvatar(false)
                }}
              >
                移除
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
