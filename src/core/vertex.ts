import { createHash, createPrivateKey, sign } from "node:crypto"
import { fetch, type Dispatcher } from "undici"
import type { Provider } from "../types"

const oauth = "https://oauth2.googleapis.com/token"
const scope = "https://www.googleapis.com/auth/cloud-platform"
export function vertexBase(p: Pick<Provider, "vertexMode" | "project" | "location">) {
  if (p.vertexMode === "express") return "https://aiplatform.googleapis.com/v1/publishers/google"
  if (!["account", "key"].includes(p.vertexMode)) throw Error("请选择 Vertex AI 认证方式")
  if (!/^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$/.test(p.project))
    throw Error("请填写 Google Cloud 项目 ID，不要填项目名称")
  if (!/^(global|[a-z]{2,20}-[a-z]+\d{1,2})$/.test(p.location))
    throw Error("地区示例为 global 或 us-central1")
  const prefix = p.location === "global" ? "" : p.location + "-"
  return `https://${prefix}aiplatform.googleapis.com/v1/projects/${p.project}/locations/${p.location}/publishers/google`
}
export function serviceAccount(raw?: string) {
  if (!raw) throw Error("请选择服务账号 JSON 文件")
  try {
    const a = JSON.parse(raw)
    if (
      a.type !== "service_account" ||
      !/^[-a-zA-Z0-9_.]+@[-a-zA-Z0-9.]+\.gserviceaccount\.com$/.test(a.client_email) ||
      typeof a.private_key !== "string" ||
      (a.token_uri && a.token_uri !== oauth)
    )
      throw Error()
    const key = createPrivateKey(a.private_key)
    if (key.asymmetricKeyType !== "rsa") throw Error()
    return { email: a.client_email as string, key }
  } catch {
    throw Error("服务账号 JSON 无效，请使用 Google Cloud 下载的原始服务账号密钥文件")
  }
}
const tokens = new Map<string, { hash: string; token: string; until: number }>()
export function forgetVertex(id?: string) {
  if (id) tokens.delete(id)
  else tokens.clear()
}
export async function bearer(id: string, raw: string, signal: AbortSignal, dispatcher?: Dispatcher) {
  const hash = createHash("sha256").update(raw).digest("hex"),
    prev = tokens.get(id)
  if (prev?.hash === hash && prev.until > Date.now() + 120000) return prev.token
  const { email, key } = serviceAccount(raw)
  const now = Math.floor(Date.now() / 1000)
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url")
  const claim =
    b64({ alg: "RS256", typ: "JWT" }) +
    "." +
    b64({ iss: email, scope, aud: oauth, iat: now, exp: now + 3600 })
  const assertion = claim + "." + sign("RSA-SHA256", Buffer.from(claim), key).toString("base64url")
  const res = await fetch(oauth, {
    method: "POST",
    signal,
    redirect: "error",
    dispatcher,
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  })
  const data = (await res.json().catch(() => null)) as any
  if (!res.ok || typeof data?.access_token !== "string" || !data.access_token)
    throw Error("Google 令牌申请失败（HTTP " + res.status + "），请检查服务账号密钥和系统时间")
  tokens.set(id, {
    hash,
    token: data.access_token,
    until: Date.now() + Math.min(3600, Number(data.expires_in) || 0) * 1000,
  })
  return data.access_token as string
}
