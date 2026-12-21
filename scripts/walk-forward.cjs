'use strict';
const {execFileSync}=require('node:child_process');
const M=require('../model.js');
const snapshot=process.argv[2]||'93d92c0';
const read=f=>JSON.parse(execFileSync('git',['show',`${snapshot}:${f}`],{encoding:'utf8',maxBuffer:30000000}));
const history=read('cbp-history.json'), predictions=read('predictions.json');
const horizons=[30,60,120,1440], lanes=['general','ready','sentri','pedestrian'];
const observed=new Map();
for(const r of history){if(!M.eligible(r,Infinity))continue;const k=[r.bridge,r.lane,Date.parse(r.timestamp),r.waitMinutes].join('|');observed.set(k,Math.min(observed.get(k)??Infinity,Date.parse(r.retrieved_utc)));}
const rows=predictions.filter(p=>p.version==='4.0'&&horizons.includes(p.horizon)&&lanes.includes(p.l)&&[p.value,p.baseline,p.historical,p.actual].every(M.valid)&&Number.isFinite(p.issued)&&Number.isFinite(p.target)).map(p=>({...p,available:Math.max(observed.get([p.b,p.l,Date.parse(p.actual_timestamp),p.actual].join('|'))??Infinity,p.target+7200000)})).filter(p=>Number.isFinite(p.available));
const day=t=>{const q=M.parts(t);return `${q.year}-${q.month}-${q.day}`;};
const blend=(p,w)=>Math.round(p.baseline*(1-w)+p.historical*w);
function fit(a){let best=0,loss=Infinity;for(let i=0;i<=20;i++){const w=i/20,e=a.reduce((s,p)=>s+Math.abs(blend(p,w)-p.actual),0);if(e<loss-1e-9){best=w;loss=e;}}return best;}
const results=[], folds=[], weights=[];
for(const date of [...new Set(rows.map(p=>day(p.issued)))].sort()){
 // Find local midnight without assuming a fixed UTC offset.
 const utc=Date.parse(date+'T00:00:00Z');let cutoff=utc-12*3600000;
 while(day(cutoff)<date)cutoff+=60000;
 const train=rows.filter(p=>p.issued<cutoff&&p.available<cutoff);
 const test=rows.filter(p=>day(p.issued)===date);
 for(const h of horizons){const a=train.filter(p=>p.horizon===h), b=test.filter(p=>p.horizon===h);
 folds.push({date,horizon:h,train:a.length,test:b.length,used:a.length>=30&&b.length>0});
 if(a.length<30||!b.length)continue;
 const w=fit(a), groups=new Map();
 weights.push({date,horizon:h,lane:'ALL',n:a.length,historical_pct:Math.round(w*100),fallback:false});
 for(const l of lanes){const g=a.filter(p=>p.l===l),v=g.length>=30?fit(g):w;groups.set(l,v);weights.push({date,horizon:h,lane:l,n:g.length,historical_pct:Math.round(v*100),fallback:g.length<30});}
 for(const p of b)results.push({...p,date,A:p.baseline,B:p.historical,C:p.value,D:blend(p,w),E:blend(p,groups.get(p.l))});
 }
}
const round=x=>+x.toFixed(3), models=['A','B','C','D','E'];
function score(a,labels){const out={...labels,n:a.length};for(const m of models)out[m]=a.length?round(a.reduce((s,p)=>s+Math.abs(p[m]-p.actual),0)/a.length):null;return out;}
console.log('=== WALK-FORWARD SNAPSHOT ===');console.log({snapshot,paired:rows.length,evaluated:results.length,skipped:rows.length-results.length});
console.log('=== DAILY FOLD COVERAGE ===');console.table(folds);
console.log('=== LEARNED WEIGHTS ===');console.table(weights);
console.log('=== DAILY TEST MAE ===');console.table(folds.filter(f=>f.used).map(f=>score(results.filter(p=>p.date===f.date&&p.horizon===f.horizon),{date:f.date,horizon:f.horizon})));
console.log('=== POOLED TEST MAE ===');console.table(horizons.map(h=>score(results.filter(p=>p.horizon===h),{horizon:h})));
console.log('=== LANE TEST MAE ===');console.table(horizons.flatMap(h=>lanes.map(l=>score(results.filter(p=>p.horizon===h&&p.l===l),{horizon:h,lane:l}))));
const morning=results.filter(p=>{const q=M.parts(p.target);return !['Sat','Sun'].includes(q.weekday)&&+q.hour>=4&&+q.hour<=8;});
console.log('=== WEEKDAY MORNING TEST MAE ===');console.table(horizons.map(h=>score(morning.filter(p=>p.horizon===h),{horizon:h})));
console.log('=== BIAS AND UNDERESTIMATION ===');console.table(horizons.flatMap(h=>models.map(m=>{const a=results.filter(p=>p.horizon===h);return {horizon:h,model:m,n:a.length,bias:a.length?round(a.reduce((s,p)=>s+p[m]-p.actual,0)/a.length):null,under_pct:a.length?round(100*a.filter(p=>p[m]<p.actual).length/a.length):null,under_10_pct:a.length?round(100*a.filter(p=>p.actual-p[m]>=10).length/a.length):null};})));
console.log('=== WALK-FORWARD COMPLETE ===');
