(function(root){
'use strict';
const VERSION='4.0', formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/Denver',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const parts=t=>Object.fromEntries(formatter.formatToParts(new Date(t)).map(x=>[x.type,x.value]));
const valid=v=>Number.isFinite(v)&&v>=0&&v<=1440;
const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const bridges={BOTA:'bota',PDN:'pdn',YSLETA:'ysz'};
function indexBaselines(data){
 const map=new Map(); const retrieved=Date.parse(data?.retrievedAt);
 if(data?.weekdayConvention!=='Monday=0, Sunday=6'||!Number.isFinite(retrieved)||!Array.isArray(data.records))return {map,retrieved:Infinity};
 for(const r of data.records){const b=bridges[r.bridge];if(!b||!['general','ready','sentri','pedestrian'].includes(r.lane)||!Number.isInteger(r.month)||r.month<1||r.month>12||!Number.isInteger(r.weekday)||r.weekday<0||r.weekday>6||!Number.isInteger(r.hour)||r.hour<0||r.hour>23||!valid(r.minutes)||r.minutes===0)continue;const k=[b,r.lane,r.month,r.weekday,r.hour].join('|');if(map.has(k)&&map.get(k)!==r.minutes)throw Error('Conflicting historical averages');map.set(k,r.minutes);}
 return {map,retrieved};
}
function historical(index,b,l,target,now){if(!index||index.retrieved>now)return null;const p=parts(target);return index.map.get([b,l,+p.month,weekdays.indexOf(p.weekday),+p.hour].join('|'))??null;}
function eligible(r,now){const t=Date.parse(r.timestamp),s=Date.parse(r.retrieved_utc);return !r.training_excluded&&r.parser_version===3&&r.timestamp_source==='cbp_reported'&&valid(r.waitMinutes)&&Number.isFinite(t)&&Number.isFinite(s)&&t<=s&&s<=now&&s-t<=5400000;}
function forecast(history,b,l,target,now,live,index){
 const horizon=(target-now)/60000;if(!Number.isFinite(horizon)||horizon<0)return {value:null,source:'none',n:0};
 const h=historical(index,b,l,target,now), usable=valid(live)&&horizon<=120;
 // Fixed, predeclared blend: no fitted weights or claims of learned improvement.
 if(usable&&h!==null){const w=horizon/120;return {value:Math.round(live*(1-w)+h*w),source:w===0?'live':'hybrid',n:0,historical:h};}
 if(usable)return {value:live,source:'live',n:0,historical:h};
 if(h!==null)return {value:h,source:'official',n:0,historical:h};
 // Preserve the original comparable-day fallback when official data is missing.
 const p=parts(target),minute=+p.hour*60+ +p.minute,days=new Map();
 for(const r of history){if(r.bridge!==b||r.lane!==l||!eligible(r,now))continue;const q=parts(Date.parse(r.timestamp)),dist=Math.abs(+q.hour*60+ +q.minute-minute);if(q.weekday!==p.weekday||dist>60)continue;const k=q.year+q.month+q.day,old=days.get(k);if(!old||dist<old.dist)days.set(k,{v:r.waitMinutes,dist});}
 const a=[...days.values()].map(x=>x.v).sort((x,y)=>x-y),n=a.length;
 return {value:n>=3?Math.round((a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2):null,source:n>=3?'history':'none',n,historical:null};
}
root.PuenteModel={VERSION,parts,valid,eligible,indexBaselines,historical,forecast};if(typeof module!=='undefined')module.exports=root.PuenteModel;
})(typeof window==='undefined'?globalThis:window);
