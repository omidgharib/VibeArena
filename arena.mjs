import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const hash = data => createHash('sha256').update(data).digest('hex')
export const read = path => readFileSync(new URL(path, import.meta.url),'utf8')
export const starter = () => Object.fromEntries(
  ['index.html','main.tsx','City.tsx','theme.css','series.ts','chart.json','data.json']
    .map(name => [name,read('./city/'+name)]))
export function validateChart(raw) {
  const chart = JSON.parse(raw)
  if (!['line','bars'].includes(chart.kind) || !/^#[a-f0-9]{6}$/i.test(chart.color)
    || typeof chart.color !== 'string' || Object.keys(chart).length !== 2) throw Error('invalid chart')
  return chart
}

export function openArena(file, now = Date.now) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY, credential TEXT, start INTEGER, deadline INTEGER, stopped INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS revisions (
      room TEXT, rev INTEGER, at INTEGER, actor TEXT, request TEXT, digest TEXT, content TEXT,
      PRIMARY KEY(room,rev), UNIQUE(room,request));
    CREATE TABLE IF NOT EXISTS receipts (
      room TEXT PRIMARY KEY, id TEXT, rev INTEGER, digest TEXT, deadline INTEGER, sealed INTEGER);
    CREATE TABLE IF NOT EXISTS calls (
      room TEXT PRIMARY KEY, at INTEGER, state TEXT, details TEXT);
  `)
  function transaction(fn) {
    if (db.isTransaction) return fn()
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  function auth({room,token}) {
    const row = db.prepare('SELECT * FROM rooms WHERE id=? AND credential=?').get(room,hash(token))
    if (!row) throw Error('forbidden')
    return row
  }
  function check(row, at) {
    if (row.stopped || at < row.start || at >= row.deadline ||
      db.prepare('SELECT 1 FROM receipts WHERE room=?').get(row.id)) throw Error('locked')
  }
  function append(room, rev, at, actor, request, content) {
    const digest = hash(content)
    db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?,?,?)').run(room,rev,at,actor,request,digest,content)
    return {rev,digest,at}
  }
  function snapshot(key, rev) {
    auth(key)
    const row = db.prepare('SELECT * FROM revisions WHERE room=? AND rev<=? ORDER BY rev DESC LIMIT 1')
      .get(key.room,rev ?? Number.MAX_SAFE_INTEGER)
    if (!row || (rev != null && row.rev !== rev) || hash(row.content)!==row.digest) throw Error('invalid snapshot')
    const {content,...meta} = row
    return {...meta, files:JSON.parse(content)}
  }
  return {
    db,transaction,
    close:()=>db.close(),
    create(room,start,deadline,files=starter()) {
      return transaction(()=>{
        if (!(start<deadline)) throw Error('invalid window')
        const token = randomUUID()
        db.prepare('INSERT INTO rooms(id,credential,start,deadline) VALUES(?,?,?,?)')
          .run(room,hash(token),start,deadline)
        append(room,0,start,'system','initial',JSON.stringify(files))
        return {room,token}
      })
    },
    snapshot,
    stop(key) {
      auth(key)
      db.prepare('UPDATE rooms SET stopped=1 WHERE id=?').run(key.room)
    },
    edit(key,base,actor,path,value,request=randomUUID()) {
      return transaction(()=>{
        const room=auth(key)
        if (!['manual','agent'].includes(actor)) throw Error('restricted command')
        if (!['series.ts','chart.json','City.tsx','theme.css','main.tsx'].includes(path) || typeof value!=='string' || value.length>32768)
          throw Error('invalid edit')
        if (path==='chart.json') validateChart(value)
        const previous=db.prepare('SELECT rev,digest,at FROM revisions WHERE room=? AND request=?').get(key.room,request)
        if (previous) return previous
        const current=snapshot(key)
        const content=JSON.stringify({...current.files,[path]:value})
        const at=now()
        check(room,at)
        if (base!==current.rev) throw Error('conflict')
        return append(key.room,base+1,at,actor,request,content)
      })
    },
    seal(key) {
      return transaction(()=>{
        const room=auth(key)
        const get=()=>db.prepare('SELECT * FROM receipts WHERE room=?').get(key.room)
        const existing=get()
        if (existing) return existing
        const at=now()
        if (at<room.deadline) throw Error('too early')
        const last=db.prepare('SELECT rev,digest FROM revisions WHERE room=? AND at>=? AND at<? ORDER BY rev DESC LIMIT 1')
          .get(key.room,room.start,room.deadline)
        db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?,?)')
          .run(key.room,randomUUID(),last.rev,last.digest,room.deadline,at)
        return get()
      })
    },
    reserve(key) {
      return transaction(()=>{
        const at=now()
        check(auth(key),at)
        if (!db.prepare("INSERT OR IGNORE INTO calls VALUES(?,?,'pending',NULL)").run(key.room,at).changes)
          throw Error('budget exhausted')
      })
    },
    record(key,state,details) {
      auth(key)
      db.prepare('UPDATE calls SET state=?, details=? WHERE room=?').run(state,JSON.stringify(details),key.room)
    }
  }
}

