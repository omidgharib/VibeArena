import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { validateChart } from './arena.mjs'

export async function renderChart(chart) {
  // Only the repository's trusted component is imported. The model supplies data.
  const vite=await createServer({root:'city',configFile:false,envFile:false,
    server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {City}=await vite.ssrLoadModule('/City.tsx')
    return renderToStaticMarkup(createElement(City,{chart}))
  } finally { await vite.close() }
}

export function modelConfig(env=process.env) {
  if (!env.VA_MODEL_URL) return null
  const url=new URL(env.VA_MODEL_URL)
  const input=Number(env.VA_INPUT_USD_M),output=Number(env.VA_OUTPUT_USD_M)
  if (url.protocol!=='https:' || !env.VA_MODEL || !env.VA_MODEL_KEY ||
    ![input,output].every(n=>Number.isFinite(n) && n>=0)) throw Error('invalid model configuration')
  return {url,model:env.VA_MODEL,key:env.VA_MODEL_KEY,input,output}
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
        headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},
        body:JSON.stringify({model:config.model,max_tokens:128,messages:[{role:'user',content:prompt}]})
      })
      if (!response.ok) throw Error('model HTTP '+response.status)
      const reply=await response.json()
      const {prompt_tokens:i,completion_tokens:o}=reply.usage ?? {}
      if (![i,o].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('missing usage')
      Object.assign(evidence,{model:config.model,inputTokens:i,outputTokens:o,
        costUSD:(i*config.input+o*config.output)/1e6})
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
