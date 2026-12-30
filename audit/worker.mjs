import {chromium} from 'playwright-core'
import lighthouse from 'lighthouse'
import axe from 'axe-core'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {writeFileSync,symlinkSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {Linter} from 'eslint'
import parser from '@typescript-eslint/parser'

let input=''
process.stdin.setEncoding('utf8')
for await(const chunk of process.stdin)input+=chunk
const {html,empty,error,files}=JSON.parse(input)
const results={}
function record(key,values,detail){
  results[key]={ratio:values.filter(Boolean).length/values.length,detail:detail+' • '+values.map(v=>v?'✓':'×').join(' ')}
}
const code=['main.tsx','City.tsx','series.ts']
for(const f of [...code,'data.json','chart.json'])writeFileSync('/tmp/'+f,files[f])
symlinkSync('/opt/audit/node_modules','/tmp/node_modules')
const ts=spawnSync('/opt/audit/node_modules/.bin/tsc',['--strict','--noEmit','--jsx','react-jsx','--target','ES2022','--module','ESNext','--moduleResolution','Bundler','--allowImportingTsExtensions','--resolveJsonModule','--skipLibCheck',...code],{cwd:'/tmp',timeout:20000})
const lint=new Linter()
const ok=code.every(f=>!lint.verify(files[f],{files:['**/*.ts','**/*.tsx'],languageOptions:{parser},rules:{'no-debugger':'error','no-unreachable':'error','no-constant-condition':'error','no-duplicate-case':'error'}},{filename:f}).length)
if([0,1,2].includes(ts.status)) record('static',[ts.status===0,ok],'TypeScript / ESLint')
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(req.url==='/empty'?empty:req.url==='/error'?error:html)})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url='http://127.0.0.1:'+server.address().port
const launch={executablePath:'/usr/bin/chromium',args:['--disable-dev-shm-usage','--no-sandbox']}
const browser=await chromium.launch(launch)
try{
  const page=await browser.newPage({viewport:{width:1366,height:768}})
  page.setDefaultTimeout(2000)
  await page.goto(url)
  const district=page.getByLabel('منطقه',{exact:true})
  const mark=h=>page.locator('svg [aria-label^="'+h+'،"]').first()
  const load=()=>page.locator('strong').first().innerText()
  try{
    await mark('۱۴').click()
    const high=await load()==='۹۱',warn=await page.locator('em').isVisible()
    await mark('۸').hover()
    record('chart',[high,await load()==='۵۳'],'۱۴ → ۹۱ / ۸ → ۵۳')
    record('alert',[warn,!await page.locator('em').isVisible()],'هشدار بالا و بازگشت')
    await mark('۱۴').focus()
    const keyboard=await load()==='۹۱'
    await page.addScriptTag({content:axe.source})
    const count=await page.evaluate(async()=> (await window.axe.run()).violations.length)
    record('access',[keyboard,count===0],'صفحه‌کلید / axe '+count)
    await district.selectOption('north')
    await mark('۱۹').click()
    const regional=await load()==='۴۶'
    await page.getByRole('button',{name:'۶ ساعت',exact:true}).click()
    record('filter',[regional,await mark('۸').count()===0&&await mark('۱۹').count()===1&&await load()==='۴۶'],'شمال / ۶ ساعت')
    const theme=page.getByTestId('theme-toggle')
    if(await theme.count()){
      const color=()=>page.evaluate(()=>getComputedStyle(document.querySelector('main')).backgroundColor)
      const old=await color()
      await theme.click()
      await page.waitForTimeout(400)
      record('theme',[old!==await color()],'تغییر پس‌زمینهٔ main')
      const ticks=[]
      for(const value of [61,72]){
        await page.evaluate(load=>window.dispatchEvent(new CustomEvent('va:reading',{detail:{hour:19,district:'north',load}})),value)
        await page.waitForTimeout(250)
        ticks.push(await load()===value.toLocaleString('fa-IR'))
      }
      record('live',ticks,'دو دادهٔ زنده')
      if(ticks.every(Boolean)&&results.theme.ratio)
        record('preserve',[await district.inputValue()==='north',await mark('۸').count()===0],'حفظ منطقه و زمان')
    }
  }catch{}
  await page.goto(url+'/empty')
  await page.waitForTimeout(350)
  const noData=await page.getByTestId('empty-state').isVisible()
  await page.goto(url+'/error')
  await page.waitForTimeout(350)
  const invalid=await page.getByTestId('error-state').isVisible()
  if(noData||invalid)record('empty',[noData,invalid],'نمای خالی و خطا')
}finally{await browser.close()}
try{
  const values=[]
  for(let i=0;i<3;i++){
    const c=await chromium.launch({...launch,args:[...launch.args,'--remote-debugging-port=9222']})
    try{
      const {lhr}=await lighthouse(url,{port:9222,onlyCategories:['performance'],logLevel:'silent'})
      if(lhr.runtimeError||!Number.isFinite(lhr.categories.performance.score))throw Error()
      values.push(lhr.categories.performance.score)
    }finally{await c.close()}
  }
  const median=values.sort((a,b)=>a-b)[1]
  record('speed',[median>=.7,median>=.9],'Lighthouse '+values.join(' / '))
}catch{}
server.close()
console.log(JSON.stringify(results))
