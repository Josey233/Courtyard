import { DatabaseSync } from "node:sqlite"
import { constants, copyFileSync, existsSync, lstatSync, readdirSync, renameSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { id, Store, verify } from "./db"
import type { Message } from "../types"
import { replay } from "./story"

// Shared deletion semantics for the live store and private copies of older snapshots.
// The caller owns the transaction. A partial deletion never re-enables retained content.
export function eraseData(db: Store, key: string, history: boolean, memories: boolean) {
  const kind = db.get("rooms", key) ? "rooms" : db.get("dissolved", key) ? "dissolved" : "retained"
  const source = db.get(kind, key)
  if (!source) return
  if ("history" in source) {
    history &&= source.history
    memories &&= source.memories
  }
  const media = db.meta("mediaRooms") || {}
  delete media[key]
  const sql = db.db
  db.remove(kind, key)
  db.set("mediaRooms", media)
  const forget = sql.prepare("delete from meta where k=?")
  const assets = new Set<string>()
  const collect = (m: Message) => {
    for (const a of m.attachments || [])
      if (a.kind === "image" && /^[a-f0-9]{64}$/.test(a.path)) assets.add(a.path)
  }
  for (const slot of db.meta("slots:" + key) || []) {
    for (const m of db.meta("slot:" + slot.id)?.rows || []) collect(m)
    forget.run("slot:" + slot.id)
  }
  for (const prefix of ["slots:", "reading:", "processed:", "summary:"]) forget.run(prefix + key)
  sql.prepare("delete from meta where instr(k,?)=1").run("draft:" + key + ":")
  sql.prepare("delete from docs where kind='rounds' and json_extract(body,'$.room')=?").run(key)
  const ids = new Set(
    sql
      .prepare("select id from messages where room=?")
      .all(key)
      .map((r) => String(r.id)),
  )
  let saved = false
  for (const m of db.all("memories")) {
    const local = m.room === key && m.scope !== "global"
    if (local && !memories) {
      db.remove("memories", m.id)
      continue
    }
    if (local) saved = true
    if (!history && ids.has(m.source)) db.put("memories", { ...m, source: "" })
  }
  for (const id of ids) forget.run("manual:" + id)
  if (!history) {
    for (const row of sql
      .prepare("select body from messages where room=? and json_type(body,'$.attachments')='array'")
      .iterate(key))
      collect(JSON.parse(String(row.body)))
    sql.prepare("delete from messages where room=?").run(key)
  }
  // Images may still belong to a branch, a saved game or a character reference.
  for (const hash of assets) {
    if (
      !sql.prepare("select 1 from messages where instr(body,?) limit 1").get(hash) &&
      !sql
        .prepare("select 1 from meta where (k like 'slot:%' or k='mediaActors') and instr(v,?) limit 1")
        .get(hash)
    )
      forget.run("asset:image:" + hash)
  }
  if ((history && ids.size) || saved)
    db.put("retained", {
      id: key,
      name: source.name,
      updated: Date.now(),
      history: history && !!ids.size,
      memories: saved,
    })
}

type Queue = { rooms: Map<string, { history: boolean; memories: boolean }>; messages: Map<string, string> }
function pending(db: Store): Queue {
  const rooms: Queue["rooms"] = new Map(),
    messages: Queue["messages"] = new Map()
  for (const row of db.db.prepare("SELECT k,v FROM meta WHERE k GLOB 'purge:*'").all()) {
    const [, kind, key] = String(row.k).split(":")
    if (kind === "room") rooms.set(key, JSON.parse(String(row.v)))
    if (kind === "message") messages.set(key, JSON.parse(String(row.v)))
  }
  return { rooms, messages }
}

function scrub(db: Store, queue: Queue, backup = false) {
  const sql = db.db
  sql.exec("PRAGMA secure_delete=ON")
  db.transaction(() => {
    const replayRooms = new Set<string>()
    for (const [key, room] of queue.messages) {
      const m = db.message(key)
      if (m && (!backup || m.room !== room)) continue
      if (m && backup) {
        sql.prepare("DELETE FROM messages WHERE id=?").run(key)
        if (m.story) replayRooms.add(room)
      }
      sql.prepare("DELETE FROM meta WHERE k=? OR k=?").run("manual:" + key, "summary:" + room)
    }
    for (const room of replayRooms) {
      const r = db.get("rooms", room)
      if (r?.story) replay(db, r)
    }
    if (backup) for (const [key, keep] of queue.rooms) eraseData(db, key, keep.history, keep.memories)
    for (const m of db.all("memories")) {
      if (!m.source || !queue.messages.has(m.source) || db.message(m.source)) continue
      if (m.auto && !m.pinned && m.scope !== "global" && !db.get("retained", m.room)?.memories)
        db.remove("memories", m.id)
      else db.put("memories", { ...m, source: "" })
    }
    // Detached costs still count toward the spending limits. Branches can share round IDs.
    sql.exec(`
      UPDATE requests SET body=json_remove(json_set(body,'$.room','','$.roomName','','$.round',''),'$.message')
      WHERE json_extract(body,'$.room') <> '' AND NOT EXISTS (
        SELECT 1 FROM docs WHERE id=json_extract(requests.body,'$.room') AND kind IN ('rooms','dissolved','retained')
      );
      UPDATE requests SET body=json_remove(body,'$.message')
      WHERE json_extract(body,'$.message') <> '' AND NOT EXISTS (
        SELECT 1 FROM messages WHERE messages.id=json_extract(requests.body,'$.message')
      );
      DELETE FROM meta WHERE k GLOB 'manual:*' AND NOT EXISTS (SELECT 1 FROM messages WHERE id=substr(meta.k,8));
      DELETE FROM meta WHERE k GLOB 'asset:image:*' AND length(k)=76
        AND NOT EXISTS (SELECT 1 FROM messages WHERE instr(body,substr(meta.k,13)))
        AND NOT EXISTS (SELECT 1 FROM meta AS ref WHERE (ref.k GLOB 'slot:*' OR ref.k='mediaActors')
          AND instr(ref.v,substr(meta.k,13)));
      DELETE FROM vectors WHERE NOT EXISTS (SELECT 1 FROM docs WHERE kind='memories' AND id=vectors.id);
      DELETE FROM idx WHERE NOT EXISTS (SELECT 1 FROM docs WHERE kind='memories' AND id=idx.id);
      INSERT INTO idx(idx) VALUES('rebuild');
      INSERT INTO idx(idx) VALUES('integrity-check');
    `)
    const forget = sql.prepare("DELETE FROM meta WHERE k=?")
    for (const key of queue.rooms.keys()) forget.run("purge:room:" + key)
    for (const key of queue.messages.keys()) forget.run("purge:message:" + key)
  })
  sql.exec("VACUUM")
  if (sql.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy)
    throw Error("数据库日志被占用，请关闭其他查看器后重试")
  if (sql.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
    throw Error("数据库完整性检查失败")
}

// Never infer a deletion from a missing room: restored, imported and migrated
// stores may legitimately differ. Only replay explicit deletion IDs.
const managed =
  /^(?:自动|手动|升级前|更新前|恢复前|迁移前|清理后)-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{4}\.sqlite$/
function standalone(path: string) {
  const st = lstatSync(path)
  if (!st.isFile() || st.nlink !== 1 || ["-wal", "-shm", "-journal"].some((x) => existsSync(path + x)))
    throw Error("备份已打开或是链接")
  return st
}
function cleanSnapshot(path: string, dir: string, queue: Queue) {
  const original = standalone(path)
  const tmp = path + ".clean-" + id()
  copyFileSync(path, tmp, constants.COPYFILE_EXCL)
  try {
    verify(tmp)
    const sql = new DatabaseSync(tmp)
    try {
      if (sql.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger'").get()) throw Error("备份结构异常")
      const snap = new Store(dir, sql)
      const affected =
        [...queue.rooms.keys()].some(
          (k) =>
            snap.get("rooms", k) ||
            snap.get("dissolved", k) ||
            snap.get("retained", k) ||
            snap.meta("purge:room:" + k),
        ) || [...queue.messages.keys()].some((k) => snap.message(k) || snap.meta("purge:message:" + k))
      if (!affected) return false
      sql.exec("PRAGMA journal_mode=DELETE")
      scrub(snap, queue, true)
    } finally {
      sql.close()
    }
    verify(tmp)
    const again = standalone(path)
    if (again.ino !== original.ino || again.mtimeMs !== original.mtimeMs || again.size !== original.size)
      throw Error("备份已变化")
    renameSync(tmp, path)
    return true
  } finally {
    for (const side of ["", "-wal", "-shm", "-journal"]) if (existsSync(tmp + side)) unlinkSync(tmp + side)
  }
}
export function cleanDeleted(db: Store) {
  const queue = pending(db)
  const dir = join(db.dir, "备份")
  const st = lstatSync(dir)
  if (!st.isDirectory() || st.isSymbolicLink()) throw Error("备份目录异常，未执行数据库清理")
  let backups = 0
  const count = queue.messages.size + queue.rooms.size
  if (count) {
    for (const name of readdirSync(dir).filter((x) => managed.test(x))) {
      try {
        if (cleanSnapshot(join(dir, name), dir, queue)) backups++
      } catch {
        throw Error("清理未完成，请检查备份是否被占用、损坏或空间不足，处理后重试。文件 " + name)
      }
    }
  }
  scrub(db, queue)
  return { count, backups }
}
