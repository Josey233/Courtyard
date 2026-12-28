import type { Resources } from "../media"
import { fail } from "./mediaTransport"

export type WorkSpec = {
  id: string
  lane: string
  weight: number
  priority: number
  limit: number
  signal: AbortSignal
}
type Work = WorkSpec & { start: () => void; drop: () => void }
// A lane can be a provider, local accelerator or a future recognizer. Reservations are advisory MiB.
export class WorkQueue {
  waiting: Work[] = []
  active = new Set<Work>()
  constructor(private config: () => Resources) {}
  run<T>(spec: WorkSpec, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      spec.signal.throwIfAborted()
      if (this.waiting.length >= 128) fail("队列已满，请稍后再试")
      if (spec.weight > this.config().vram && this.config().vram) fail("单项显存预留超过总预算")
      const item: Work = {
        ...spec,
        start: () => {
          spec.signal.removeEventListener("abort", item.drop)
          this.active.add(item)
          Promise.resolve()
            .then(() => {
              spec.signal.throwIfAborted()
              return fn()
            })
            .then(resolve, reject)
            .finally(() => {
              this.active.delete(item)
              this.pump()
            })
        },
        drop: () => {
          this.waiting = this.waiting.filter((x) => x !== item)
          reject(Error("已取消"))
          this.pump()
        },
      }
      spec.signal.addEventListener("abort", item.drop, { once: true })
      this.waiting.push(item)
      this.waiting.sort((a, b) => b.priority - a.priority)
      this.pump()
    })
  }
  private pump() {
    const { parallel, vram } = this.config()
    for (const job of [...this.waiting]) {
      if (job.limit === 1 && this.waiting.find((x) => x.lane === job.lane) !== job) continue
      const busy = [...this.active]
      if (busy.length >= parallel) return
      if (vram && busy.reduce((n, x) => n + x.weight, 0) + job.weight > vram) continue
      if (busy.filter((x) => x.lane === job.lane).length >= job.limit) continue
      this.waiting.splice(this.waiting.indexOf(job), 1)
      job.start()
    }
  }
}
