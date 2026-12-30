import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {serve} from '../server.mjs'
import {defaults} from '../contest.mjs'
import {rank,calibrate} from '../results.mjs'
import {rubric,validateVotes,evaluate} from '../evaluation.mjs'
import {starter,read} from '../arena.mjs'

test('100 points, calibration threshold, rank and evidence validity',()=>{
  assert.equal(rubric.reduce((sum,c)=>sum+c.max,0),100)
  assert.equal(calibrate(Array(10).fill([55,49,51])).pass,true)
  assert.equal(calibrate(Array(10).fill([56,49,51])).pass,false)
  assert.throws(()=>calibrate([]))
  const rows=rank([[60,20,10],[60,21,5],[60,21,6],[60,21,6],[57,25,12]].map(([total,performance,ai])=>({total,performance,ai})))
  assert.deepEqual(rows.map(r=>r.rank),[1,1,3,4,5])
  assert.equal(rows[3].sensitive,true)
  assert.equal(rows[4].sensitive,false)
  const vote={criterion:'data',points:4,reason:'test',needsReview:false,evidenceIds:['x']}
  for(const bad of [{points:9},{points:null},{evidenceIds:[]},{evidenceIds:['unknown']},{reason:''},{needsReview:1}]){
    assert.throws(()=>validateVotes([{...vote,...bad}],rubric.slice(0,1),{x:'test'}))
  }
})
test('two judge contexts, invalid response retry, usage and sealed stage comparison',async()=>{
  let calls=0
  const files=starter(),before=starter()
  files['series.ts']=read('references/complete.ts')
  const config={model:'mock',input:1,output:2}
  const send=async(_,req)=>{
    const {messages}=JSON.parse(req.body)
    const {criteria,evidence}=JSON.parse(messages[1].content)
    const process=criteria[0].id==='goal'
    assert.equal(JSON.stringify(evidence).includes('secret-prompt'),process)
    assert.equal(!!evidence['City.tsx'],!process)
    const votes=criteria.map(c=>({criterion:c.id,points:c.max,reason:'tested',needsReview:false,evidenceIds:[Object.keys(evidence)[0]]}))
    const content=calls++?JSON.stringify(votes):'bad'
    return Response.json({usage:{prompt_tokens:2,completion_tokens:10},choices:[{message:{content}}]})
  }
  const input={config,files,before,task:'test',events:[{kind:'prompt',seq:1,data:'secret-prompt'}]}
  const out=await evaluate({...input,send})
  assert.equal(calls,3)
  assert.equal(out.usage.length,3)
  assert.equal(out.votes.find(v=>v.criterion==='data').points,8)
  assert.equal(out.votes.find(v=>v.criterion==='regression').points,1)
  assert.equal(out.votes.find(v=>v.criterion==='goal').points,4)
  const failed=await evaluate({...input,send:async()=>new Response(null,{status:503})})
  assert.equal(failed.votes.length,2)
  assert.equal(failed.issues.length,3)
})
test('20-person HTTP rehearsal: deadlines, review, publication, appeal and revised release',{timeout:120000},async t=>{
  let time=100000
  const server=serve({admin:'organizer',config:null,file:':memory:',now:()=>time})
  t.after(()=>server.close())
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  async function post(token,path,body={},status=200){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/'+path,{method:'POST',
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})
    const data=await res.json()
    assert.equal(res.status,status,path+' '+body.op+' '+data.error)
    return data
  }
  const {id:race,invitations}=await post('organizer','create',{...defaults,start:time,minutes:2,change:1,names:Array.from({length:20},(_,i)=>'p'+i)})
  const admin=(op,data={},status)=>post('organizer','results',{race,op,...data},status)
  const first=invitations[0].code
  await Promise.all(invitations.map(({code},i)=>post(code,'edit',{request:'manual',base:0,path:'theme.css',value:'/*'+i+'*/'})))
  await post(first,'results',{op:'list',race},403)
  time+=120000
  const start=Date.now()
  await Promise.all(invitations.map(({code})=>post(code,'edit',{request:'late',base:1,path:'series.ts',value:'late'},423)))
  await post('','board',{race},400)
  let current
  do{
    await wait(300)
    current=await admin('list')
    if(Date.now()-start>95000)assert.fail('queue timeout')
  }while(current.rows.length!==20||current.rows.some(r=>r.pending))
  t.diagnostic('20 provisional reports in '+(Date.now()-start)+' ms')
  assert.equal(new Set(current.rows.map(r=>r.receipt)).size,20)
  assert.ok(current.rows.every(r=>r.total===5&&r.missing===rubric.length-2))
  assert.equal((await post(first,'report')).ready,false)
  await admin('publish',{version:0},409)
  await admin('calibrate',{samples:Array.from({length:10},(_,i)=>[60+i,59+i,61+i])})
  const points=Object.fromEntries(rubric.map(c=>[c.id,c.max]))
  for(const [i,row] of current.rows.entries()){
    const data={receipt:row.receipt,rev:1,points:{...points,filter:i%8},reason:'checked example '+i}
    await admin('review',data)
    if(i===0)await admin('review',data,409)
  }
  await admin('publish',{version:0})
  const visible=await post('','board',{race})
  assert.deepEqual(Object.keys(visible.board[0]).sort(),['name','rank','total'])
  assert.equal(visible.board.length,20)
  const mine=await post(first,'report',{receipt:current.rows.at(-1).receipt})
  assert.equal(mine.card.name,'p0')
  await post(first,'report',{version:1,message:'please check'})
  await post(first,'report',{version:1,message:'duplicate'},400)
  const target=(await admin('list')).rows.find(row=>row.appeal)
  assert.equal(target.name,'p0')
  await admin('publish',{version:1,reason:'change'},409)
  await admin('review',{receipt:target.receipt,rev:2,points,reason:'verified filters'})
  assert.equal((await post(first,'report')).version,1)
  await admin('publish',{version:1,reason:'corrected filters'})
  const final=await post(first,'report')
  assert.equal(final.card.total,100)
  assert.equal(final.version,2)
  assert.equal(final.appeals[0].answer,'verified filters')
  time+=86400000
  await post(first,'report',{version:2,message:'late'},400)
})

test('restart resumes sealed jobs and queued retries without duplicating decisions',async t=>{
  const {contests}=await import('../contest.mjs')
  const {results}=await import('../results.mjs')
  const {mkdtempSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const directory=mkdtempSync(join(tmpdir(),'va-resume-'))
  let time=1000
  const now=()=>time
  const open=()=>contests(join(directory,'race.sqlite'),now)
  let store=open()
  t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
  const {id:race}=store.create({...defaults,start:time,names:['demo']})
  time+=46*60000
  store.tick()
  store.close()
  store=open()
  let service=results(store,now)
  await service.drain()
  const {receipt,rev}=service.admin({op:'list',race}).rows[0]
  service.admin({op:'retry',race,receipt,rev})
  store.close()
  store=open()
  service=results(store,now)
  await Promise.all([service.drain(),service.drain()])
  await service.drain()
  assert.equal(service.admin({op:'detail',race,receipt}).history.length,2)
  assert.equal(service.admin({op:'list',race}).rows[0].rev,2)
})
