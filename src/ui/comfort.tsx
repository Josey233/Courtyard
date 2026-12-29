import { useEffect, useState } from "react"
import { BookOpen, X, BookmarkPlus, ReceiptText, Trash2 } from "lucide-react"
import { Modal, call, toast, date, type UI } from "./kit"
import type { Message, Usage, Room } from "../types"

import { cacheNote, cacheStats } from "../cacheUsage"
export function Guide() {
  const [open, set] = useState(false)
  return (
    <>
      <button title="新手指引" onClick={() => set(true)}>
        <BookOpen />
        新手指引
      </button>
      {open && (
        <Modal title="第一次来庭院" close={() => set(false)}>
          <div className="quickGuide">
            {[
              [
                "连接一个模型",
                "进入聊天后点「连接 → 添加连接」。填服务商给你的地址、密钥和模型 ID，保存后点「调用测试」。",
              ],
              [
                "给角色取个名字",
                "在「角色」里建一位角色，选刚才的模型。性格写一句就够，比如“爱看推理小说，偶尔讲冷笑话”。",
              ],
              [
                "发出第一条消息",
                "点「聊天」旁的 +，选一个人私聊，或选几个人建群。输入 @ 后用 ↑ ↓ 选人，按回车确认。",
              ],
            ].map(([name, desc], i) => (
              <section key={name}>
                <b>{i + 1}</b>
                <div>
                  <strong>{name}</strong>
                  <p>{desc}</p>
                </div>
              </section>
            ))}
            <small>用云端模型时，每个角色回复都会调用服务。先用一个角色试试，画图和语音默认关闭。</small>
            <button className="primary" onClick={() => set(false)}>
              知道了
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
export function KeyHint({ id }: { id: string }) {
  const [hint, set] = useState("")
  useEffect(() => {
    let live = true
    call("keyHint", id)
      .then((x) => {
        if (live) set(x)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id])
  return hint ? <small title="只显示 API Key 末六位，便于和账单对照"> · {hint}</small> : null
}
export function Surge({ ui }: { ui: UI }) {
  const [hidden, hide] = useState("")
  const w = ui.data.warning
  if (!w || w.id === hidden) return null
  return (
    <aside className="surge">
      <button
        onClick={() => {
          ui.go("用量")
          hide(w.id)
        }}
      >
        用量提醒　{w.text}　查看
      </button>
      <button title="关闭提醒" onClick={() => hide(w.id)}>
        <X />
      </button>
    </aside>
  )
}
function Amount({ rows }: { rows: Usage[] }) {
  const cost = rows.reduce((n, u) => n + u.cost, 0),
    unknown = rows.filter((u) => u.unknown).length
  return (
    <>
      {unknown === rows.length
        ? "单价未知"
        : "≈ " + Number(cost.toFixed(6)) + (unknown ? "（另有 " + unknown + " 次未计价）" : "")}
    </>
  )
}
export function Receipt({ message, close }: { message: Message; close: () => void }) {
  const [rows, set] = useState<Usage[]>()
  useEffect(() => {
    call("charges", message.id).then(set)
  }, [message.id])
  const direct = rows?.filter((x) => x.message === message.id && x.round === message.round) || []
  return (
    <Modal title="费用与调用来源" close={close}>
      {!rows ? (
        "读取中…"
      ) : !rows.length ? (
        "这条消息没有关联的调用记录。"
      ) : (
        <div className="receipt">
          {direct.length > 0 && (
            <b>
              这条消息 · <Amount rows={direct} />
            </b>
          )}
          <div>
            本轮共 {rows.length} 次请求 · <Amount rows={rows} />
          </div>
          {rows.map((x) => (
            <section key={x.id}>
              <strong>
                {direct.includes(x) ? "本条 · " : ""}
                {x.task}　{x.actor || "系统"} · <Amount rows={[x]} />
              </strong>
              <p>
                {x.connection} · {x.model} · {x.status}
              </p>
              <small>
                {date(x.time)}　
                {x.units != null
                  ? x.units + (x.task === "语音" ? " 字" : " 张")
                  : (x.estimated ? "估算 " : "") + "输入 " + x.input + " / 输出 " + x.output + " tokens"}
              </small>
              {x.task === "聊天" && x.status === "成功" && (
                <small>
                  　
                  {cacheStats([x]).reported
                    ? "缓存读取 " + x.cached.toLocaleString() + " tokens · " + cacheStats([x]).rate
                    : "未上报缓存用量"}
                  {cacheNote(x) && <small>{cacheNote(x)}</small>}
                </small>
              )}
            </section>
          ))}
          <small>
            费用按本机填写的价格估算，包含重试。小收据和用量页都不显示已删除连接，预算保留原有消耗。
          </small>
        </div>
      )}
    </Modal>
  )
}
export function MessageTools({ m, action }: { m: Message; action: (op: string, m: Message) => void }) {
  return (
    <>
      {!m.story && m.state === "done" && (
        <button title="记住这条" onClick={() => action("记住", m)}>
          <BookmarkPlus />
        </button>
      )}
      {m.round && (
        <button title="费用与调用来源" onClick={() => action("费用", m)}>
          <ReceiptText />
        </button>
      )}
    </>
  )
}
export function Slots({ ui, r, busy, close }: { ui: UI; r: Room; busy: boolean; close: () => void }) {
  const [slots, set] = useState<{ id: string; name: string; count: number; at: number }[]>([])
  const [label, name] = useState("")
  const request = (op: string, value = "") => call("slots", { key: r.id, op, value })
  const refresh = () => request("list").then(set)
  useEffect(() => {
    void refresh()
  }, [r.id])
  if (!slots.length && !r.story) return null
  return (
    <details className="gameSlots">
      <summary>游戏存档 · {slots.length}</summary>
      <p>读取会另开群聊，保留原进度。只复制本局消息、阵容和角色状态，GM 需要重新启用。</p>
      {r.story && (
        <div>
          <input
            placeholder="存档名，可留空"
            maxLength={48}
            value={label}
            onChange={(e) => name(e.target.value)}
          />
          <button
            className="outline"
            disabled={busy}
            onClick={async () => {
              await request("save", label)
              name("")
              await refresh()
              toast("已保存本局进度")
            }}
          >
            保存进度
          </button>
        </div>
      )}
      {slots.map((x) => (
        <div key={x.id}>
          <span>
            {x.name}
            <small>
              {date(x.at)} · {x.count} 条
            </small>
          </span>
          <button
            className="outline"
            disabled={busy}
            onClick={async () => {
              const k = await request("load", x.id)
              close()
              ui.select(k)
            }}
          >
            读取
          </button>
          <button
            title="删除存档"
            disabled={busy}
            onClick={async () => {
              if (confirm("删除这份存档？已经打开的群聊会保留。")) {
                await request("delete", x.id)
                await refresh()
              }
            }}
          >
            <Trash2 />
          </button>
        </div>
      ))}
    </details>
  )
}
export function day(m: Message) {
  const d = new Date(m.time),
    now = new Date(),
    y = new Date(now)
  y.setDate(now.getDate() - 1)
  return d.toDateString() === now.toDateString()
    ? "今天"
    : d.toDateString() === y.toDateString()
      ? "昨天"
      : d.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "short" })
}
