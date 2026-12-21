'use strict';
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const M = require('../model.js');
const snapshot = process.argv[2] || '93d92c0';
const read = name => JSON.parse(execFileSync('git',['show',`${snapshot}:${name}`],{encoding:'utf8',maxBuffer:20000000}));
const cutoff = Date.parse(read('accuracy.json').updated);
if (!Number.isFinite(cutoff)) throw Error('Invalid cutoff');
const history = read('cbp-history.json');
const outcomes = new Map();
for (const r of history) {
 if (!M.eligible(r,cutoff)) continue;
 const k = [r.bridge,r.lane,Date.parse(r.timestamp)].join('|');
 const t = Date.parse(r.retrieved_utc);
 outcomes.set(k,Math.min(t,outcomes.get(k) ?? Infinity));
}
const horizons = [30,60,120];
const lanes = ['general','ready','sentri','pedestrian'];
const rows = read('predictions.json').filter(p => {
 const t = Date.parse(p.actual_timestamp);
 const available = outcomes.get([p.b,p.l,t].join('|'));
 return p.version==='4.0' && horizons.includes(p.horizon) && lanes.includes(p.l) &&
 [p.baseline,p.historical,p.actual].every(M.valid) && Number.isFinite(p.issued) && Number.isFinite(p.target) &&
 p.target>p.issued && t>p.issued && Math.abs(t-p.target)<=1800000 &&
 Number.isFinite(available) && Math.max(available,p.target+7200000)<=cutoff;
});
function fit(a) {
 if(a.length<30) return null;
 let best=null;
 for(let i=0;i<=20;i++) {
  const w=i/20;
  const mae=a.reduce((s,p)=>s+Math.abs(Math.round(p.baseline*(1-w)+p.historical*w)-p.actual),0)/a.length;
  if(!best || mae<best.mae) best={weight:w,n:a.length,mae};
 }
 return best;
}
const groups={};
for(const h of horizons){
 const a=rows.filter(p=>p.horizon===h);
 const global=fit(a);
 groups[h]={global,lanes:{}};
 for(const l of lanes){const subset=a.filter(p=>p.l===l);const fitted=fit(subset);groups[h].lanes[l]=fitted?{...fitted,fallback:false}:global?{...global,n:subset.length,fallback:true}:null;}
}
const result={version:'5.0-experimental',snapshot,trainedThrough:new Date(cutoff).toISOString(),minimumSamples:30,trainingRows:rows.length,groups};
fs.writeFileSync('model-weights.json.tmp',JSON.stringify(result,null,2)+'\n');
fs.renameSync('model-weights.json.tmp','model-weights.json');
console.log('Training snapshot:',snapshot,'Eligible paired rows:',rows.length);
console.table(horizons.flatMap(h=>lanes.map(l=>({horizon:h,lane:l,...groups[h].lanes[l]}))));
console.log('Saved model-weights.json (experimental; not deployed)');
