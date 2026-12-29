import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import { read } from './arena.mjs'

const worker = read('./worker.mjs')
const trusted = ['city/series.ts','references/complete.ts','references/incomplete.ts'].map(read)
export async function launch(source, image) {
  const id = 'va-'+randomUUID()
  if (!image && !trusted.includes(source)) throw Error('local runner accepts fixtures only')
  if (image && !/^[-a-zA-Z0-9._/:]+@sha256:[a-f0-9]{64}$/.test(image)) throw Error('pin image digest')
  const start = performance.now()
  const cmd = ['--no-warnings','--input-type=module','-e',worker]
  const child = image ? spawn('docker',[
    'run','--rm','-i','--name',id,'--runtime=runsc','--network=none','--read-only',
    '--cap-drop=ALL','--security-opt=no-new-privileges','--user=65534:65534',
    '--memory=192m','--memory-swap=192m','--cpus=0.5','--pids-limit=32',
    '--tmpfs=/tmp:rw,noexec,nosuid,size=8m','--log-driver=none','--pull=never',
    '--entrypoint=node',image,...cmd
  ],{windowsHide:true}) : spawn(process.execPath,cmd,{env:{},windowsHide:true})
  const done = once(child,'close').catch(()=>{})
  let pending, stopped=false, buffer=''
  function fail(error){
    pending?.reject(error)
    pending=undefined
  }
  function stop(){
    if (!stopped) {
      stopped=true
      clearTimeout(timer)
      fail(Error('runner stopped'))
      child.kill()
      if (image) {
        try { execFileSync('docker',['rm','-f',id],{stdio:'ignore',timeout:5000}) } catch {}
      }
    }
    return done
  }
  const timer = setTimeout(()=>void stop(),15000)
  child.on('error',fail)
  child.stdin.on('error',fail)
  child.on('close',()=>{fail(Error('runner exited'));void stop()})
  child.stderr.resume()
  child.stdout.setEncoding('utf8').on('data',chunk=>{
    buffer+=chunk
    if (buffer.length>65536) return void stop()
    if (buffer.includes('\n')) {
      try { pending.resolve(JSON.parse(buffer)); pending=undefined; buffer='' }
      catch { void stop() }
    }
  })
  function send(data){
    return new Promise((resolve,reject)=>{
      if (stopped || pending) return reject(Error('runner unavailable'))
      pending={resolve,reject}
      child.stdin.write(JSON.stringify(data)+'\n')
    })
  }
  try {
    if (!(await send({source})).ready) throw Error('worker initialization failed')
    return {id,startupMs:performance.now()-start,run:args=>send({args}),stop}
  } catch(e) { await stop(); throw e }
}

const rows=JSON.parse(read('./city/data.json'))
export const sample=[rows,'*',19]
const hidden=[
  [sample,[{hour:19,load:74}]],
  [[rows,'north',18],[{hour:18,load:54},{hour:19,load:46}]],
  [[rows,'missing',8],[]],
  [[[ {hour:3,district:'x',load:7},{hour:2,district:'x',load:8},
    {hour:3,district:'x',load:9},{hour:1,district:'x',load:10} ],'x',2],
    [{hour:2,load:8},{hour:3,load:16}]]
]
export async function judge(snapshot,image) {
  const env=await launch(snapshot.files['series.ts'],image)
  try {
    const checks=[]
    let usage
    for (const [args,expected] of hidden) {
      const reply=await env.run(args)
      usage=reply.usage
      checks.push({actual:reply.result,pass:isDeepStrictEqual(reply.result,expected)})
    }
    return {id:env.id,digest:snapshot.digest,startupMs:env.startupMs,usage,checks}
  } finally { await env.stop() }
}
