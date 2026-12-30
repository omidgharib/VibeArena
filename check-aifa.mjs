import {aifaKey,modelConfig} from './agent.mjs'

const config=modelConfig({AIFA_API_KEY:aifaKey()})
if(!config) throw Error('Missing AIFA_API_KEY')
try{
  const response=await fetch(config.url,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},
    body:JSON.stringify({model:config.model,stream:false,max_tokens:128,
      messages:[{role:'user',content:'Return only JSON {"message":"ok"}'}]})
  })
  if(!response.ok){
    console.error('AIFA HTTP',response.status)
    process.exitCode=1
  }else{
    const {choices,usage}=await response.json()
    if(JSON.parse(choices[0].message.content).message!=='ok' ||
      ![usage?.prompt_tokens,usage?.completion_tokens].every(n=>Number.isSafeInteger(n)&&n>0))
      throw Error('invalid response')
    console.log('AIFA developer-model OK',usage.prompt_tokens,usage.completion_tokens)
  }
}catch(error){
  console.error(config.url.hostname,error.cause?.code||error.name,'AIFA check failed')
  process.exitCode=1
}
