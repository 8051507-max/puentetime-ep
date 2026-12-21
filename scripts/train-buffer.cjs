'use strict';

const fs = require('node:fs');
const {execFileSync} = require('node:child_process');

const SNAPSHOT = '93d92c0';
const MIN_CALIBRATION = 60;
const MIN_VALIDATION = 30;

const HORIZONS = [30,60,120,1440];
const LANES = ['general','ready','sentri','pedestrian'];

const MODES = {
  sleep: 0.70,
  balanced: 0.85,
  punctuality: 0.95
};

const readSnapshot = path => JSON.parse(
  execFileSync('git',['show',`${SNAPSHOT}:${path}`],{
    encoding:'utf8',
    maxBuffer:50*1024*1024
  })
);

const rows = readSnapshot('predictions.json');
const history = readSnapshot('cbp-history.json');
const M = require('../model.js');

const valid = v =>
  Number.isFinite(v) && v>=0 && v<=1440;

// Verify when matching observations became available.
const observations = new Map();

for(const r of history){
  const retrieved = Date.parse(r.retrieved_utc);

  if(!M.eligible(r,retrieved)) continue;

  const key = [
    r.bridge,r.lane,
    Date.parse(r.timestamp),r.waitMinutes
  ].join('|');

  const previous = observations.get(key);

  if(previous===undefined || retrieved<previous){
    observations.set(key,retrieved);
  }
}

const seen = new Set();
const usable = [];

for(const p of rows){
  const actualTime = Date.parse(p.actual_timestamp);

  if(
    p.version!=='4.0' ||
    !HORIZONS.includes(p.horizon) ||
    !LANES.includes(p.l) ||
    !valid(p.value) ||
    !valid(p.actual) ||
    !Number.isFinite(p.issued) ||
    !Number.isFinite(p.target) ||
    p.target<=p.issued ||
    !Number.isFinite(actualTime) ||
    actualTime<=p.issued ||
    Math.abs(actualTime-p.target)>1800000
  ) continue;

  const key = [
    p.b,p.l,actualTime,p.actual
  ].join('|');

  const retrieved = observations.get(key);

  if(!Number.isFinite(retrieved)) continue;

  const id = p.key ||
    [p.b,p.l,p.issued,p.horizon].join('|');

  if(seen.has(id)) continue;
  seen.add(id);

  usable.push({
    ...p,
    availableAt:Math.max(
      retrieved,p.target+7200000
    )
  });
}

usable.sort((a,b)=>a.issued-b.issued);

if(!usable.length)
  throw Error('No verified calibration records');

const cutoff =
  usable[Math.floor(usable.length*.7)].issued;

const calibration = usable.filter(p=>
  p.issued<cutoff &&
  p.availableAt<=cutoff
);

const validation = usable.filter(p=>
  p.issued>=cutoff
);

const purged =
  usable.length-calibration.length-validation.length;

function learnBuffer(rows,q){
  const errors = rows.map(p=>
    Math.max(0,p.actual-p.value)
  ).sort((a,b)=>a-b);

  if(!errors.length) return null;

  const rank = Math.ceil((errors.length+1)*q);

  if(rank>errors.length) return null;

  return Math.ceil(errors[rank-1]);
}

function evaluate(rows,buffer){
  if(!rows.length || buffer===null) return null;

  let covered=0;
  let excess=0;
  let shortfall=0;

  for(const p of rows){
    const remaining = p.value+buffer-p.actual;

    if(remaining>=0) covered++;

    excess += Math.max(0,remaining);
    shortfall += Math.max(0,-remaining);
  }

  return {
    n:rows.length,
    coverage:covered/rows.length,
    meanExcess:excess/rows.length,
    meanShortfall:shortfall/rows.length
  };
}

const output = {
  version:'smart-buffer-0.1-experimental',
  predictionVersion:'4.0',
  snapshot:SNAPSHOT,
  calibrationCutoff:new Date(cutoff).toISOString(),
  minimumCalibration:MIN_CALIBRATION,
  minimumValidation:MIN_VALIDATION,
  calibrationRows:calibration.length,
  validationRows:validation.length,
  purgedRows:purged,
  modes:MODES,
  groups:{}
};

const report=[];

for(const horizon of HORIZONS){
  output.groups[horizon]={};

  for(const lane of LANES){
    const a=calibration.filter(p=>
      p.horizon===horizon && p.l===lane
    );

    const b=validation.filter(p=>
      p.horizon===horizon && p.l===lane
    );

    const sufficient =
      horizon!==1440 &&
      a.length>=MIN_CALIBRATION &&
      b.length>=MIN_VALIDATION;

    const group={
      calibrationN:a.length,
      validationN:b.length,
      status:sufficient?'experimental':'insufficient',
      buffers:{},
      validation:{}
    };

    for(const [mode,q] of Object.entries(MODES)){
      const buffer=sufficient
        ? learnBuffer(a,q)
        : null;

      group.buffers[mode]=buffer;

      const result=evaluate(b,buffer);

      group.validation[mode]=result;

      report.push({
        horizon,
        lane,
        mode,
        calibration:a.length,
        validation:b.length,
        buffer,
        targetPct:q*100,
        coveragePct:result
          ? +(result.coverage*100).toFixed(1)
          : null,
        excess:result
          ? +result.meanExcess.toFixed(2)
          : null,
        shortfall:result
          ? +result.meanShortfall.toFixed(2)
          : null
      });
    }

    group.fixed15=evaluate(b,15);
    group.fixed30=evaluate(b,30);

    output.groups[horizon][lane]=group;
  }
}

fs.writeFileSync(
  'buffer-weights.json.tmp',
  JSON.stringify(output,null,2)+'\n'
);

fs.renameSync(
  'buffer-weights.json.tmp',
  'buffer-weights.json'
);

console.log('Verified predictions:',usable.length);
console.log('Cutoff:',output.calibrationCutoff);
console.log('Calibration:',calibration.length);
console.log('Validation:',validation.length);
console.log('Purged:',purged);

console.table(report);

console.log(
  'Saved buffer-weights.json (experimental; not deployed)'
);
