import type { Provider, SearchInfo, Settings } from "./types"

// Only advertise first-party endpoints. Never redirect an existing key to a new host.
export function searchKind(p?: Provider) {
  if (!p?.enabled) return
  try {
    const u = new URL(p.url)
    if (u.protocol !== "https:" || u.port || u.username || u.password || u.search || u.hash) return
    if (
      (p.protocol === "vertex" && /^(?:[a-z0-9-]+-)?aiplatform\.googleapis\.com$/.test(u.hostname)) ||
      (p.protocol === "gemini" && u.hostname === "generativelanguage.googleapis.com")
    )
      return "Google"
    if (p.protocol === "responses" && u.hostname === "api.openai.com") return "OpenAI"
    if (
      ["chat", "compatible", "responses"].includes(p.protocol) &&
      /^(?:token-plan\.maas\.qianwenaiapi\.com|token-plan\.cn-beijing\.maas\.aliyuncs\.com|dashscope(?:-intl)?\.aliyuncs\.com)$/.test(
        u.hostname,
      )
    )
      return "百炼"
  } catch {}
}
export function allowsSearch(s: Settings, actor: string, p?: Provider) {
  return s.autoSearch && !s.offlineActors.includes(actor) && !!searchKind(p)
}
export function forbidsSearch(text: string) {
  const plain = (text || "").replace(/「[^」]*」|『[^』]*』|“[^”]*”|‘[^’]*’|"[^"]*"/gu, "")
  return (
    /(?:不准|不要|别|禁止|不许|不能|不可以|请勿|勿|先别|先不要|暂停|关掉|关闭)\s*(?:去|用|使用|偷偷|私下|暗中)?\s*(?:上网|联网|连网|网络搜索|网页搜索|在线搜索|在线查|web_search)/iu.test(
      plain,
    ) ||
    /(?:不准|不要|别|禁止|不许|不能|不可以|请勿|勿|先别|先不要)\s*(?:去|用|偷偷|私下|暗中)?\s*(?:上网搜|联网搜|搜索|搜网|搜一下|查网|百度|谷歌|google)/iu.test(
      plain,
    ) ||
    /(?:不联网|不上网|别搜|不准搜|不要搜|禁止搜索|禁止联网|不要查网|不准查网)/u.test(plain)
  )
}
export function searchURL(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return
  try {
    const u = new URL(value)
    if (u.protocol === "https:" && !u.username && !u.password) return u.href
  } catch {}
}
export function parseSources(data: any, info: SearchInfo) {
  const raw = data?.response || data
  const meta = raw?.candidates?.[0]?.groundingMetadata
  if (data?.type?.startsWith("response.web_search_call.")) info.called = true
  if (!meta && !data?.annotation && !data?.item && !raw?.output) return
  const known = new Set(info.links.map((x) => x.url))
  const add = (source: any) => {
    const x = source?.url_citation || source
    const url = searchURL(x?.url || x?.uri)
    if (!url || known.has(url) || info.links.length >= 24) return
    known.add(url)
    info.links.push({ url, title: String(x.title || new URL(url).hostname).slice(0, 180) })
  }
  const queries = new Set(info.queries || [])
  const remember = (q: unknown) => {
    if (typeof q === "string" && q.trim() && queries.size < 10) queries.add(q.trim().slice(0, 1200))
  }
  const annotation = (x: any) => {
    if (x?.type === "url_citation" || x?.url_citation) add(x)
  }
  if (data?.annotation) annotation(data.annotation)
  for (const item of data?.item ? [data.item] : raw?.output || []) {
    if (item.type === "message")
      for (const part of item.content || [])
        for (const ann of part.annotations || []) annotation(ann)
    if (item.type === "web_search_call") {
      info.called = true
      for (const x of item.action?.sources || []) add(x)
      for (const x of item.results || []) add(x)
    }
  }
  for (const part of meta?.groundingChunks || []) add(part.web)
  if (meta?.searchEntryPoint?.renderedContent)
    info.suggestions = String(meta.searchEntryPoint.renderedContent).slice(0, 60000)
  if (Array.isArray(meta?.webSearchQueries)) meta.webSearchQueries.forEach(remember)
  if (queries.size) info.queries = [...queries]
  if (info.links.length || info.suggestions || queries.size) info.called = true
}
