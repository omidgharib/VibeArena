import { compile } from './preview.mjs'
import { modelCost,modelHeaders,parseModelJson } from './agent.mjs'

const redact=s=>s.replace(/(?:sk-|Bearer\s+|(?:password|api[_-]?key|token)\s*[:=]\s*["']?)[\w./+=-]{6,}/gi,'[redacted]')
export async function assist(store,p,body,config,signal,send=fetch){
  const {request,prompt}=body
  const {files,rev}=store.reserve(p,body)
  const evidence={mode:config?'live':'practice',model:config?.model}
  let stage='request'
  try{
    let patch
    if(config){
      const response=await send(config.url,{method:'POST',signal,redirect:'error',
        headers:modelHeaders(config,p.room),
        body:JSON.stringify({model:config.model,stream:false,max_tokens:3000,messages:[
          {role:'system',content:'Help with this React project. Return only JSON {message:string,path:string,value:string} with one complete replacement file (City.tsx, main.tsx, series.ts, theme.css or chart.json). For advice omit path and value.'},
          {role:'user',content:redact(JSON.stringify({files,prompt}))}]})})
      if(!response.ok){stage='HTTP '+response.status;throw Error('model')}
      stage='response'
      const result=await response.json()
      const {prompt_tokens:i,completion_tokens:o}=result.usage||{}
      if(![i,o].every(x=>Number.isSafeInteger(x)&&x>0))throw Error('usage')
      Object.assign(evidence,{input:i,output:o,costUSD:modelCost(config,i,o)})
      stage='JSON'
      patch=parseModelJson(result.choices?.[0]?.message?.content)
    }else{
      if(!/خطی|ستونی|line|bar/i.test(prompt))patch={message:'در تمرین آفلاین فقط «نمودار خطی» یا «نمودار ستونی» را امتحان کنید.'}
      else patch={message:'نوع نمودار تغییر کرد.',path:'chart.json',
        value:JSON.stringify({...JSON.parse(files['chart.json']),kind:/خطی|line/i.test(prompt)?'line':'bars'})}
    }
    signal.throwIfAborted()
    stage='validation'
    store.active(p)
    if(typeof patch.message!=='string')throw Error('model')
    evidence.message=patch.message.slice(0,2000)
    if(patch.path){
      if(!Object.hasOwn(files,patch.path)||typeof patch.value!=='string'||patch.value.length>32768)throw Error('invalid')
      stage='compile'
      await compile({...files,[patch.path]:patch.value})
      signal.throwIfAborted()
      evidence.saved=store.edit(p,{base:rev,request,path:patch.path,value:patch.value},'agent')
    }
    store.event(p,'reply',request,evidence)
    return evidence
  }catch(e){
    if(config&&!['locked','conflict'].includes(e.message)){
      const code=e.cause?.code||e.code||e.name
      // Log only a safe diagnostic category, not provider bodies, prompts or tokens.
      console.error('[model]',config.url?.hostname||'provider',stage,
        /^[A-Za-z0-9_]+$/.test(code||'')?code:'Error')
    }
    store.event(p,'failure',request,{...evidence,message:'پاسخ اعمال نشد'})
    throw Error(['locked','conflict'].includes(e.message)?e.message:'model')
  }
}
