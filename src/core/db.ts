import { DatabaseSync } from "node:sqlite"
import { randomUUID } from "node:crypto"
import { mkdirSync, existsSync } from "node:fs"
import { join } from "node:path"
import {
  defaults,
  type Settings,
  type Records,
  type Entities,
  type Message,
  type Usage,
  type Memory,
} from "../types"
export const id = () => randomUUID() as string
export const stamp = () => new Date().toISOString().replace(/[:.]/g, "-") + "-" + id().slice(0, 4)
export function tokens(s: string) {
  return Math.ceil(s.replace(/[^\x00-\x7f]/g, "").length / 3 + (s.match(/[^\x00-\x7f]/g) || []).length * 1.3)
}
export function terms(s: string) {
  const parts = s.toLowerCase().match(/[a-z\d_]+|[\p{Script=Han}]+/gu) || []
  return [
    ...new Set(
      parts.flatMap((w) =>
        w.length < 2 || /^[a-z\d_]/.test(w) ? [w] : [...w].map((_, i) => w.slice(i, i + 2)),
      ),
    ),
  ].join(" ")
}
export function verify(file: string) {
  if (!existsSync(file)) throw Error("找不到备份")
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    if (
      db.prepare("pragma integrity_check").get()?.integrity_check !== "ok" ||
      db.prepare("pragma application_id").get()?.application_id !== 918273 ||
      ![1, 2].includes(Number(db.prepare("pragma user_version").get()?.user_version))
    )
      throw Error("文件损坏或不是兼容的庭院备份")
    for (const table of ["docs", "messages", "requests", "meta", "idx", "vectors"])
      db.prepare("SELECT * FROM " + table + " LIMIT 1").get()
  } finally {
    db.close()
  }
}
export class Store {
  private revisions = new Map<string, number>()
  revision(room: string) {
    return this.revisions?.get(room) || 0
  }
  changedRoom(room: string) {
    this.revisions.set(room, this.revision(room) + 1)
  }
  db: DatabaseSync
  settings: Settings
  constructor(public dir: string, snapshot?: DatabaseSync) {
    // A snapshot must not run startup migrations or mark jobs interrupted.
    if (snapshot) {
      this.db = snapshot
      this.settings = { ...defaults, ...this.meta("settings") }
      return
    }
    mkdirSync(join(dir, "备份"), { recursive: true })
    const file = join(dir, "courtyard.sqlite"),
      existing = existsSync(file)
    this.db = new DatabaseSync(file)
    try {
      const version = Number(this.db.prepare("PRAGMA user_version").get()?.user_version)
      if (version > 2) throw Error("请使用更新版本的庭院")
      if (
        existing &&
        version === 0 &&
        this.db.prepare("select 1 from sqlite_master where type='table' limit 1").get()
      )
        throw Error("目录内已有其他数据库，请检查资料路径")
      if (
        existing &&
        version > 0 &&
        this.db.prepare("pragma application_id").get()?.application_id !== 918273
      )
        throw Error("无法识别数据库")
      if (version === 1) this.backup("升级前")
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
 BEGIN; PRAGMA application_id=918273;
 CREATE TABLE IF NOT EXISTS docs(kind TEXT,id TEXT PRIMARY KEY,body TEXT);
 CREATE INDEX IF NOT EXISTS docType ON docs(kind);
 CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,room TEXT,body TEXT);
 CREATE INDEX IF NOT EXISTS chronology ON messages(room,seq);
 CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY,time INTEGER,body TEXT);
 CREATE INDEX IF NOT EXISTS byTime ON requests(time);
 CREATE VIRTUAL TABLE IF NOT EXISTS idx USING fts5(id UNINDEXED,words);
 CREATE TABLE IF NOT EXISTS vectors(id TEXT PRIMARY KEY,model TEXT,body TEXT);
 CREATE INDEX IF NOT EXISTS roundRoom ON docs(json_extract(body,\'$.room\')) WHERE kind=\'rounds\';
 PRAGMA user_version=2; COMMIT;`)
      this.settings = { ...defaults, ...this.meta("settings") }
      this.db
        .exec(`update messages set body=json_set(body,'$.state','partial') where json_extract(body,'$.state')='writing';
 update docs set body=json_set(body,'$.state','异常退出') where kind='rounds' and json_extract(body,'$.state')='进行中';
 update requests set body=json_set(body,'$.status','异常退出') where json_extract(body,'$.status')='请求中'`)
    } catch (e) {
      this.db.close()
      throw e
    }
  }
  transaction<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE")
    try {
      let v = fn()
      this.db.exec("COMMIT")
      return v
    } catch (e) {
      this.db.exec("ROLLBACK")
      throw e
    }
  }
  backup(label = "手动") {
    const f = join(this.dir, "备份", label + "-" + stamp() + ".sqlite")
    this.db.prepare("VACUUM INTO ?").run(f)
    verify(f)
    return f
  }
  close() {
    this.db.close()
  }
  set(k: string, v: unknown) {
    this.db.prepare("INSERT OR REPLACE INTO meta VALUES(?,?)").run(k, JSON.stringify(v))
  }
  meta(k: string) {
    return JSON.parse(String(this.db.prepare("SELECT v FROM meta WHERE k=?").get(k)?.v ?? "null"))
  }
  configure(s: Partial<Settings>) {
    this.settings = { ...this.settings, ...s }
    this.set("settings", this.settings)
  }
  rows<T>(sql: string, ...args: (string | number)[]): T[] {
    return this.db
      .prepare(sql)
      .all(...args)
      .map((r) => JSON.parse(String(r.body)))
  }
  all<K extends Entities>(kind: K) {
    return this.rows<Records[K]>("SELECT body FROM docs WHERE kind=? order by rowid", kind)
  }
  get<K extends Entities>(kind: K, key: string): Records[K] | undefined {
    return this.rows<Records[K]>("SELECT body FROM docs WHERE kind=? and id=?", kind, key)[0]
  }
  put<K extends Entities>(kind: K, v: Records[K]) {
    this.db
      .prepare(
        "INSERT INTO docs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE docs.kind=excluded.kind",
      )
      .run(kind, v.id, JSON.stringify(v))
    if (kind === "memories") {
      this.unindex(v.id)
      this.index(v as Memory)
    }
    return v
  }
  index(m: Memory) {
    this.db.prepare("insert into idx values(?,?)").run(m.id, terms(m.text))
  }
  unindex(key: string) {
    this.db.prepare("delete from idx where id=?").run(key)
    this.db.prepare("delete from vectors where id=?").run(key)
  }
  rebuild() {
    this.transaction(() => {
      this.db.exec("delete from idx;delete from vectors")
      for (const m of this.all("memories")) this.index(m)
    })
  }
  matches(text: string) {
    let query = terms(text)
      .split(" ")
      .filter(Boolean)
      .slice(-64)
      .map((x) => '"' + x + '"')
      .join(" OR ")
    return new Set(
      query
        ? this.db
            .prepare("select id from idx where idx match ? order by rank limit 300")
            .all(query)
            .map((r) => String(r.id))
        : [],
    )
  }
  remove(kind: Entities, key: string) {
    this.db.prepare("DELETE FROM docs WHERE kind=? AND id=?").run(kind, key)
    if (kind === "memories") this.unindex(key)
    if (kind === "providers") this.set("secret:" + key, null)
  }
  write(m: Message) {
    if (m.state === "done") this.changedRoom(m.room)
    this.db
      .prepare(
        "INSERT INTO messages(id,room,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(m.id, m.room, JSON.stringify(m))
    return m
  }
  message(key: string): Message | undefined {
    return this.rows<Message>("SELECT body FROM messages WHERE id=?", key)[0]
  }
  history(room: string, limit = -1, skip = 0) {
    return this.rows<Message>(
      "SELECT body FROM messages WHERE room=? order by seq desc limit ? offset ?",
      room,
      limit,
      skip,
    ).reverse()
  }
  search(room: string, q: string) {
    return this.rows<Message>(
      "SELECT body FROM messages WHERE room=? AND instr(lower(json_extract(body,'$.text')),lower(?))>0 order by seq desc limit 500",
      room,
      q,
    )
  }
  usage(u: Usage) {
    this.db.prepare("insert or replace into requests values(?,?,?)").run(u.id, u.time, JSON.stringify(u))
  }
  usages(since = 0) {
    return this.rows<Usage>("SELECT body FROM requests WHERE time>=? order by time desc", since)
  }
  // Reports follow live connection IDs. Keep the billing ledger intact so
  // deleting a connection cannot reset the daily/monthly spending limits.
  reportedUsages(since = 0, round?: string) {
    const providers = new Set(
      this.db
        .prepare("SELECT id FROM docs WHERE kind='providers'")
        .all()
        .map((p) => String(p.id)),
    )
    const rows = round
      ? this.rows<Usage>(
          "SELECT body FROM requests WHERE json_extract(body,'$.round')=? order by time",
          round,
        )
      : this.usages(since)
    return rows.filter((x) => x.provider === "local-sapi" || providers.has(x.provider))
  }
}
