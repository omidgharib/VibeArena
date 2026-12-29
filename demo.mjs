import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { openArena,read,hash } from './arena.mjs'
import { launch,judge,sample } from './runner.mjs'
import { changeChart,modelConfig,renderChart } from './agent.mjs'

const strict=process.argv.includes('--strict')
const image=process.env.VA_RUNNER_IMAGE
const dir='runs/'+randomUUID()
mkdirSync(dir,{recursive:true})
const save=(name,data)=>writeFileSync(dir+'/'+name,JSON.stringify(data,null,2))
const report={decision:'NO-GO',runner:image??'trusted fixtures only',clock:strict?'wall':'controlled',
  started:new Date().toISOString(),node:process.version,judgeHash:hash(read('runner.mjs')+read('worker.mjs'))}
const file=dir+'/arena.sqlite'
let time=Date.now()
const now=strict?Date.now:()=>time
let arena=openArena(file,now)
try {
  const config=modelConfig()
  const start=now(),end=start+60000
  const a=arena.create('alice',start,end), b=arena.create('bob',start,end)
  const initial=arena.snapshot(b)
  assert.throws(()=>arena.snapshot({...a,room:b.room}),/forbidden/)
  const edit=arena.edit(a,0,'manual','series.ts',read('references/complete.ts'))
  assert.deepEqual(initial,arena.snapshot(b))
  const left=await launch(arena.snapshot(a).files['series.ts'],image)
  try {
    const right=await launch(initial.files['series.ts'],image)
    try {
      const probe=[sample[0],'north',19]
      const before=await left.run(probe)
      const other=await right.run(probe)
      assert.deepEqual(before.result,[{hour:19,load:46}])
      assert.deepEqual(other.result,[{hour:19,load:74}])
      arena.stop(b)
      await right.stop()
      assert.deepEqual((await left.run(probe)).result,before.result)
      report.environments=[{id:left.id,ms:left.startupMs,usage:before.usage},
        {id:right.id,ms:right.startupMs,usage:other.usage}]
    } finally { await right.stop() }
  } finally { await left.stop() }
  report.agent=await changeChart(arena,a,config)
  const accepted=arena.snapshot(a)
  assert.equal(accepted.rev,edit.rev+1)
  arena.close()
  arena=null
  while (strict && Date.now()<end) await sleep(Math.max(0,end-Date.now()))
  if (!strict) time=end
  arena=openArena(file,now)
  for (const actor of ['manual','terminal','agent']) {
    assert.throws(()=>arena.edit(a,accepted.rev,actor,'series.ts','late'),actor==='terminal'?/restricted/:/locked/)
  }
  report.receipts=[arena.seal(a),arena.seal(b)]
  assert.deepEqual(arena.seal(a),report.receipts[0])
  const final=arena.snapshot(a,report.receipts[0].rev)
  assert.deepEqual(final,accepted)
  assert.equal(final.digest,report.receipts[0].digest)
  const html=await renderChart(JSON.parse(final.files['chart.json']))
  writeFileSync(dir+'/preview.html','<!doctype html><html dir="rtl" lang="fa"><meta charset="utf-8"><style>'+final.files['theme.css']+'</style>'+html+'</html>')
  async function evaluate(snap) {
    const result=await judge(snap,image)
    save(result.id+'.json',result)
    return result
  }
  const first=await evaluate(final),second=await evaluate(final),partial=await evaluate(arena.snapshot(b))
  assert.notEqual(first.id,second.id)
  assert.deepEqual(first.checks,second.checks)
  assert(first.checks.every(c=>c.pass))
  assert(partial.checks.some(c=>!c.pass))
  report.evaluations=[first,second,partial].map(r=>({id:r.id,passed:r.checks.filter(c=>c.pass).length,total:r.checks.length}))
  report.blockers=[]
  if (!image) report.blockers.push('gVisor isolation unverified')
  if (!config) report.blockers.push('no live model call')
  if (!strict) report.blockers.push('controlled clock')
  if (!report.blockers.length) report.decision='GO-PHASE-1'
  else if (strict) process.exitCode=1
} catch (error) {
  report.error=error.message
  process.exitCode=1
} finally {
  if (arena) arena.close()
  report.durationMs=performance.now()
  save('report.json',report)
  console.log(dir,report.decision,report.error??report.blockers,report.evaluations)
}


