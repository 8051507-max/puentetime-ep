'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const R = require('../scripts/shadow-run.cjs');

function temporaryFile(t) {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'shadow-test-')
  );

  t.after(() => {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  });

  return path.join(dir, 'research.json');
}

function read(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

test('Runner exports required functions', () => {
  assert.equal(typeof R.run, 'function');
  assert.equal(typeof R.saveAtomic, 'function');
  assert.equal(typeof R.validateRecords, 'function');
});

test('Storage creates initial dataset', t => {
  const file = temporaryFile(t);
  const data = { records: [] };

  R.saveAtomic(file, data);
  assert.deepEqual(read(file), data);
});

test('Storage replaces previous dataset', t => {
  const file = temporaryFile(t);

  R.saveAtomic(file, { revision: 1 });
  R.saveAtomic(file, { revision: 2 });

  assert.deepEqual(read(file), { revision: 2 });
});

test('Storage removes temporary files', t => {
  const file = temporaryFile(t);

  R.saveAtomic(file, { records: [] });

  assert.deepEqual(
    fs.readdirSync(path.dirname(file)),
    ['research.json']
  );
});

test('Storage preserves data after failed serialization', t => {
  const file = temporaryFile(t);
  const original = { revision: 1 };

  R.saveAtomic(file, original);

  const circular = {};
  circular.self = circular;

  assert.throws(() => R.saveAtomic(file, circular));
  assert.deepEqual(read(file), original);
});

test('Storage creates missing directories', t => {
  const file = path.join(
    path.dirname(temporaryFile(t)),
    'nested',
    'research.json'
  );

  R.saveAtomic(file, { records: [] });

  assert.deepEqual(read(file), { records: [] });
});

test('Validator rejects non-array dataset', () => {
  assert.throws(() =>
    R.validateRecords({}, Date.now())
  );
});

test('Validator rejects malformed records', () => {
  assert.throws(() =>
    R.validateRecords(
      [{ key: 'invalid' }],
      Date.now()
    )
  );
});

test('Validator accepts empty dataset', () => {
  assert.deepEqual(
    R.validateRecords([], Date.now()),
    []
  );
});

test('Runner rejects invalid research time', () => {
  assert.throws(() =>
    R.run({ now: NaN }),
    /Invalid research time/
  );
});

test('Runner rejects missing production data', () => {
  assert.throws(() =>
    R.run({ existing: [] }),
    /Invalid production data/
  );
});

const NOW = Date.parse('2026-12-20T20:00:00Z');
const MINUTE = 60000;

function fixture() {
  return {
    feed: {
      retrieved_utc: new Date(NOW).toISOString(),
      pdn: { general: 40 },
      lane_status: {
        pdn: { general: 'reported' }
      },
      reported_times: {
        pdn: {
          general: new Date(NOW).toISOString()
        }
      }
    },
    history: [],
    baselines: null,
    weights: null,
    existing: [],
    productionCommit: 'synthetic-production',
    engineCommit: 'synthetic-engine',
    now: NOW
  };
}

function observation(minutes, wait) {
  const timestamp = NOW + minutes * MINUTE;

  return {
    bridge: 'pdn',
    lane: 'general',
    waitMinutes: wait,
    timestamp: new Date(timestamp).toISOString(),
    reported_utc: new Date(timestamp).toISOString(),
    retrieved_utc: new Date(
      timestamp + 5 * MINUTE
    ).toISOString(),
    timestamp_source: 'cbp_reported',
    parser_version: 3
  };
}

test('Integration generates four research records', () => {
  const result = R.run(fixture());

  assert.equal(result.collection.generated, 4);
  assert.equal(result.records.length, 4);
  assert.equal(result.evaluation.pending, 4);
  assert.equal(result.metrics.overall.total, 4);
});

test('Integration preserves forecast provenance', () => {
  const result = R.run(fixture());

  for (const record of result.records) {
    assert.equal(
      record.productionCommit,
      'synthetic-production'
    );

    assert.equal(
      record.engineCommit,
      'synthetic-engine'
    );

    assert.equal(record.issued, NOW);
  }
});

test('Integration prevents duplicate predictions', () => {
  const input = fixture();
  const first = R.run(input);

  const second = R.run({
    ...input,
    existing: first.records
  });

  assert.equal(second.collection.generated, 0);
  assert.equal(second.collection.skipped.duplicate, 4);
  assert.equal(second.records.length, 4);
});

test('Integration saves and reloads predictions', t => {
  const file = temporaryFile(t);
  const first = R.run(fixture());

  R.saveAtomic(file, first);

  const restored = read(file);

  assert.deepEqual(
    restored.records,
    first.records
  );

  assert.doesNotThrow(() =>
    R.validateRecords(restored.records, NOW)
  );
});

test('Integration evaluates a matured prediction', () => {
  const input = fixture();
  const first = R.run(input);

  const second = R.run({
    ...input,
    existing: first.records,
    history: [observation(30, 55)],
    now: NOW + 150 * MINUTE
  });

  const record = second.records.find(
    p => p.horizon === 30
  );

  assert.equal(second.evaluation.newlyMatched, 1);
  assert.equal(second.evaluation.pending, 3);
  assert.equal(record.outcome.status, 'matched');
  assert.equal(record.outcome.actual, 55);
  assert.equal(record.outcome.offsetMinutes, 0);
});

test('Integration updates scientific error metrics', () => {
  const input = fixture();
  const first = R.run(input);

  const second = R.run({
    ...input,
    existing: first.records,
    history: [observation(30, 55)],
    now: NOW + 150 * MINUTE
  });

  const metrics = second.metrics.horizons[30].overall;

  assert.equal(metrics.matched, 1);
  assert.equal(metrics.models.A.individual.mae, 15);
  assert.equal(metrics.models.A.individual.bias, -15);

  assert.equal(
    metrics.models.A.individual.severeUnderestimationRate,
    100
  );
});

test('Integration preserves previously matched outcomes', () => {
  const input = fixture();
  const first = R.run(input);

  const second = R.run({
    ...input,
    existing: first.records,
    history: [observation(30, 55)],
    now: NOW + 150 * MINUTE
  });

  const third = R.run({
    ...input,
    existing: second.records,
    history: [],
    now: NOW + 151 * MINUTE
  });

  assert.equal(third.evaluation.alreadyMatched, 1);

  assert.deepEqual(
    third.records.find(p => p.horizon === 30).outcome,
    second.records.find(p => p.horizon === 30).outcome
  );
});

test('Integration rejects duplicate stored records', () => {
  const input = fixture();
  const first = R.run(input);

  assert.throws(() => R.run({
    ...input,
    existing: [
      first.records[0],
      first.records[0]
    ]
  }), /Duplicate research key/);
});

test('Integration rejects altered prediction targets', () => {
  const input = fixture();
  const first = R.run(input);

  const altered = {
    ...first.records[0],
    target: first.records[0].target + MINUTE
  };

  assert.throws(() => R.run({
    ...input,
    existing: [altered]
  }), /Invalid research record/);
});

test('Integration excludes stale feed without losing records', () => {
  const input = fixture();
  const first = R.run(input);

  const second = R.run({
    ...input,
    existing: first.records,
    now: NOW + 91 * MINUTE
  });

  assert.equal(second.collection.generated, 0);
  assert.equal(second.collection.skipped.invalidFeed, 1);
  assert.equal(second.records.length, 4);
});
