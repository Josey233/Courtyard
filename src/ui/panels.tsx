import { useEffect, useState } from "react"
import {
  Plus,
  Pin,
  Search,
  Archive,
  FileDown,
  Trash2,
  TextQuote,
  FolderOpen,
  HardDrive,
  ShieldCheck,
  Power,
  RotateCcw,
  RefreshCw,
  Database,
  Check,
  ChevronRight,
  Settings2,
  BookOpen,
  ArrowRight,
  Sun,
  Moon,
  Camera,
} from "lucide-react"
import {
  Avatar,
  cropAvatar,
  call,
  Modal,
  Fold,
  form,
  options,
  opts,
  toast,
  Header,
  Blank,
  date,
  type UI,
  type Item,
  Frame,
} from "./kit"
import { cacheDetails, cacheNote, cacheStats, modelGroups, modelKey, usageSince, visibleRate } from "../cacheUsage"
import { isDynamic } from "../types"
import type { Memory, Settings, Usage, Snapshot, Message } from "../types"
import { Banner, SceneOptions } from "./art"
function Basics({
  v,
  set,
  showAvatar = true,
}: {
  v: Settings
  set: (s: Settings) => void
  showAvatar?: boolean
}) {
  const { f, patch } = form(v, set)
  return (
    <>
      {showAvatar && (
        <div className="identity full">
          <Avatar c={{ name: "我", avatar: v.userAvatar }} size={65} />
          <label className="outline button">
            <Camera />
            上传我的头像
            <input
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (!file) return
                try {
                  patch("userAvatar", await cropAvatar(file))
                } catch (err) {
                  toast((err as Error).message)
                }
              }}
            />
          </label>
          {v.userAvatar && <button onClick={() => patch("userAvatar", "")}>移除</button>}
        </div>
      )}
      <label className="full">
        外观
        <div className="chips">
          {["浅色", "深色"].map((x, i) => (
            <button key={x} className={v.theme === x ? "chosen" : ""} onClick={() => patch("theme", x)}>
              {i ? <Moon /> : <Sun />}
              {x}
            </button>
          ))}
        </div>
      </label>
      <div className="full">
        <b>庭院风景</b>
        <SceneOptions value={v.scene} choose={(key) => patch("scene", key)} />
      </div>
      {f("wallpaper", "默认显示聊天背景", "bool")}
      {f("auto", "启动后自动进入聊天", "bool")}
      {f("backup", "每日自动备份", "bool")}
      {f("minTray", "最小化到托盘", "bool")}
      {f("tray", "关闭时保留后台服务", "bool")}
    </>
  )
}
import { Guide } from "./comfort"
function UpdateButton({ version }: { version: string }) {
  const [open, show] = useState(false),
    [status, report] = useState(""),
    [pending, setPending] = useState(false)
  const [asset, setAsset] = useState<{ version: string; size: number } | null>(null)
  useEffect(() => {
    if (!pending) return
    const id = setInterval(
      () =>
        void call<string>("updateStatus").then((t) => {
          if (t) report(t)
        }),
      300,
    )
    return () => clearInterval(id)
  }, [pending])
  async function run(install = false) {
    show(true)
    setPending(true)
    report(install ? "准备下载…" : "正在检查更新…")
    try {
      if (install) {
        await call("installUpdate", asset?.version)
        return
      }
      setAsset(null)
      const info = await call("checkUpdate")
      setAsset(info)
      report(
        info
          ? "发现新版本 v" + info.version + " · " + Math.ceil(info.size / 1048576) + " MB"
          : "当前已是最新正式版",
      )
    } catch (e) {
      report((e as Error).message + "。可稍后重试。")
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <button title={"当前版本 v" + version} onClick={() => run()}>
        <RefreshCw />
        检查更新
      </button>
      {open && (
        <Modal
          title={"庭院 · 当前版本 v" + version}
          close={() => {
            if (!pending) show(false)
          }}
        >
          <p role="status">{status}</p>
          {asset && (
            <p>
              请先保存未提交的修改。下载并校验后，庭院会自动退出、替换程序并重新启动。聊天记录、人设和 API
              配置会保留。
            </p>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            {pending ? (
              <button
                className="outline"
                disabled={status.includes("重启")}
                onClick={() => call("cancelUpdate")}
              >
                取消
              </button>
            ) : (
              <>
                <button className="outline" onClick={() => show(false)}>
                  关闭
                </button>
                {asset && (
                  <button className="primary" onClick={() => run(true)}>
                    下载并重启更新
                  </button>
                )}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
export function Launcher({ data }: { data: Snapshot }) {
  const [v, set] = useState<Settings | null>(null),
    [busy, loading] = useState(false)
  async function start(op: string) {
    loading(true)
    try {
      await call(op)
    } finally {
      loading(false)
    }
  }
  return (
    <div className="launch">
      <Frame launcher />
      <Banner scene={data.settings.scene} />
      <section className="launchPanel">
        <div className="launchRow">
          <div className="brand">
            <img src="logo.png" alt="" width={63} />
            <div>
              <h1>
                庭院 <span>✦</span>
              </h1>
              <small>COURTYARD</small>
            </div>
          </div>
          <div className="launchCopy">
            <h2>{data.ready ? "庭院已就绪" : "欢迎回到庭院"}</h2>
            <div className="status">
              <span className={"dot " + (data.ready ? "on" : "")} />
              本地服务{busy ? "正在切换" : data.ready ? "运行中" : "未启动"}
              <i />
              {data.ready && (
                <>
                  <button title="重启服务" onClick={() => start("restart")}>
                    <RotateCcw />
                    重启
                  </button>
                  <button title="停止服务" onClick={() => start("stop")}>
                    <Power />
                    停止
                  </button>
                </>
              )}
            </div>
          </div>
          <button
            className="primary launchBtn"
            disabled={busy}
            onClick={() => start(data.ready ? "enter" : "start")}
          >
            {data.ready ? "进入聊天" : "启动服务并进入聊天"}
            <ArrowRight />
          </button>
        </div>
        {data.error && <p className="warn">{data.error}</p>}
        <div className="utilities">
          <Guide />
          <UpdateButton version={data.version} />
          <button onClick={() => set(data.settings)}>
            <Settings2 />
            基础设置
          </button>
          <button onClick={() => call("folder")}>
            <FolderOpen />
            数据目录
          </button>
          <button onClick={() => call("folder", "log")}>
            <BookOpen />
            日志
          </button>
          <i />
          <small>v{data.version}</small>
          <button className="exit" onClick={() => call("quit")}>
            <Power /> 完全退出
          </button>
        </div>
      </section>
      {v && (
        <Modal
          title="基础设置"
          close={() => set(null)}
          save={async () => {
            await call("prefs", v)
            set(null)
          }}
        >
          <div className="grid">
            <Basics v={v} set={set} showAvatar={false} />
          </div>
        </Modal>
      )}
    </div>
  )
}
export function SettingsPage({ ui }: { ui: UI }) {
  const [v, set] = useState(ui.data.settings)
  const { f } = form(v, set)
  const models: Item[] = [["", "不启用 · 本地处理"], ...options(ui.data.profiles)]
  return (
    <div className="page narrow">
      <Header title="设置" desc="设置保存在本机。费用按你填写的统一币种估算。">
        <UpdateButton version={ui.data.version} />
        <button className="outline" onClick={() => call("launcher")}>
          启动器
        </button>
        <button
          className="primary"
          onClick={async () => {
            await call("settings", v)
            toast("设置已保存")
          }}
        >
          <Check />
          保存设置
        </button>
      </Header>
      <div className="grid">
        <Basics v={v} set={set} />
        <Fold name="日常聊天">
          {f("autoSearch", "允许角色自主联网", "bool")}
          {v.autoSearch && (
            <div className="full chips">
              {ui.data.characters.map(({ id, name }) => {
                const allowed = !v.offlineActors.includes(id)
                return (
                  <button
                    key={id}
                    aria-label={"允许" + name + "联网"}
                    aria-pressed={allowed}
                    className={allowed ? "chosen" : "outline"}
                    onClick={() =>
                      set({
                        ...v,
                        offlineActors: allowed
                          ? [...v.offlineActors, id]
                          : v.offlineActors.filter((x) => x !== id),
                      })
                    }
                  >
                    {allowed && <Check size={14} />}
                    {name}
                  </button>
                )
              })}
            </div>
          )}
          <small className="full">
            选中的角色可用各自模型的原生搜索，自己决定何时查、查什么。搜索词可能包含聊天中的私人信息，多人检索可能分别计费。仅支持部分官方连接。
          </small>
          <p className="full">
            隔一阵再聊会收起无关的旧话题。需要接上文时，角色可以多用一次请求回看。引用原消息可直接接着聊。跑团和独立讨论沿用各自规则。
          </p>
          {f("gaps", "感知发言间隔", "bool")}
          {f("rhythm", "延续话题与语气", "bool")}
          {f("varied", "鼓励直接和群友聊", "bool")}
          {f("casual", "允许闲聊短评", "bool")}
          {f("drafts", "本机保存草稿", "bool")}
          <small className="full">关闭并保存会清空本机现有草稿。</small>
        </Fold>
        <Fold name="群聊调度与回合限制" show>
          {f("mode", "调度模式", opts("经济", "自然", "高自主"))}
          {f("judge", "可选调度模型", models)}
          {f("replies", "每回合发言上限", "number")}
          {f("each", "每人发言上限", "number")}
          {f("requests", "每回合请求上限（含重试）", "number")}
          {f("seconds", "回合限时 / 秒", "number")}
          {f("consecutive", "允许连续发言", "bool")}
          <small className="full">
            自然聊天中，调度模型推荐人选，发言积极性与插话倾向也参与选择。每人上限设为
            2、关闭连续发言，同一个人就能隔着别人再接话。明确要求全员参加的游戏会临时放宽本轮人数和请求上限。
          </small>
        </Fold>
        <Fold name="费用与请求预算">
          <p className="full">0 表示不限。费用上限需先配置价格。单角色预算在角色编辑页设置。</p>
          {f("dayCost", "每日费用", "number")}
          {f("monthCost", "每月费用", "number")}
          {f("roundCost", "每回合费用", "number")}
          {f("dayRequests", "每日请求次数", "number")}
          {f("surge", "5 分钟用量提醒 · 0 关闭", "number")}
          <small className="full">
            每个连接单独统计。填 20 表示达到 20 次请求或 20 万 tokens 时提醒。只统计庭院的请求，不自动停止。
          </small>
        </Fold>
        <Fold name="长期记忆与辅助模型">
          <p className="full">
            辅助模型可选。启用后会把相应的聊天资料发送到所选连接，并计入请求和费用。向量支持 OpenAI 兼容和
            Gemini 原生协议。
          </p>
          {f("autoMemory", "自动提取记忆", "bool")}
          {f("dynamics", "角色动态状态（本地）", "bool")}
          <small className="full">
            自动提取开启时，角色可从自己的发言中留下近况。关闭动态状态后停止更新和调用，已有内容保留。
          </small>
          {f("onEnd", "在回合结束时提取", "bool")}
          {f("every", "累计消息数触发", "number")}
          {f("minutes", "间隔分钟（回合后检查）", "number")}
          {f("extract", "记忆提取模型", models)}
          {f("digest", "历史摘要模型", models)}
          {f("embed", "Embedding 模型", models)}
          {f("recall", "按话题检索条数", "number")}
          <small className="full">每轮带上的固定记忆不占检索条数，仍共用记忆预算。设为 0 关闭记忆检索。</small>
        </Fold>
        <Fold name="上下文与调试">
          {f("contextMode", "上下文模式", opts("日常", "经济", "长上下文"))}
          {f("input", "输入预算 / tokens", "number")}
          {f("recent", "近期原文", "number")}
          {f("summary", "历史摘要", "number")}
          {f("memory", "记忆预算", "number")}
          {f(
            "debug",
            "开发诊断 · 在聊天成员栏查看最近请求（含人设、对话及记忆，仅保留在内存，关闭清空）",
            "bool",
          )}
        </Fold>
      </div>
      <h3 className="sub">资料与备份</h3>
      <p className="path">{ui.data.path}</p>
      <div className="tools">
        <button className="outline" onClick={() => call("folder")}>
          <FolderOpen />
          资料目录
        </button>
        <button
          className="outline"
          onClick={async () => {
            await call("backup")
            toast("已备份并通过完整性检查")
          }}
        >
          <Archive />
          立即备份
        </button>
        <button className="outline" onClick={() => call("folder", "backup")}>
          备份目录
        </button>
        <button className="outline" onClick={() => call("restore")}>
          <RotateCcw />
          恢复备份
        </button>
        <button className="outline" onClick={() => call("migrate")}>
          <HardDrive />
          迁移资料
        </button>
        <button className="outline" onClick={async () => toast("数据库完整性 · " + (await call("check")))}>
          <ShieldCheck />
          检查完整性
        </button>
        <button
          className="outline"
          onClick={async () => {
            const done = await call("cleanDeleted")
            if (done) toast("清理完成 · " + done.count + " 项删除记录 · 同步 " + done.backups + " 份备份")
          }}
        >
          <Trash2 />
          一键清理已删内容
        </button>
        <button className="outline" onClick={() => {
          if (confirm("将导出所有聊天、私聊、完整角色卡和记忆，文件包含私人信息。确认继续？"))
            call("export", { kind: "all" })
        }}>
          <FileDown />
          导出全部聊天、角色卡与记忆
        </button>
      </div>
      <p>迁移会保留旧资料。JSON 导出含私聊原文，请妥善保存。</p>
      <div className="tools">
        <button className="outline" onClick={() => call("cancel")}>
          停止所有生成
        </button>
        <button className="outline" onClick={() => call("quit")}>
          <Power /> 完全退出
        </button>
      </div>
    </div>
  )
}
export function Memories({ ui }: { ui: UI }) {
  const [states, tab] = useState(false),
    [actor, choose] = useState(""),
    [past, history] = useState(false)
  const [items, set] = useState<Memory[]>([]),
    [q, search] = useState(""),
    [source, view] = useState<Message>(),
    [room, select] = useState(ui.room)
  useEffect(() => {
    call("memories").then(set)
  }, [ui.rev])
  const nameOf = (id: string) => ui.data.characters.find((c) => c.id === id)?.name || "已移除角色"
  const filtered = items.filter(
    (x) =>
      isDynamic(x) === states &&
      (!states ||
        ((!room || x.room === room) &&
          (!actor || x.owner === actor) &&
          (past || (x.valid && (!x.expires || x.expires > Date.now()))))) &&
      (x.text + x.kind + x.truth + (x.owner ? nameOf(x.owner) : "")).includes(q),
  )
  const label = (m: Memory) =>
    m.scope === "global"
      ? "全局共享"
      : m.scope === "private"
        ? "仅私聊 · " + (ui.data.characters.find((c) => c.id === m.owner)?.name || "已移除角色")
        : ui.data.rooms.find((x) => x.id === m.room)?.name ||
          ui.data.dissolved.find((x) => x.id === m.room)?.name ||
          "已删除 · " + (ui.data.retained.find((x) => x.id === m.room)?.name || "原聊天")
  return (
    <div className="page">
      <Header title="记忆" desc="固定重要细节，核对来源，管理谁能看到它。">
        {!states && (
          <button className="primary" onClick={() => ui.open("memories")}>
            <Plus />
            添加记忆
          </button>
        )}
      </Header>
      <div className="chips">
        <button className={!states ? "chosen" : "outline"} onClick={() => tab(false)}>
          记忆库
        </button>
        <button className={states ? "chosen" : "outline"} onClick={() => tab(true)}>
          角色近况
        </button>
      </div>
      {states && (
        <>
          <p>
            {!ui.data.settings.dynamics
              ? "已暂停更新和调用。"
              : !ui.data.settings.autoMemory
                ? "自动提取已关闭。"
                : ""}
            近况只给当前聊天里的角色本人参考。群里的原话大家仍能看到。点内容可修改，固定后仍会到期。
          </p>
          <div className="tools">
            <select
              aria-label="筛选角色"
              style={{ width: 200 }}
              value={actor}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">全部角色</option>
              {ui.data.characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <label className="toggle">
              显示过期与旧状态
              <input type="checkbox" checked={past} onChange={(e) => history(e.target.checked)} />
            </label>
          </div>
        </>
      )}
      <div className="tools">
        <label className="find">
          <Search />
          <input placeholder="搜索内容、类别或性质" value={q} onChange={(e) => search(e.target.value)} />
        </label>
        <i />
        {!states && (
          <>
            <button
              className="outline"
              title="包含所有聊天的记忆和角色近况"
              onClick={() =>
                confirm("导出全部记忆和所有角色近况？文件包含私人内容，请妥善保管。") &&
                call("export", { kind: "memories" })
              }
            >
              <FileDown />
              导出
            </button>
            <button
              className="outline"
              onClick={async () => {
                await call("index")
                toast("本地索引已重建")
              }}
            >
              <Database />
              重建索引
            </button>
          </>
        )}
      </div>
      <div className="tools">
        <select style={{ width: 210 }} value={room} onChange={(e) => select(e.target.value)}>
          <option value="">{states ? "全部聊天" : "选择聊天"}</option>
          {ui.data.rooms.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <button
          disabled={!room}
          onClick={async () => {
            if (confirm("从此聊天全部原文重新提取记忆和已开启的角色近况？已配置的辅助模型可能产生费用。")) {
              await call("extract", room)
              toast("提取完成")
            }
          }}
        >
          <RefreshCw />
          重新提取
        </button>
        <i />
        <small>
          {filtered.length} 条{states ? "近况" : "记忆"}
        </small>
      </div>
      {!filtered.length && (
        <Blank>
          {states ? "还没有匹配的近况。只有角色明确表达感受、偏好或想法时才可能出现。" : "还没有匹配的记忆。"}
        </Blank>
      )}
      {filtered.map((m) => (
        <div
          key={m.id}
          className={"line mem " + (!m.valid || (m.expires && m.expires <= Date.now()) ? "disabled" : "")}
        >
          <button
            className={m.pinned ? "text" : ""}
            title="固定后相关时优先，点开记忆可设为每轮带上"
            onClick={() => call("save", { kind: "memories", value: { ...m, pinned: !m.pinned } })}
          >
            <Pin />
          </button>
          <div className="grow clickable" onClick={() => ui.open("memories", m)}>
            <p>
              {label(m)}　·　{m.kind}　·　{m.truth}　·　{date(m.updated)}
              {states && m.people[0] ? " · 对" + nameOf(m.people[0]) : ""}
              {states && !m.auto ? " · 手动修订" : ""}
              {m.pinned && m.always ? " · 每轮带上" : ""}
              {!states && m.auto ? (m.provenance === "extract" ? " · 原话摘录" : " · 自动记录") : ""}
              {m.expires ? (m.expires <= Date.now() ? " · 已过期" : " · 到期 " + date(m.expires)) : ""}
              {m.owner ? " · " + (ui.data.characters.find((c) => c.id === m.owner)?.name || "指定角色") : ""}
            </p>
            <div>{m.text}</div>
          </div>
          {m.source && (
            <button
              title="原始来源"
              onClick={async () => {
                const msg = await call("source", m.source)
                if (msg) view(msg)
                else toast("来源已删除")
              }}
            >
              <TextQuote />
            </button>
          )}
          <button
            disabled={states && m.truth === "已过时"}
            onClick={() => call("save", { kind: "memories", value: { ...m, valid: !m.valid } })}
          >
            {m.valid ? "禁用" : "启用"}
          </button>
          <button
            title="删除"
            onClick={() => confirm("删除这条记忆？") && call("remove", { kind: "memories", key: m.id })}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      {source && (
        <Modal title={source.name + " · " + date(source.time)} close={() => view(undefined)}>
          <pre>{source.text}</pre>
        </Modal>
      )}
    </div>
  )
}
const dimensions = {
  connection: "连接",
  vendor: "服务商",
  model: "模型",
  actor: "角色",
  roomName: "聊天室",
  date: "日期",
  round: "回合",
  task: "任务",
  id: "单次请求",
}
type Dim = keyof typeof dimensions
function CacheReport({
  rows,
  choose,
  selected,
}: {
  rows: Usage[]
  choose: (key: string) => void
  selected: string
}) {
  const d = cacheDetails(rows)
  const c = cacheStats(rows.filter((u) => u.task === "聊天"))
  const groups = modelGroups(rows).filter((x) => x.stats.total)
  const fmt = (n: number) => (c.reported ? n.toLocaleString() : "—")
  return (
    <section className="cacheReport" aria-label="聊天缓存分析">
      <div className="cacheMetrics">
        <div>
          <small>聊天缓存命中率{c.unknown ? " · 数据不全" : ""}</small>
          <strong>{visibleRate(c)}</strong>
          {c.unknown > 0 && c.reported > 0 && <small>仅已上报样本 {c.rate}</small>}
          {c.confirmed !== "—" && <progress aria-label="已确认命中占比" value={c.hits} max={c.totalInput} />}
        </div>
        <div>
          <small>已确认命中 / 未命中 tokens</small>
          <strong>
            {fmt(c.hits)} / {fmt(c.misses)}
          </strong>
          <small>可统计输入 {fmt(c.input)}</small>
        </div>
        <div>
          <small>已上报中有命中的请求</small>
          <strong>{c.requestRate}</strong>
          <small>
            {c.hitRequests} / {c.reported} 次已上报
          </small>
        </div>
        <div>
          <small>缓存用量上报</small>
          <strong>
            {c.reported} / {c.total} 次
          </strong>
          <small>未上报 {c.unknown} 次</small>
        </div>
      </div>
      {c.total > 0 && (
        <details className="cacheExtra" open={!!selected}>
          <summary>
            写入与费用{d.count > 0 ? " · 已写入 " + d.writes.toLocaleString() + " tokens" : ""}
          </summary>
          <p>
            {d.count ? "共 " + d.count + " 次上报写入量。" : "没有写入量报告。"}
            {d.priced
              ? "按有单价的 " +
                d.priced +
                " 次读写估算，抵扣前" +
                (d.saved >= 0 ? "节省 " : "多花 ") +
                Math.abs(d.saved).toFixed(6) +
                "。"
              : "暂无可核算的读写费用。可在模型里填写单价。"}
          </p>
          {d.relative && (
            <p>
              OpenAI 官方默认费率下，输入费估计{d.relative}（含写入差价，按 {d.samples}{" "}
              次完整上报计算，不含输出和赠金）。
            </p>
          )}
          {selected && d.latest && <p>最近一条有诊断的聊天 · {cacheNote(d.latest)}</p>}
          <p>
            相同开头按本次启动后同一角色、同一聊天室和模型的上次成功请求估算。只有服务商能确认实际命中，写入和读取分开统计。
          </p>
        </details>
      )}
      {c.unknown > 0 && (
        <p className="cacheNote">
          {c.reported
            ? "部分请求未上报缓存。「已确认」只计算能确定的命中量占全部输入的比例。缺失部分不计入未命中，输入量也不完整时显示横线。"
            : "这些聊天没有可用的缓存回报，暂时无法判断命中率。"}
        </p>
      )}
      {!c.total && <p className="cacheNote">这个范围内还没有成功的聊天请求。</p>}
      {!selected && groups.length > 0 && (
        <details open className="cacheBreakdown">
          <summary>按模型对比 · 点模型查看明细</summary>
          <div className="scrollTable">
            <table aria-label="各模型聊天缓存">
              <thead>
                <tr>
                  {[
                    "模型 / 连接",
                    "输入命中率",
                    "命中 tokens",
                    "未命中 tokens",
                    "有命中 / 已上报",
                    "未上报",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map(({ key, model, connection, stats: x }) => (
                  <tr key={key}>
                    <td>
                      <button
                        className="cachePick"
                        title={model + " · " + connection}
                        onClick={() => choose(key)}
                      >
                        <b>{model}</b>
                        <small>{connection}</small>
                      </button>
                    </td>
                    <td>
                      <b>{visibleRate(x)}</b>
                      {x.confirmed !== "—" && (
                        <progress aria-label={model + " 输入命中比例"} max={x.totalInput} value={x.hits} />
                      )}
                    </td>
                    <td>{x.reported ? x.hits.toLocaleString() : "—"}</td>
                    <td>{x.reported ? x.misses.toLocaleString() : "—"}</td>
                    <td>
                      {x.hitRequests} / {x.reported}
                    </td>
                    <td>{x.unknown} 次</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <details>
        <summary>命中率怎么算？为什么有时显示横线？</summary>
        <p>
          只统计成功的聊天请求，按实际调用的模型归类。临时切到备用模型的回复算在备用模型名下。下方用量明细默认还包括测试、重试和辅助任务。
        </p>
        <p>
          完整上报时，输入命中率 = 读到缓存的输入 tokens ÷ 全部输入 tokens。比如输入 1,000，命中
          600，命中率就是 60%。输出、推理和写入缓存都不算命中。命中率不等于费用折扣。
        </p>
        <p>有命中的请求 = 读到过缓存的请求数 ÷ 已上报请求数。只命中一小段也算一次，所以这个比例可能很高。</p>
        <p>
          0.0%
          表示明确回报零命中。横线表示没有有效统计，包括旧版无法确认的零值。检查连接是否转发缓存用量，兼容接口支持时可在模型参数里勾选「流式用量」。
        </p>
        <p>
          刚开聊、换模型、旧消息滑出窗口或两次聊天间隔较长，都可能降低命中率。庭院只读取服务商返回的数字，不会发额外的测试请求。
        </p>
      </details>
    </section>
  )
}
function CacheCell({ rows }: { rows: Usage[] }) {
  const x = cacheStats(rows)
  return (
    <td title={"已上报 " + x.reported + " / " + x.total + " 次，已上报部分命中率 " + x.rate}>
      {x.reported ? x.hits.toLocaleString() + " / " + visibleRate(x) : "—"}
    </td>
  )
}
export function UsagePage({ ui }: { ui: UI }) {
  const [all, set] = useState<Usage[]>([]),
    [dim, change] = useState<Dim>("task"),
    [model, choose] = useState(""),
    [days, period] = useState(0),
    [chatOnly, chat] = useState(false)
  useEffect(() => {
    let active = true
    call("usage").then((data: Usage[]) => {
      if (active) set(data)
    })
    return () => {
      active = false
    }
  }, [ui.rev])
  const since = usageSince(days)
  const models = modelGroups(all)
  const rows = all.filter(
    (u) => u.time >= since && (!model || modelKey(u) === model) && (!chatOnly || u.task === "聊天"),
  )
  function selectModel(k: string) {
    choose(k)
    if (k) change("id")
  }
  const groups = new Map<string, Usage[]>()
  for (const u of rows) {
    const identity =
      dim === "connection"
        ? u.provider
        : dim === "roomName"
          ? u.room
          : dim === "actor"
            ? u.character
            : dim === "model"
              ? u.provider
              : ""
    const k =
      ((dim === "date" ? new Date(u.time).toLocaleDateString() : u[dim]) || "其他") +
      (identity ? " · " + identity.slice(0, 6) : "")
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(u)
  }
  const sum = (a: Usage[], k: "input" | "output" | "cached" | "reasoning" | "latency" | "first" | "cost") =>
    a.reduce((n, u) => n + u[k], 0)
  const cost = (a: Usage[]) => a.length && a.every((u) => u.unknown)
    ? "未计价"
    : sum(a, "cost").toFixed(6) + (a.some((u) => u.unknown) ? " *" : "")
  return (
    <div className="page usagePage">
      <Header title="用量" desc="已删除的连接不再显示。实际发生过的请求仍计入预算。">
        <button className="outline" onClick={() => ui.go("设置")}>
          预算设置
          <ChevronRight />
        </button>
      </Header>
      <div className="usageFilters">
        <select aria-label="筛选模型和连接" value={model} onChange={(e) => selectModel(e.target.value)}>
          <option value="">全部模型和连接</option>
          {models.map((x) => (
            <option key={x.key} value={x.key}>
              {x.model} · {x.connection}
            </option>
          ))}
        </select>
        <select aria-label="统计时间" value={days} onChange={(e) => period(Number(e.target.value))}>
          <option value={0}>全部时间</option>
          <option value={1}>今天</option>
          <option value={7}>近 7 天</option>
          <option value={30}>近 30 天</option>
        </select>
        <label>
          <input type="checkbox" checked={chatOnly} onChange={(e) => chat(e.target.checked)} />
          只看聊天
        </label>
        <button
          className="outline"
          onClick={() => {
            choose("")
            period(0)
            chat(false)
            change("task")
          }}
        >
          重置筛选
        </button>
      </div>
      <div className="totals">
        {[
          ["筛选内请求", rows.length],
          ["输入 tokens", sum(rows, "input")],
          ["输出 tokens", sum(rows, "output")],
          ["估算费用", cost(rows)],
        ].map(([label, value]) => (
          <div key={label}>
            <small>{label}</small>
            <h2>{value.toLocaleString()}</h2>
          </div>
        ))}
      </div>
      <CacheReport
        rows={rows}
        selected={model}
        choose={(k) => {
          selectModel(k)
          chat(true)
        }}
      />
      <h3 className="sub">用量明细</h3>
      <div className="chips">
        {(Object.keys(dimensions) as Dim[]).map((k) => (
          <button className={dim === k ? "chosen" : ""} key={k} onClick={() => change(k)}>
            {dimensions[k]}
          </button>
        ))}
      </div>
      <div className="scrollTable">
        <table>
          <thead>
            <tr>
              {[
                dimensions[dim],
                "次数",
                "输入",
                "输出",
                "缓存 / 命中率",
                "推理",
                "媒体量",
                "首字 / 首包 ms",
                "总耗时均值 ms",
                "成功率",
                "预估费",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...groups].map(([k, a]) => (
              <tr key={k}>
                <td
                  title={
                    dim === "id"
                      ? [date(a[0].time), a[0].connection, a[0].model, a[0].task, a[0].status].join(" · ")
                      : k
                  }
                >
                  {dim === "id"
                    ? date(a[0].time) + " · " + a[0].model + " · " + a[0].task + " · " + a[0].status
                    : k}
                  {a.some((x) => x.estimated) ? " ≈" : ""}
                </td>
                <td>{a.length}</td>
                <td>{sum(a, "input")}</td>
                <td>{sum(a, "output")}</td>
                <CacheCell rows={a} />
                <td>{sum(a, "reasoning")}</td>
                <td>
                  {a.some((x) => x.units)
                    ? [
                        ["生图", "张"],
                        ["语音", "字"],
                      ]
                        .map(([type, u]) => {
                          const n = a.filter((x) => x.task === type).reduce((v, x) => v + (x.units || 0), 0)
                          return n ? n + u : ""
                        })
                        .filter(Boolean)
                        .join(" / ")
                    : "—"}
                </td>
                <td>{Math.round(sum(a, "first") / a.length)}</td>
                <td>{Math.round(sum(a, "latency") / a.length)}</td>
                <td>{Math.round((100 * a.filter((x) => x.status === "成功").length) / a.length)}%</td>
                <td>{cost(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <Blank>{all.length ? "这个范围内没有请求，试试重置筛选。" : "第一次请求后将在这里显示统计。"}</Blank>
      )}
      <p>
        缓存按已上报的成功请求计算。— 表示缺少数据。≈ 包含本地估算的 tokens。*
        部分模型未定价，费用合计不含这些请求。此处不显示厂商余额。
      </p>
    </div>
  )
}
