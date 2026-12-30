import {aifaKey,modelConfig,modelHeaders,parseModelJson} from './agent.mjs'

const config=modelConfig({AIFA_API_KEY:aifaKey()})
if(!config) throw Error('Missing AIFA_API_KEY')
const opencode=process.argv.includes('--opencode')
const headers=modelHeaders(config,'vibearena-check')
// Diagnostic only: replay the working OpenCode provider's header settings.
if(opencode)Object.assign(headers,{'x-user-id':'opencode-user','x-request-id':'opencode','x-session-id':'opencode'})
console.log('AIFA endpoint:',config.url.href,'model:',config.model,'headers:',opencode?'OpenCode':'VibeArena')
let stage='connection'
try{
  const response=await fetch(config.url,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
    headers,
    body:JSON.stringify({model:config.model,stream:false,max_tokens:128,
      messages:[{role:'user',content:'Return only JSON {"message":"ok"}'}]})
  })
  if(!response.ok){
    console.error('AIFA HTTP',response.status)
    process.exitCode=1
  }else{
    stage='response JSON'
    const {choices,usage}=await response.json()
    console.log('AIFA HTTP',response.status)
    stage='model content'
    if(parseModelJson(choices?.[0]?.message?.content).message!=='ok')throw Error('invalid response')
    stage='token usage'
    if(![usage?.prompt_tokens,usage?.completion_tokens].every(n=>Number.isSafeInteger(n)&&n>0))throw Error('invalid response')
    console.log('AIFA developer-model OK',usage.prompt_tokens,usage.completion_tokens)
  }
}catch(error){
  console.error(config.url.hostname,error.cause?.code||error.name,'AIFA check failed at',stage)
  process.exitCode=1
}
