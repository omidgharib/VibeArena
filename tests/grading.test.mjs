import test from 'node:test'
import assert from 'node:assert/strict'
import {contests,defaults} from '../contest.mjs'
import {read} from '../arena.mjs'
import {gradeSealed} from '../grading.mjs'

test('only sealed non-practice submissions receive persistent series evidence',async t=>{
  let now=100
  const store=contests(':memory:',()=>now)
  t.after(()=>store.close())
  const {db}=store
  const race={...defaults,start:now,names:['complete','starter','custom','damaged']}
  store.create(race,true)
  const players=store.create(race).invitations.map(i=>store.player(i.code))
  const [complete,starter,custom,damaged]=players
  const edit=(p,value)=>store.edit(p,{base:0,path:'series.ts',value,request:'one'})
  edit(custom,'// untrusted')
  now=complete.stage
  edit(complete,read('references/complete.ts'))
  assert.deepEqual(await gradeSealed(db),[])
  now=complete.deadline
  store.tick()
  db.prepare("UPDATE revisions SET content='{}' WHERE room=?").run(damaged.room)
  assert.equal((await gradeSealed(db)).length,4)
  const report=p=>JSON.parse(db.prepare('SELECT report FROM assessments JOIN receipts ON receipt=id WHERE room=?')
    .get(p.room).report)
  const first=report(complete)
  assert.equal(first.rev,1)
  assert.equal(first.points,8)
  assert.equal(new Set(first.evidence.map(e=>e.id)).size,4)
  assert.equal(report(starter).points,4)
  assert.equal(report(custom).reason,'isolated runner required')
  assert.equal(report(damaged).reason,'snapshot mismatch')
  assert.equal((await gradeSealed(db)).length,2)
  assert.deepEqual(report(complete),first)
  assert.equal(db.prepare('SELECT count(*) n FROM assessments').get().n,4)
})
