import {buildSync,transform} from 'esbuild'

// Only bundle installed dependencies. Participant code is transformed without
// a resolver, then evaluated exclusively by the participant's sandboxed frame.
const runtime=buildSync({stdin:{contents:`window.libs={react:require("react"),"react-dom/client":require("react-dom/client")}`,
  resolveDir:process.cwd()},bundle:true,write:false,minify:true,define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].text
export async function compile(files) {
  const sources={}
  for(const name of ['main.tsx','City.tsx','series.ts','theme.css']){
    const loader=name.split('.').pop()
    const {code}=await transform(files[name],{loader,sourcefile:name,format:loader==='css'?undefined:'cjs',target:'es2022'})
    sources['./'+name]=code
  }
  for(const name of ['data.json','chart.json']) sources['./'+name]=JSON.parse(files[name])
  return sources
}
function boot(sources,test){
  const report=(ok,message)=>parent.postMessage({ok,message,test},'*')
  window.onerror=message=>report(false,String(message))
  const cache=Object.assign(Object.create(null),window.libs)
  function load(name){
    if(Object.hasOwn(cache,name))return cache[name]
    if(!Object.hasOwn(sources,name))throw Error('Unsupported import '+name)
    if(name.endsWith('.json'))return sources[name]
    if(name.endsWith('.css')){
      const css=document.createElement('style')
      css.textContent=sources[name]
      document.head.append(css)
      return
    }
    const module={exports:{}}
    new Function('module','exports','require',sources[name])(module,module.exports,load)
    return cache[name]=module.exports
  }
  try{
    if(test){
      const {series}=load('./series.ts')
      const rows=[{hour:8,district:'north',load:12},{hour:8,district:'south',load:8},{hour:9,district:'north',load:9}]
      const cases=[['*',8,[20,9]],['north',8,[12,9]],['*',9,[9]]]
      let passed=0
      const log=cases.map(([district,start,expected])=>{
        const values=series(rows,district,start)
        const ok=values.length===expected.length&&expected.every((v,i)=>values[i]?.hour===start+i&&values[i]?.load===v)
        if(ok)passed++
        return (ok?'PASS':'FAIL')+'  '+district+' @ '+start+'  expected ['+expected+']  received ['+values.map(v=>v.load)+']'
      })
      report(passed===cases.length,log.join('\n'))
    }else{
      load('./main.tsx')
      report(true,'Build OK')
    }
  }catch(e){report(false,String(e))}
}
export function frame(sources,test=false){
  const script=runtime+'\n;('+boot.toString()+')('+JSON.stringify(sources)+','+test+')'
  return `<!doctype html><html dir="rtl" lang="fa"><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
  <div id="root"></div><script>${script.replace(/<\/script/gi,'<\\/script')}</script></html>`
}
