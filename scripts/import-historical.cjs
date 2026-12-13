const fs = require('node:fs');
const ports = { BOTA:'06240201', PDN:'06240202', YSLETA:'06240203' };
const fields = { general:'pv_time_avg', ready:'pv_ready_lanes_time_avg', sentri:'xpv_time_avg', pedestrian:'ped_time_avg' };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const base = 'https://bwt.cbp.gov/api/historicalwaittimes';
async function get(url) {
  for(let i=0;i<3;i++) {
    try {
      const r=await fetch(url,{signal:AbortSignal.timeout(20000),headers:{Accept:'application/json'}});
      if(r.status===404 || r.status===204) return [];
      if(!r.ok) throw Error(`HTTP ${r.status}`);
      const j=await r.json();
      if(!Array.isArray(j.wait_times)) throw Error('Unexpected response format');
      return j.wait_times;
    } catch(e) { if(i===2) throw e; await sleep(2000*(i+1)); }
  }
}
async function main(){
 const records=[], errors=[], coverage={}, raw=[];
 for(const [bridge,code] of Object.entries(ports)){
  coverage[bridge]={};
  for(const lane of Object.keys(fields)) coverage[bridge][lane]={positive:0,zeroUnverified:0,missing:0,expected:2016};
  for(let month=1;month<=12;month++) for(let day=0;day<7;day++){
   const url=`${base}/${code}/POV/GEN/${month}/${day}`;
   let rows=[];
   try {rows=await get(url); raw.push({bridge,month,day,url,rows});} catch(e){errors.push({bridge,month,day,url,error:e.message});}
   const byHour=new Map();
   for(const r of rows){const h=Number(r.time_slot); if(r.time_slot!=null && r.time_slot!=='' && Number.isInteger(h)&&h>=0&&h<24&&String(r.bwt_day)===String(day)) byHour.set(h,r);}
   for(let hour=0;hour<24;hour++) for(const [lane,field] of Object.entries(fields)){
    const v=byHour.get(hour)?.[field]; const n=Number(v); const c=coverage[bridge][lane];
    if(v==null||String(v).trim()===''||!Number.isFinite(n)||n<0){c.missing++;continue;}
    if(n===0){c.zeroUnverified++;continue;}
    c.positive++;records.push({bridge,lane,month,weekday:day,hour,minutes:n});
   }
   console.log(bridge,month,day,rows.length); await sleep(750);
  }
 }
 const meta={source:base,retrievedAt:new Date().toISOString(),weekdayConvention:'Monday=0, Sunday=6',historicalYears:null,timezone:'unverified',laneMapping:'provisional; fields returned by POV/GEN requests',zeroPolicy:'excluded pending verification',scope:'historical aggregates, not individual observations'};
 if(!records.length) throw Error('No positive averages retrieved; existing output files left unchanged');
 if(fs.existsSync('cbp-baselines.json')) {const old=JSON.parse(fs.readFileSync('cbp-baselines.json','utf8')); if(errors.length || records.length<(old.records?.length||0)) throw Error('Incomplete refresh; existing baselines preserved');}
 fs.writeFileSync('cbp-baselines.json',JSON.stringify({...meta,records},null,2)+'\n');
 fs.writeFileSync('cbp-coverage.json',JSON.stringify({...meta,coverage,errors,positiveRecords:records.length,requests:252,rawResponses:raw},null,2)+'\n');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
