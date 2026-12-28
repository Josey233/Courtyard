import { useEffect, useState } from "react"
import { Pause, Play, SkipForward, Square, Volume2 } from "lucide-react"
import type { AudioEvent } from "../media"
import { call, toast } from "./kit"

function append(a: Uint8Array, b: Uint8Array) {
  const v = new Uint8Array(a.length + b.length)
  v.set(a)
  v.set(b, a.length)
  return v
}
// RIFF metadata can straddle network packets. Ignore sentinel sizes used by streaming servers.
export function waveHeader(b: Uint8Array) {
  const view = new DataView(b.buffer, b.byteOffset, b.length)
  let rate = 0,
    channels = 0,
    pcm = false
  const tag = (i: number) => String.fromCharCode(...b.slice(i, i + 4))
  if (b.length < 12) return
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null
  for (let i = 12; i + 8 <= b.length;) {
    const len = view.getUint32(i + 4, true)
    if (tag(i) === "data") return pcm ? { rate, channels, offset: i + 8 } : null
    if (i + 8 + len > b.length) return
    if (tag(i) === "fmt " && len >= 16) {
      channels = view.getUint16(i + 10, true)
      rate = view.getUint32(i + 12, true)
      pcm =
        view.getUint16(i + 8, true) === 1 &&
        view.getUint16(i + 22, true) === 16 &&
        channels > 0 &&
        channels <= 2 &&
        rate >= 8000 &&
        rate <= 96000
    }
    i += 8 + len + (len % 2)
  }
}

type Entry = {
  event: AudioEvent
  chunks: Uint8Array[]
  end: boolean
  carry: Uint8Array
  rate: number
  channels: number
  wav: boolean
  buffered: boolean
}
export class AudioPlayer {
  queue: Entry[] = []
  ctx?: AudioContext
  stopped = false
  paused = false
  playing = new Set<AudioBufferSourceNode>()
  next = 0
  decoding = false
  url = ""
  media?: MediaSource
  audio?: HTMLAudioElement
  source?: SourceBuffer
  constructor(
    public change: () => void,
    private problem: (message: string) => void,
  ) {}
  get current() {
    return this.queue[0]
  }
  receive(e: AudioEvent) {
    if (this.stopped) return
    if (e.type === "cancel") {
      this.drop(
        (x) =>
          (!e.message || x.message === e.message) &&
          (!e.actor || x.actor === e.actor) &&
          (!e.room || e.room === x.room),
      )
      return
    }
    let item = this.queue.find((x) => x.event.key === e.key)
    if (!item && e.type === "part") {
      item = {
        event: e,
        chunks: [],
        end: false,
        carry: new Uint8Array(),
        rate: e.rate,
        channels: 1,
        wav: e.format === "wav",
        buffered: false,
      }
      this.queue.push(item)
      this.change()
    }
    if (!item) return
    if (e.bytes) item.chunks.push(e.bytes)
    if (e.type === "end") item.end = true
    this.pump()
  }
  private reset() {
    for (const src of this.playing) {
      src.onended = null
      src.stop()
      src.disconnect()
    }
    this.playing.clear()
    if (this.audio) {
      this.audio.pause()
      this.audio.onended = null
      this.audio.onerror = null
    }
    if (this.url) URL.revokeObjectURL(this.url)
    this.audio = undefined
    this.media = undefined
    this.source = undefined
    this.url = ""
    this.next = 0
    this.decoding = false
  }
  private finish(q: Entry, error = false) {
    if (this.current !== q) return
    if (error) this.problem("音频无法播放，请检查格式和采样率")
    this.reset()
    this.queue.shift()
    this.change()
    this.pump()
  }
  drop(test: (e: AudioEvent) => boolean) {
    if (this.current && test(this.current.event)) this.reset()
    this.queue = this.queue.filter((q) => !test(q.event))
    if (!this.queue.length) this.paused = false
    this.change()
    this.pump()
  }
  dispose() {
    this.stopped = true
    this.reset()
    void this.ctx?.close()
  }
  toggle() {
    this.paused = !this.paused
    if (this.paused) {
      this.audio?.pause()
      void this.ctx?.suspend()
    } else {
      void this.ctx?.resume()
      if (this.audio) void this.audio.play().catch(() => {})
      this.pump()
    }
    this.change()
  }
  private schedule(buf: AudioBuffer, q: Entry) {
    const ctx = this.ctx!
    const node = ctx.createBufferSource()
    node.buffer = buf
    node.detune.value = q.event.pitch * 100
    node.connect(ctx.destination)
    this.playing.add(node)
    this.next = Math.max(ctx.currentTime + 0.012, this.next)
    node.onended = () => {
      this.playing.delete(node)
      node.disconnect()
      if (this.current === q) this.pump()
    }
    node.start(this.next)
    this.next += buf.duration / Math.pow(2, q.event.pitch / 12)
  }
  private mp3(q: Entry) {
    if (!this.media) {
      const ms = (this.media = new MediaSource())
      const audio = (this.audio = new Audio())
      audio.src = this.url = URL.createObjectURL(ms)
      audio.preservesPitch = false
      audio.playbackRate = Math.pow(2, q.event.pitch / 12)
      audio.onended = () => this.finish(q)
      audio.onerror = () => this.finish(q, true)
      ms.addEventListener("sourceopen", () => {
        if (this.current !== q || this.source) return
        try {
          const buf = (this.source = ms.addSourceBuffer("audio/mpeg"))
          buf.addEventListener("updateend", () => {
            if (this.current === q) this.pump()
          })
          buf.addEventListener("error", () => this.finish(q, true))
          this.pump()
          if (!this.paused)
            void audio.play().catch(() => {
              if (!this.paused) this.finish(q, true)
            })
        } catch {
          this.finish(q, true)
        }
      })
    }
    if (this.source && !this.source.updating && this.media.readyState === "open") {
      if (q.chunks.length) this.source.appendBuffer(new Uint8Array(q.chunks.shift()!))
      else if (q.end) this.media.endOfStream()
    }
  }
  pump() {
    const q = this.current
    if (!q || this.paused || this.decoding || this.stopped) return
    try {
      if (q.event.format === "mp3" && window.MediaSource?.isTypeSupported("audio/mpeg")) {
        this.mp3(q)
        return
      }
      const ctx = (this.ctx ??= new AudioContext({ latencyHint: "interactive" }))
      if (ctx.state === "suspended") void ctx.resume()
      if (q.event.format === "mp3") q.buffered = true
      if (q.buffered && !q.end) return
      if (q.chunks.length) {
        for (const c of q.chunks) q.carry = append(q.carry, c)
        q.chunks = []
        if (q.wav) {
          const meta = waveHeader(q.carry)
          if (meta === undefined && !q.end) return
          if (!meta) q.buffered = true
          else {
            q.rate = meta.rate
            q.channels = meta.channels
            q.carry = q.carry.slice(meta.offset)
          }
          q.wav = false
        }
        if (q.buffered && !q.end) return
      }
      if (q.buffered && q.carry.length && q.end) {
        this.decoding = true
        const data = new Uint8Array(q.carry)
        q.carry = new Uint8Array()
        void ctx
          .decodeAudioData(data.buffer)
          .then((buf) => {
            if (q === this.current) {
              this.decoding = false
              this.schedule(buf, q)
            }
          })
          .catch(() => this.finish(q, true))
        return
      }
      if (!q.buffered) {
        const frames = Math.floor(q.carry.length / (2 * q.channels))
        if (frames && (q.end || frames >= q.rate / 30)) {
          const buf = ctx.createBuffer(q.channels, frames, q.rate),
            view = new DataView(q.carry.buffer, q.carry.byteOffset, q.carry.length)
          for (let ch = 0; ch < q.channels; ch++) {
            const samples = buf.getChannelData(ch)
            for (let i = 0; i < frames; i++)
              samples[i] = view.getInt16((i * q.channels + ch) * 2, true) / 32768
          }
          q.carry = q.carry.slice(frames * q.channels * 2)
          this.schedule(buf, q)
        }
      }
      if (q.end && !this.playing.size) this.finish(q)
    } catch {
      this.finish(q, true)
    }
  }
}
export function Playback() {
  const [, refresh] = useState(0)
  const [player] = useState(() => new AudioPlayer(() => refresh((n) => n + 1), toast))
  useEffect(() => {
    const off = window.courtyard.audio((e) => player.receive(e))
    return () => {
      off()
      player.dispose()
    }
  }, [player])
  const e = player.current?.event
  if (!e) return null
  const stop = (all: boolean) => {
    player.drop((x) => all || x.message === e.message)
    void call("mediaStop", all ? { kind: "voice" } : { kind: "voice", message: e.message })
  }
  return (
    <aside className="audioBar" aria-label="语音播放">
      <Volume2 size={16} />
      <span>
        {e.name} · {player.paused ? "已暂停" : "朗读中"}
      </span>
      <button title={player.paused ? "继续播放" : "暂停播放"} onClick={() => player.toggle()}>
        {player.paused ? <Play /> : <Pause />}
      </button>
      <button title="跳过这条" onClick={() => stop(false)}>
        <SkipForward />
      </button>
      <button title="停止全部朗读" onClick={() => stop(true)}>
        <Square />
      </button>
    </aside>
  )
}
