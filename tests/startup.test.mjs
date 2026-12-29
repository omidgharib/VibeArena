import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {startLocal} from '../server.mjs'

test('a second launch reuses the active arena without opening another database',async t=>{
  const first=await startLocal(0,()=>({file:':memory:',admin:'test'}))
  t.after(()=>first.server.close())
  const second=await startLocal(first.server.address().port,()=>assert.fail('duplicate startup'))
  assert.equal(second.url,first.url)
  assert.equal(second.server,null)
  assert.equal((await fetch(first.url+'app.js')).status,200)
})

test('another service keeps its port and is not opened as VibeArena',async t=>{
  const other=createServer((req,res)=>res.end('unrelated'))
  other.listen(0,'127.0.0.1')
  await once(other,'listening')
  t.after(()=>other.close())
  await assert.rejects(startLocal(other.address().port,()=>assert.fail('unexpected startup')),/busy/)
  assert.ok(other.listening)
})
