// Runs inside the disposable process. No expected values or credentials here.
import { createInterface } from 'node:readline'
import { stripTypeScriptTypes } from 'node:module'
import { resourceUsage } from 'node:process'
let series
for await (const line of createInterface({input:process.stdin})) {
  const request = JSON.parse(line)
  if (request.source !== undefined) {
    const js = stripTypeScriptTypes(request.source)
    series = (await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))).series
    if (typeof series !== 'function') throw Error('missing series')
    console.log(JSON.stringify({ready:true}))
  } else {
    const result = series(...request.args)
    console.log(JSON.stringify({result,usage:resourceUsage()}))
  }
}
