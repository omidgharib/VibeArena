const $=id=>document.getElementById(id)
const show=id=>document.querySelectorAll('main').forEach(el=>el.hidden=el.id!==id)
const date=t=>new Date(t).toLocaleString('fa-IR',{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short'})
const errors={forbidden:'کد ورود معتبر نیست',invalid:'مقادیر ورودی یا محتوای فایل معتبر نیست',locked:'زمان ویرایش تمام شده است',conflict:'نسخهٔ جدیدتری وجود دارد. تغییر خود را کپی کنید و نسخهٔ سرور را بگیرید.',quota:'سهمیه تمام شد',model:'پاسخ دستیار اعمال نشد',busy:'درخواست دیگری در جریان است'}
let token=sessionStorage.code||'', state, offset=0, after=0, files, rev=-1, path='series.ts'
let polling=false, joined=false, dirty=false, conflict=false, saving, debounce, managed=false, buildId=0
let retry=false, lastRequest
function warn(message){$('error').textContent=message}
async function api(url,data={}){
  const res=await fetch('/'+url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(data),signal:AbortSignal.timeout(url==='assist'?50000:10000)})
  const result=await res.json()
  if(!res.ok)throw Error(errors[result.error]||'خطای درخواست')
  return result
}
function action(fn){return async e=>{
  e.preventDefault()
  warn('')
  try{await fn(e)}catch(err){warn(err.message)}
}}
function download(name,data){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  a.download=name+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
$('leave').onclick=()=>{sessionStorage.removeItem('code');location.reload()}
$('enter').onsubmit=action(async()=>{token=$('key').value.trim();await poll()})
$('practice').onclick=action(async()=>{token=(await api('practice')).code;await poll()})
$('join').onclick=()=>{joined=true;render()}
$('create').onsubmit=action(async()=>{
  const data=Object.fromEntries(new FormData($('create')))
  const start=Date.parse(data.date+':00+03:30')
  if(start<state.now||+data.change>=+data.minutes)throw Error('زمان شروع یا دقیقهٔ تغییر را اصلاح کنید')
  const race=await api('create',{...data,start,quota:+data.quota,change:+data.change,minutes:+data.minutes,
    names:data.names.split('\n').map(n=>n.trim()).filter(Boolean)})
  const pre=document.createElement('pre'),button=document.createElement('button')
  pre.textContent=race.invitations.map(i=>i.name+'   '+i.code).join('\n')
  button.textContent='ذخیرهٔ کدهای یک‌بار نمایش داده‌شده'
  button.onclick=()=>download('invitations',race)
  $('codes').replaceChildren(button,pre)
  poll()
})
function dashboard(){
  show('admin')
  if(!managed){
    managed=true
    for(const [key,value] of Object.entries(state.defaults))$('create').elements[key].value=value
    $('create').elements.date.value=new Date(state.now+210*60000+300000).toISOString().slice(0,16)
    $('mode').textContent=state.live?'مدل زنده پیکربندی شده':'دستیار آفلاین تمرینی • اجرای محلی'
  }
  $('races').replaceChildren()
  for(const rows of Object.values(Object.groupBy(state.rows,r=>r.id))){
    const box=document.createElement('article')
    const r=rows[0]
    box.style.whiteSpace='pre-line'
    box.textContent=r.title+' • '+date(r.start)+'\nرسیدها '+rows.filter(i=>i.receipt).length+' از '+rows.length+'\n'+
      rows.map(i=>[i.name,'نسخه '+i.rev,'درخواست '+i.used,i.checkpoint!=null?'مرحله دوم':'',i.receipt?'✓ تحویل شد':''].filter(Boolean).join('  ·  ')).join('\n')
    $('races').append(box)
  }
}
function clock(){
  if(!state||state.admin)return
  const t=Date.now()+offset
  const seconds=Math.max(0,Math.ceil(((state.now<state.start?state.start:state.deadline)-t)/1000))
  document.querySelector('time').textContent=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':')
  if(t>=state.deadline){
    $('code').readOnly=true
    $('send').disabled=true
    $('frame').removeAttribute('srcdoc')
    $('suite').removeAttribute('srcdoc')
  }
}
function render(){
  const s=state
  if(s.admin)return dashboard()
  clock()
  const info=s.live?'مدل زنده':'دستیار تمرینی آفلاین'
  $('status').textContent=s.receipt?'تحویل شد':s.now<s.start?'تا شروع':
    'نسخه '+rev+'  ·  '+(s.used>=s.quota*.8?'⚠ ':'')+'درخواست '+s.used+' از '+s.quota
  if(s.receipt){
    show('end')
    $('final').textContent=s.name+' • '+s.title+' • '+date(s.receipt.deadline)+(dirty?'\nویرایش تأییدنشده در تحویل نیست.':'')
    $('receipt').textContent='ID   '+s.receipt.id+'\nRev  '+s.receipt.rev+'\nSHA-256   '+s.receipt.digest
    $('download').onclick=()=>download('submission',{receipt:s.receipt,version:s.version,files})
    return
  }
  if(!joined||s.now<s.start){
    show('lobby')
    $('title').textContent=s.title
    $('person').textContent=s.name+' • '+info
    $('dates').textContent='شروع '+date(s.start)+' تا '+date(s.deadline)+' به وقت تهران'
    $('rules').textContent='سهمیه '+s.quota+' درخواست • فقط فرمان‌های Build و Test فعال‌اند.'
    $('join').disabled=s.now<s.start
    $('join').textContent=s.now<s.start?'در انتظار شروع':'ورود به کارگاه'
    return
  }
  const first=$('desk').hidden
  show('desk')
  $('who').textContent=s.name
  $('task').textContent=s.title
  $('brief').textContent=s.brief
  $('twist').textContent=s.twist?'مرحله دوم • نسخه '+s.checkpoint.rev+' ثبت شد\n'+s.twist:''
  $('ai').textContent=info
  $('send').disabled=s.busy||s.used>=s.quota
  $('stop').hidden=!s.busy
  if(first){select(path);run()}
}
async function poll(){
  if(!token||polling)return
  polling=true
  try{
    const s=await api('state',{after,rev})
    sessionStorage.code=token
    $('leave').hidden=false
    $('network').textContent='● متصل'
    if(!state)warn('')
    offset=s.now-Date.now()
    state=s
    if(retry&&dirty&&!saving&&!s.receipt){
      retry=false
      await flush().catch(e=>warn(e.message))
    }
    if(s.files&&s.rev>rev){
      if((dirty||saving)&&!s.receipt){
        if(!saving)stale()
      }else{
        files=s.files;rev=s.rev
        if(joined&&!s.receipt){select(path);run()}
      }
    }
    for(const e of s.events||[]){
      after=e.seq
      if(['prompt','reply','failure'].includes(e.kind)){
        const line=document.createElement('p')
        line.textContent=e.kind==='prompt'?'شما • '+e.data.prompt:'دستیار • '+e.data.message
        $('chat').append(line)
        $('chat').scrollTop=$('chat').scrollHeight
      }
    }
    render()
  }catch(e){
    $('network').textContent='● ارتباط تأیید نشد'
    if(!state){warn(e.message);token='';sessionStorage.removeItem('code')}
  }finally{polling=false}
}
function numberLines(){
  const value=$('code').value
  $('lines').textContent=value.split('\n').map((_,i)=>i+1).join('\n')+'\n '
  const pattern=/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'|\b(?:const|let|import|from|export|type|return|function|new|if|for|of|continue|number|string|default|true|false|async|await)\b/g
  const parts=document.createDocumentFragment()
  let start=0
  for(const match of value.matchAll(pattern)){
    const text=match[0]
    const tag=document.createElement(text.startsWith('/')?'em':/^['"]/.test(text)?'i':'b')
    tag.textContent=text
    parts.append(value.slice(start,match.index),tag)
    start=match.index+text.length
  }
  parts.append(value.slice(start)+'\n ')
  $('highlight').replaceChildren(parts)
  syncScroll()
}
function select(name){
  path=name
  $('code').value=files[path]
  $('code').readOnly=['index.html','data.json'].includes(name)
  $('saved').textContent=$('code').readOnly?'فقط خواندنی':'ذخیره شده • '+rev
  $('files').replaceChildren()
  for(const f of Object.keys(files)){
    const b=document.createElement('button')
    b.textContent=f
    b.className=f===name?'active':''
    b.onclick=action(async()=>{await flush();select(f)})
    $('files').append(b)
  }
  numberLines()
}
function stale(){
  conflict=true
  $('reload').hidden=false
  warn(errors.conflict)
}
$('reload').onclick=()=>{if(confirm('تغییر محلی کنار گذاشته شود؟')){
  dirty=conflict=false;rev=-1;$('reload').hidden=true;warn('');poll()
}}
function syncScroll(){
  $('lines').scrollTop=$('highlight').scrollTop=$('code').scrollTop
  $('highlight').scrollLeft=$('code').scrollLeft
}
$('code').onscroll=syncScroll
$('code').oninput=()=>{
  dirty=true
  numberLines()
  $('saved').textContent='در انتظار ذخیره'
  clearTimeout(debounce)
  debounce=setTimeout(()=>flush().catch(e=>warn(e.message)),650)
}
$('code').onkeydown=e=>{
  if(e.key==='Tab'&&!e.target.readOnly){
    e.preventDefault()
    e.target.setRangeText('  ',e.target.selectionStart,e.target.selectionEnd,'end')
    e.target.oninput()
  }
  if(e.ctrlKey&&e.key==='s'){e.preventDefault();$('save').click()}
}
async function flush(){
  if(saving)await saving
  if(!dirty)return
  if(conflict)throw Error(errors.conflict)
  const value=$('code').value
  if(lastRequest?.base!==rev||lastRequest.path!==path||lastRequest.value!==value)
    lastRequest={path,value,base:rev,request:crypto.randomUUID()}
  saving=api('edit',lastRequest).then(result=>{
    if(state.receipt)return
    rev=result.rev;files[path]=value
    dirty=$('code').value!==value
    $('saved').textContent=dirty?'در انتظار ذخیره':'ذخیره شده • '+rev
    warn('')
    render()
    if(!dirty)run()
  }).catch(e=>{
    if(e.message===errors.conflict)stale()
    retry=e.name==='TypeError'||e.name==='TimeoutError'
    $('saved').textContent='ذخیره نشد'
    throw e
  }).finally(()=>{saving=null})
  await saving
}
async function run(test=false){
  const id=++buildId
  try{
    const r=await api('build',{test})
    if(id!==buildId||state.receipt)return
    if(r.error){$('log').textContent=r.error;return}
    $(test?'suite':'frame').srcdoc=r.html
  }catch(e){$('log').textContent=e.message}
}
window.onmessage=e=>{
  if(![$('frame').contentWindow,$('suite').contentWindow].includes(e.source)||typeof e.data?.message!=='string')return
  $('log').textContent=e.data.message.slice(0,2000)
}
$('width').onchange=e=>{$('frame').style.width=e.target.value}
$('save').onclick=action(flush)
$('test').onclick=action(async()=>{await flush();run(true)})
$('refresh').onclick=$('build').onclick=action(async()=>{await flush();run()})
$('ask').onsubmit=action(async()=>{
  await flush()
  $('send').disabled=true
  $('stop').hidden=false
  try{
    await api('assist',{base:rev,prompt:$('prompt').value,request:crypto.randomUUID()})
    $('prompt').value=''
  }finally{poll()}
})
$('stop').onclick=action(()=>api('stop'))
window.onbeforeunload=e=>{if(dirty&&!state?.receipt){e.preventDefault();e.returnValue=true}}
setInterval(clock,500)
setInterval(poll,1600)
poll()
