import { useEffect, useState } from "react"
import { Activity, Timer, Coins, ShieldCheck, Play, Square, History } from "lucide-react"
import { call, date, Header, Avatar, type UI } from "./kit"
import type { Report, QualityState } from "../core/quality"

const ms = (n?: number) => (n == null ? "—" : n < 1000 ? n + " ms" : (n / 1000).toFixed(2) + " 秒")
function Results({ r }: { r: Report }) {
  const rows = r.samples
  const good = rows.filter((x) => !x.error)
  const mean = (key: "first" | "speed") => {
    const a = good.flatMap((s) => (s[key] == null ? [] : [s[key]!]))
    return a.length ? a.reduce((s, x) => s + x, 0) / a.length : undefined
  }
  const speed = mean("speed"),
    first = mean("first")
  const tokens = rows.reduce((s, x) => s + x.input + x.output, 0)
  const thinking = rows.reduce((s, x) => s + x.reasoning, 0)
  const exceeded = rows.some((x) => !x.estimated && x.output > r.limit)
  const cost = rows.every((x) => x.cost != null) ? rows.reduce((s, x) => s + x.cost!, 0) : undefined
  const failed = rows.filter((x) => x.error && x.error !== "已停止").length
  const count = good.length + failed
  const passed = good.filter((x) => x.pass).length
  return (
    <section className="qcReport">
      <div className="qcTitle">
        <strong>
          {r.connection} · {r.model}
        </strong>
        <small>
          {date(r.start)} · {r.extended ? "扩展" : "省量"}
          {r.cancelled ? " · 已停止" : ""}
        </small>
      </div>
      {r.current && (
        <p className="qcPending">
          正在检测 · {r.current}（{rows.length + 1}/{r.extended ? 4 : 2}）
        </p>
      )}
      {!!rows.length && (
        <>
          <div className="qcStats">
            <div>
              <small>
                <Timer />
                平均首字
              </small>
              <strong>{ms(first == null ? undefined : Math.round(first))}</strong>
            </div>
            <div>
              <small>
                <Activity />
                输出速度
              </small>
              <strong>{speed == null ? "样本不足" : speed.toFixed(1) + " 字/秒"}</strong>
            </div>
            <div>
              <small>
                <ShieldCheck />
                请求错误率
              </small>
              <strong>
                {count ? Math.round((100 * failed) / count) + "%" : "—"}{" "}
                <small>
                  ({failed}/{count})
                </small>
              </strong>
            </div>
            <div>
              <small>
                <Coins />
                合计 Token
              </small>
              <strong>
                {rows.some((x) => x.estimated) ? "≈ " : ""}
                {tokens.toLocaleString()}
              </strong>
            </div>
          </div>
          <div className="qcGrid">
            <span>检测项目</span>
            <span>结果</span>
            <span>首字</span>
            <span>总耗时</span>
            <span>输入 / 输出</span>
          </div>
          {rows.map((x) => (
            <div key={x.title}>
              <div className="qcGrid">
                <b>{x.title}</b>
                <span className={x.pass ? "qcPass" : "qcWarn"}>
                  {x.pass ? "通过" : x.error ? (x.error === "已停止" ? "停止" : "出错") : "未达标"}
                </span>
                <span>{ms(x.first)}</span>
                <span>{ms(x.ms)}</span>
                <span>
                  {x.estimated ? "≈ " : ""}
                  {x.input} / {x.output}
                </span>
              </div>
              {x.error && <p className="qcWarn">{x.error}</p>}
            </div>
          ))}
          {(thinking > 0 || exceeded) && (
            <p className="qcNote">
              {thinking > 0 && <>渠道报告推理用量 {thinking} Token，已计入输出。</>}
              {exceeded && (
                <span className="qcWarn">
                  {" "}
                  有请求的报告输出超过了指定值 {r.limit}，请核对渠道的计费规则。
                </span>
              )}
            </p>
          )}
          <p className="qcNote">
            回答达标 {passed}/{good.length} ·{" "}
            {cost == null ? "未配置单价，费用请查渠道账单" : "按本地单价估算 " + cost.toFixed(6)}。≈
            表示用量含估算。输出速度只统计能分辨多个片段的有效流式样本。
          </p>
        </>
      )}
    </section>
  )
}
export function QualityPage({ ui }: { ui: UI }) {
  const [data, set] = useState<QualityState>(),
    [profile, select] = useState(""),
    [extended, mode] = useState(false),
    [chosen, show] = useState(""),
    [pending, busy] = useState(false)
  useEffect(() => {
    let active = true
    call<QualityState>("quality").then((x) => {
      if (active) set(x)
    })
    return () => {
      active = false
    }
  }, [ui.rev])
  const profiles = ui.data.profiles.filter((m) =>
    ui.data.providers.some((p) => p.enabled && p.id === m.provider),
  )
  const live = data?.live
  const target =
    live?.profile ||
    profile ||
    data?.history.find((r) => profiles.some((m) => m.id === r.profile))?.profile ||
    profiles[0]?.id
  const m = profiles.find((x) => x.id === target)
  const actor = ui.data.characters.find((c) => c.profile === target)
  const history = data?.history.filter((r) => r.profile === target) || []
  const report = live || history.find((r) => r.id === chosen) || history[0]
  const full = live?.extended ?? extended
  async function run() {
    if (!m || live || pending) return
    busy(true)
    show("")
    select(m.id)
    try {
      await call("runQuality", { profile: m.id, extended })
    } finally {
      busy(false)
      set(await call<QualityState>("quality"))
    }
  }
  return (
    <div className="page qc">
      <Header title="API 质量检测中心" desc="用模拟对话检查连接表现，结果仅保存在本机。">
        <button className="outline" onClick={() => ui.go("用量")}>
          查看用量
        </button>
      </Header>
      <div className="qcBox">
        <div className="qcPick">
          <Avatar c={actor} title={actor?.name || "测"} size={46} />
          <label>
            检测模型
            <select
              value={target || ""}
              disabled={!!live || pending}
              onChange={(e) => {
                select(e.target.value)
                show("")
              }}
            >
              {!m && <option value={target || ""}>请先选择可用的模型</option>}
              {profiles.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            检测方式
            <select
              disabled={!!live || pending}
              value={full ? "full" : "quick"}
              onChange={(e) => mode(e.target.value === "full")}
            >
              <option value="quick">省量 · 2 次请求</option>
              <option value="full">扩展 · 4 次请求</option>
            </select>
          </label>
          {live ? (
            <button className="outline" onClick={() => call("stopQuality")}>
              <Square />
              停止检测
            </button>
          ) : (
            <button className="primary" disabled={!m || pending || !data} onClick={run}>
              <Play />
              开始检测
            </button>
          )}
        </div>
        <p className="qcNote">
          只发送虚构的图书馆问答，不读取角色人设、记忆或聊天。每次最多请求 {Math.min(96, m?.max ?? 96)}{" "}
          个输出 Token，含推理的实际用量可能更高。按渠道计费，出错即停，不重试。
        </p>
        <div className="qcPlan">
          {[
            "角色称呼与格式",
            "跨轮回忆借书号",
            ...(full ? ["长文找书架编号", "连续四轮保持称呼和编号"] : []),
          ].map((s, i) => (
            <span key={s}>
              {i + 1} · {s}
            </span>
          ))}
        </div>
      </div>
      <div className="qcTitle">
        <h3>
          <History /> 检测记录
        </h3>
        {!!history.length && !live && (
          <select aria-label="历史检测" value={report?.id} onChange={(e) => show(e.target.value)}>
            {history.map((r, i) => (
              <option key={r.id} value={r.id}>
                {i === 0 ? "最近 · " : ""}
                {date(r.start)} · {r.extended ? "扩展" : "省量"}
              </option>
            ))}
          </select>
        )}
      </div>
      {report ? (
        <Results r={report} />
      ) : (
        <div className="qcEmpty">
          <Activity />
          <h3>还没有这款模型的检测记录</h3>
          <p>先跑一次省量检测，查看首字等待、输出速度和回答表现。</p>
        </div>
      )}
      <p className="qcNote">
        本地保留最近 30 份报告。短测仅反映当次请求，无法鉴定模型真伪或验证完整上下文窗口。
      </p>
    </div>
  )
}
