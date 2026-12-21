'use strict';
const {execFileSync} = require('node:child_process');
const M = require('../model.js');
const snapshot = process.argv[2] || '93d92c0';
const read = file => JSON.parse(execFileSync('git', ['show', `${snapshot}:${file}`], {encoding:'utf8',maxBuffer:30000000}));
const history = read('cbp-history.json');
const predictions = read('predictions.json');
const observed = new Map();
for (const r of history) {
  const t = Date.parse(r.timestamp), s = Date.parse(r.retrieved_utc);
  if (!M.eligible(r, Infinity)) continue;
  const k = [r.bridge,r.lane,t,r.waitMinutes].join('|');
  observed.set(k, Math.min(observed.get(k) ?? Infinity,s));
}
const horizons = [30,60,120,1440];
const rows = predictions.filter(p => p.version === '4.0' && horizons.includes(p.horizon) && [p.value,p.baseline,p.historical,p.actual].every(M.valid) && Number.isFinite(p.issued) && Number.isFinite(p.target)).map(p => {
  const t = Date.parse(p.actual_timestamp);
  const s = observed.get([p.b,p.l,t,p.actual].join('|'));
  return {...p, available: Math.max(s ?? Infinity,p.target+7200000)};
}).filter(p => Number.isFinite(p.available)).sort((a,b)=>a.issued-b.issued);
if (rows.length < 20) throw Error('Insufficient matched records');
const cutoff = rows[Math.floor(rows.length*0.7)].issued;
const train = rows.filter(p=>p.issued<cutoff && p.available<cutoff);
const test = rows.filter(p=>p.issued>=cutoff);
const blend = (p,w)=>Math.round(p.baseline*(1-w)+p.historical*w);
const mae = (a,fn)=>a.length ? a.reduce((s,p)=>s+Math.abs(fn(p)-p.actual),0)/a.length : null;
function fit(a) {
  let weight=0, error=Infinity;
  for(let i=0;i<=20;i++) {
    const w=i/20, e=mae(a,p=>blend(p,w));
    if(e!==null && e<error-1e-9) {weight=w;error=e;}
  }
  return weight;
}
const weights = new Map(), groups = new Map();
const weightRows=[];
for(const h of horizons) {
  const a=train.filter(p=>p.horizon===h);
  const w=a.length>=30?fit(a):0;
  weights.set(h,w);
  weightRows.push({horizon:h,lane:'ALL',training:a.length,historical_pct:w*100,fallback:a.length<30});
  for(const lane of ['general','ready','sentri','pedestrian']) {
    const b=a.filter(p=>p.l===lane);
    const v=b.length>=30?fit(b):w;
    groups.set(`${h}|${lane}`,v);
    weightRows.push({horizon:h,lane,training:b.length,historical_pct:v*100,fallback:b.length<30});
  }
}
const models={A:p=>p.baseline,B:p=>p.historical,C:p=>p.value,D:p=>blend(p,weights.get(p.horizon)),E:p=>blend(p,groups.get(`${p.horizon}|${p.l}`)??weights.get(p.horizon))};
const round=v=>v===null?null:+v.toFixed(3);
function scores(a) {
  return horizons.map(h=>{
    const b=a.filter(p=>p.horizon===h);
    const result={horizon:h,n:b.length};
    for(const [k,fn] of Object.entries(models)) result[k]=round(mae(b,fn));
    return result;
  });
}
console.log('=== TOURNAMENT SNAPSHOT ===');
console.log({snapshot,matched:rows.length,cutoff:new Date(cutoff).toISOString(),training:train.length,testing:test.length,purged:rows.length-train.length-test.length});
console.log('=== LEARNED WEIGHTS (TRAINING ONLY) ===');
console.table(weightRows);
console.log('=== HELD-OUT TEST MAE (MINUTES) ===');
console.table(scores(test));
console.log('=== WEEKDAY MORNING TEST MAE (4–8:59 AM TARGET, EL PASO) ===');
console.table(scores(test.filter(p=>{const q=M.parts(p.target);return !['Sat','Sun'].includes(q.weekday)&&+q.hour>=4&&+q.hour<=8;})));
console.log('=== TOURNAMENT COMPLETE ===');
