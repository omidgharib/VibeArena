import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { validateChart } from './arena.mjs'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'

export const AIFA_URL='https://aifa-chatbot.sandpod.ir/v1/chat/completions'

export function aifaKey(file=new URL('./.env',import.meta.url)){
  try {
    const local=parseEnv(readFileSync(file,'utf8')).AIFA_API_KEY?.trim()
    if(local) return local
  } catch(error) {
    if(error.code!=='ENOENT') throw error
  }
  return process.env.AIFA_API_KEY
}

export async function renderChart(chart) {
  // Only the repository's trusted component is imported. The model supplies data.
  const vite=await createServer({root:'city',configFile:false,envFile:false,
    server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {City}=await vite.ssrLoadModule('/City.tsx')
    return renderToStaticMarkup(createElement(City,{chart}))
  } finally { await vite.close() }
}

export function modelConfig(env={...process.env,AIFA_API_KEY:aifaKey()}) {
  const aifa=!env.VA_MODEL_URL && !!env.AIFA_API_KEY
  if (!aifa && !env.VA_MODEL_URL) return null
  // Never forward the workstation's AIFA credential to a custom provider.
  const url=new URL(aifa?AIFA_URL:env.VA_MODEL_URL)
  const model=aifa?'developer-model':env.VA_MODEL
  const key=aifa?env.AIFA_API_KEY:env.VA_MODEL_KEY
  const unpriced=aifa && env.VA_INPUT_USD_M==null && env.VA_OUTPUT_USD_M==null
  const input=unpriced?null:Number(env.VA_INPUT_USD_M)
  const output=unpriced?null:Number(env.VA_OUTPUT_USD_M)
  if (url.protocol!=='https:' || !model || !key ||
    (!unpriced && ![input,output].every(n=>Number.isFinite(n) && n>=0))) throw Error('invalid model configuration')
  return {url,model,key,input,output}
}

// AIFA uses request, user and session identifiers for tracking. Never include
// invitation codes, names, API keys or other credentials in these identifiers.
export function modelHeaders(config,session='vibearena',user=session){
  const headers={Authorization:'Bearer '+config.key,'Content-Type':'application/json'}
  if(config.url?.href===AIFA_URL)Object.assign(headers,{
    'x-request-id':randomUUID(),'x-session-id':session,'x-user-id':user
  })
  return headers
}

export function parseModelJson(content){
  if(typeof content!=='string')throw Error('invalid model JSON')
  const trimmed=content.trim()
  const fenced=trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i)
  return JSON.parse(fenced?fenced[1].trim():trimmed)
}

export function modelCost(config,i,o){
  return config.input==null || config.output==null ? null : (i*config.input+o*config.output)/1e6
}

export async function changeChart(arena,key,config,send=fetch) {
  const snapshot=arena.snapshot(key)
  const before=snapshot.files['chart.json']
  const prompt='Convert the bar chart to a line chart. Choose a contrasting light blue stroke. Return only JSON with kind line and color as #RRGGBB. Current chart: '+before
  const evidence={mode:config?'live':'fixture',prompt,before,base:snapshot.rev,costUSD:null}
  arena.reserve(key)
  try {
    let raw='{"kind":"line","color":"#76baff"}'
    if (config) {
      const response=await send(config.url,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
        headers:modelHeaders(config,snapshot.room||'vibearena-demo'),
        body:JSON.stringify({model:config.model,stream:false,max_tokens:128,messages:[{role:'user',content:prompt}]})
      })
      if (!response.ok) throw Error('model HTTP '+response.status)
      const reply=await response.json()
      const {prompt_tokens:i,completion_tokens:o}=reply.usage ?? {}
      if (![i,o].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('missing usage')
      Object.assign(evidence,{model:config.model,inputTokens:i,outputTokens:o,
        costUSD:modelCost(config,i,o)})
      raw=reply.choices[0].message.content
    }
    const chart=validateChart(raw)
    evidence.after=JSON.stringify(chart)
    const html=await renderChart(chart)
    evidence.test=chart.kind==='line' && html.includes('<polyline') && html.includes('stroke="'+chart.color+'"')
      && html.split('<circle').length===13
    if (!evidence.test) throw Error('chart test failed')
    evidence.version=arena.edit(key,snapshot.rev,'agent','chart.json',evidence.after)
    arena.record(key,'applied',evidence)
    return evidence
  } catch(error) {
    arena.record(key,'failed',evidence)
    throw error
  }
}
