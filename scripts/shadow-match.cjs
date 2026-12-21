'use strict';

const M=require('../model.js');

const MINUTE=60000;
const TOLERANCE=30*MINUTE;
const DELAY=120*MINUTE;

function match({
  records,
  history,
  now=Date.now()
}){
  if(!Array.isArray(records))
    throw Error('Invalid shadow records');

  if(!Array.isArray(history))
    throw Error('Invalid observation history');

  if(!Number.isFinite(now))
    throw Error('Invalid evaluation time');

  const clean=history.filter(
    r=>r && M.eligible(r,now)
  );

  const index=new Map();

  for(const r of clean){
    const key=[r.bridge,r.lane].join('|');

    if(!index.has(key))
      index.set(key,[]);

    index.get(key).push({
      value:r.waitMinutes,
      timestamp:Date.parse(r.timestamp),
      retrieved:Date.parse(r.retrieved_utc)
    });
  }

  const summary={
    total:records.length,
    alreadyMatched:0,
    newlyMatched:0,
    pending:0,
    unmatched:0,
    invalid:0
  };

  const updated=records.map(p=>{

    if(
      !p ||
      !Number.isFinite(p.issued) ||
      !Number.isFinite(p.target) ||
      p.target<=p.issued ||
      p.issued>now
    ){
      summary.invalid++;
      return p;
    }

    if(p.outcome?.status==='matched'){
      summary.alreadyMatched++;
      return p;
    }

    if(now<p.target+DELAY){
      summary.pending++;
      return p;
    }

    const key=[
      p.bridge,p.lane
    ].join('|');

    const candidates=(
      index.get(key)||[]
    ).filter(r=>
      r.timestamp>p.issued &&
      r.retrieved>p.issued &&
      Math.abs(r.timestamp-p.target)
        <=TOLERANCE
    );

    candidates.sort((a,b)=>
      Math.abs(a.timestamp-p.target)-
      Math.abs(b.timestamp-p.target) ||
      a.timestamp-b.timestamp ||
      a.retrieved-b.retrieved
    );

    if(!candidates.length){
      summary.unmatched++;

      return {
        ...p,
        outcome:{
          status:'unmatched',
          checkedAt:now
        }
      };
    }

    const actual=candidates[0];

    summary.newlyMatched++;

    return {
      ...p,
      outcome:{
        status:'matched',
        actual:actual.value,
        timestamp:actual.timestamp,
        retrieved:actual.retrieved,
        evaluatedAt:now,
        offsetMinutes:
          (actual.timestamp-p.target)/MINUTE,
        absoluteOffsetMinutes:
          Math.abs(actual.timestamp-p.target)
            /MINUTE
      }
    };
  });

  return {
    records:updated,
    summary
  };
}

module.exports={
  TOLERANCE,
  DELAY,
  match
};
