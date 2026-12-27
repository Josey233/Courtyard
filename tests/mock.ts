import { createServer } from "node:http"
import { once } from "node:events"
export type Captured = { url: string; headers: any; body: any }
export async function mock(label: string) {
  const logs: Captured[] = []
  const state = { failure: "", answer: label + "收到", delay: 0, firstDelay: 0, busyOnce: false }
  const server = createServer(async (req, res) => {
    let data = ""
    for await (const b of req) data += b
    const body = JSON.parse(data || "{}"),
      url = req.url!
    logs.push({ url, headers: req.headers, body })
    const json = (o: any) => {
      res.setHeader("Content-Type", "application/json")
      res.end(JSON.stringify(o))
    }
    if (url.endsWith("/models")) return json({ data: [{ id: "mock-a" }, { id: "mock-b" }] })
    if (url.endsWith("/embeddings"))
      return json({ data: [{ embedding: [0.1, 0.2, 0.3] }], usage: { prompt_tokens: 5 } })
    const fail = state.failure
    if (state.busyOnce) {
      state.busyOnce = false
      res.statusCode = 429
      return json({ error: { message: "server busy" } })
    }
    if (state.firstDelay) await new Promise((ok) => setTimeout(ok, state.firstDelay))
    if (/^\d+$/.test(fail)) {
      res.statusCode = Number(fail)
      return json({ error: { message: "secret-do-not-log" } })
    }
    if (fail === "断开") return res.destroy()
    if (fail === "超时") {
      setTimeout(() => res.end(), 450)
      return
    }
    if (fail === "格式") {
      res.end("{oops")
      return
    }
    const g = url.includes("Content"),
      a = url.endsWith("/messages"),
      r = url.endsWith("/responses")
    let msg = state.answer
    if (body.model === "judge") msg = "1"
    if (body.model === "extract") msg = "[0]"
    if (body.model === "digest") msg = "压缩完成"
    if (body.stream || url.includes("streamGenerate")) {
      res.writeHead(200, { "content-type": "text/event-stream" })
      const emit = (e: any) => res.write("data: " + JSON.stringify(e) + "\r\n\r\n")
      for (const part of [msg.slice(0, 2), msg.slice(2)]) {
        emit(
          g
            ? { candidates: [{ content: { parts: [{ text: part }] } }] }
            : a
              ? { type: "content_block_delta", delta: { type: "text_delta", text: part } }
              : r
                ? { type: "response.output_text.delta", delta: part }
                : { choices: [{ delta: { content: part } }] },
        )
        if (fail === "流断") {
          res.end()
          return
        }
        if (state.delay) await new Promise((ok) => setTimeout(ok, state.delay))
      }
      if (g)
        emit({
          candidates: [{ finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        })
      else if (a) {
        emit({ type: "message_delta", usage: { input_tokens: 10, output_tokens: 5 } })
        emit({ type: "message_stop" })
      } else if (r)
        emit({ type: "response.completed", response: { usage: { input_tokens: 10, output_tokens: 5 } } })
      else {
        emit({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } })
        res.write("data: [DONE]\n\n")
      }
      res.end()
    } else
      json(
        g
          ? { candidates: [{ content: { parts: [{ text: msg }] } }] }
          : a
            ? { content: [{ type: "text", text: msg }] }
            : r
              ? { output: [{ type: "message", content: [{ type: "output_text", text: msg }] }] }
              : { choices: [{ message: { content: msg } }] },
      )
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    logs,
    state,
    url: "http://127.0.0.1:" + (server.address() as any).port + "/v1",
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
