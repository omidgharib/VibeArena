import {DatabaseSync} from 'node:sqlite'
import {hash} from './arena.mjs'
import {judge} from './runner.mjs'

// Keep the initial series assessment separate from the full contest score.
const suite='city-series-v1'
const cases=['aggregate','district','empty','ordering']

export async function gradeSealed(db,image) {
  db.exec(`CREATE TABLE IF NOT EXISTS assessments(
    receipt TEXT, suite TEXT, status TEXT, report TEXT, updated INTEGER,
    PRIMARY KEY(receipt,suite))`)
  const jobs=db.prepare(`SELECT r.id receipt,r.room,r.rev,r.digest,c.version,c.id race
    FROM receipts r JOIN players p ON p.room=r.room JOIN races c ON c.id=p.race
    JOIN outbox o ON o.receipt=r.id
    LEFT JOIN assessments a ON a.receipt=r.id AND a.suite=?
    WHERE c.practice=0 AND (a.status IS NULL OR a.status='review')
    ORDER BY r.deadline,r.id`).all(suite)
  const revision=db.prepare('SELECT digest,content FROM revisions WHERE room=? AND rev=?')
  const save=db.prepare(`INSERT INTO assessments VALUES(?,?,?,?,?)
    ON CONFLICT(receipt,suite) DO UPDATE SET status=excluded.status,
    report=excluded.report,updated=excluded.updated WHERE assessments.status='review'`)
  const results=[]
  for(const job of jobs){
    const report={...job,suite,runner:image||'trusted fixtures only',criterion:'data',max:8}
    let status='review'
    const row=revision.get(job.room,job.rev)
    if(!row || row.digest!==job.digest || hash(row.content)!==job.digest){
      report.reason='snapshot mismatch'
    }else{
      try{
        const run=await judge({digest:job.digest,files:JSON.parse(row.content)},image)
        if(run.checks.length!==cases.length) throw Error('unexpected suite')
        report.evidence=run.checks.map(({pass,actual},i)=>({
          id:run.id+'/'+cases[i],pass,actual
        }))
        report.points=8*run.checks.filter(check=>check.pass).length/cases.length
        status='graded'
      }catch(error){
        report.reason=error.message==='local runner accepts fixtures only'
          ? 'isolated runner required' : 'runner or submission error'
      }
    }
    if(save.run(job.receipt,suite,status,JSON.stringify(report),Date.now()).changes)
      results.push({receipt:job.receipt,status,points:report.points,reason:report.reason})
  }
  return results
}

if(import.meta.main){
  const db=new DatabaseSync('runs/competition.sqlite',{open:false})
  try{
    db.open()
    db.exec('PRAGMA busy_timeout=5000')
    const results=await gradeSealed(db,process.env.VA_RUNNER_IMAGE)
    console.table(results)
    if(results.some(row=>row.status==='review')) process.exitCode=2
  }finally{if(db.isOpen) db.close()}
}
