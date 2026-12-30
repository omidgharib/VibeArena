import {hash} from './arena.mjs'
import {evaluate,rubric} from './evaluation.mjs'

const requireValid=v=>{if(!v)throw Error('invalid')}
const note=s=>typeof s==='string'&&s.trim().length>=3&&s.length<=1000
const sum=v=>v.reduce((n,x)=>n+x.points,0)
export function score(votes){
  const groups={}
  for(const c of rubric){
    const v=votes.find(x=>x.criterion===c.id)
    if(v)groups[c.group]=(groups[c.group]||0)+v.points
  }
  return {total:sum(votes),groups,performance:groups['عملکرد']||0,ai:groups['کار با AI']||0}
}
export function rank(rows){
  const compare=(a,b)=>b.total-a.total||b.performance-a.performance||b.ai-a.ai
  rows.sort(compare)
  rows.forEach((r,i)=>{
    r.rank=i&&!compare(r,rows[i-1])?rows[i-1].rank:i+1
    r.sensitive=r.rank<=3||Math.abs(rows[Math.min(2,rows.length-1)].total-r.total)<=2
  })
  return rows
}
export function calibrate(samples){
  requireValid(Array.isArray(samples)&&samples.length>=10&&samples.length<=100)
  let diff=0
  for(const row of samples){
    requireValid(Array.isArray(row)&&row.length===3&&row.every(n=>Number.isFinite(n)&&n>=0&&n<=100))
    diff+=Math.abs(row[0]-(row[1]+row[2])/2)
  }
  const mae=diff/samples.length
  return {mae,count:samples.length,pass:mae<=5}
}
export function results(store,now,options={}){
  const {db}=store
  db.exec(`
    CREATE TABLE IF NOT EXISTS marks(receipt TEXT PRIMARY KEY, rev INTEGER, data TEXT, reviewed INTEGER, at INTEGER);
    CREATE TABLE IF NOT EXISTS decisions(receipt TEXT, rev INTEGER, data TEXT, at INTEGER, PRIMARY KEY(receipt,rev));
    CREATE TABLE IF NOT EXISTS releases(race TEXT, version INTEGER, data TEXT, at INTEGER, PRIMARY KEY(race,version));
    CREATE TABLE IF NOT EXISTS appeals(receipt TEXT, version INTEGER, message TEXT, answer TEXT, at INTEGER, PRIMARY KEY(receipt,version));
    CREATE TABLE IF NOT EXISTS calibration(race TEXT PRIMARY KEY, samples TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS retries(receipt TEXT PRIMARY KEY);
  `)
  const all=(sql,...p)=>db.prepare(sql).all(...p)
  const get=(sql,...p)=>db.prepare(sql).get(...p)
  const run=(sql,...p)=>db.prepare(sql).run(...p)
  const sealed=` FROM receipts r JOIN players p ON p.room=r.room JOIN races c ON c.id=p.race
    JOIN outbox o ON o.receipt=r.id LEFT JOIN marks m ON m.receipt=r.id WHERE c.practice=0 `
  const snapshot=(room,rev,digest)=>{
    const row=get('SELECT content FROM revisions WHERE room=? AND rev=?',room,rev)
    if(!row||hash(row.content)!==digest)throw Error('snapshot')
    return JSON.parse(row.content)
  }
  const release=race=>{
    const row=get('SELECT data FROM releases WHERE race=? ORDER BY version DESC LIMIT 1',race)
    return row?JSON.parse(row.data):null
  }
  function save(receipt,rev,data,reviewed){
    const json=JSON.stringify(data),at=now()
    db.exec('BEGIN IMMEDIATE')
    try{
      run('INSERT INTO decisions VALUES(?,?,?,?)',receipt,rev,json,at)
      run('INSERT OR REPLACE INTO marks VALUES(?,?,?,?,?)',receipt,rev,json,+reviewed,at)
      run('DELETE FROM retries WHERE receipt=?',receipt)
      if(reviewed)run('UPDATE appeals SET answer=? WHERE receipt=? AND answer IS NULL',data.note,receipt)
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  const controller=new AbortController()
  let running=false
  async function drain(){
    if(running)return
    running=true
    try{
      while(!controller.signal.aborted){
        const job=get('SELECT r.*,c.brief,c.twist,m.rev previous'+sealed+
          ' AND (m.receipt IS NULL OR r.id IN (SELECT receipt FROM retries)) ORDER BY r.deadline,r.id LIMIT 1')
        if(!job)break
        const cp=get('SELECT * FROM checkpoints WHERE room=?',job.room)
        let data
        try{
          const files=snapshot(job.room,job.rev,job.digest)
          const before=snapshot(job.room,cp.rev,cp.digest)
          const events=all('SELECT seq,kind,data FROM events WHERE room=? AND at<? ORDER BY seq',job.room,job.deadline)
          const revisions=all('SELECT rev,digest,content FROM revisions WHERE room=? AND rev<=? ORDER BY rev',job.room,job.rev)
          for(const e of events){
            if(!['manual','agent'].includes(e.kind))continue
            const {path,rev}=JSON.parse(e.data)
            const values=[revisions[rev-1],revisions[rev]].map(r=>JSON.parse(r.content)[path])
            let pos=0
            while(pos<values[0].length&&values[0][pos]===values[1][pos])pos++
            const start=Math.max(0,pos-80)
            e.diff=values.map(v=>v.slice(start,start+450))
          }
          data=await evaluate({...options,files,before,events,task:job.brief+'\n'+job.twist,signal:controller.signal})
        }catch{data={blocked:true,issues:['اعتبار نسخهٔ تحویل را بررسی کنید'],votes:[],evidence:{},usage:[]}}
        if(controller.signal.aborted)return
        save(job.id,(job.previous||0)+1,data,false)
      }
    }finally{running=false}
  }
  function list(race){
    const published=release(race)
    const cal=get('SELECT samples FROM calibration WHERE race=?',race)
    const rows=all(`SELECT r.id receipt,p.name,m.rev,m.reviewed,json_extract(m.data,'$.votes') votes,m.at`+sealed+' AND p.race=?',race).map(row=>{
      const votes=JSON.parse(row.votes||'[]')
      const appeal=get('SELECT message FROM appeals WHERE receipt=? AND answer IS NULL',row.receipt)
      return {receipt:row.receipt,name:row.name,rev:row.rev,at:row.at,reviewed:!!row.reviewed,appeal:!!appeal,
        pending:!row.rev||!!get('SELECT 1 FROM retries WHERE receipt=?',row.receipt),
        missing:rubric.length-votes.length,flagged:votes.some(v=>v.needsReview),...score(votes)}
    })
    return {rows:rank(rows),calibration:cal?calibrate(JSON.parse(cal.samples)):null,
      version:published?.version||0,board:published?.board||[],rubric}
  }
  function admin({race,op,receipt,rev,points,reason,samples,version}){
    requireValid(typeof race==='string'&&get('SELECT id FROM races WHERE id=? AND practice=0 AND deadline<=?',race,now()))
    if(op==='list')return list(race)
    if(op==='calibrate'){
      const result=calibrate(samples)
      run('INSERT OR REPLACE INTO calibration VALUES(?,?,?)',race,JSON.stringify(samples),now())
      return result
    }
    if(op==='publish'){
      const s=list(race)
      requireValid(version===s.version&&s.rows.length===get('SELECT count(*) n FROM players WHERE race=?',race).n)
      const cards={},board=[]
      for(const row of s.rows){
        if(row.pending||row.appeal||row.missing||row.flagged||(!row.reviewed&&(row.sensitive||!s.calibration?.pass)))throw Error('review')
        const {name,rank,total}=row
        board.push({name,rank,total})
        const {votes,note}=JSON.parse(get('SELECT data FROM marks WHERE receipt=?',row.receipt).data)
        cards[row.receipt]={name,rank,total,groups:row.groups,votes,note,rev:row.rev}
      }
      const previous=release(race)
      requireValid(!previous||note(reason)&&JSON.stringify(cards)!==JSON.stringify(previous.cards))
      const at=now()
      run('INSERT INTO releases VALUES(?,?,?,?)',race,version+1,JSON.stringify({version:version+1,at,board,cards,reason:version?reason:''}),at)
      return {version:version+1}
    }
    requireValid(typeof receipt==='string')
    const row=get('SELECT m.*,r.digest,r.rev submission,r.room'+sealed+' AND p.race=? AND r.id=?',race,receipt)
    requireValid(row?.data)
    const data=JSON.parse(row.data)
    if(op==='detail')return {...data,rev:row.rev,digest:row.digest,
      appeals:all('SELECT * FROM appeals WHERE receipt=? ORDER BY version',receipt),
      history:all('SELECT rev,at,json_extract(data,\'$.note\') note FROM decisions WHERE receipt=? ORDER BY rev',receipt)}
    if(row.rev!==rev||get('SELECT 1 FROM retries WHERE receipt=?',receipt))throw Error('conflict')
    if(op==='retry'){
      requireValid(!row.reviewed)
      run('INSERT INTO retries VALUES(?)',receipt)
      return {}
    }
    requireValid(op==='review'&&!data.blocked&&note(reason)&&points&&typeof points==='object')
    snapshot(row.room,row.submission,row.digest)
    const votes=rubric.map(c=>{
      const old=data.votes.find(v=>v.criterion===c.id)
      const n=points[c.id]
      requireValid(Number.isFinite(n)&&n>=0&&n<=c.max)
      if(old&&old.points===n&&!old.needsReview)return old
      return {criterion:c.id,points:n,reason,evidenceIds:[c.index===1?'timeline':'submission',...(old?.evidenceIds||[])],source:'human',needsReview:false}
    })
    save(receipt,rev+1,{...data,votes,note:reason},true)
    return {}
  }
  function spectator(race){
    requireValid(typeof race==='string')
    const p=release(race)
    if(!p)throw Error('invalid')
    return {board:p.board,version:p.version,at:p.at,reason:p.reason}
  }
  function mine(p,message,version){
    const r=get('SELECT id FROM receipts WHERE room=?',p.room)
    const pub=release(p.race)
    const card=pub?.cards[r?.id]
    if(!card){
      requireValid(message===undefined)
      return {ready:false,graded:!!r&&!!get('SELECT 1 FROM marks WHERE receipt=?',r.id)}
    }
    const until=pub.at+86400000
    if(message!==undefined){
      requireValid(note(message)&&now()<until&&version===pub.version&&!get('SELECT 1 FROM appeals WHERE receipt=? AND version=?',r.id,version))
      run('INSERT INTO appeals VALUES(?,?,?,NULL,?)',r.id,version,message,now())
    }
    return {ready:true,card,rubric,until,...spectator(p.race),appeals:all('SELECT * FROM appeals WHERE receipt=? ORDER BY version',r.id)}
  }
  return {admin,mine,spectator,drain,stop:()=>controller.abort()}
}
