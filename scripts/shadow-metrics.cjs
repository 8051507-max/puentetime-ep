'use strict';

const M=require('../model.js');

const MODELS=['A','B','C','V5'];
const HORIZONS=[30,60,120,1440];
const BRIDGES=['bota','pdn','ysz'];
const LANES=[
  'general','ready','sentri','pedestrian'
];

const round=v=>Number(v.toFixed(4));

function mean(values){
  return values.length
    ? round(values.reduce((a,b)=>a+b,0)
      /values.length)
    : null;
}

function rate(n,total){
  return total
    ? round(100*n/total)
    : null;
}

function matched(p){
  return p.outcome?.status==='matched' &&
    M.valid(p.outcome.actual);
}

function available(p,model){
  return M.valid(p.models?.[model]?.value);
}

function score(records,model){
  const rows=records.filter(
    p=>matched(p)&&available(p,model)
  );

  const errors=rows.map(
    p=>p.models[model].value-p.outcome.actual
  );

  const n=errors.length;

  return {
    n,
    mae:mean(errors.map(Math.abs)),
    rmse:n?round(Math.sqrt(
      errors.reduce((s,e)=>s+e*e,0)/n
    )):null,
    bias:mean(errors),
    underestimationRate:rate(
      errors.filter(e=>e<0).length,n
    ),
    severeUnderestimationRate:rate(
      errors.filter(e=>e<=-10).length,n
    ),
    overestimationRate:rate(
      errors.filter(e=>e>0).length,n
    ),
    meanMatchingOffset:mean(
      rows.map(p=>p.outcome.absoluteOffsetMinutes)
        .filter(Number.isFinite)
    )
  };
}

function compare(records){

  const evaluated=records.filter(matched);

  const paired=evaluated.filter(
    p=>MODELS.every(m=>available(p,m))
  );

  const pending=records.filter(
    p=>!p.outcome
  ).length;

  const unmatched=records.filter(
    p=>p.outcome?.status==='unmatched'
  ).length;

  const models={};

  for(const model of MODELS){

    const usable=records.filter(
      p=>available(p,model)
    ).length;

    models[model]={
      available:usable,
      availabilityRate:rate(
        usable,records.length
      ),
      individual:score(records,model),
      paired:score(paired,model)
    };
  }

  const improvements={};

  for(const model of ['A','B','C']){

    const baseline=models[model].paired.mae;
    const adaptive=models.V5.paired.mae;

    improvements[`V5_vs_${model}`]=
      baseline!==null &&
      adaptive!==null &&
      baseline>0
      ? round(
          100*(baseline-adaptive)/baseline
        )
      : null;
  }

  return {
    total:records.length,
    matched:evaluated.length,
    pending,
    unmatched,
    paired:paired.length,
    evaluationCoverage:rate(
      evaluated.length,
      evaluated.length+unmatched
    ),
    models,
    improvements
  };
}

function summarize(records){

  if(!Array.isArray(records))
    throw Error('Invalid shadow records');

  const keys=new Set();

  for(const p of records){

    if(!p||!p.key||!p.models)
      throw Error('Invalid research record');

    if(keys.has(p.key))
      throw Error('Duplicate research record');

    keys.add(p.key);
  }

  const groups={};

  for(const horizon of HORIZONS){

    const rows=records.filter(
      p=>p.horizon===horizon
    );

    const byBridge={};
    const byLane={};

    for(const bridge of BRIDGES){
      byBridge[bridge]=compare(
        rows.filter(p=>p.bridge===bridge)
      );
    }

    for(const lane of LANES){
      byLane[lane]=compare(
        rows.filter(p=>p.lane===lane)
      );
    }

    groups[horizon]={
      overall:compare(rows),
      weekdayMorning:compare(
        rows.filter(p=>p.weekdayMorning===true)
      ),
      byBridge,
      byLane
    };
  }

  return {
    version:'shadow-metrics-0.1',
    generatedAt:new Date().toISOString(),
    overall:compare(records),
    horizons:groups
  };
}

module.exports={
  MODELS,
  score,
  compare,
  summarize
};
