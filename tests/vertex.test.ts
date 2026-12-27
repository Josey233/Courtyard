import { test } from "node:test"
import assert from "node:assert/strict"
import { generateKeyPairSync, verify } from "node:crypto"
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from "undici"
import { encode, send } from "../src/core/protocol"
import { vertexBase, serviceAccount, forgetVertex } from "../src/core/vertex"
import { providerDefaults, profileDefaults } from "../src/types"

const p = { ...providerDefaults, id: "vertex", protocol: "vertex" as const, project: "test-project" }
p.url = vertexBase(p)
const m = { ...profileDefaults, id: "v", provider: p.id, model: "gemini-helium" }
const prompt = { system: "test", history: [{ role: "user" as const, content: "hi" }] }
test("Vertex endpoints and credential guards", () => {
  assert.equal(
    p.url,
    "https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/google",
  )
  assert.equal(
    vertexBase({ ...p, vertexMode: "express" }),
    "https://aiplatform.googleapis.com/v1/publishers/google",
  )
  assert.match(vertexBase({ ...p, location: "us-central1" }), /^https:\/\/us-central1-aiplatform/)
  assert.throws(() => vertexBase({ ...p, location: "foo.com/" }))
  assert.throws(() => serviceAccount("{}"))
  assert.throws(() => encode(p, m, prompt, "模型列表"))
  assert.throws(() => encode(p, { ...m, model: "gemini-4helium" }, prompt, "聊天"))
})
test("Vertex OAuth refresh, streaming, API key and destination protection", async () => {
  const previous = getGlobalDispatcher(),
    mock = new MockAgent()
  mock.disableNetConnect()
  setGlobalDispatcher(mock)
  try {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    const account = JSON.stringify({
      client_email: "test@test-project.iam.gserviceaccount.com",
      private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
      type: "service_account",
    })
    const secret = { account, key: "", headers: "", proxy: "" }
    const oauth = mock.get("https://oauth2.googleapis.com"),
      api = mock.get("https://aiplatform.googleapis.com")
    let exchanges = 0,
      verified = false
    oauth
      .intercept({ path: "/token", method: "POST" })
      .reply(200, (opts) => {
        const jwt = new URLSearchParams(String(opts.body)).get("assertion")!.split(".")
        verified = verify(
          "RSA-SHA256",
          Buffer.from(jwt.slice(0, 2).join(".")),
          publicKey,
          Buffer.from(jwt[2], "base64url"),
        )
        exchanges++
        return { access_token: "mock-" + exchanges, expires_in: exchanges === 1 ? 60 : 3600 }
      })
      .times(2)
    const chunk = { candidates: [{ content: { parts: [{ text: "收到" }] }, finishReason: "STOP" }] }
    for (const n of [1, 2, 2]) {
      api
        .intercept({
          method: "POST",
          path: new URL(p.url).pathname + "/models/gemini-helium:streamGenerateContent?alt=sse",
          headers: { authorization: "Bearer mock-" + n },
        })
        .reply(200, "data: " + JSON.stringify(chunk) + "\n\n", {
          headers: { "content-type": "text/event-stream" },
        })
      const parts: string[] = []
      assert.equal(
        await send(p, m, secret, prompt, "聊天", new AbortController().signal, (x) => parts.push(x), {}),
        "收到",
      )
      assert.deepEqual(parts, ["收到"])
    }
    assert.ok(verified)
    assert.equal(exchanges, 2)
    for (const vertexMode of ["express", "key"]) {
      const provider = { ...p, vertexMode, url: vertexBase({ ...p, vertexMode }) }
      const path = new URL(provider.url).pathname + "/models/test-model:generateContent"
      api.intercept({ path, method: "POST", headers: { "x-goog-api-key": "dummy" } }).reply(200, chunk)
      assert.equal(
        await send(
          provider,
          { ...m, model: "test-model", stream: false },
          { ...secret, account: "", key: "dummy" },
          prompt,
          "测试",
          new AbortController().signal,
          () => {},
          {},
        ),
        "收到",
      )
    }
    await assert.rejects(
      send(
        { ...p, url: "https://example.org" },
        m,
        secret,
        prompt,
        "聊天",
        new AbortController().signal,
        () => {},
        {},
      ),
      /地址不匹配/,
    )
    mock.assertNoPendingInterceptors()
  } finally {
    forgetVertex()
    setGlobalDispatcher(previous)
    await mock.close()
  }
})
