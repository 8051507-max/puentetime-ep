(function(root){
'use strict';
const M=typeof module!=='undefined'&&module.exports?require('./model.js'):root.PuenteModel;
const VERSION='5.0-experimental';
const lanes=['general','ready','sentri','pedestrian'];
function forecast(history,b,l,target,now,live,index,weights){
 const original=()=>({...M.forecast(history,b,l,target,now,live,index),strategy:'original',version:VERSION});
 const horizon=(target-now)/60000;
 if(!Number.isFinite(horizon)||horizon<=0||horizon>120||!lanes.includes(l)||!M.valid(live))return original();
 const p=M.parts(target);
 if(['Mon','Tue','Wed','Thu','Fri'].includes(p.weekday)&&+p.hour>=4&&+p.hour<9)return original();
 if(horizon<=30)return {value:live,source:'live',strategy:'persistence',version:VERSION,n:0};
 const trained=Date.parse(weights?.trainedThrough);
 if(weights?.version!==VERSION||!Number.isFinite(trained)||trained>now||!Number.isInteger(weights.minimumSamples)||weights.minimumSamples<30)return original();
 const group=weights.groups?.[horizon<=60?'60':'120'];
 const valid=g=>g&&Number.isFinite(g.weight)&&g.weight>=0&&g.weight<=1&&Number.isInteger(g.n)&&g.n>=weights.minimumSamples;
 const g=valid(group?.lanes?.[l])?group.lanes[l]:group?.global;
 const h=M.historical(index,b,l,target,now);
 if(!valid(g)||!M.valid(h))return original();
 return {value:Math.round(live*(1-g.weight)+h*g.weight),source:'adaptive',strategy:'adaptive',version:VERSION,n:g.n,historical:h,weight:g.weight};
}
const api={VERSION,forecast};
root.PuenteModelV5=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
