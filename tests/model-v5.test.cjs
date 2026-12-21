'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const V5 = require('../model-v5.js');
const weights = require('../model-weights.json');

const now = Date.parse('2026-12-20T20:00:00Z');

const index = M.indexBaselines({
  retrievedAt: '2026-12-13T00:00:00Z',
  weekdayConvention: 'Monday=0, Sunday=6',
  records: [13,14,15].flatMap(hour =>
    ['general','ready','sentri','pedestrian'].map(lane => ({
      bridge: 'PDN',
      lane,
      month: 12,
      weekday: 6,
      hour,
      minutes: 20
    }))
  )
});

function predict(horizon, lane='general', live=40,
                 w=weights, idx=index, time=now){
  return V5.forecast(
    [], 'pdn', lane,
    time+horizon*60000,
    time, live, idx, w
  );
}

test('Engine exports forecast function',()=>{
  assert.equal(typeof V5.forecast,'function');
});

test('30-minute forecast uses persistence',()=>{
  const r=predict(30);
  assert.equal(r.strategy,'persistence');
  assert.equal(r.value,40);
});

test('Zero live wait is valid',()=>{
  assert.equal(predict(30,'general',0).value,0);
});

test('60-minute general forecast uses learned weight',()=>{
  const r=predict(60);
  assert.equal(r.strategy,'adaptive');
  assert.equal(r.value,39);
});

test('120-minute general forecast uses learned weight',()=>{
  const r=predict(120);
  assert.equal(r.strategy,'adaptive');
  assert.equal(r.value,36);
});

test('60-minute pedestrian forecast uses learned weight',()=>{
  assert.equal(predict(60,'pedestrian').value,29);
});

test('120-minute pedestrian forecast uses learned weight',()=>{
  assert.equal(predict(120,'pedestrian').value,25);
});

test('120-minute SENTRI forecast uses zero historical weight',()=>{
  assert.equal(predict(120,'sentri').value,40);
});

test('30-minute boundary uses persistence',()=>{
  assert.equal(predict(30).strategy,'persistence');
});

test('31-minute forecast uses adaptive strategy',()=>{
  assert.equal(predict(31).strategy,'adaptive');
});

test('61-minute forecast uses adaptive strategy',()=>{
  assert.equal(predict(61).strategy,'adaptive');
});

test('121-minute forecast uses original strategy',()=>{
  assert.equal(predict(121).strategy,'original');
});

test('24-hour forecast uses original strategy',()=>{
  assert.equal(predict(1440).strategy,'original');
});

test('Weekday morning uses original strategy',()=>{
  const monday=Date.parse('2026-12-21T13:00:00Z');
  assert.equal(
    predict(60,'general',40,weights,index,monday).strategy,
    'original'
  );
});

test('Missing weights trigger original strategy',()=>{
  assert.equal(
    predict(60,'general',40,null).strategy,
    'original'
  );
});

test('Future-trained weights are rejected',()=>{
  const w=structuredClone(weights);
  w.trainedThrough='2027-01-01T00:00:00Z';
  assert.equal(
    predict(60,'general',40,w).strategy,
    'original'
  );
});

test('Incorrect model version is rejected',()=>{
  const w=structuredClone(weights);
  w.version='invalid';
  assert.equal(
    predict(60,'general',40,w).strategy,
    'original'
  );
});

test('Invalid weights trigger original strategy',()=>{
  const w=structuredClone(weights);
  w.groups['60'].lanes.general.weight=2;
  w.groups['60'].global.weight=2;
  assert.equal(
    predict(60,'general',40,w).strategy,
    'original'
  );
});

test('Insufficient training samples trigger fallback',()=>{
  const w=structuredClone(weights);
  w.groups['60'].lanes.general.n=1;
  w.groups['60'].global.n=1;
  assert.equal(
    predict(60,'general',40,w).strategy,
    'original'
  );
});

test('Missing historical data triggers original strategy',()=>{
  assert.equal(
    predict(60,'general',40,weights,null).strategy,
    'original'
  );
});

test('Missing live data triggers original strategy',()=>{
  assert.equal(
    predict(60,'general',null).strategy,
    'original'
  );
});

test('Negative prediction horizon is rejected',()=>{
  assert.equal(predict(-30).value,null);
});

test('Invalid live wait triggers original strategy',()=>{
  assert.equal(predict(60,'general',-10).strategy,'original');
});

