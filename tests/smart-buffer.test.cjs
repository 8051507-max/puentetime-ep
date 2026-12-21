'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('../smart-buffer.js');
const weights=require('../buffer-weights.json');

const NOW=Date.parse('2026-12-21T04:00:00Z');

const clone=()=>structuredClone(weights);

function recommend(
  w=weights,
  version='4.0',
  lane='general',
  horizon=60,
  mode='balanced',
  now=NOW
){
  return S.recommend(
    w,version,lane,horizon,mode,now
  );
}

test('Engine exports recommend function',()=>{
  assert.equal(typeof S.recommend,'function');
});

test('General balanced buffer is correct',()=>{
  const r=recommend();
  assert.equal(r.available,true);
  assert.equal(r.buffer,16);
});

test('Coverage metrics are accurate',()=>{
  const r=recommend();
  assert.equal(r.targetCoverage,0.85);
  assert.equal(r.observedCoverage,37/45);
  assert.equal(r.targetMet,false);
});

test('Experimental status is preserved',()=>{
  assert.equal(recommend().experimental,true);
});

test('All 36 learned parameters are available',()=>{
  let count=0;

  for(const h of [30,60,120]){
    for(const lane of [
      'general','ready','sentri','pedestrian'
    ]){
      for(const mode of [
        'sleep','balanced','punctuality'
      ]){
        const r=recommend(
          weights,'4.0',lane,h,mode
        );

        assert.equal(r.available,true);
        assert.equal(
          r.buffer,
          weights.groups[h][lane].buffers[mode]
        );
        count++;
      }
    }
  }

  assert.equal(count,36);
});

test('Planning modes have ordered buffers',()=>{
  for(const h of [30,60,120]){
    for(const lane of [
      'general','ready','sentri','pedestrian'
    ]){
      const a=recommend(
        weights,'4.0',lane,h,'sleep'
      );
      const b=recommend(
        weights,'4.0',lane,h,'balanced'
      );
      const c=recommend(
        weights,'4.0',lane,h,'punctuality'
      );

      assert.ok(a.buffer<=b.buffer);
      assert.ok(b.buffer<=c.buffer);
    }
  }
});

test('Zero-minute buffer is valid',()=>{
  const r=recommend(
    weights,'4.0','sentri',30,'sleep'
  );
  assert.equal(r.available,true);
  assert.equal(r.buffer,0);
});

test('Successful coverage target is recognized',()=>{
  const r=recommend(
    weights,'4.0','sentri',60,'balanced'
  );
  assert.equal(r.targetMet,true);
});

test('Version 5 predictions are rejected',()=>{
  const r=recommend(
    weights,'5.0-experimental'
  );
  assert.equal(r.available,false);
  assert.equal(
    r.reason,'incompatible-prediction-version'
  );
});

test('All next-day buffers are unavailable',()=>{
  for(const lane of [
    'general','ready','sentri','pedestrian'
  ]){
    for(const mode of [
      'sleep','balanced','punctuality'
    ]){
      const r=recommend(
        weights,'4.0',lane,1440,mode
      );
      assert.equal(r.available,false);
      assert.equal(r.buffer,null);
    }
  }
});

test('Untested horizons are rejected',()=>{
  for(const h of [0,15,45,90,121,-30]){
    assert.equal(
      recommend(weights,'4.0','general',h)
        .available,false
    );
  }
});

test('Invalid lane is rejected',()=>{
  assert.equal(
    recommend(weights,'4.0','invalid').reason,
    'invalid-lane'
  );
});

test('Invalid planning mode is rejected',()=>{
  assert.equal(
    recommend(
      weights,'4.0','general',60,'invalid'
    ).reason,
    'invalid-mode'
  );
});

test('Missing parameters are rejected',()=>{
  assert.equal(
    recommend(null).reason,
    'invalid-parameters'
  );
});

test('Incorrect parameter version is rejected',()=>{
  const w=clone();
  w.version='invalid';
  assert.equal(
    recommend(w).reason,
    'invalid-parameters'
  );
});

test('Future calibration is rejected',()=>{
  const w=clone();
  w.calibrationCutoff='2099-01-01T00:00:00Z';
  assert.equal(
    recommend(w).reason,
    'invalid-calibration-time'
  );
});

test('Invalid calibration timestamp is rejected',()=>{
  const w=clone();
  w.calibrationCutoff='invalid';
  assert.equal(
    recommend(w).reason,
    'invalid-calibration-time'
  );
});

test('Insufficient calibration samples rejected',()=>{
  const w=clone();
  w.groups[60].general.calibrationN=59;
  assert.equal(
    recommend(w).reason,
    'insufficient-samples'
  );
});

test('Insufficient validation samples rejected',()=>{
  const w=clone();
  w.groups[60].general.validationN=29;
  assert.equal(
    recommend(w).reason,
    'insufficient-samples'
  );
});

test('Missing group is rejected',()=>{
  const w=clone();
  delete w.groups[60].general;
  assert.equal(
    recommend(w).reason,
    'insufficient-data'
  );
});

test('Invalid buffer values are rejected',()=>{
  for(const value of [-1,null,NaN,1441,2.5]){
    const w=clone();
    w.groups[60].general.buffers.balanced=value;
    assert.equal(
      recommend(w).reason,
      'invalid-buffer'
    );
  }
});

test('Invalid coverage values are rejected',()=>{
  for(const value of [-0.1,1.1,NaN,null]){
    const w=clone();
    w.groups[60].general
      .validation.balanced.coverage=value;

    assert.equal(
      recommend(w).reason,
      'invalid-validation-metrics'
    );
  }
});

test('Mismatched validation count is rejected',()=>{
  const w=clone();
  w.groups[60].general.validation.balanced.n=1;

  assert.equal(
    recommend(w).reason,
    'invalid-validation-metrics'
  );
});

test('Negative excess allowance is rejected',()=>{
  const w=clone();
  w.groups[60].general
    .validation.balanced.meanExcess=-1;

  assert.equal(
    recommend(w).reason,
    'invalid-validation-metrics'
  );
});

test('Invalid current time is rejected',()=>{
  const r=recommend(
    weights,'4.0','general',60,'balanced',NaN
  );
  assert.equal(r.reason,'invalid-time');
});

test('Recommendations do not mutate parameters',()=>{
  const w=clone();
  const before=JSON.stringify(w);
  recommend(w);
  assert.equal(JSON.stringify(w),before);
});
