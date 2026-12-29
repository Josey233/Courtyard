import type { Provider } from "./types"

// Explicit breakpoints and discounted read rates are separate capabilities.
export function autoPrefix(model: string) {
  return /^gpt-6\.(?:2-(?:sol|astra)|3-astra)(?:-\d{4}-\d{2}-\d{2})?$/.test(model.trim())
}

export function openAITextCache(model: string) {
  const match = /^gpt-(\d+)\.(\d+)(?:-(?:sol|astra|terra|mini|nano|pro))?(?:-\d{4}-\d{2}-\d{2})?$/.exec(
    model.trim(),
  )
  return !!match && (+match[1] > 5 || (+match[1] === 5 && +match[2] >= 6))
}

// Only use extensions on verified endpoints. Never infer a vendor from a proxy's model name.
export function cacheAdapter(p: Provider, model: string) {
  const url = p.url.replace(/\/+$/, "")
  if (p.protocol === "responses" && url === "https://api.openai.com/v1" && openAITextCache(model))
    return "openai"
  if (
    (p.protocol === "chat" || p.protocol === "compatible") &&
    model.trim() === "qwen4-max" &&
    [
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1",
    ].includes(url)
  )
    return "qwen"
}
