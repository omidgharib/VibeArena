import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {promisify} from 'node:util'
import {compile,frame} from './preview.mjs'

export async function audit(files,image,signal){
  if(!/^[a-zA-Z0-9._/:][a-zA-Z0-9._/:-]*@sha256:[a-f0-9]{64}$/.test(image))throw Error('pin audit image')
  const sources=await compile(files)
  const html=frame(sources),empty=frame({...sources,'./data.json':[]})
  const name='va-audit-'+randomUUID()
  try{
    const stdout=await new Promise((resolve,reject)=>{
      const child=execFile('docker',['run','--rm','-i','--name',name,'--runtime=runsc','--pull=never',
        '--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000',
        '--memory=2g','--cpus=2','--pids-limit=256','--shm-size=256m','--tmpfs=/tmp:rw,size=512m',
        '--log-driver=none',image],{windowsHide:true,timeout:180000,maxBuffer:65536,signal},
        (err,output)=>err?reject(err):resolve(output))
      child.stdin.on('error',reject)
      child.stdin.end(JSON.stringify({html,empty,error:frame({...sources,'./data.json':null}),files}))
    })
    return JSON.parse(stdout)
  }finally{await promisify(execFile)('docker',['rm','-f',name],{windowsHide:true,timeout:5000}).catch(()=>{})}
}
