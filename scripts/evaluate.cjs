'use strict';
const fs=require('fs'),M=require('../model.js');
const read=(p,d)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):d;
const now=Date.now(),history=read('cbp-history.json',[]).filter(r=>M.eligible(r,now)),feed=read('cbp-waits.json',{}),index=M.indexBaselines(read('cbp-baselines.json',null)),pred=read('predictions.json',[]);
const keys=new Set(pred.map(p=>p.key));
const retrieved=Date.parse(feed.retrieved_utc);
if(Number.isFinite(retrieved)&&retrieved<=now&&now-retrieved<=5400000){
 for(const b of ['bota','pdn','ysz'])for(const l of ['general','ready','sentri','pedestrian']){
 const v=feed[b]?.[l],r=Date.parse(feed.reported_times?.[b]?.[l]);
 if(feed.lane_status?.[b]?.[l]!=='reported'||!M.valid(v)||!Number.isFinite(r)||r>retrieved||now-r>5400000)continue;
 for(const horizon of [30,60,120,1440]){const key=[M.VERSION,b,l,r,horizon].join('|');if(keys.has(key))continue;const target=now+horizon*60000,p=M.forecast(history,b,l,target,now,v,index);if(p.value===null)continue;pred.push({key,version:M.VERSION,b,l,issued:now,target,horizon,value:p.value,source:p.source,baseline:v,historical:p.historical??null});keys.add(key);}
 }
}
for(const p of pred){if(p.actual!==undefined||now<p.target+120*60000)continue;
 const matches=history.filter(r=>r.bridge===p.b&&r.lane===p.l&&Date.parse(r.timestamp)>p.issued&&Math.abs(Date.parse(r.timestamp)-p.target)<=1800000).sort((a,b)=>Math.abs(Date.parse(a.timestamp)-p.target)-Math.abs(Date.parse(b.timestamp)-p.target)||Date.parse(a.timestamp)-Date.parse(b.timestamp));
 if(matches.length){p.actual=matches[0].waitMinutes;p.actual_timestamp=matches[0].timestamp;}
}
const metrics=[],mean=(a,k)=>+(a.reduce((s,p)=>s+Math.abs(p[k]-p.actual),0)/a.length).toFixed(2);
for(const version of [...new Set(pred.map(p=>p.version||'3.x'))])for(const horizon of [30,60,120,1440]){
 const a=pred.filter(p=>(p.version||'3.x')===version&&p.horizon===horizon&&M.valid(p.actual)&&M.valid(p.value)&&M.valid(p.baseline));if(!a.length)continue;
 const paired=a.filter(p=>M.valid(p.historical));metrics.push({version,horizon,n:a.length,mae:mean(a,'value'),baseline_mae:mean(a,'baseline'),paired_n:paired.length,historical_mae:paired.length?mean(paired,'historical'):null,paired_mae:paired.length?mean(paired,'value'):null,paired_baseline_mae:paired.length?mean(paired,'baseline'):null});
}
for(const [path,data] of [['predictions.json',pred],['accuracy.json',{updated:new Date(now).toISOString(),metrics}]]){fs.writeFileSync(path+'.tmp',JSON.stringify(data,null,path==='accuracy.json'?2:0));fs.renameSync(path+'.tmp',path);}
console.log('Forecast records:',pred.length,'Versioned metric groups:',metrics.length);
