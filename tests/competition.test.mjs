import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {serve} from '../server.mjs'
import {contests,defaults} from '../contest.mjs'
import {assist} from '../assistant.mjs'

test('five invitations, stage boundary, offline deadline, restart and repeat reconciliation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'va-'))
  const file=join(dir,'test.sqlite')
  let time=100
  const now=()=>time
  const server=serve({file,admin:'admin',now,config:null})
  t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true})})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const call=async(token,url,body={},status=200)=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/'+url,{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
    assert.equal(response.status,status,url)
    return response.json()
  }
  const input={...defaults,names:['a','b','c','d','e'],start:200,change:1,minutes:2,quota:1}
  const {invitations}=await call('admin','create',input)
  const codes=invitations.map(i=>i.code)
  await call(codes[0],'create',input,403)
  await call('invalid','state',{},403)
  const lobby=await call(codes[0],'state')
  for(const name of ['brief','twist','files','token'])assert.ok(!(name in lobby))
  await call(codes[0],'build',{},423)
  time=200
  const hashes=await Promise.all(codes.map(async(code,i)=>{
    const edit={path:'series.ts',value:'// '+i,request:'one',base:0,room:lobby.room}
    const result=await call(code,'edit',edit)
    assert.deepEqual(await call(code,'edit',edit),result)
    await call(code,'edit',{...edit,request:'two'},409)
    const s=await call(code,'state')
    assert.equal(s.files['series.ts'],edit.value)
    assert.equal(s.twist,undefined)
    return result.digest
  }))
  assert.equal(new Set(hashes).size,5)
  time=60200
  await call(codes[0],'assist',{base:1,prompt:'line',request:'ai'})
  await call(codes[0],'assist',{base:2,prompt:'line',request:'ai2'},429)
  const s=await call(codes[0],'state')
  assert.equal(s.checkpoint.rev,1)
  assert.equal(s.rev,2)
  assert.equal(s.twist,input.twist)
  await new Promise(resolve=>server.close(resolve))
  time=120200
  const store=contests(file,now)
  try{
    store.tick();store.tick()
    const rows=store.monitor()
    assert.equal(new Set(rows.map(r=>r.receipt)).size,5)
    assert.equal(store.db.prepare('select count(*) n from outbox').get().n,5)
    for(const [i,code] of codes.entries()){
      const p=store.player(code)
      const final=store.state(p)
      assert.equal(final.receipt.rev,i===0?2:1)
      assert.equal(final.checkpoint.digest,hashes[i])
      assert.throws(()=>store.edit(p,{base:final.rev,request:'late',path:'series.ts',value:'late'}),/locked/)
      assert.deepEqual(store.state(p).receipt,final.receipt)
    }
  }finally{store.close()}
})

test('model cannot overwrite newer human edits or commit at deadline',async t=>{
  let time=20
  const store=contests(':memory:',()=>time)
  t.after(()=>store.close())
  const p=store.player(store.create({...defaults,start:20,names:['one']}).invitations[0].code)
  const attempt=(base,change)=>assist(store,p,{prompt:'line',base,request:'model'+base},
    {model:'mock',input:1,output:2},new AbortController().signal,async()=>{
      change()
      return Response.json({usage:{prompt_tokens:2,completion_tokens:3},
        choices:[{message:{content:JSON.stringify({message:'changed',path:'theme.css',value:'body{}'})}}]})
    })
  await assert.rejects(attempt(0,()=>store.edit(p,{path:'theme.css',value:'p{}',request:'manual',base:0})),/conflict/)
  await assert.rejects(attempt(1,()=>{time=p.deadline}),/locked/)
  assert.equal(store.state(p).receipt.rev,1)
})
