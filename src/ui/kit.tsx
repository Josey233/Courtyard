import { Face, findPortrait, Charm } from "./portraits"
import { createPortal } from "react-dom"
import React, { useEffect, useState, useRef, type ReactNode } from "react"
import { X, ChevronDown, Minus, Square, Check, Settings2 } from "lucide-react"
import type { Character, Snapshot } from "../types"
declare global {
  interface Window {
    courtyard: {
      call: (op: string, a?: unknown) => Promise<any>
      audio: (fn: (data: import("../media").AudioEvent) => void) => () => void
      listen: (cb: (k: string) => void) => () => void
    }
  }
}
export type UI = {
  data: Snapshot
  profileSaved: (profile: Snapshot['profiles'][number]) => void
  rev: number
  open: (kind: string, obj?: any) => void
  go: (page: string) => void
  select: (key: string) => void
  room: string
}
export function toast(text: string) {
  window.dispatchEvent(new CustomEvent("notice", { detail: text }))
}
export async function call<T = any>(op: string, a?: unknown): Promise<T> {
  const r = await window.courtyard.call(op, a)
  if (r.error) {
    toast(r.error)
    throw Error(r.error)
  }
  return r.value
}
export function Toast() {
  const [msg, set] = useState("")
  useEffect(() => {
    let timer: number
    const show = (e: any) => {
      set(e.detail)
      clearTimeout(timer)
      timer = window.setTimeout(() => set(""), /已保存$/.test(e.detail) ? 1900 : 4400)
    }
    window.addEventListener("notice", show)
    return () => window.removeEventListener("notice", show)
  }, [])
  return msg
    ? createPortal(
        <button className="toast" onClick={() => set("")}>
          {msg}
        </button>,
        document.querySelector("dialog[open]") || document.body,
      )
    : null
}
export const date = (n: number) =>
  new Date(n).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
export async function cropAvatar(file: File): Promise<string> {
  if (file.size > 3e6) throw Error("请选择 3 MB 内的图片")
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement("canvas")
    const size = Math.min(bitmap.width, bitmap.height)
    canvas.width = canvas.height = 256
    canvas
      .getContext("2d")!
      .drawImage(
        bitmap,
        (bitmap.width - size) / 2,
        (bitmap.height - size) / 2,
        size,
        size,
        0,
        0,
        256,
        256,
      )
    return canvas.toDataURL("image/webp", 0.92)
  } finally {
    bitmap.close()
  }
}
export async function prepareChatImage(file: File): Promise<string> {
  if (file.size > 15e6) throw Error("请选择 15 MB 内的图片")
  const bitmap = await createImageBitmap(file)
  try {
    const maxEdge = 1024
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height)
    const webp = canvas.toDataURL("image/webp", 0.88)
    return webp.startsWith("data:image/webp;") ? webp : canvas.toDataURL("image/jpeg", 0.88)
  } finally {
    bitmap.close()
  }
}
export function Avatar({ c, size = 42, title }: { c?: Partial<Character>; size?: number; title?: string }) {
  const name = title || c?.name || "我"
  const builtin = findPortrait(c?.portrait)
  const tone = [...(c?.id || name)].reduce((a, b) => a + b.charCodeAt(0), 0) % 5
  return (
    <span style={{ width: size, height: size, fontSize: size * 0.42 }} className={"avatar t" + tone}>
      {c?.avatar ? (
        <img src={c.avatar} />
      ) : builtin ? (
        <Face at={builtin.index} pose={builtin.pose} size={size} />
      ) : (
        Array.from(name)[0]
      )}
    </span>
  )
}
export function Frame({ launcher = false }: { launcher?: boolean }) {
  return (
    <div className={"frame " + (launcher ? "floating" : "")}>
      {!launcher && (
        <>
          <img src="logo.png" width="20" />
          <b>庭院</b>
          <span>COURTYARD</span>
        </>
      )}
      <i />
      <button title="最小化" onClick={() => call("min")}>
        <Minus />
      </button>
      {!launcher && (
        <button title="最大化 / 还原" onClick={() => call("max")}>
          <Square size={13} />
        </button>
      )}
      <button title="关闭" onClick={() => call("close")}>
        <X />
      </button>
    </div>
  )
}
export function Modal({
  title,
  actions,
  close,
  children,
  save,
  label = "保存",
  wide = false,
}: {
  title: string
  actions?: ReactNode
  close: () => void
  children: ReactNode
  save?: () => any
  label?: string
  wide?: boolean
}) {
  const [busy, set] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
    >
      <header>
        <h2>{title}</h2>
        <i />
        {actions}
        <button onClick={close} title="关闭">
          <X />
        </button>
      </header>
      <div className="sheet">{children}</div>
      {save && (
        <footer>
          <button className="outline" onClick={close}>
            取消
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              set(true)
              try {
                await save()
              } finally {
                set(false)
              }
            }}
          >
            <Check />
            {label}
          </button>
        </footer>
      )}
    </dialog>
  )
}
export function Fold({
  name,
  children,
  show = false,
}: {
  name: string
  children: ReactNode
  show?: boolean
}) {
  return (
    <details open={show}>
      <summary>
        <Settings2 />
        {name}
        <i />
        <ChevronDown />
      </summary>
      <div className="grid">{children}</div>
    </details>
  )
}
export type Item = [string, string]
export const options = (rows: { id: string; name: string }[]): Item[] => rows.map((x) => [x.id, x.name])
export function form(obj: any, set: (v: any) => void) {
  const patch = (key: string, value: any) => set({ ...obj, [key]: value })
  const f = (
    key: string,
    name: string,
    kind: "text" | "number" | "password" | "area" | "bool" | "large" | Item[] = "text",
    hint = "",
    full = false,
  ) => (
    <label
      key={key}
      className={
        (full || kind === "large" || kind === "area" ? "full " : "") + (kind === "bool" ? "toggle" : "")
      }
    >
      <span>{name}</span>
      {kind === "bool" ? (
        <input type="checkbox" checked={!!obj[key]} onChange={(e) => patch(key, e.target.checked)} />
      ) : Array.isArray(kind) ? (
        <select value={obj[key] ?? ""} onChange={(e) => patch(key, e.target.value)}>
          {kind.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      ) : kind === "area" || kind === "large" ? (
        <textarea
          className={kind}
          value={obj[key] ?? ""}
          placeholder={hint}
          onChange={(e) => patch(key, e.target.value)}
        />
      ) : (
        <input
          type={kind}
          autoComplete="off"
          step="any"
          value={obj[key] ?? ""}
          placeholder={hint}
          onChange={(e) =>
            patch(
              key,
              kind === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value,
            )
          }
        />
      )}
    </label>
  )
  return { f, patch }
}
export const opts = (...names: string[]): Item[] => names.map((x) => [x, x])
export function ToggleList({
  values,
  items,
  set,
}: {
  values: string[]
  items: Item[]
  set: (v: string[]) => void
}) {
  return (
    <div className="chips full">
      {items.map(([v, l]) => (
        <button
          className={values.includes(v) ? "chosen" : ""}
          key={v}
          onClick={() => set(values.includes(v) ? values.filter((x) => x !== v) : [...values, v])}
        >
          {values.includes(v) && <Check />}
          {l}
        </button>
      ))}
    </div>
  )
}
export function Header({ title, desc, children }: { title: string; desc: string; children?: ReactNode }) {
  return (
    <header className="pageHead">
      <Charm
        kind={
          title === "角色"
            ? "paw"
            : title === "记忆"
              ? "book"
              : title === "用量"
                ? "cup"
                : title === "设置"
                  ? "bow"
                  : title === "画册"
                    ? "rose"
                    : "star"
        }
        size={58}
      />
      <div>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      <i />
      {children}
    </header>
  )
}
export function Blank({ children }: { children: ReactNode }) {
  return <div className="blank">{children}</div>
}
