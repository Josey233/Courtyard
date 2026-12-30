import React, { useState, useEffect } from "react"
import { createRoot } from "react-dom/client"
import {
  Images,
  Activity,
  MessagesSquare,
  UsersRound,
  BookHeart,
  ChartNoAxesColumn,
  Settings2,
  Plug,
  PanelsTopLeft,
} from "lucide-react"
import { Frame, call, toast, Toast, type UI } from "./kit"
import { Editor, Characters, Connections } from "./editors"
import { Launcher, Memories, SettingsPage, UsagePage } from "./panels"
import { Chat } from "./chat"
import { QualityPage } from "./quality"
import type { Snapshot } from "../types"
import { Album, sceneOf } from "./art"
import "./style.css"
import "./storybook.css"
import "./reading.css"
import "./quality.css"
import "./media.css"
import "./comfort.css"
import "./choices.css"
import { Surge } from "./comfort"
import { Playback } from "./audio"
const pages = {
  聊天: Chat,
  角色: Characters,
  记忆: Memories,
  用量: UsagePage,
  检测: QualityPage,
  画册: Album,
  连接: Connections,
  设置: SettingsPage,
}
const icons = {
  聊天: MessagesSquare,
  角色: UsersRound,
  记忆: BookHeart,
  用量: ChartNoAxesColumn,
  检测: Activity,
  画册: Images,
  连接: Plug,
  设置: Settings2,
}
function App() {
  const [data, set] = useState<Snapshot>(),
    [page, go] = useState("聊天"),
    [room, select] = useState(""),
    [rev, tick] = useState(0),
    [modal, edit] = useState<{ kind: string; obj?: any }>()
  useEffect(() => {
    let timer = 0
    const refresh = async () => {
      timer = 0
      const d = await call<Snapshot>("state")
      set(d)
      tick((x) => x + 1)
      select((old) => old || d.rooms[0]?.id || "")
    }
    refresh()
    const off = window.courtyard.listen(() => {
      if (!timer) timer = window.setTimeout(refresh, 48)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = data?.settings.theme
    document.documentElement.dataset.scene = sceneOf(data?.settings.scene).key
  }, [data?.settings.theme, data?.settings.scene])
  if (!data) return null
  if (location.hash === "#launcher")
    return (
      <>
        <Launcher data={data} />
        <Toast />
      </>
    )
  const Page = pages[page as keyof typeof pages]
  const ui: UI = {
    data,
    // The notification refresh is batched. Reopening an edited profile immediately must
    // not rehydrate the stale selection while the confirmed save is in flight to the UI.
    profileSaved: (profile) => set((old) => old && ({
      ...old,
      profiles: old.profiles.map((x) => x.id === profile.id ? profile : x),
    })),
    rev,
    room,
    select,
    go,
    open: (kind, obj) => {
      if (kind === "rooms" && !data.characters.length) {
        go("角色")
        toast("先创建一位角色")
        return
      }
      if (kind === "characters" && !data.profiles.length) {
        go("连接")
        toast("先添加连接与模型配置")
        return
      }
      edit({ kind, obj })
    },
  }
  return (
    <>
      <Frame />
      <Playback />
      <Surge ui={ui} />
      <main>
        <nav>
          <span className="navJewel" aria-hidden="true">
            ✦
          </span>
          {(Object.keys(pages) as (keyof typeof pages)[]).map((key) => {
            const Icon = icons[key]
            return (
              <React.Fragment key={key}>
                {key === "连接" && <i />}
                <button className={page === key ? "active" : ""} onClick={() => go(key)}>
                  <Icon />
                  {key}
                </button>
              </React.Fragment>
            )
          })}
          <button title="打开启动器" onClick={() => call("launcher")}>
            <PanelsTopLeft />
            启动器
          </button>
        </nav>
        <Page ui={ui} />
      </main>
      {modal && <Editor ui={ui} {...modal} close={() => edit(undefined)} />}
      <Toast />
    </>
  )
}
window.addEventListener("unhandledrejection", (e) => {
  toast(e.reason?.message || "操作未完成")
  e.preventDefault()
})
createRoot(document.querySelector("#root")!).render(<App />)
