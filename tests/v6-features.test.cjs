'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { features } = require(
    '../scripts/v6-features.cjs'
);

const MIN = 60000;
const issued = Date.parse('2026-12-23T14:10:00Z');
const report = issued - 10 * MIN;

const options = {
    bridge: 'bota',
    lane: 'general',
    issued,
    target: issued + 60 * MIN,
    report,
    live: 50,
    historical: 30
};

function row(wait, age, extra = {}) {
    const time = report - age * MIN;

    return {
        bridge: 'bota',
        lane: 'general',
        timestamp: new Date(time).toISOString(),
        retrieved_utc: new Date(
            time + 5 * MIN
        ).toISOString(),
        waitMinutes: wait,
        parser_version: 3,
        timestamp_source: 'cbp_reported',
        ...extra
    };
}

function sample() {
    return [
        row(20, 120),
        row(35, 60),
        row(50, 0)
    ];
}

test('Increasing congestion', () => {
    const f = features(sample(), options);

    assert.equal(f.hourlyTrend, 15);
    assert.equal(f.recentMean, 35);
    assert.equal(f.recentCount, 3);
    assert.equal(f.trendSpan, 120);
    assert.ok(
        Math.abs(f.recentVariability -
        Math.sqrt(150)) < 1e-9
    );
});

test('Decreasing congestion', () => {
    const f = features(
        [row(80, 120), row(65, 60)],
        options
    );

    assert.equal(f.hourlyTrend, -15);
});

test('Stable congestion', () => {
    const f = features(
        [row(50, 120), row(50, 60)],
        options
    );

    assert.equal(f.hourlyTrend, 0);
    assert.equal(f.recentVariability, 0);
});

test('Missing historical observations', () => {
    const f = features([], options);

    assert.equal(f.recentCount, 1);
    assert.equal(f.hourlyTrend, null);
    assert.equal(f.recentMean, 50);
});

test('Short trend span is rejected', () => {
    const f = features(
        [row(40, 15)],
        options
    );

    assert.equal(f.hourlyTrend, null);
    assert.equal(f.trendSpan, 15);
});

test('Stale live report is rejected', () => {
    assert.equal(features([], {
        ...options,
        report: issued - 91 * MIN
    }), null);
});

test('90-minute report boundary is accepted', () => {
    assert.ok(features([], {
        ...options,
        report: issued - 90 * MIN
    }));
});

test('Future live report is rejected', () => {
    assert.equal(features([], {
        ...options,
        report: issued + MIN
    }), null);
});

test('Future historical report is excluded', () => {
    const f = features([
        ...sample(),
        row(999, -60)
    ], options);

    assert.equal(f.recentCount, 3);
    assert.equal(f.hourlyTrend, 15);
});

test('Late retrieval cannot leak into features', () => {
    const f = features([
        ...sample(),
        row(999, 90, {
            retrieved_utc: new Date(
                issued + MIN
            ).toISOString()
        })
    ], options);

    assert.equal(f.recentCount, 3);
    assert.equal(f.hourlyTrend, 15);
});

test('Reports outside lookback are excluded', () => {
    const f = features([
        ...sample(),
        row(999, 240)
    ], options);

    assert.equal(f.recentCount, 3);
});

test('Identical duplicates are deduplicated', () => {
    const f = features([
        ...sample(),
        row(35, 60)
    ], options);

    assert.equal(f.recentCount, 3);
    assert.equal(f.conflictingReports, 0);
});

test('Conflicting historical reports are excluded', () => {
    const f = features([
        ...sample(),
        row(999, 60)
    ], options);

    assert.equal(f.recentCount, 2);
    assert.equal(f.conflictingReports, 1);
    assert.equal(f.hourlyTrend, 15);
});

test('Other bridges are excluded', () => {
    const f = features([
        ...sample(),
        row(999, 90, {bridge: 'pdn'})
    ], options);

    assert.equal(f.recentCount, 3);
});

test('Other lanes are excluded', () => {
    const f = features([
        ...sample(),
        row(999, 90, {lane: 'ready'})
    ], options);

    assert.equal(f.recentCount, 3);
});

test('Excluded training reports are ignored', () => {
    const f = features([
        ...sample(),
        row(999, 90, {
            training_excluded: true
        })
    ], options);

    assert.equal(f.recentCount, 3);
});

test('Invalid provenance is excluded', () => {
    const f = features([
        ...sample(),
        row(999, 90, {
            parser_version: 2
        })
    ], options);

    assert.equal(f.recentCount, 3);
});

test('Weekday morning is identified', () => {
    const f = features(sample(), options);

    assert.equal(f.targetHour, 8);
    assert.equal(f.weekday, 'Wed');
    assert.equal(f.weekdayMorning, true);
});

test('Morning boundary ends at 9 AM', () => {
    const f = features(sample(), {
        ...options,
        target: Date.parse(
            '2026-12-23T16:00:00Z'
        )
    });

    assert.equal(f.targetHour, 9);
    assert.equal(f.weekdayMorning, false);
});

test('Weekend morning is not weekday morning', () => {
    const f = features(sample(), {
        ...options,
        target: Date.parse(
            '2026-12-26T15:00:00Z'
        )
    });

    assert.equal(f.weekday, 'Sat');
    assert.equal(f.weekdayMorning, false);
});

test('Legitimate zero wait is preserved', () => {
    const f = features([], {
        ...options,
        live: 0,
        historical: 0
    });

    assert.equal(f.live, 0);
    assert.equal(f.recentMean, 0);
    assert.equal(f.historicalDifference, 0);
});

test('Missing historical baseline stays null', () => {
    const f = features(sample(), {
        ...options,
        historical: null
    });

    assert.equal(f.historical, null);
    assert.equal(f.historicalDifference, null);
});

test('Invalid live values are rejected', () => {
    for (const live of [
        null, -1, NaN, Infinity, 1441, '50'
    ]) {
        assert.equal(features([], {
            ...options, live
        }), null);
    }
});

test('Invalid bridge is rejected', () => {
    assert.equal(features([], {
        ...options,
        bridge: 'unknown'
    }), null);
});

test('Invalid lane is rejected', () => {
    assert.equal(features([], {
        ...options,
        lane: 'unknown'
    }), null);
});

test('Invalid forecast target is rejected', () => {
    assert.equal(features([], {
        ...options,
        target: issued
    }), null);
});

test('Inputs are not mutated', () => {
    const h = sample();
    const o = {...options};
    const before = JSON.stringify([h, o]);

    features(h, o);

    assert.equal(JSON.stringify([h, o]), before);
});
