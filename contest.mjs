import { randomUUID } from 'node:crypto'
import { openArena, starter, hash } from './arena.mjs'

export const defaults = {
  title:'نبض شهر', minutes:45, change:25, quota:5,
  brief:'فیلتر منطقه را در series.ts اصلاح کنید. نمودار، مقدار ساعت و اوج مصرف باید با منطقه و بازه هماهنگ باشند. نمودار تعاملی، هشدار مصرف بالا و نمایش موبایل را بررسی کنید. برچسب‌های دسترس‌پذیر و ساختار کنترل‌های نمونه را حفظ کنید. برای آرایهٔ خالی و دادهٔ null به ترتیب پیام قابل مشاهده با data-testid برابر empty-state و error-state نشان دهید.',
  twist:'به‌روزرسانی زنده داده و کلید تم روشن و تیره اضافه کنید. در window رویداد va:reading را بگیرید و مقدار detail شامل hour و district و load را جایگزین رکورد متناظر کنید. کلید با data-testid برابر theme-toggle پس‌زمینهٔ main را عوض کند. بعد از دو تغییر داده و تغییر تم، فیلترهای انتخابی باید حفظ شوند.'
}
function requireValue(ok, message='invalid') { if (!ok) throw Error(message) }
const clean=(s,n)=>typeof s==='string' && s.trim() && s.length<=n

export function contests(file, now=Date.now) {
  const arena=openArena(file,now)
  const {db,transaction}=arena
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS races(id TEXT PRIMARY KEY, title TEXT, brief TEXT, twist TEXT,
      start INTEGER, stage INTEGER, deadline INTEGER, quota INTEGER, template TEXT, version TEXT, practice INTEGER);
    CREATE TABLE IF NOT EXISTS players(invite TEXT PRIMARY KEY, race TEXT, room TEXT UNIQUE, token TEXT, name TEXT);
    CREATE TABLE IF NOT EXISTS checkpoints(room TEXT PRIMARY KEY, rev INTEGER,digest TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,room TEXT,at INTEGER,kind TEXT,request TEXT,data TEXT,
      UNIQUE(room,request,kind));
    CREATE INDEX IF NOT EXISTS history ON events(room,seq);
    CREATE TABLE IF NOT EXISTS outbox(receipt TEXT PRIMARY KEY, payload TEXT, published INTEGER);
  `)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const get=(sql,...args)=>db.prepare(sql).get(...args)
  const all=(sql,...args)=>db.prepare(sql).all(...args)
  const event=(p,kind,request,data)=>run('INSERT INTO events(room,at,kind,request,data) VALUES(?,?,?,?,?)',
    p.room,now(),kind,request,JSON.stringify(data))
  function create(input, practice=false) {
    const {title,brief,twist,minutes,change,quota,start,names}=input
    requireValue(clean(title,80)&&clean(brief,5000)&&clean(twist,5000))
    requireValue([minutes,change,quota,start].every(Number.isSafeInteger) && minutes<=240 &&
      change>0 && change<minutes && quota>=1 && quota<=30 && start>=now()-5000 && start<now()+365*86400000)
    requireValue(Array.isArray(names)&&names.length>=1&&names.length<=50&&
      names.every(n=>clean(n,60))&&new Set(names.map(n=>n.trim())).size===names.length)
    const id=randomUUID(), deadline=start+minutes*60000, files=starter(), template=JSON.stringify(files)
    const version=hash(JSON.stringify([hash(template),brief,twist,'city-v1','rubric-v1',minutes,change,quota]))
    return transaction(()=>{
      run('INSERT INTO races VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,title,brief,twist,start,start+change*60000,
        deadline,quota,template,version,+practice)
      const invitations=names.map(name=>{
        const code=randomUUID(), key=arena.create(randomUUID(),start,deadline,files)
        run('INSERT INTO players VALUES(?,?,?,?,?)',hash(code),id,key.room,key.token,name.trim())
        return {name,code}
      })
      return {id,invitations}
    })
  }
  function monitor(){
    return all(`SELECT races.id,title,start,stage,races.deadline,version,name,p.room,
      (SELECT max(rev) FROM revisions WHERE room=p.room) rev,
      (SELECT count(*) FROM events WHERE room=p.room AND kind='prompt') used,
      c.rev checkpoint,r.id receipt FROM races JOIN players p ON p.race=races.id
      LEFT JOIN checkpoints c ON c.room=p.room LEFT JOIN receipts r ON r.room=p.room
      WHERE practice=0 ORDER BY start DESC,name`)
  }
  const join='SELECT p.*,r.* FROM players p JOIN races r ON p.race=r.id '
  function player(code) {
    const p=get(join+'WHERE invite=?',hash(code))
    requireValue(p,'forbidden')
    return p
  }
  function reconcile(p) {
    const t=now()
    if(t<p.stage) return
    transaction(()=>{
      const checkpoint=run(`INSERT OR IGNORE INTO checkpoints SELECT room,rev,digest,? FROM revisions
        WHERE room=? AND at<? ORDER BY rev DESC LIMIT 1`,p.stage,p.room,p.stage)
      if(checkpoint.changes) event(p,'stage','stage',get('SELECT * FROM checkpoints WHERE room=?',p.room))
      if(t>=p.deadline){
        const receipt=arena.seal(p)
        if(run('INSERT OR IGNORE INTO outbox(receipt,payload) VALUES(?,?)',receipt.id,
          JSON.stringify({...receipt,version:p.version,race:p.race,practice:p.practice})).changes)
          event(p,'sealed','end',receipt)
      }
    })
  }
  function tick(){
    for(const p of all(join+`WHERE (stage<=? AND NOT EXISTS(SELECT 1 FROM checkpoints WHERE room=p.room))
      OR (deadline<=? AND NOT EXISTS(SELECT 1 FROM receipts WHERE room=p.room))`,now(),now())) reconcile(p)
  }
  const used=p=>get("SELECT count(*) n FROM events WHERE room=? AND kind='prompt'",p.room).n
  function state(p,after=0,rev=-1){
    const t=now()
    reconcile(p)
    const {title,name,start,deadline,stage,quota,version,practice,room}=p
    const base={title,name,start,deadline,stage,quota,version,practice,room,now:t}
    if(t<start) return base
    const current=arena.snapshot(p)
    const checkpoint=get('SELECT * FROM checkpoints WHERE room=?',room)
    return {...base,brief:p.brief,checkpoint,twist:checkpoint?p.twist:undefined,used:used(p),
      receipt:get('SELECT * FROM receipts WHERE room=?',room),rev:current.rev,
      files:rev===current.rev?undefined:current.files,
      events:all('SELECT seq,kind,at,data FROM events WHERE room=? AND seq>? ORDER BY seq LIMIT 100',room,after)
        .map(e=>({...e,data:JSON.parse(e.data)}))}
  }
  function active(p){
    reconcile(p)
    const t=now()
    requireValue(t>=p.start&&t<p.deadline,'locked')
    return arena.snapshot(p)
  }
  function edit(p,{base,path,value,request},actor='manual'){
    requireValue(clean(request,80))
    return transaction(()=>{
      reconcile(p)
      const old=get('SELECT data FROM events WHERE room=? AND kind=? AND request=?',p.room,actor,request)
      if(old) return JSON.parse(old.data)
      const result=arena.edit(p,base,actor,path,value,actor+':'+request)
      const saved={...result,path}
      event(p,actor,request,saved)
      return saved
    })
  }
  function reserve(p,{prompt,request,base}){
    requireValue(clean(prompt,2000)&&clean(request,80))
    return transaction(()=>{
      const snapshot=active(p)
      requireValue(snapshot.rev===base,'conflict')
      requireValue(!get("SELECT 1 FROM events WHERE room=? AND request=? AND kind='prompt'",p.room,request),'duplicate')
      requireValue(used(p)<p.quota,'quota')
      event(p,'prompt',request,{prompt,base})
      return snapshot
    })
  }
  return {create,player,monitor,state,active,tick,edit,reserve,event,close:arena.close,db}
}
