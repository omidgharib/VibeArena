import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync,existsSync,writeFileSync,readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read } from './arena.mjs'
import { modelConfig } from './agent.mjs'
import { contests,defaults } from './contest.mjs'
import { assist } from './assistant.mjs'
import { compile,frame } from './preview.mjs'
import { results } from './results.mjs'

export function serve({file,admin,now=Date.now,config=modelConfig(),send},server=createServer()){
  if(!admin)throw Error('Missing organizer key')
  const store=contests(file,now)
  const pending=new Map()
  const grading=results(store,now,{config,send,image:process.env.VA_RUNNER_IMAGE,auditImage:process.env.VA_AUDIT_IMAGE})
  const tick=()=>{
    store.tick()
    grading.drain().catch(()=>console.error('Grading interrupted, retrying queued submissions'))
  }
  tick()
  const timer=setInterval(tick,1000)
  const assets={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/app.css':['app.css','text/css']}
  server.on('request',async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Type','application/json; charset=utf-8')
    try{
      if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host)||
        (req.headers.origin&&req.headers.origin!=='http://'+req.headers.host))throw Error('forbidden')
      if(req.method==='GET'&&Object.hasOwn(assets,req.url)){
        const [file,type]=assets[req.url]
        res.setHeader('Content-Type',type+'; charset=utf-8')
        return res.end(read('./web/'+file))
      }
      if(req.method!=='POST'||req.headers['content-type']!=='application/json')throw Error('invalid')
      let raw=''
      req.setEncoding('utf8')
      for await(const chunk of req){ raw+=chunk;if(raw.length>220000)throw Error('invalid') }
      const body=JSON.parse(raw)
      const token=req.headers.authorization?.replace(/^Bearer /,'')||''
      const reply=data=>res.end(JSON.stringify(data))
      if(req.url==='/board')return reply(grading.spectator(body.race))
      if(req.url==='/practice'){
        const race=store.create({...defaults,names:['کاربر تمرینی'],start:now()},true)
        return reply(race.invitations[0])
      }
      if(token===admin){
        if(req.url==='/results')return reply(grading.admin(body))
        if(req.url==='/state')return reply({admin:true,defaults,now:now(),rows:store.monitor(),live:!!config})
        if(req.url==='/create')return reply(store.create(body))
      }
      if(req.url==='/create'||req.url==='/results')throw Error('forbidden')
      const p=store.player(token)
      switch(req.url){
        case '/report':return reply(grading.mine(p,body.message,body.version))
        case '/state':return reply({...store.state(p,body.after,body.rev),live:!!config&&!p.practice,busy:pending.has(p.room)})
        case '/edit':return reply(store.edit(p,body))
        case '/build':{
          const {files,rev}=store.active(p)
          const test=body.test===true
          let code
          try{code=await compile(files)}catch(e){
            const detail=e.errors?.[0]
            const error=detail?detail.location?.file+':'+detail.location?.line+' '+detail.text:'Invalid JSON'
            store.event(p,'build',randomUUID(),{rev,error})
            return reply({error})
          }
          store.active(p)
          store.event(p,test?'test':'build',randomUUID(),{rev})
          return reply({html:frame(code,test),rev})
        }
        case '/stop':
          pending.get(p.room)?.abort()
          return reply({})
        case '/assist':{
          if(pending.has(p.room))throw Error('busy')
          const controller=new AbortController()
          pending.set(p.room,controller)
          const timeout=setTimeout(()=>controller.abort(),Math.max(0,Math.min(p.deadline-now(),45000)))
          try{return reply(await assist(store,p,body,p.practice?null:config,controller.signal,send))}
          finally{clearTimeout(timeout);pending.delete(p.room)}
        }
        default:throw Error('invalid')
      }
    }catch(e){
      res.statusCode=({forbidden:403,conflict:409,locked:423,quota:429,model:502,review:409})[e.message]||400
      res.end(JSON.stringify({error:['locked','forbidden','conflict','quota','model','busy','review'].includes(e.message)?e.message:'invalid'}))
    }
  })
  server.once('close',()=>{clearInterval(timer);grading.stop();store.close()})
  return server
}

function localOptions(){
  mkdirSync('runs',{recursive:true})
  const path='runs/organizer.key'
  if(!existsSync(path))writeFileSync(path,randomUUID(),{mode:0o600,flag:'wx'})
  const admin=process.env.VA_ADMIN_KEY||readFileSync(path,'utf8').trim()
  return {file:'runs/competition.sqlite',admin}
}

export async function startLocal(port,options=localOptions){
  // Claim the port before opening SQLite or starting the contest timer.
  const server=createServer()
  try{
    server.listen(port,'127.0.0.1')
    await once(server,'listening')
  }catch(error){
    if(error.code!=='EADDRINUSE')throw error
    const url='http://127.0.0.1:'+port+'/'
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3000)}).catch(()=>null)
    if(response?.ok && (await response.text().catch(()=>'')).includes('<title>VibeArena |')){
      return {url,server:null}
    }
    throw Error('Port '+port+' is busy and VibeArena could not be verified. Check the existing process or set PORT to a free port.')
  }
  try{
    serve(options(),server)
    return {url:'http://127.0.0.1:'+server.address().port+'/',server}
  }catch(error){
    server.close()
    throw error
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const {url,server}=await startLocal(Number(process.env.PORT||43127))
    console.log(server?'VibeArena started:':'VibeArena already running:',url)
    if(server)console.log('Organizer key: runs/organizer.key or VA_ADMIN_KEY')
    if(process.platform==='win32'&&process.argv.includes('--open')){
      execFile('cmd.exe',['/d','/c','start',url],error=>{
        if(error)console.error('Open in your browser:',url)
      })
    }
  }catch(error){
    console.error(error.message)
    process.exitCode=1
  }
}
