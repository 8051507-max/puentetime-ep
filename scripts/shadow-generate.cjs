'use strict';

const M=require('../model.js');
const V5=require('../model-v5.js');

const VERSION='shadow-0.1';
const BRIDGES=['bota','pdn','ysz'];
const LANES=[
  'general','ready','sentri','pedestrian'
];
const HORIZONS=[30,60,120,1440];
const MAX_AGE=90*60000;

function generate({
  feed,
  history,
  baselines,
  weights,
  existing=[],
  productionCommit,
  engineCommit,
  now=Date.now()
}){
  if(!Number.isFinite(now))
    throw Error('Invalid issuance time');

  if(!Array.isArray(history))
    throw Error('Invalid observation history');

  if(!Array.isArray(existing))
    throw Error('Invalid shadow records');

  if(!productionCommit || !engineCommit)
    throw Error('Missing commit identifiers');

  const retrieved=Date.parse(feed?.retrieved_utc);

  const records=[];
  const skipped={
    invalidFeed:0,
    unavailableLane:0,
    invalidReport:0,
    duplicate:0
  };

  if(
    !Number.isFinite(retrieved) ||
    retrieved>now ||
    now-retrieved>MAX_AGE
  ){
    skipped.invalidFeed++;
    return {records,skipped};
  }

  const cleanHistory=history.filter(
    r=>r && M.eligible(r,now)
  );

  const index=M.indexBaselines(baselines);

  const keys=new Set(
    existing.map(p=>p.key)
  );

  for(const b of BRIDGES){
    for(const l of LANES){

      const live=feed[b]?.[l];

      if(
        feed.lane_status?.[b]?.[l]!=='reported' ||
        !M.valid(live)
      ){
        skipped.unavailableLane++;
        continue;
      }

      const report=Date.parse(
        feed.reported_times?.[b]?.[l]
      );

      if(
        !Number.isFinite(report) ||
        report>retrieved ||
        now-report>MAX_AGE
      ){
        skipped.invalidReport++;
        continue;
      }

      for(const horizon of HORIZONS){

        const key=[
          VERSION,b,l,report,horizon
        ].join('|');

        if(keys.has(key)){
          skipped.duplicate++;
          continue;
        }

        const target=now+horizon*60000;

        const historical=M.historical(
          index,b,l,target,now
        );

        const original=M.forecast(
          cleanHistory,b,l,target,
          now,live,index
        );

        const adaptive=V5.forecast(
          cleanHistory,b,l,target,
          now,live,index,weights
        );

        const normalize=v=>M.valid(v)?v:null;

        const local=M.parts(target);

        const weekdayMorning=
          ['Mon','Tue','Wed','Thu','Fri']
            .includes(local.weekday) &&
          +local.hour>=4 &&
          +local.hour<9;

        records.push({
          key,
          version:VERSION,
          productionCommit,
          engineCommit,
          bridge:b,
          lane:l,
          issued:now,
          target,
          horizon,
          report,
          retrieved,
          reportAgeMinutes:(now-report)/60000,
          live,
          weekdayMorning,
          models:{
            A:{
              value:live,
              strategy:'persistence'
            },
            B:{
              value:normalize(historical),
              strategy:'official-historical'
            },
            C:{
              value:normalize(original.value),
              strategy:original.source,
              version:M.VERSION
            },
            V5:{
              value:normalize(adaptive.value),
              strategy:adaptive.strategy,
              version:V5.VERSION,
              weight:adaptive.weight??null
            }
          }
        });

        keys.add(key);
      }
    }
  }

  return {records,skipped};
}

module.exports={
  VERSION,
  BRIDGES,
  LANES,
  HORIZONS,
  generate
};
