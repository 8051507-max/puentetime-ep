'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');

const G=require('../scripts/shadow-generate.cjs');
const O=require('../scripts/shadow-match.cjs');
const S=require('../scripts/shadow-metrics.cjs');

const MIN=60000;
const NOW=Date.parse('2026-12-20T20:00:00Z');

function input(){
  return {
    now:NOW,
    productionCommit:'synthetic-production',
    engineCommit:'synthetic-engine',
    history:[],
    baselines:null,
    weights:null,
    feed:{
      retrieved_utc:new Date(NOW-5*MIN).toISOString(),
      pdn:{general:40},
      lane_status:{
        pdn:{general:'reported'}
      },
      reported_times:{
        pdn:{
          general:new Date(NOW-15*MIN).toISOString()
        }
      }
    }
  };
}

function prediction(){
  return {
    key:'synthetic-1',
    bridge:'pdn',
    lane:'general',
    issued:NOW,
    target:NOW+60*MIN,
    horizon:60,
    weekdayMorning:true,
    models:{
      A:{value:75},
      B:{value:36},
      C:{value:56},
      V5:{value:73}
    }
  };
}

function observation(offset,value,extra={}){
  const t=NOW+(60+offset)*MIN;

  return {
    bridge:'pdn',
    lane:'general',
    waitMinutes:value,
    timestamp:new Date(t).toISOString(),
    retrieved_utc:new Date(t+5*MIN).toISOString(),
    parser_version:3,
    timestamp_source:'cbp_reported',
    ...extra
  };
}

function evaluate(history,records=[prediction()],
  now=NOW+180*MIN){
  return O.match({records,history,now});
}

function scored(key,actual,values){
  return {
    ...prediction(),
    key,
    models:Object.fromEntries(
      ['A','B','C','V5'].map(
        (m,i)=>[m,{value:values[i]}]
      )
    ),
    outcome:{
      status:'matched',
      actual,
      absoluteOffsetMinutes:5
    }
  };
}

function sample(){
  return [
    scored('a',70,[75,36,56,73]),
    scored('b',40,[30,50,35,42]),
    scored('c',20,[25,null,18,21])
  ];
}

// PREDICTION GENERATOR

test('Shadow generator exports generate',()=>{
  assert.equal(typeof G.generate,'function');
});

test('One eligible lane generates four horizons',()=>{
  const r=G.generate(input());
  assert.equal(r.records.length,4);
  assert.deepEqual(
    r.records.map(p=>p.horizon),
    [30,60,120,1440]
  );
});

test('All models share identical target and issuance',()=>{
  for(const p of G.generate(input()).records){
    assert.equal(p.issued,NOW);
    assert.equal(p.target,NOW+p.horizon*MIN);
    assert.deepEqual(
      Object.keys(p.models),
      ['A','B','C','V5']
    );
  }
});

test('Generator preserves commit identifiers',()=>{
  const p=G.generate(input()).records[0];
  assert.equal(p.productionCommit,'synthetic-production');
  assert.equal(p.engineCommit,'synthetic-engine');
});

test('Generator rejects duplicate forecasts',()=>{
  const i=input();
  const first=G.generate(i);
  const second=G.generate({
    ...i,existing:first.records
  });
  assert.equal(second.records.length,0);
  assert.equal(second.skipped.duplicate,4);
});

test('Generator rejects stale feed',()=>{
  const i=input();
  i.feed.retrieved_utc=
    new Date(NOW-91*MIN).toISOString();
  assert.equal(G.generate(i).records.length,0);
});

test('Generator rejects future feed',()=>{
  const i=input();
  i.feed.retrieved_utc=
    new Date(NOW+MIN).toISOString();
  assert.equal(G.generate(i).records.length,0);
});

test('Generator rejects stale lane report',()=>{
  const i=input();
  i.feed.reported_times.pdn.general=
    new Date(NOW-91*MIN).toISOString();
  assert.equal(G.generate(i).records.length,0);
});

test('Generator rejects report newer than retrieval',()=>{
  const i=input();
  i.feed.reported_times.pdn.general=
    new Date(NOW-MIN).toISOString();
  assert.equal(G.generate(i).records.length,0);
});

test('Generator rejects closed lane',()=>{
  const i=input();
  i.feed.lane_status.pdn.general='closed';
  assert.equal(G.generate(i).records.length,0);
});

test('Generator accepts zero-minute wait',()=>{
  const i=input();
  i.feed.pdn.general=0;
  const r=G.generate(i);
  assert.equal(r.records.length,4);
  assert.equal(r.records[0].models.A.value,0);
});

test('Missing historical prediction remains null',()=>{
  const p=G.generate(input()).records[0];
  assert.equal(p.models.B.value,null);
});

test('Generator does not mutate inputs',()=>{
  const i=input();
  const before=structuredClone(i);
  G.generate(i);
  assert.deepEqual(i,before);
});

// OBSERVATION MATCHING

test('Matcher exports match',()=>{
  assert.equal(typeof O.match,'function');
});

test('Matcher selects closest observation',()=>{
  const r=evaluate([
    observation(-20,65),
    observation(5,70),
    observation(25,80)
  ]);
  assert.equal(r.records[0].outcome.actual,70);
  assert.equal(r.records[0].outcome.offsetMinutes,5);
});

test('Matcher favors earlier observation on tie',()=>{
  const r=evaluate([
    observation(10,80),
    observation(-10,60)
  ]);
  assert.equal(r.records[0].outcome.actual,60);
});

test('Matcher rejects observations outside tolerance',()=>{
  const r=evaluate([
    observation(31,70)
  ]);
  assert.equal(r.summary.unmatched,1);
});

test('Matcher accepts exact tolerance boundary',()=>{
  const r=evaluate([
    observation(30,70)
  ]);
  assert.equal(r.summary.newlyMatched,1);
});

test('Matcher prevents premature evaluation',()=>{
  const r=evaluate(
    [observation(0,70)],
    [prediction()],
    NOW+179*MIN
  );
  assert.equal(r.summary.pending,1);
});

test('Matcher rejects incorrect bridge',()=>{
  const r=evaluate([
    observation(0,70,{bridge:'bota'})
  ]);
  assert.equal(r.summary.unmatched,1);
});

test('Matcher rejects incorrect lane',()=>{
  const r=evaluate([
    observation(0,70,{lane:'ready'})
  ]);
  assert.equal(r.summary.unmatched,1);
});

test('Matcher rejects excluded observations',()=>{
  const r=evaluate([
    observation(0,70,{training_excluded:true})
  ]);
  assert.equal(r.summary.unmatched,1);
});

test('Matcher rejects future-retrieved observations',()=>{
  const r=evaluate([
    observation(0,70,{
      retrieved_utc:
        new Date(NOW+181*MIN).toISOString()
    })
  ]);
  assert.equal(r.summary.unmatched,1);
});

test('Matcher rejects observations at issuance',()=>{
  const p={
    ...prediction(),
    horizon:30,
    target:NOW+30*MIN
  };
  const r=evaluate(
    [observation(-60,70)],[p]
  );
  assert.equal(r.summary.unmatched,1);
});

test('Matcher preserves previously matched outcomes',()=>{
  const first=evaluate([observation(5,70)]);
  const second=evaluate(
    [observation(0,90)],first.records
  );
  assert.equal(second.summary.alreadyMatched,1);
  assert.equal(second.records[0].outcome.actual,70);
});

test('Matcher retries previously unmatched records',()=>{
  const first=evaluate([]);
  const second=evaluate(
    [observation(0,70)],first.records
  );
  assert.equal(second.summary.newlyMatched,1);
});

test('Matcher accepts zero-minute actual wait',()=>{
  const r=evaluate([observation(0,0)]);
  assert.equal(r.records[0].outcome.actual,0);
});

test('Matcher does not mutate original records',()=>{
  const records=[prediction()];
  const before=structuredClone(records);
  evaluate([observation(0,70)],records);
  assert.deepEqual(records,before);
});

// SCIENTIFIC METRICS

test('Metrics engine exports summarize',()=>{
  assert.equal(typeof S.summarize,'function');
});

test('Metrics calculates individual MAE',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.models.V5.individual.mae,2);
  assert.equal(r.models.C.individual.mae,7);
});

test('Metrics calculates fair paired MAE',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.paired,2);
  assert.equal(r.models.A.paired.mae,7.5);
  assert.equal(r.models.B.paired.mae,22);
  assert.equal(r.models.C.paired.mae,9.5);
  assert.equal(r.models.V5.paired.mae,2.5);
});

test('Metrics calculates RMSE correctly',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.models.V5.paired.rmse,2.5495);
});

test('Metrics calculates signed bias',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.models.C.paired.bias,-9.5);
  assert.equal(r.models.V5.paired.bias,2.5);
});

test('Metrics calculates underestimation rates',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.models.C.paired.underestimationRate,100);
  assert.equal(r.models.V5.paired.underestimationRate,0);
});

test('Metrics includes exact ten-minute severe error',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(
    r.models.A.paired.severeUnderestimationRate,50
  );
});

test('Metrics calculates relative improvement',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.improvements.V5_vs_C,73.6842);
});

test('Metrics excludes pending outcomes from coverage',()=>{
  const pending={...prediction(),key:'pending'};
  const unmatched={
    ...prediction(),
    key:'unmatched',
    outcome:{status:'unmatched'}
  };
  const r=S.summarize([
    ...sample(),pending,unmatched
  ]).overall;
  assert.equal(r.pending,1);
  assert.equal(r.unmatched,1);
  assert.equal(r.evaluationCoverage,75);
});

test('Metrics separates weekday morning records',()=>{
  const rows=sample();
  rows[0].weekdayMorning=false;
  const r=S.summarize(rows);
  assert.equal(r.horizons[60].weekdayMorning.total,2);
  assert.equal(r.horizons[60].weekdayMorning.paired,1);
});

test('Metrics separates prediction horizons',()=>{
  const r=S.summarize(sample());
  assert.equal(r.horizons[60].overall.total,3);
  assert.equal(r.horizons[30].overall.total,0);
});

test('Metrics handles empty datasets',()=>{
  const r=S.summarize([]).overall;
  assert.equal(r.models.V5.paired.mae,null);
  assert.equal(r.evaluationCoverage,null);
});

test('Metrics rejects duplicate research records',()=>{
  const p=sample()[0];
  assert.throws(
    ()=>S.summarize([p,p]),
    /Duplicate research record/
  );
});

test('Metrics preserves missing prediction availability',()=>{
  const r=S.summarize(sample()).overall;
  assert.equal(r.models.B.available,2);
  assert.equal(r.models.B.availabilityRate,66.6667);
});

test('Metrics does not mutate research records',()=>{
  const rows=sample();
  const before=structuredClone(rows);
  S.summarize(rows);
  assert.deepEqual(rows,before);
});
