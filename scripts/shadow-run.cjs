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

function validateEngineConsistency(records, engineCommit) {
  if (typeof engineCommit !== 'string' || !engineCommit.trim())
    throw Error('Missing experimental engine commit');

  for (const record of records) {
    if (record.engineCommit !== engineCommit)
      throw Error('Experimental engine commit mismatch');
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

function researchGit(directory, ...args) {
  return execFileSync('git', args, {
    cwd: directory,
    encoding: 'utf8'
  }).trim();
}

function withLock(directory, callback) {
  const lock = path.resolve(directory) + '.shadow.lock';

  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw Error('Research collector already locked');

    throw error;
  }

  try {
    return callback();
  } finally {
    fs.rmdirSync(lock);
  }
}

function loadDataset(file, now, allowInitialize) {
  let data;

  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && allowInitialize)
      return [];

    throw Error('Cannot load research dataset: ' +
      error.message);
  }

  if (!data || data.version !== 'shadow-run-0.1')
    throw Error('Invalid research dataset version');

  return validateRecords(data.records, now);
}

function main() {
  const args = process.argv.slice(2);

  if (
    args.length !== 1 ||
    !['--dry-run', '--collect'].includes(args[0])
  ) {
    throw Error('Use --dry-run or --collect');
  }

  const dryRun = args[0] === '--dry-run';

  const productionCommit = git(
    'rev-parse', 'origin/main'
  );

  const engineCommit = git('rev-parse', 'HEAD');

  if (git('diff', 'HEAD', productionCommit,
    '--', 'model.js')) {
    throw Error('Production model compatibility changed');
  }

  if (!dryRun && git('status', '--porcelain')) {
    throw Error('Commit development changes before collection');
  }

  const directory = path.resolve(
    ROOT, '../puentetime-shadow-data'
  );

  const file = path.join(directory, 'shadow-research.json');

  function execute(existing) {
    const result = run({
      feed: readGit(productionCommit, 'cbp-waits.json'),
      history: readGit(productionCommit, 'cbp-history.json'),
      baselines: readGit(productionCommit, 'cbp-baselines.json'),
      weights: readGit(engineCommit, 'model-weights.json'),
      existing,
      productionCommit,
      engineCommit
    });

    if (!dryRun)
      saveAtomic(file, result);

    console.log(JSON.stringify({
      dryRun,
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
  }

  if (dryRun) {
    execute([]);
    console.log('DRY RUN COMPLETE: No research files written.');
    return;
  }

  if (researchGit(directory, 'branch', '--show-current')
      !== 'research/shadow-data') {
    throw Error('Incorrect research branch');
  }

  withLock(directory, () => {
    if (researchGit(directory, 'status', '--porcelain'))
      throw Error('Research workspace is not clean');

    researchGit(
      directory,
      'fetch',
      'origin',
      'refs/heads/research/shadow-data:refs/remotes/origin/research/shadow-data'
    );

    const local = researchGit(directory, 'rev-parse', 'HEAD');
    const remote = researchGit(
      directory, 'rev-parse', 'origin/research/shadow-data'
    );

    if (local !== remote)
      throw Error('Research workspace is not synchronized');

    const now = Date.now();

    const existing = loadDataset(
      file, now, local ===
      '8c4724b0db4d9f5ecf350c9994c3562ecfbe5588'
    );

    validateEngineConsistency(existing, engineCommit);

    execute(existing);

    researchGit(
      directory, 'add', '--', 'shadow-research.json'
    );

    const changes = researchGit(
      directory, 'diff', '--cached', '--name-only'
    );

    if (changes && changes !== 'shadow-research.json')
      throw Error('Unexpected staged research files');

    if (changes) {
      researchGit(
        directory,
        '-c', 'user.name=PuenteTime Research Bot',
        '-c', 'user.email=research@puentetime.invalid',
        'commit',
        '-m', 'Shadow Clone: Update prospective research'
      );

      researchGit(
        directory,
        'push',
        'origin',
        'HEAD:refs/heads/research/shadow-data'
      );
    }

    console.log('COLLECTION COMPLETE: Research dataset published.');
  });
}

module.exports = {
  run,
  validateRecords,
  saveAtomic,
  withLock,
  loadDataset,
  validateEngineConsistency
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('SHADOW RUN FAILED:', error.message);
    process.exitCode = 1;
  }
}
