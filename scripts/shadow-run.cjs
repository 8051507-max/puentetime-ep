'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const M = require('../model.js');
const G = require('./shadow-generate.cjs');
const E = require('./shadow-match.cjs');
const S = require('./shadow-metrics.cjs');

const ROOT = path.resolve(__dirname, '..');

function git(...args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024
  }).trim();
}

function readGit(commit, file) {
  return JSON.parse(git('show', `${commit}:${file}`));
}

function validateRecords(records, now) {
  if (!Array.isArray(records))
    throw Error('Research records must be an array');

  const keys = new Set();

  for (const p of records) {
    if (
      !p ||
      p.version !== G.VERSION ||
      !G.BRIDGES.includes(p.bridge) ||
      !G.LANES.includes(p.lane) ||
      !G.HORIZONS.includes(p.horizon) ||
      !Number.isFinite(p.issued) ||
      !Number.isFinite(p.target) ||
      !Number.isFinite(p.report) ||
      !Number.isFinite(p.retrieved) ||
      p.report > p.retrieved ||
      p.retrieved > p.issued ||
      p.issued > now ||
      p.target !== p.issued + p.horizon * 60000 ||
      !M.valid(p.live) ||
      !p.productionCommit ||
      !p.engineCommit
    ) {
      throw Error('Invalid research record');
    }

    const expectedKey = [
      G.VERSION, p.bridge, p.lane,
      p.report, p.horizon
    ].join('|');

    if (p.key !== expectedKey)
      throw Error('Invalid research key');

    if (keys.has(p.key))
      throw Error('Duplicate research key');

    keys.add(p.key);

    for (const model of S.MODELS) {
      const prediction = p.models?.[model];

      if (
        !prediction ||
        (prediction.value !== null &&
          !M.valid(prediction.value))
      ) {
        throw Error(`Invalid prediction: ${model}`);
      }
    }

    if (p.outcome) {
      const o = p.outcome;

      if (!['matched', 'unmatched'].includes(o.status))
        throw Error('Invalid outcome status');

      if (o.status === 'matched' && (
        !M.valid(o.actual) ||
        !Number.isFinite(o.timestamp) ||
        !Number.isFinite(o.retrieved) ||
        !Number.isFinite(o.evaluatedAt) ||
        o.timestamp <= p.issued ||
        o.retrieved <= p.issued ||
        o.timestamp > o.retrieved ||
        o.retrieved > o.evaluatedAt ||
        o.evaluatedAt > now ||
        o.evaluatedAt < p.target + E.DELAY ||
        Math.abs(o.timestamp - p.target) > E.TOLERANCE
      )) {
        throw Error('Invalid matched outcome');
      }
    }
  }

  return records;
}

function run({
  feed,
  history,
  baselines,
  weights,
  existing = [],
  productionCommit,
  engineCommit,
  now = Date.now()
}) {
  if (!Number.isFinite(now))
    throw Error('Invalid research time');

  validateRecords(existing, now);

  if (!feed || !Array.isArray(history))
    throw Error('Invalid production data');

  const generated = G.generate({
    feed,
    history,
    baselines,
    weights,
    existing,
    productionCommit,
    engineCommit,
    now
  });

  const combined = [
    ...existing,
    ...generated.records
  ];

  const evaluated = E.match({
    records: combined,
    history,
    now
  });

  validateRecords(evaluated.records, now);

  const metrics = S.summarize(evaluated.records);

  metrics.generatedAt = new Date(now).toISOString();

  return {
    version: 'shadow-run-0.1',
    updatedAt: new Date(now).toISOString(),
    productionCommit,
    engineCommit,
    collection: {
      previous: existing.length,
      generated: generated.records.length,
      total: evaluated.records.length,
      skipped: generated.skipped
    },
    evaluation: evaluated.summary,
    records: evaluated.records,
    metrics
  };
}

function saveAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), {
    recursive: true
  });

  const temporary = `${file}.${process.pid}.tmp`;

  try {
    fs.writeFileSync(
      temporary,
      JSON.stringify(data) + '\n',
      { flag: 'wx' }
    );

    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary))
      fs.unlinkSync(temporary);
  }
}

function main() {
  const args = process.argv.slice(2);

  const dryRun = args.includes('--dry-run');

  if (!dryRun || args.length !== 1)
    throw Error('Only --dry-run is enabled for now');

  const productionCommit = git(
    'rev-parse', 'origin/main'
  );

  const engineCommit = git('rev-parse', 'HEAD');

  const differences = git(
    'diff', 'HEAD', productionCommit,
    '--', 'model.js'
  );

  if (differences)
    throw Error('Production model compatibility changed');

  const feed = readGit(
    productionCommit, 'cbp-waits.json'
  );

  const history = readGit(
    productionCommit, 'cbp-history.json'
  );

  const baselines = readGit(
    productionCommit, 'cbp-baselines.json'
  );

  const weights = readGit(
    engineCommit, 'model-weights.json'
  );

  const result = run({
    feed,
    history,
    baselines,
    weights,
    existing: [],
    productionCommit,
    engineCommit
  });

  console.log(JSON.stringify({
    dryRun: true,
    productionCommit,
    engineCommit,
    collection: result.collection,
    evaluation: result.evaluation,
    overall: {
      total: result.metrics.overall.total,
      matched: result.metrics.overall.matched,
      pending: result.metrics.overall.pending,
      paired: result.metrics.overall.paired
    }
  }, null, 2));

  console.log(
    'DRY RUN COMPLETE: No research files written.'
  );
}

module.exports = {
  run,
  validateRecords,
  saveAtomic
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('SHADOW RUN FAILED:', error.message);
    process.exitCode = 1;
  }
}
