import test from 'node:test'
import assert from 'node:assert/strict'
import { openArena,read,starter } from '../arena.mjs'
import { changeChart,modelConfig,modelHeaders,parseModelJson } from '../agent.mjs'
import { launch,judge } from '../runner.mjs'

function setup(t){
  let time=10
  const arena=openArena(':memory:',()=>time)
  t.after(()=>arena.close())
  return {arena,key:arena.create('one',10,20),set:n=>{time=n}}
}

test('start inclusive, deadline exclusive, delayed finalization idempotent',t=>{
  const {arena,key,set}=setup(t)
  const write=(rev,actor='manual')=>arena.edit(key,rev,actor,'series.ts','test'+rev)
  set(9)
  assert.throws(()=>write(0),/locked/)
  set(10)
  write(0)
  assert.throws(()=>write(1,'terminal'),/restricted/)
  assert.throws(()=>arena.seal(key),/too early/)
  set(19)
  const last=write(1,'agent')
  set(20)
  for(const actor of ['manual','agent']) assert.throws(()=>write(2,actor),/locked/)
  set(200)
  const receipt=arena.seal(key)
  assert.equal(receipt.digest,last.digest)
  assert.deepEqual(receipt,arena.seal(key))
  set(15)
  assert.throws(()=>write(2),/locked/)
})
test('duplicate, stale, unauthorized, stopped and invalid edits',t=>{
  const {arena,key}=setup(t)
  const other=arena.create('two',10,20)
  const edit=()=>arena.edit(key,0,'manual','series.ts','x','abc')
  assert.deepEqual({...edit()},{...edit()})
  assert.throws(()=>arena.edit(key,0,'manual','series.ts','x'),/conflict/)
  assert.throws(()=>arena.edit(key,1,'agent','../file','x'),/invalid/)
  assert.throws(()=>arena.edit(key,1,'agent','chart.json','{}'),/invalid/)
  assert.throws(()=>arena.snapshot({...key,room:other.room}),/forbidden/)
  arena.stop(key)
  assert.throws(()=>arena.edit(key,1,'manual','series.ts','x'),/locked/)
  assert.deepEqual(arena.snapshot(other).files,starter())
})

const config=modelConfig({VA_MODEL_URL:'https://example.invalid/chat',VA_MODEL:'test',
  VA_MODEL_KEY:'fake',VA_INPUT_USD_M:'1',VA_OUTPUT_USD_M:'2'})
const reply=()=>Response.json({usage:{prompt_tokens:100,completion_tokens:10},
  choices:[{message:{content:'{"kind":"line","color":"#55aaee"}'}}]})
test('mocked model contract, rendered line, cost accounting and call limit',async t=>{
  const {arena,key}=setup(t)
  const result=await changeChart(arena,key,config,async (_,request)=>{
    assert.equal(JSON.parse(request.body).max_tokens,128)
    return reply()
  })
  assert.equal(result.costUSD,0.00012)
  assert.equal(result.test,true)
  await assert.rejects(changeChart(arena,key,config,reply),/budget exhausted/)
})
test('late model response cannot modify the final snapshot',async t=>{
  const {arena,key,set}=setup(t)
  await assert.rejects(changeChart(arena,key,config,async()=>{set(20);return reply()}),/locked/)
  assert.equal(arena.seal(key).rev,0)
})
test('failed provider never falls back to fixture',async t=>{
  const {arena,key}=setup(t)
  await assert.rejects(changeChart(arena,key,config,async()=>new Response(null,{status:503})),/503/)
  assert.equal(arena.snapshot(key).rev,0)
})
test('local runner refuses arbitrary code',async()=>{
  await assert.rejects(launch('throw Error()'),/fixtures only/)
})
test('clean judges agree and discriminate references',async t=>{
  const {arena,key}=setup(t)
  const partial=await judge(arena.snapshot(key))
  assert(partial.checks.some(c=>!c.pass))
  arena.edit(key,0,'manual','series.ts',read('references/complete.ts'))
  const a=await judge(arena.snapshot(key)),b=await judge(arena.snapshot(key))
  assert.notEqual(a.id,b.id)
  assert.deepEqual(a.checks,b.checks)
  assert(a.checks.every(c=>c.pass))
})

test('AIFA uses the pinned gateway and never supplies credentials to other providers',()=>{
  const env={AIFA_API_KEY:'fake-aifa'}
  const config=modelConfig(env)
  assert.equal(config.url.href,'https://aifa-chatbot.sandpod.ir/v1/chat/completions')
  assert.equal(config.key,env.AIFA_API_KEY)
  assert.equal(config.model,'developer-model')
  assert.equal(config.input,null)
  assert.equal(modelConfig({}),null)
  const custom={...env,VA_MODEL_URL:'https://example.invalid/chat',VA_MODEL:'other',VA_INPUT_USD_M:'1',VA_OUTPUT_USD_M:'2'}
  assert.throws(()=>modelConfig(custom),/invalid model configuration/)
  assert.equal(modelConfig({...custom,VA_MODEL_KEY:'separate'}).key,'separate')
  const headers=modelHeaders(config,'room-123')
  assert.equal(headers['x-user-id'],'room-123')
  assert.equal(headers['x-session-id'],'room-123')
  assert.notEqual(headers['x-request-id'],modelHeaders(config,'room-123')['x-request-id'])
  assert.equal(modelHeaders(modelConfig({...custom,VA_MODEL_KEY:'separate'}))['x-user-id'],undefined)
  assert.deepEqual(parseModelJson('```json\n{"message":"ok"}\n```'),{message:'ok'})
})
