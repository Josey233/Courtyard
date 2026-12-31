import { autoPrefix, cacheAdapter } from "../cachePolicy"
import { useEffect, useId, useRef, useState } from "react"
import { CapButton } from "./mediaUI"
import { PortraitSelector } from "./art"
import { Face, residents } from "./portraits"
import {
  Camera,
  ChevronDown,
  History,
  Upload,
  FileDown,
  Check,
  RefreshCw,
  Plus,
  Plug,
  Trash2,
  Copy,
  Pencil,
  Square,
  Shapes,
  Cloud,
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
  ToggleList,
  toast,
  Header,
  Blank,
  date,
  type UI,
  type Item,
} from "./kit"
import {
  protocols,
  parameters,
  providerDefaults,
  profileDefaults,
  charDefaults,
  memoryDefaults,
  isDynamic,
  type Character,
  type Provider,
  type Profile,
} from "../types"
export const titles: Record<string, string> = {
  providers: "API 连接",
  profiles: "模型配置",
  characters: "角色",
  rooms: "聊天",
  memories: "记忆",
}
function controls(m: Profile, f: ReturnType<typeof form>["f"]) {
  const cap = (k: string) => m.caps.includes(k)
  return (
    <>
      {cap("temperature") && f("temperature", "Temperature", "text", "留空跟随默认")}
      {cap("topP") && f("topP", "Top P", "text", "留空跟随默认")}
      {cap("reason") && f("reason", "推理强度", "text", "按模型文档填写")}
      {f("max", cap("max") || cap("newMax") ? "输出上限 / 预留" : "输出预留（不发送）", "number")}
      {f("context", "总上下文长度", "number")}
      {cap("extra") && f("extra", "额外参数 JSON", "area", '如 {"seed": 3}，勿填凭据')}
    </>
  )
}
// Model IDs accept free text. The suggestion list is local to the chosen connection.
function ModelId({ value, models, change }: { value: string; models: string[]; change: (id: string) => void }) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [open, show] = useState(false)
  const [all, expand] = useState(false)
  const [at, move] = useState(-1)
  const choices = all ? models : models.filter((x) => x.toLowerCase().includes(value.trim().toLowerCase()))
  const visible = open && choices.length > 0
  const close = () => { show(false); move(-1) }
  const pick = (x: string) => { change(x); close(); field.current?.focus() }
  useEffect(() => {
    const node = list.current!
    if (visible) node.showPopover()
    else node.hidePopover()
    if (at >= 0) node.children[at]?.scrollIntoView({ block: "nearest", container: "nearest" } as ScrollIntoViewOptions)
    else node.scrollTop = 0
  }, [visible, at, value])
  return (
    <div className="modelId full" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) close() }}>
      <label>
        模型 ID
        <input
          ref={field}
          value={value}
          autoComplete="off"
          role="combobox"
          aria-controls={id}
          aria-expanded={visible}
          aria-activedescendant={visible && choices[at] ? id + at : undefined}
          aria-autocomplete="list"
          placeholder="自由填写，或从已获取列表选择"
          onClick={() => { if (!visible) { expand(true); show(true); move(models.indexOf(value)) } }}
          onChange={(e) => { change(e.target.value); expand(false); move(-1); show(true) }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !models.length) return
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              if (!visible) { expand(true); show(true) }
              const n = visible ? choices.length : models.length
              move(e.key === "ArrowDown" ? (at + 1) % n : at <= 0 ? n - 1 : at - 1)
            } else if (visible && e.key === "Escape") {
              e.preventDefault()
              close()
            } else if (visible && e.key === "Enter" && choices[at]) {
              e.preventDefault()
              pick(choices[at])
            }
          }}
        />
      </label>
      {!!models.length && (
        <button type="button" tabIndex={-1} aria-label="浏览已获取的模型" aria-expanded={visible}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (visible && all) return close()
            field.current?.focus()
            expand(true); show(true); move(models.indexOf(value))
          }}>
          <ChevronDown />
        </button>
      )}
      <div ref={list} popover="manual" className="modelChoices" id={id} role="listbox" aria-label="已获取的模型">
        {visible && choices.map((x, i) => (
          <div key={i} id={id + i} role="option" aria-selected={i === at}
            onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x)}>
            {x}{x === value && <Check />}
          </div>
        ))}
      </div>
    </div>
  )
}
function ModelFields({ ui, v, set }: { ui: UI; v: any; set: (v: any) => void }) {
  const { f, patch } = form(v, set)
  const p = ui.data.providers.find((x) => x.id === v.provider)
  const adapter = p && cacheAdapter(p, v.model || "")
  const automatic = adapter === "openai" && autoPrefix(v.model)
  const customCache = v.caps?.includes("extra") && /"[^"]*cache[^"]*"\s*:/i.test(v.extra || "")
  const policy = automatic
    ? v.cachePolicy === "standard"
      ? "standard"
      : "auto"
    : v.cachePolicy === "marked"
      ? "marked"
      : "auto"
  const caps = Object.entries(parameters).filter(
    ([k]) => !["usage", "newMax"].includes(k) || ["chat", "compatible"].includes(p?.protocol || ""),
  )
  return (
    <>
      {f("provider", "连接", [["", "请选择"], ...options(ui.data.providers)])}
      {f("name", "配置名称", "text", "留空使用模型 ID")}
      <ModelId key={v.provider} value={v.model || ""} models={p?.models || []} change={(x) => patch("model", x)} />
      {f("stream", "流式输出", "bool")}
      {f("confirm", "每次调用前确认", "bool")}
      <Fold name="模型能力与推理参数">
        <p className="full">
          仅勾选模型支持的参数。Claude
          必需输出上限。部分模型的思考和正文共用这个上限，长文要给两者都留出空间。缓存看输入里重复的部分。
        </p>
        <ToggleList items={caps} values={v.caps} set={(x) => patch("caps", x)} />
        {controls(v, f)}
        <label className="full">
          <span>聊天缓存</span>
          <select
            aria-label="聊天缓存"
            disabled={!adapter || customCache}
            value={adapter && !customCache ? policy : "auto"}
            onChange={(e) => patch("cachePolicy", e.target.value)}
          >
            <option value="auto">
              {customCache ? "使用自定义缓存参数" : automatic ? "自动 · 标记固定前缀" : "自动 · 由服务端决定"}
            </option>
            {automatic ? (
              <option value="standard">沿用原请求格式</option>
            ) : (
              adapter && <option value="marked">标记固定前缀（可能另收写入费）</option>
            )}
          </select>
        </label>
        <small className="full">
          {customCache
            ? "额外参数里已有缓存配置，庭院不会重复添加标记。"
            : !p || !v.model?.trim()
              ? "选择连接并填写模型 ID 后会显示可用的缓存方式。"
              : !adapter
                ? "这个接口和模型组合暂未适配手动标记。是否命中可在「用量」里查看。"
                : automatic
                  ? "自动模式标记角色设定和可复用的历史。Astra 6.3 在历史窗口滑动后只标记固定开头，减少重复写入费。"
                  : "零散聊天用自动即可。连续长聊时可以尝试标记固定前缀。"}
        </small>
      </Fold>
      <Fold name="模型价格与免费额度">
        {f("priced", "覆盖连接价格（含免费）", "bool")}
        {f("freeTokens", "赠送总 tokens", "number")}
        {v.priced && (
          <>
            {f("priceIn", "输入 / 百万 tokens", "number")}
            {f("priceOut", "输出 / 百万 tokens", "number")}
            {f(
              "priceCache",
              "缓存读取 / 百万",
              "text",
              automatic && !/cache/i.test(v.extra || "") ? "默认输入价 × 0.05" : "默认同输入",
            )}
            {f(
              "priceWrite",
              "缓存写入 / 百万",
              "text",
              automatic && !/cache/i.test(v.extra || "") ? "默认输入价 × 1.25" : "默认同输入",
            )}
            <small className="full">填写写入的完整单价，含基础输入费。只对新请求生效。</small>
          </>
        )}
      </Fold>
    </>
  )
}
function ConnectionFields({ v, set }: { v: any; set: (v: any) => void }) {
  const { f } = form(v, set)
  const vertex = v.protocol === "vertex",
    account = vertex && v.vertexMode === "account"
  const update = (delta: any) =>
    set({ ...v, ...delta, account: "", key: "", headers: "", auth: "auto", secured: false })
  return (
    <>
      {f("name", "连接名称", "text", "区分账户或站点")}
      <label>
        <span>协议</span>
        <select
          value={v.protocol}
          onChange={(e) => {
            const protocol = e.target.value
            if (protocol === "vertex" || vertex)
              update({
                protocol,
                url: "",
                model: protocol === "vertex" ? "gemini-helium" : "",
                project: "",
                location: "global",
                vertexMode: "account",
                models: [],
              })
            else set({ ...v, protocol })
          }}
        >
          {Object.entries(protocols).map(([k, n]) => (
            <option value={k} key={k}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {vertex ? (
        <>
          <label className="full">
            <span>Vertex AI 认证方式</span>
            <select
              value={v.vertexMode}
              onChange={(e) =>
                update({
                  vertexMode: e.target.value,
                  model: e.target.value === "express" ? "" : v.model || "gemini-helium",
                })
              }
            >
              <option value="account">服务账号 JSON · 自动刷新令牌</option>
              <option value="key">Google Cloud API Key · 已绑定服务账号</option>
              <option value="express">Express Mode API Key</option>
            </select>
          </label>
          {account && (
            <div className="full">
              <label className="button outline">
                <Upload />
                选择服务账号 JSON
                <input
                  hidden
                  type="file"
                  accept=".json,application/json"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ""
                    if (!file) return
                    try {
                      if (file.size > 65536) throw Error()
                      const raw = await file.text(),
                        a = JSON.parse(raw)
                      if (a.type !== "service_account" || !a.private_key || typeof a.project_id !== "string")
                        throw Error()
                      set((prev: any) =>
                        prev.protocol === "vertex" && prev.vertexMode === "account"
                          ? { ...prev, project: a.project_id, account: raw }
                          : prev,
                      )
                    } catch {
                      toast("请选择 Google Cloud 的服务账号 JSON 密钥文件")
                    }
                  }}
                />
              </label>{" "}
              <small>
                {v.account ? "已选择，保存后加密" : v.secured ? "已加密保存" : "自动读取项目 ID，可修改"}
              </small>
            </div>
          )}
          {v.vertexMode !== "express" && (
            <>
              {f("project", "项目 ID", "text", "Google Cloud Project ID")}
              {f("location", "地区", "text", "global 或 us-central1")}
            </>
          )}
          <p className="full">
            {v.vertexMode === "express"
              ? "仅支持 Express 已开放模型。Helium 请改用服务账号方式。"
              : "自动生成 Google 官方地址。Helium 推荐 global。更改项目、地区或认证方式后需重新提供凭据和代理。"}
            {v.id ? " 已有模型请在模型行单独编辑。" : ""}
          </p>
        </>
      ) : (
        f("url", "API Base URL", "text", "填写含版本的根路径，如 https://你的域名/v1", true)
      )}
      {!account &&
        f(
          "key",
          v.secured ? "API Key · 已加密保存" : "API Key",
          "password",
          v.secured ? "留空保留原值" : "请输入密钥",
          true,
        )}
      {(!vertex || !v.id) && f("model", "默认模型 ID", "text", "填写后自动创建模型配置")}
      {f("enabled", "启用连接", "bool")}
      {vertex ? (
        f(
          "proxy",
          "HTTP(S) 代理地址",
          "password",
          v.secured ? "留空保留原值" : "可选，填写完整的代理地址和端口",
          true,
        )
      ) : (
        <p className="full">
          聊天订阅与 API 额度分开。保存后可测试连接、获取模型，或直接填写模型 ID。
          {v.secured && "更换地址会清除原凭据，需重新填写。"}
        </p>
      )}
      <Fold name="认证、网络与其他设置">
        {f("vendor", "服务商名称", "text", "默认按协议统计")}
        {!vertex && (
          <>
            {f("auth", "认证方式", [
              ["auto", "按协议自动"],
              ["bearer", "Bearer"],
              ["x-api-key", "x-api-key"],
              ["x-goog-api-key", "x-goog-api-key"],
              ["none", "无 / 自定义"],
            ])}
            {f("headers", "加密自定义请求头 JSON", "area", "留空保留，输入 {} 清空")}
            {f("proxy", "HTTP(S) 代理地址", "password", "留空保留")}
          </>
        )}
        {f("clear", "清除旧凭据并重新保存", "bool")}
        {f("timeout", "超时 / 秒（流式聊天按正文间隔）", "number")}
        {f("retries", "失败重试次数", "number")}
        {f("parallel", "最大并发", "number")}
        {f("credit", "一次性赠送金额", "number")}
        {f("priceIn", "输入单价 / 百万 tokens", "number")}
        {f("priceOut", "输出单价 / 百万 tokens", "number")}
        {f("note", "备注", "area", "请勿填写密钥")}
      </Fold>
    </>
  )
}
function CharacterFields({ ui, v, set }: { ui: UI; v: Character; set: (v: any) => void }) {
  const { f, patch } = form(v, set)
  const [versions, history] = useState<any[]>([])
  const [provider, choose] = useState(ui.data.profiles.find((x) => x.id === v.profile)?.provider || "")
  const m = ui.data.profiles.find((x) => x.id === v.profile)
  const preset =
    m?.model.trim() === "gemini-helium" &&
    ui.data.providers.some((x) => x.id === m.provider && x.protocol === "vertex")
  const alternatives = ui.data.profiles.filter(
    (x) => x.provider === m?.provider && x.model.trim() !== m.model.trim(),
  )
  const selected = v.fallbackProfile || (preset && v.flashFallback ? "preset" : "")
  const ov = form(v.override, (o) => patch("override", o))
  return (
    <>
      <div className="identity full">
        <Avatar c={v} size={65} />
        <PortraitSelector value={v.portrait} choose={(portrait) => set({ ...v, portrait, avatar: "" })} />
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
                set({ ...v, portrait: "", avatar: await cropAvatar(file) })
              } catch (err) {
                toast((err as Error).message)
              }
            }}
          />
        </label>
        {(v.avatar || v.portrait) && (
          <button onClick={() => set({ ...v, avatar: "", portrait: "" })}>移除</button>
        )}
        <i />
        {v.id && (
          <button
            className="outline"
            onClick={async () => {
              const list = await call("versions", v.id)
              if (!list.length) toast("暂无旧版本，下一次修改会自动保存")
              history(list)
            }}
          >
            <History />
            版本
          </button>
        )}
      </div>
      {versions.length > 0 && (
        <div className="full">
          {versions.map((x) => (
            <details key={x.id}>
              <summary>
                {date(x.time)} · {x.name}
              </summary>
              <pre>{x.persona}</pre>
              <p>
                变更字段 ·{" "}
                {Object.keys(charDefaults)
                  .filter((k) => JSON.stringify(x[k]) !== JSON.stringify((v as any)[k]))
                  .join(" / ")}
              </p>
              <button
                className="outline"
                onClick={() => {
                  choose(ui.data.profiles.find((y) => y.id === x.profile)?.provider || "")
                  set({ ...x, id: v.id })
                  history([])
                  toast("已载入此版本，保存后生效")
                }}
              >
                载入版本
              </button>
            </details>
          ))}
        </div>
      )}
      {f("name", "角色名")}
      {f("address", "如何称呼你")}
      <label>
        API 连接
        <select
          value={provider}
          onChange={(e) => {
            choose(e.target.value)
            set({
              ...v,
              flashFallback: false,
              fallbackProfile: "",
              profile: ui.data.profiles.find((x) => x.provider === e.target.value)?.id || "",
              override: {},
            })
          }}
        >
          <option value="">全部连接</option>
          {ui.data.providers.map((x) => (
            <option value={x.id} key={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        绑定模型
        <select
          value={v.profile}
          onChange={(e) =>
            set({ ...v, profile: e.target.value, flashFallback: false, fallbackProfile: "", override: {} })
          }
        >
          <option value="">请选择模型配置</option>
          {ui.data.profiles
            .filter((x) => !provider || x.provider === provider)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
        </select>
      </label>
      {m && (
        <>
          <label>
            备用模型
            <select
              value={selected}
              onChange={(e) =>
                set({
                  ...v,
                  flashFallback: e.target.value === "preset",
                  fallbackProfile: e.target.value === "preset" ? "" : e.target.value,
                })
              }
            >
              <option value="">关闭</option>
              {preset && <option value="preset">3.8 Flash（内置，仅 429）</option>}
              {alternatives.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name === x.model ? x.name : x.name + " · " + x.model}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <label>
              何时切换
              <select
                value={v.fallbackRetries ?? 2}
                onChange={(e) => patch("fallbackRetries", Number(e.target.value))}
              >
                <option value="0">直接切换</option>
                <option value="1">重试一次后</option>
                <option value="2">重试两次后</option>
              </select>
            </label>
          )}
          <small className="full">
            {selected
              ? "遇到 " +
                (selected === "preset" ? "429 限流" : "429 限流或 503 服务繁忙") +
                " 时，备用模型只试一次，下一条自动换回。余额不足或已出字时不切换。"
              : "只列出同一连接的备用模型。可在「连接」里添加模型。"}
          </small>
        </>
      )}
      {f(
        "persona",
        "人格与系统提示词",
        "large",
        "用自己的方式描述这个人的经历、个性、说话方式、跟你的关系，以及需要遵守的约定。",
      )}
      <Fold name="身份、外貌与关系">
        {f("nick", "昵称")}
        {f("aliases", "别名（逗号分隔）")}
        {f("bio", "简介")}
        {f("background", "身份背景")}
        {f("look", "外貌")}
        {f("personality", "性格")}
        {f("style", "语言风格")}
        {f("preference", "表达偏好")}
        {f("emotion", "情绪表现")}
        {f("interests", "兴趣与知识领域")}
        {f("bond", "与你的关系")}
        {f("others", "如何称呼其他成员")}
        {f("relations", "与其他成员的关系", "area")}
        {f("rules", "特殊约定", "area")}
        {f("examples", "对话示例", "area")}
      </Fold>
      <Fold name="发言偏好">
        <p className="full">倾向和优先级范围为 0 至 100。</p>
        {f("active", "发言积极性", "number")}
        {f("interrupt", "插话倾向", "number")}
        {f("priority", "点名优先级", "number")}
        {f("tease", "调侃倾向", "number")}
        {f("add", "主动补充", "bool")}
        {f("debate", "主动反驳", "bool")}
        {f("silent", "允许沉默", "bool")}
        {f("length", "默认回复长度")}
      </Fold>
      <Fold name="独立参数与预算">
        {f("isolatedPrivate", "私聊仅用本会话记忆", "bool")}
        {v.isolatedPrivate && (
          <p className="full">
            私聊不引用全局记忆，不调用额外的摘要、提取或向量模型。角色卡和本会话内容仍发给绑定的聊天模型。
          </p>
        )}
        <p className="full">留空继承模型配置，预算填 0 表示不限。</p>
        {m && controls(m, ov.f)}
        {f("input", "输入预算（0 跟随全局）", "number")}
        {f("budget", "角色每日费用上限", "number")}
      </Fold>
    </>
  )
}
import { KeyHint } from "./comfort"
export function Editor({ ui, kind, obj, close }: { ui: UI; kind: string; obj?: any; close: () => void }) {
  const defaults: any = {
    providers: providerDefaults,
    profiles: profileDefaults,
    characters: charDefaults,
    rooms: { name: "", kind: "group", members: [], muted: [] },
    memories: { ...memoryDefaults, room: ui.room },
  }
  const [v, set] = useState<any>({ ...defaults[kind], ...obj })
  const { f, patch } = form(v, set)
  const save = async () => {
    let value = { ...v }
    if (kind === "memories" && v.expires && v.expires <= Date.now() && v.valid) {
      toast("请重新选择保留时间")
      return
    }
    if (kind === "profiles" && !v.name) value.name = v.model
    if (kind === "rooms" && !v.members.length)
      return toast(v.id ? "至少保留一位成员，或选择解散群聊" : "请选择聊天成员")
    if (kind === "rooms" && !v.name) {
      value.name = ui.data.characters
        .filter((x) => v.members.includes(x.id))
        .map((x) => x.name)
        .join("、")
      const base = value.name
      let n = 2
      while (ui.data.rooms.some((r) => r.id !== v.id && r.name === value.name))
        value.name = base + " · " + n++
    }
    if (
      kind === "memories" &&
      ((v.scope === "global" && v.scope !== obj?.scope) ||
        (v.id && (v.scope !== obj?.scope || v.room !== obj?.room || v.owner !== obj?.owner))) &&
      !confirm("可见范围变更后，新范围内的角色和模型将可以读取这条记忆。确定继续？")
    )
      return
    const key = await call("save", { kind, value })
    if (kind === "profiles" && value.id) ui.profileSaved(value)
    close()
    if (kind === "rooms") {
      ui.select(key)
      ui.go("聊天")
    } else toast(titles[kind] + "已保存")
  }
  return (
    <Modal
      title={kind === "memories" && v.source && !v.id ? "记住这条" : (v.id ? "编辑" : "新建") + titles[kind]}
      save={save}
      close={close}
      wide={kind === "characters"}
    >
      <div className="grid">
        {kind === "providers" ? (
          <ConnectionFields v={v} set={set} />
        ) : kind === "profiles" ? (
          <ModelFields ui={ui} v={v} set={set} />
        ) : kind === "characters" ? (
          <CharacterFields ui={ui} v={v} set={set} />
        ) : kind === "rooms" ? (
          <>
            {f("name", "聊天名称", "text", "留空使用成员名", true)}
            {!v.id && (
              <label>
                类型
                <select
                  value={v.kind}
                  onChange={(e) =>
                    set({
                      ...v,
                      kind: e.target.value,
                      members: e.target.value === "private" ? v.members.slice(0, 1) : v.members,
                    })
                  }
                >
                  <option value="group">群聊</option>
                  <option value="private">一对一私聊</option>
                </select>
              </label>
            )}
            <p className="full">
              {v.kind === "private"
                ? "同一个角色可以开多个私聊，创建后不能更换成员。"
                : "已选 " +
                  v.members.length +
                  " 人。点选加入，再点移出，保存后生效。同一角色可以加入多个群，新成员能看到本群原有聊天。"}
            </p>
            {ui.data.characters.map((c) => (
              <button
                key={c.id}
                title={
                  v.id && v.kind === "group"
                    ? v.members.includes(c.id)
                      ? "将" + c.name + "移出群聊"
                      : "邀请" + c.name + "加入群聊"
                    : undefined
                }
                aria-pressed={v.members.includes(c.id)}
                className={"memberPick " + (v.members.includes(c.id) ? "chosen" : "")}
                disabled={v.id && v.kind === "private"}
                onClick={() =>
                  patch(
                    "members",
                    v.kind === "private"
                      ? [c.id]
                      : v.members.includes(c.id)
                        ? v.members.filter((x: string) => x !== c.id)
                        : [...v.members, c.id],
                  )
                }
              >
                <Avatar c={c} size={32} />
                {c.name}
                <i />
                {v.members.includes(c.id) ? (
                  <>
                    <Check />
                    {v.id && v.kind === "group" ? "点击移出" : "已选"}
                  </>
                ) : v.id && v.kind === "group" ? (
                  "加入"
                ) : null}
              </button>
            ))}
          </>
        ) : (
          <>
            {f("text", "记忆内容", "area")}
            {isDynamic(v) && (
              <small className="full">
                仅当前聊天里的原角色可用。修改内容后锁定，自动更新不会覆盖你的修订。
              </small>
            )}
            {!isDynamic(v) && v.scope === "room" && (
              <label>
                谁能回忆
                <select value={v.owner || ""} onChange={(e) => patch("owner", e.target.value)}>
                  <option value="">本聊天所有成员</option>
                  {v.owner && !ui.data.rooms.find((r) => r.id === v.room)?.members.includes(v.owner) && (
                    <option value={v.owner}>
                      {ui.data.characters.find((c) => c.id === v.owner)?.name || "原成员"}
                    </option>
                  )}
                  {ui.data.characters
                    .filter((c) => ui.data.rooms.find((r) => r.id === v.room)?.members.includes(c.id))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              保留多久
              <select
                value={v.expires ? "custom" : "0"}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n)) patch("expires", n ? Date.now() + 86400000 * n : 0)
                }}
              >
                <option value="0">长期</option>
                <option value="1">一天</option>
                <option value="7">一周</option>
                <option value="30">30 天</option>
                {v.expires > 0 && (
                  <option value="custom">
                    {v.expires <= Date.now() ? "已过期 · " : "到期 "}
                    {new Date(v.expires).toLocaleString()}
                  </option>
                )}
              </select>
            </label>
            {v.expires > 0 && <small className="full">到期后停止从记忆中调用。原聊天记录仍保留。</small>}
            {!isDynamic(v) && (
              <Fold name="记忆范围与详细设置" show={!v.source || !!v.id}>
                {f(
                  "kind",
                  "类别",
                  opts(
                    "用户偏好",
                    "共同经历",
                    "庭院文化",
                    "临时情景",
                    "角色私忆",
                    "群聊共享",
                    "角色关系",
                    "事件档案",
                    "提取候选",
                  ),
                )}
                {f(
                  "truth",
                  "信息性质",
                  opts("用户陈述", "AI 推断", "玩笑", "虚构设定", "情景模拟", "已过时", "待核实"),
                )}
                {f("scope", "可见范围", [
                  ["room", "仅此聊天"],
                  ["private", "仅与指定角色私聊"],
                  ["global", "全局共享"],
                ])}
                {v.scope === "private"
                  ? f("owner", "指定角色", [["", "请选择"], ...options(ui.data.characters)])
                  : v.scope === "room"
                    ? f("room", "聊天", [
                        ["", "请选择"],
                        ...options(ui.data.rooms),
                        ...(v.id && v.room && !ui.data.rooms.some((r) => r.id === v.room)
                          ? options([{ id: v.room, name: "原聊天（已关闭）" }])
                          : []),
                      ])
                    : null}
                {f("importance", "重要度 / 100", "number")}
                {f("confidence", "来源权重 / 100（影响排序）", "number")}
                {f("valid", "启用", "bool")}
                {f("pinned", "固定 · 相关时优先", "bool")}
                {v.pinned && f("always", "每轮都带上这条记忆", "bool")}
                <span className="full">相关角色</span>
                <ToggleList
                  items={options(ui.data.characters)}
                  values={v.people}
                  set={(x) => patch("people", x)}
                />
              </Fold>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
function Actions({ ui, kind, v }: { ui: UI; kind: string; v: any }) {
  return (
    <div className="rowActions">
      <button title="编辑" onClick={() => ui.open(kind, v)}>
        <Pencil />
      </button>
      <button
        title="复制"
        onClick={() =>
          ui.open(kind, { ...v, id: "", name: v.name + " 副本", secured: false, status: "未测试" })
        }
      >
        <Copy />
      </button>
      <button
        title="删除"
        className="danger"
        onClick={() =>
          confirm(
            "删除「" +
              v.name +
              "」？" +
              (kind === "providers" ? "该连接将从用量统计移除，已发生的消耗仍计入预算。" : ""),
          ) && call("remove", { kind, key: v.id })
        }
      >
        <Trash2 />
      </button>
    </div>
  )
}
function Probe({ p, m }: { p: Provider; m?: Profile }) {
  const [busy, set] = useState(false)
  return busy ? (
    <button className="outline" onClick={() => call("cancelTest", p.id)}>
      <Square />
      取消
    </button>
  ) : (
    <button
      className="outline"
      disabled={!p.enabled}
      onClick={async () => {
        set(true)
        try {
          toast(await call("test", { provider: p.id, model: m?.id }))
        } finally {
          set(false)
        }
      }}
    >
      {m ? <Plug /> : <RefreshCw />}
      {m ? "调用测试" : "测试并获取模型"}
    </button>
  )
}
export function Connections({ ui }: { ui: UI }) {
  return (
    <div className="page">
      <Header title="连接与模型" desc="每个连接单独保存凭据，可以创建多个模型配置。">
        <CapButton ui={ui} />
        <button className="primary" onClick={() => ui.open("providers")}>
          <Plus />
          添加连接
        </button>
      </Header>
      {!ui.data.providers.length && (
        <Blank>
          <Cloud />
          先添加 API 连接，再选择或手动填写模型 ID。
        </Blank>
      )}
      {ui.data.providers.map((p) => (
        <section key={p.id} className="connection">
          <div className="line">
            <span className="tile">
              <Plug />
            </span>
            <div className="grow">
              <h3>
                {p.name} <em>{p.enabled ? p.status : "已停用"}</em>
              </h3>
              <p>
                {protocols[p.protocol]} · {p.url}
                {p.secured && <KeyHint key={p.id + p.url + p.revision} id={p.id} />}
              </p>
            </div>
            {p.protocol === "vertex" ? <small>手填模型 ID · 在下方调用测试</small> : <Probe p={p} />}
            <Actions ui={ui} kind="providers" v={p} />
          </div>
          {ui.data.profiles
            .filter((m) => m.provider === p.id)
            .map((m) => (
              <div className="line inset" key={m.id}>
                <Shapes />
                <div className="grow">
                  <b>{m.name}</b>
                  <p>
                    {m.model} · {m.stream ? "流式" : "非流式"} · {m.context.toLocaleString()} 上下文
                  </p>
                </div>
                <Probe p={p} m={m} />
                <Actions ui={ui} kind="profiles" v={m} />
              </div>
            ))}
          <button
            className="text"
            onClick={() => ui.open("profiles", { provider: p.id, model: p.model || p.models[0] || "" })}
          >
            <Plus />
            添加模型
          </button>
        </section>
      ))}
    </div>
  )
}
function GroupPicker({ ui, c }: { ui: UI; c: Character }) {
  const [open, show] = useState(false)
  const groups = ui.data.rooms.filter((r) => r.kind === "group")
  return (
    <>
      <button className="outline" onClick={() => show(true)}>
        加入群聊
      </button>
      {open && (
        <Modal title={c.name + " · 加入群聊"} close={() => show(false)}>
          <p>
            可以同时加入多个群。角色卡和模型共用，聊天记录按群分开。加入后，角色发言时可能把本群已有对话发给它的模型服务商。
          </p>
          {groups.map((r) => {
            const joined = r.members.includes(c.id)
            return (
              <div className="line" key={r.id}>
                <div className="grow">
                  <b>{r.name}</b>
                  <small>
                    {r.members.length} 位成员{joined ? " · 已加入" : ""}
                  </small>
                </div>
                {joined ? (
                  <button
                    onClick={() => {
                      show(false)
                      ui.select(r.id)
                      ui.go("聊天")
                    }}
                  >
                    打开群聊
                  </button>
                ) : (
                  <button
                    className="outline"
                    onClick={async () => {
                      if (
                        !confirm(
                          "让「" +
                            c.name +
                            "」加入「" +
                            r.name +
                            "」？" +
                            (ui.data.running[r.id] ? "本轮发言会停止。" : "") +
                            "群里原有的消息将对该角色可见。",
                        )
                      )
                        return
                      await call("save", { kind: "rooms", value: { ...r, members: [...r.members, c.id] } })
                      toast("已加入" + r.name)
                    }}
                  >
                    加入
                  </button>
                )}
              </div>
            )
          })}
          <button
            className="outline"
            onClick={() => {
              show(false)
              ui.open("rooms", { members: [c.id], kind: "group" })
            }}
          >
            <Plus />
            新建群聊
          </button>
        </Modal>
      )}
    </>
  )
}
export function Characters({ ui }: { ui: UI }) {
  return (
    <div className="page">
      <Header title="角色" desc="每位成员都有独立的身份、模型与记忆。">
        <button
          className="outline"
          onClick={async () => {
            let card = await call("import")
            if (card) ui.open("characters", card)
          }}
        >
          <Upload />
          导入角色卡
        </button>
        <button className="primary" onClick={() => ui.open("characters")}>
          <Plus />
          创建角色
        </button>
      </Header>
      {!ui.data.characters.length && (
        <div className="roleOffer">
          <h2>挑一张喜欢的面孔</h2>
          <p>从常驻成员中选择头像，或前往画册查看特别来宾。</p>
          <div className="roster">
            {residents.map((x) => (
              <button key={x.file} onClick={() => ui.open("characters", { portrait: x.index + ":0" })}>
                <Face at={x.index} size={76} />
                {x.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {ui.data.characters.map((c) => (
        <div className="line" key={c.id}>
          <Avatar c={c} size={52} />
          <div className="grow">
            <h3>
              {c.name} <em>{ui.data.profiles.find((x) => x.id === c.profile)?.name}</em>
            </h3>
            <p>{c.bio || c.persona || "未填写简介"}</p>
          </div>
          <CapButton ui={ui} id={c.id} />
          <GroupPicker ui={ui} c={c} />
          <button title="导出角色卡" onClick={() => call("export", { kind: "card", key: c.id })}>
            <FileDown />
          </button>
          <button className="outline" onClick={() => ui.open("rooms", { members: [c.id], kind: "private" })}>
            私聊
          </button>
          <Actions ui={ui} kind="characters" v={c} />
        </div>
      ))}
    </div>
  )
}
