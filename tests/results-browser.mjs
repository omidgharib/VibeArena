// Standalone browser smoke test on an ephemeral localhost server.
import {serve} from '../server.mjs'
import {defaults} from '../contest.mjs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

async function exercise({admin,code,race}){
  const frame=document.querySelector('iframe')
  const doc=()=>frame.contentDocument
  const get=selector=>doc().querySelector(selector)
  const button=text=>[...doc().querySelectorAll('button')].find(b=>b.textContent===text)
  async function until(fn,name){
    for(let i=0;i<200;i++){
      if(fn())return
      await new Promise(resolve=>setTimeout(resolve,80))
    }
    throw Error(name+' '+(get('#scoreError')?.textContent||get('#error')?.textContent||''))
  }
  async function login(key,selector){
    sessionStorage.code=key
    await new Promise(resolve=>{frame.onload=resolve;frame.src='/'})
    await until(()=>get(selector)&&!get(selector).hidden,selector)
  }
  await login(admin,'#admin')
  await until(()=>get('#races button'),'race')
  get('#races button').click()
  await until(()=>get('#scoreBody .scoreRow'),'list')
  for(let i=0;i<20&&!get('#scoreBody .scoreRow button');i++){
    button('به‌روزرسانی').click()
    await new Promise(resolve=>setTimeout(resolve,350))
  }
  get('#scoreBody .scoreRow button').click()
  await until(()=>get('#scoreBody input'),'criteria')
  for(const field of doc().querySelectorAll('#scoreBody input'))field.value=field.max
  get('#scoreBody textarea').value='checked all'
  button('تأیید و ثبت رأی').click()
  await until(()=>button('انتشار نتایج'),'review')
  frame.contentWindow.confirm=()=>true
  button('انتشار نتایج').click()
  await until(()=>button('انتشار نسخهٔ اصلاحی'),'publish')
  await login(code,'#end')
  get('#report').click()
  await until(()=>get('#scoreBody h1')?.textContent.includes('۱۰۰'),'card')
  get('#scoreBody textarea').value='review request'
  button('ثبت اعتراض').click()
  await until(()=>get('#scoreBody')?.textContent.includes('review request'),'appeal')
  sessionStorage.clear()
  await new Promise(resolve=>{frame.onload=resolve;frame.src='/'})
  frame.contentWindow.prompt=()=>race
  get('#publicBoard').click()
  await until(()=>get('#scoreBody .scoreRow')?.textContent.includes('demo'),'public')
}
let time=1000
const admin=randomUUID()
const app=serve({admin,file:':memory:',config:null,now:()=>time})
const handler=app.listeners('request')[0]
app.removeListener('request',handler)
const done=Promise.withResolvers()
let fixture
app.on('request',(req,res)=>{
  if(process.env.VA_DEBUG)console.log(req.url.split('?')[0])
  if(req.url==='/test'){
    res.setHeader('content-type','text/html;charset=utf-8')
    res.end('<iframe></iframe><script>('+exercise.toString()+')('+JSON.stringify(fixture)+').then(()=>fetch("/pass"),e=>fetch("/fail?"+encodeURIComponent(e.message)))</script>')
  }else if(req.url==='/pass'||req.url.startsWith('/fail?')){
    res.end()
    if(req.url==='/pass')done.resolve()
    else done.reject(Error(decodeURIComponent(req.url.slice(6))))
  }else handler(req,res)
})
app.listen(0,'127.0.0.1')
await once(app,'listening')
const host='http://127.0.0.1:'+app.address().port
const race=await (await fetch(host+'/create',{method:'POST',headers:{Authorization:'Bearer '+admin,'Content-Type':'application/json'},
 body:JSON.stringify({...defaults,start:time,names:['demo']})})).json()
fixture={admin,race:race.id,code:race.invitations[0].code}
time+=46*60000
const external=process.argv.includes('--external')
if(external)console.log(host+'/test')
const dir=external?null:mkdtempSync(join(tmpdir(),'va-browser-'))
const chrome=external?null:spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new','--disable-background-networking','--no-first-run','--disable-extensions','--user-data-dir='+dir,host+'/test'],
  {windowsHide:true,stdio:process.env.VA_DEBUG?'inherit':'ignore'})
chrome?.on('exit',code=>done.reject(Error('Chrome exited '+code)))
chrome?.on('error',done.reject)
const timeout=setTimeout(()=>done.reject(Error('Browser timeout')),external?150000:45000)
try{
  await done.promise
  console.log('Chrome passed: review, release, private scorecard, appeal, spectator')
}finally{
  clearTimeout(timeout)
  chrome?.kill()
  app.close()
  app.closeAllConnections()
  if(chrome&&chrome.exitCode===null&&chrome.pid)await once(chrome,'exit')
  if(dir)rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
