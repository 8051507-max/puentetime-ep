(function(root){
'use strict';

const VERSION = 'smart-buffer-0.1-experimental';

const TARGETS = {
  sleep:0.70,
  balanced:0.85,
  punctuality:0.95
};

const LANES = [
  'general','ready','sentri','pedestrian'
];

function unavailable(reason){
  return {
    available:false,
    buffer:null,
    reason,
    version:VERSION,
    experimental:true
  };
}

function recommend(
  parameters,
  predictionVersion,
  lane,
  horizon,
  mode,
  now=Date.now()
){
  if(!parameters || parameters.version!==VERSION)
    return unavailable('invalid-parameters');

  if(
    predictionVersion!=='4.0' ||
    parameters.predictionVersion!==predictionVersion
  )
    return unavailable('incompatible-prediction-version');

  if(!Number.isFinite(now))
    return unavailable('invalid-time');

  const cutoff=Date.parse(parameters.calibrationCutoff);

  if(!Number.isFinite(cutoff) || cutoff>now)
    return unavailable('invalid-calibration-time');

  if(!LANES.includes(lane))
    return unavailable('invalid-lane');

  if(!Object.hasOwn(TARGETS,mode))
    return unavailable('invalid-mode');

  if(![30,60,120].includes(horizon))
    return unavailable('unsupported-horizon');

  const group=parameters.groups?.[horizon]?.[lane];

  if(!group || group.status!=='experimental')
    return unavailable('insufficient-data');

  if(
    !Number.isInteger(group.calibrationN) ||
    group.calibrationN<60 ||
    !Number.isInteger(group.validationN) ||
    group.validationN<30
  )
    return unavailable('insufficient-samples');

  const buffer=group.buffers?.[mode];

  if(
    !Number.isInteger(buffer) ||
    buffer<0 ||
    buffer>1440
  )
    return unavailable('invalid-buffer');

  const metrics=group.validation?.[mode];

  if(
    !metrics ||
    metrics.n!==group.validationN ||
    !Number.isFinite(metrics.coverage) ||
    metrics.coverage<0 ||
    metrics.coverage>1 ||
    !Number.isFinite(metrics.meanExcess) ||
    metrics.meanExcess<0 ||
    !Number.isFinite(metrics.meanShortfall) ||
    metrics.meanShortfall<0
  )
    return unavailable('invalid-validation-metrics');

  const target=TARGETS[mode];

  return {
    available:true,
    buffer,
    lane,
    horizon,
    mode,
    targetCoverage:target,
    observedCoverage:metrics.coverage,
    targetMet:metrics.coverage>=target,
    calibrationN:group.calibrationN,
    validationN:group.validationN,
    meanExcess:metrics.meanExcess,
    meanShortfall:metrics.meanShortfall,
    predictionVersion,
    version:VERSION,
    experimental:true
  };
}

root.PuenteSmartBuffer={
  VERSION,
  recommend
};

if(typeof module!=='undefined')
  module.exports=root.PuenteSmartBuffer;

})(typeof window==='undefined'?globalThis:window);
