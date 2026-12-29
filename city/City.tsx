import React, { useState } from 'react'

import { series } from './series.ts'
import rows from './data.json'
import defaults from './chart.json'


const fa = (n: number) => n.toLocaleString('fa-IR')
export function City({chart=defaults}){
  const [district, select] = useState('*')
  const [since, change] = useState(8)
  const [hour, inspect] = useState(19)
  const data = series(rows, district, since)
  const active = data.find(d => d.hour === hour) ?? data.at(-1)!
  const peak = Math.max(...data.map(d => d.load))
  const kind = chart.kind
  const x = (i:number) => (i+.5)*720/data.length
  return <main>
    <header><b style={{direction:"ltr"}}>VIBE<span>ARENA</span>　/　۰۱</b><small>●　دادهٔ آزمایشی　 ·　 ساعت ۱۹</small></header>
    <h1>نبض شهر</h1>
    <section><h2>مصرف برق مناطق</h2>
      <nav><select aria-label="منطقه" value={district} onChange={e=>select(e.target.value)}>
        <option value="*">همهٔ مناطق</option><option value="north">شمال</option><option value="south">جنوب</option></select>
        {[8,14].map(t=><button key={t} aria-pressed={t===since} onClick={()=>change(t)}>{fa(20-t)} ساعت</button>)}</nav>
      <p>ساعت {fa(active.hour)}　<strong>{fa(active.load)}</strong> مگاوات　 ·　 اوج مصرف {fa(peak)} {active.load>=85 && <em>مصرف بالا</em>}</p>
      <svg viewBox="0 0 720 240" aria-label="روند ساعتی برق" style={{direction:"ltr"}}>
        {[20,70,120,170,220].map(y=><path key={y} d={'M0 '+y+'h720'} stroke="#29394b" strokeDasharray="4 5"/>)}
        {kind==='line' && <polyline fill="none" stroke={chart.color} strokeWidth="4" points={data.map((d,i)=>[x(i),220-d.load*2].join(',')).join(' ')}/>}
        {data.map((d,i)=><g key={d.hour} tabIndex={0} aria-label={fa(d.hour)+'، '+fa(d.load)} onFocus={()=>inspect(d.hour)} onMouseEnter={()=>inspect(d.hour)} onClick={()=>inspect(d.hour)}>
          <rect x={x(i)-26} width="52" height="230" fill="transparent"/>
          <g fill={active===d?'white':chart.color}>{kind==='line'?<circle cx={x(i)} cy={220-d.load*2} r="6"/>:<rect rx="6" x={x(i)-15} width="30" y={220-d.load*2} height={d.load*2}/>}</g>
          <text x={x(i)} y="239" textAnchor="middle" fill="#b9c9de">{fa(d.hour)}</text>
        </g>)}
      </svg>
    </section>
  </main>
}

