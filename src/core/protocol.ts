import { autoPrefix, cacheAdapter } from "../cachePolicy"
import { searchKind, parseSources } from "../search"
import { bearer, vertexBase, forgetVertex } from "./vertex"
import { classifyLimit, type Limit } from "./limits"
import { fetch, ProxyAgent } from "undici"
import type { Provider, Profile, Secret, Prompt } from "../types"
export type Meter = {
  onSearch?: () => void
  search?: import("../types").SearchInfo
  input?: number
  output?: number
  cached?: number
  cacheWrite?: number
  reasoning?: number
}
export type Job =
  | "聊天"
  | "调度"
  | "摘要"
  | "提取"
  | "向量"
  | "测试"
  | "模型列表"
  | "质量检测"
  | "主持"
  | "生图"
  | "语音"
export class RemoteError extends Error {
  constructor(
    msg: string,
    public retry = false,
    public limit?: Limit,
  ) {
    super(msg)
  }
}
export class UnsupportedCache extends RemoteError {}
export class ReasoningOnly extends RemoteError {}
function limited(status: number, raw: string, after: string | null = null) {
  const info = classifyLimit(status, raw, after)
  return new RemoteError("HTTP " + status + " · " + info.label, info.retry, info)
}
export function base(url: string) {
  const u = new URL(url)
  if (u.username || u.password || u.search || u.hash || !/^https?:$/.test(u.protocol))
    throw Error("地址仅填写 HTTP(S) 接口根路径，请移除密钥和查询参数")
  if (u.protocol === "http:" && !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    throw Error("远程连接请使用 HTTPS，本机可用 HTTP")
  return u.href.replace(/\/+$/, "")
}
export function jsonMap(s: string) {
  let o
  try {
    o = JSON.parse(s.trim() || "{}")
  } catch {
    throw Error("请检查 JSON 格式")
  }
  if (!o || Array.isArray(o) || typeof o !== "object") throw Error("需要 JSON 对象")
  return o
}
export function headers(p: Provider, s: Secret) {
  const h: Record<string, string> = { "content-type": "application/json" }
  if (p.protocol === "claude") h["anthropic-version"] = "2023-06-01"
  const auth =
    p.auth === "auto"
      ? ({ gemini: "x-goog-api-key", claude: "x-api-key" } as Record<string, string>)[p.protocol] || "bearer"
      : p.auth
  if (auth !== "none" && s.key) {
    if (auth === "bearer") h.authorization = "Bearer " + s.key
    else h[auth] = s.key
  }
  for (const [k, v] of Object.entries(jsonMap(s.headers))) {
    if (
      /^(host|connection|content-length|transfer-encoding|proxy-authorization)$/i.test(k) ||
      typeof v !== "string"
    )
      throw Error("自定义请求头无效")
    h[k.toLowerCase()] = v
  }
  return h
}
export function encode(p: Provider, m: Profile, t: Prompt, job: Job) {
  if (p.protocol === "vertex") {
    if (job === "模型列表") throw Error("Vertex AI 请手填模型 ID 后使用调用测试")
    if (job === "向量") throw Error("Vertex AI 暂仅支持 Gemini 对话，请另选向量模型")
    if (!/^[a-zA-Z0-9._-]+$/.test(m.model.trim()) || m.model.trim() === "gemini-4helium")
      throw Error("请核对模型 ID，Helium 请填 gemini-helium")
  }
  const web = job === "聊天" && t.web ? searchKind(p) : undefined
  const g = p.protocol === "gemini" || p.protocol === "vertex",
    a = p.protocol === "claude",
    r = p.protocol === "responses" || web === "百炼"
  const model = m.model.trim(),
    stream = m.stream,
    cap = (s: string) => m.caps.includes(s)
  if (job === "模型列表") return { path: "/models", body: undefined }
  if (!model) throw Error("请先填写模型 ID")
  const modelPath = "/models/" + encodeURIComponent(model.replace(/^models\//, ""))
  if (job === "向量") {
    if (a) throw Error("该协议未提供向量接口")
    const text = t.history[0].content
    return g
      ? {
          path: modelPath + ":embedContent",
          body: { model: "models/" + model.replace(/^models\//, ""), content: { parts: [{ text }] } },
        }
      : { path: "/embeddings", body: { model, input: text } }
  }
  const args: Record<string, any> = {}
  if (cap("temperature") && m.temperature !== "") args.temperature = Number(m.temperature)
  if (cap("topP") && m.topP !== "") args[g ? "topP" : "top_p"] = Number(m.topP)
  if (cap("max") || a || cap("newMax"))
    args[
      g
        ? "maxOutputTokens"
        : r
          ? "max_output_tokens"
          : !a && cap("newMax")
            ? "max_completion_tokens"
            : "max_tokens"
    ] = Number(m.max)
  if (cap("reason") && m.reason) {
    if (r) args.reasoning = { effort: m.reason }
    else if (g) args.thinkingConfig = { thinkingLevel: m.reason.toUpperCase() }
    else if (a) args.output_config = { effort: m.reason }
    else args.reasoning_effort = m.reason
  }
  if (cap("extra"))
    for (const [k, v] of Object.entries(jsonMap(m.extra))) {
      if (
        /key|token$|authorization|headers|messages|model|input|system|contents|store|stream|instructions|__proto__|^max.*tokens/i.test(
          k,
        )
      )
        throw Error("扩展参数不可覆盖身份、密钥、模型或消息结构")
      args[k] = v
    }
  if (web && r) {
    args.tools = [{ type: "web_search" }]
    if (web === "OpenAI") args.include = ["web_search_call.action.sources"]
  }
  const history: typeof t.history = []
  for (const line of t.history) {
    const last = history.at(-1)
    if ((a || g) && last && last.role === line.role && !line.image && !last.image)
      last.content += "\n\n" + line.content
    else history.push({ ...line })
  }
  if (!history.length) history.push({ role: "user", content: "请接话。" })
  const split = (image: string) => ({
    mimeType: image.slice(5, image.indexOf(";")),
    data: image.slice(image.indexOf(",") + 1),
  })
  const messages = history.map((l) => {
    if (!l.image) return l
    const { mimeType, data } = split(l.image)
    return {
      role: l.role,
      content: [
        { type: r ? "input_text" : "text", text: l.content },
        a
          ? { type: "image", source: { type: "base64", media_type: mimeType, data } }
          : r
            ? { type: "input_image", image_url: l.image }
            : { type: "image_url", image_url: { url: l.image } },
      ],
    }
  })
  if (g)
    return {
      path: modelPath + (stream ? ":streamGenerateContent?alt=sse" : ":generateContent"),
      body: {
        systemInstruction: { parts: [{ text: t.system }] },
        contents: history.map((l) => ({
          role: l.role === "assistant" ? "model" : "user",
          parts: [{ text: l.content }, ...(l.image ? [{ inlineData: split(l.image) }] : [])],
        })),
        generationConfig: args,
        ...(web === "Google" ? { tools: [{ googleSearch: {} }] } : {}),
      },
    }
  if (a) return { path: "/messages", body: { model, stream, system: t.system, messages, ...args } }
  // Explicit Chat Completions cache markers do not carry over to Bailian Responses.
  const adapter = web === "百炼" ? undefined : cacheAdapter(p, model)
  if (
    job === "聊天" &&
    adapter &&
    t.system &&
    t.stable != null &&
    t.stable >= 0 &&
    t.stable < history.length &&
    !history.some((l) => l.image) &&
    !Object.keys(args).some((key) => /cache/i.test(key)) &&
    m.cachePolicy !== "standard" &&
    ((adapter === "openai" && autoPrefix(model)) || m.cachePolicy === "marked")
  ) {
    const ends = history.flatMap((line, i) =>
      i < t.stable! && line.role === "user" && line.content ? [i] : [],
    )
    // A moving window invalidates every history breakpoint after its first changed line.
    // Keep the stable developer block cacheable without paying to rewrite the tail.
    const rollingAstra = adapter === "openai" && t.sliding && m.cachePolicy !== "marked" &&
      /^gpt-6\.3-astra(?:-\d{4}-\d{2}-\d{2})?$/.test(model.trim())
    const selected = new Set(rollingAstra ? [] : ends.slice(adapter === "openai" ? -3 : -1))
    const mark = (text: string) => [
      { type: r ? "input_text" : "text", text, prompt_cache_breakpoint: { mode: "explicit" } },
    ]
    const input = messages.map((line, i) =>
      selected.has(i) ? { role: line.role, content: mark(history[i].content) } : line,
    )
    if (r) {
      return {
        path: "/responses",
        body: {
          model,
          stream,
          store: false,
          input: [{ role: "developer", content: mark(t.system) }, ...input],
          prompt_cache_options: { mode: "explicit" },
          ...args,
        },
      }
    }
    if (selected.size) {
      if (stream && cap("usage")) args.stream_options = { include_usage: true }
      return {
        path: "/chat/completions",
        body: { model, stream, messages: [{ role: "system", content: t.system }, ...input], ...args },
      }
    }
  }
  if (r)
    return {
      path: "/responses",
      body: { model, stream, store: false, instructions: t.system, input: messages, ...args },
    }
  if (stream && cap("usage")) args.stream_options = { include_usage: true }
  return {
    path: "/chat/completions",
    body: { model, stream, messages: [{ role: "system", content: t.system }, ...messages], ...args },
  }
}
export function parseEvent(e: any, u: Meter, google = false): string {
  if (google && e.error) {
    const status =
      Number(e.error.code) ||
      (e.error.status === "RESOURCE_EXHAUSTED" ? 429 : e.error.status === "UNAVAILABLE" ? 503 : 0)
    if (status === 429 || status === 503) throw limited(status, JSON.stringify(e.error))
  }
  if (e.error || e.type === "error" || e.type === "response.failed")
    throw new RemoteError("服务端返回错误事件")
  const usage = e.usage ?? e.usageMetadata ?? e.response?.usage ?? e.message?.usage
  if (usage) {
    u.input = usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? u.input
    u.reasoning =
      usage.completion_tokens_details?.reasoning_tokens ??
      usage.output_tokens_details?.reasoning_tokens ??
      usage.thoughtsTokenCount ??
      u.reasoning
    u.output =
      usage.completion_tokens ??
      usage.output_tokens ??
      (usage.candidatesTokenCount != null ? usage.candidatesTokenCount + (u.reasoning || 0) : u.output)
    const reported =
      usage.prompt_cache_hit_tokens ??
      usage.prompt_tokens_details?.cached_tokens ??
      usage.input_tokens_details?.cached_tokens ??
      usage.cache_read_input_tokens ??
      usage.cachedContentTokenCount
    const written =
      usage.input_tokens_details?.cache_write_tokens ??
      usage.prompt_tokens_details?.cache_write_tokens ??
      usage.prompt_tokens_details?.cache_creation_input_tokens ??
      usage.cache_creation_input_tokens
    if (Number.isSafeInteger(written) && written >= 0) u.cacheWrite = written
    if (Number.isSafeInteger(reported) && reported >= 0) u.cached = reported
    if (
      usage.prompt_tokens == null &&
      Number.isSafeInteger(usage.prompt_cache_miss_tokens) &&
      Number.isSafeInteger(usage.prompt_cache_hit_tokens)
    )
      u.input = usage.prompt_cache_miss_tokens + usage.prompt_cache_hit_tokens
    // Claude may repeat usage on multiple SSE events. Recompute from absolute fields.
    if (
      usage.input_tokens != null &&
      (usage.cache_read_input_tokens != null || usage.cache_creation_input_tokens != null)
    )
      u.input =
        usage.input_tokens + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0)
  }
  const content = e.choices?.[0]?.delta?.content ?? e.choices?.[0]?.message?.content
  if (typeof content === "string") return content
  if (e.type === "response.output_text.delta") return e.delta
  if (e.type === "content_block_delta" && e.delta?.type === "text_delta") return e.delta.text
  const parts =
    e.candidates?.[0]?.content?.parts ??
    e.content ??
    e.output?.flatMap((o: any) => (o.type === "message" ? o.content : [])) ??
    content
  return Array.isArray(parts)
    ? parts
        .filter((x) => !x.thought && (!x.type || ["text", "output_text"].includes(x.type)))
        .map((x) => x.text || "")
        .join("")
    : e.output_text || ""
}
function decode(s: string) {
  try {
    return JSON.parse(s)
  } catch {
    throw new RemoteError("响应格式错误，请检查协议与地址")
  }
}
export function marked(body: any) {
  return (
    !!body &&
    !!(
      (body.prompt_cache_options?.mode === "explicit" &&
        body.input?.[0]?.content?.[0]?.prompt_cache_breakpoint?.mode === "explicit") ||
      body.messages?.some((line: any) => line.content?.[0]?.prompt_cache_breakpoint?.mode === "explicit")
    )
  )
}
export async function send(
  p: Provider,
  m: Profile,
  secret: Secret,
  t: Prompt,
  job: Job,
  signal: AbortSignal,
  delta: (s: string) => void,
  u: Meter,
  classifyFailures = false,
  beforeSend?: (body: unknown) => void,
) {
  const { path, body } = encode(p, m, t, job)
  const google = p.protocol === "vertex" || p.protocol === "gemini"
  const h: Record<string, string> =
      p.protocol === "vertex" ? { "content-type": "application/json" } : headers(p, secret),
    url = base(p.url) + path
  let dispatcher: ProxyAgent | undefined
  if (secret.proxy) {
    try {
      dispatcher = new ProxyAgent(secret.proxy)
    } catch {
      throw new RemoteError("代理地址无效，请检查连接设置")
    }
  }
  try {
    if (p.protocol === "vertex") {
      if (base(p.url) !== vertexBase(p)) throw new RemoteError("Vertex AI 地址不匹配，请重新保存连接")
      if (p.vertexMode === "account") {
        try {
          h.authorization = "Bearer " + (await bearer(p.id, secret.account || "", signal, dispatcher))
        } catch (e) {
          const msg = (e as Error).message
          throw new RemoteError(
            msg.startsWith("Google 令牌申请失败")
              ? msg
              : "Google 认证失败，请检查服务账号文件及代理能否访问 oauth2.googleapis.com",
          )
        }
      } else h["x-goog-api-key"] = secret.key
    }
    signal.throwIfAborted()
    beforeSend?.(body)
    const res = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: h,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal,
      dispatcher,
    })
    if (!res.ok) {
      const status = res.status,
        desc: Record<number, string> = {
          400: "参数或格式不兼容",
          401: "认证失败，请检查密钥",
          403: "无访问权限",
          404: "接口或模型不存在",
          408: "请求超时",
          429: "请求过快或额度不足",
          500: "服务端故障",
          502: "上游故障",
          503: "服务不可用",
        }
      const detail = await res.text()
      if (
        (status === 400 || status === 422) &&
        marked(body) &&
        /prompt_cache_breakpoint|prompt_cache_options|unsupported.{0,30}developer/i.test(detail)
      )
        throw new UnsupportedCache("服务不接受缓存标记")
      if ((google || classifyFailures) && (status === 429 || status === 503))
        throw limited(status, detail, res.headers.get("retry-after"))
      if (google && [402, 403].includes(status)) {
        const err = limited(status, detail)
        if (["billing", "balance"].includes(err.limit!.kind)) throw err
      }
      let reason = desc[status] || "请求失败"
      if (/model_not_found|model.*does not exist/i.test(detail)) reason = "模型不存在或无权访问"
      else if (/context_length_exceeded/i.test(detail)) reason = "上下文超限，请调低输入预算"
      else if (/insufficient_quota/i.test(detail)) reason = "账户额度不足"
      if (p.protocol === "vertex") {
        if (status === 401) {
          forgetVertex(p.id)
          reason = "Vertex 认证失败，请检查密钥类型或服务账号"
        }
        if (status === 403) reason = "请检查项目计费、Vertex AI API 启用状态、账号权限和模型访问资格"
        if (status === 404) reason = "请核对项目 ID、区域和模型权限。Helium 使用 gemini-helium 和 global"
        if (/API_KEY_INVALID|API_KEY_SERVICE_BLOCKED/.test(detail))
          reason = "Google API Key 无效或未授权 Vertex AI"
      }
      throw new RemoteError("HTTP " + status + " · " + reason, [408, 429].includes(status) || status >= 500)
    }
    if (!res.body) throw new RemoteError("空响应")
    let result = "",
      finish = ""
    const collect = (e: any) => {
      if (u.search) {
        const called = u.search.called
        parseSources(e, u.search)
        if (!called && u.search.called) u.onSearch?.()
      }
      finish =
        e.choices?.[0]?.finish_reason ||
        e.candidates?.[0]?.finishReason ||
        e.delta?.stop_reason ||
        e.stop_reason ||
        e.incomplete_details?.reason ||
        finish
      return parseEvent(e, u, google || classifyFailures)
    }
    const append = (s: string) => {
      if (s) {
        signal.throwIfAborted()
        result += s
        delta(s)
      }
    }
    if (!res.headers.get("content-type")?.includes("event-stream")) {
      const e = decode(await res.text())
      if (job === "模型列表") {
        const ids = (e.data ?? e.models ?? [])
          .map((x: any) => String(x.id || x.name || "").replace(/^models\//, ""))
          .filter(Boolean)
        if (!ids.length) throw new RemoteError("未获取模型，可手动填写 ID")
        return JSON.stringify(ids)
      }
      if (job === "向量") {
        parseEvent(e, u, google || classifyFailures)
        const vec = e.data?.[0]?.embedding ?? e.embedding?.values
        if (!Array.isArray(vec) || !vec.length || !vec.every(Number.isFinite))
          throw new RemoteError("向量格式错误")
        u.output = 0
        return JSON.stringify(vec)
      }
      append(collect(e))
    } else {
      const decoder = new TextDecoder()
      let buffer = "",
        done = false,
        closed = false
      const sequences = new Set<number>()
      function event(s: string) {
        if (closed) return
        const data = s
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n")
          .trim()
        if (!data) return
        if (data === "[DONE]") {
          closed = true
          done = true
          return
        }
        const e = decode(data)
        if (Number.isInteger(e.sequence_number)) {
          if (sequences.has(e.sequence_number)) return
          sequences.add(e.sequence_number)
        }
        if (
          e.type === "response.incomplete" &&
          e.response?.incomplete_details?.reason === "max_output_tokens"
        ) {
          collect(e)
          finish = "max_output_tokens"
          done = closed = true
          return
        }
        if (e.type === "response.failed" || e.type === "response.incomplete")
          throw new RemoteError("模型未完整返回")
        const piece = collect(e)
        if (!done) {
          const snapshot = e.choices?.[0]?.message?.content != null || e.type === "response.completed"
          const full =
            piece ||
            (!result && e.type === "response.completed" && e.response
              ? parseEvent(e.response, {}, google)
              : "")
          if (!snapshot || !result) append(full)
          else if (full.startsWith(result)) append(full.slice(result.length))
        }
        if (["response.completed", "message_stop"].includes(e.type)) closed = true
        if (
          ["response.completed", "message_stop"].includes(e.type) ||
          e.candidates?.[0]?.finishReason ||
          e.choices?.[0]?.finish_reason
        )
          done = true
      }
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true })
        let events = buffer.split(/\r?\n\r?\n/)
        buffer = events.pop()!
        events.forEach(event)
      }
      event(buffer + decoder.decode())
      if (!done) throw new RemoteError("流式响应意外中断")
    }
    const exhausted = ["length", "MAX_TOKENS", "max_tokens", "max_output_tokens"].includes(finish)
    if (
      !result.trim() &&
      (u.reasoning || 0) > 0 &&
      u.output === u.reasoning &&
      (!finish || finish === "stop" || exhausted)
    )
      throw new ReasoningOnly(
        exhausted || ((m.caps.includes("max") || m.caps.includes("newMax")) && u.output === m.max)
          ? "推理用完了输出上限（" + u.output + " tokens），没有正文。可提高输出上限或调低推理强度"
          : "模型只返回推理用量，没有正文",
      )
    if (exhausted) throw new RemoteError("输出达到上限，回复未完成。可提高输出上限或调低推理强度")
    if (!result.trim()) throw new RemoteError("无文本回复，请检查模型、内容限制或输出上限")
    return result
  } catch (e) {
    if (signal.aborted) throw signal.reason
    if (e instanceof RemoteError) throw e
    throw new RemoteError("网络连接失败或流中断，请检查地址、代理和网络", true)
  } finally {
    if (dispatcher) void dispatcher.close()
  }
}
