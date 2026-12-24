'use strict';

const M = require('../model.js');

const VERSION = '6.0-experimental';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;

const BRIDGES = ['bota', 'pdn', 'ysz'];
const LANES = [
    'general', 'ready', 'sentri', 'pedestrian'
];

function features(history, options) {
    const {
        bridge,
        lane,
        issued,
        target,
        live,
        report,
        historical = null
    } = options;

    if (
        !BRIDGES.includes(bridge) ||
        !LANES.includes(lane) ||
        !Number.isFinite(issued) ||
        !Number.isFinite(target) ||
        !Number.isFinite(report) ||
        target <= issued ||
        report > issued ||
        issued - report > 90 * MINUTE ||
        !M.valid(live)
    ) {
        return null;
    }

    const horizon = (target - issued) / MINUTE;
    const reportAge = (issued - report) / MINUTE;

    const unique = new Map();
    const conflicts = new Set();

    for (const r of history) {
        if (
            r.bridge !== bridge ||
            r.lane !== lane ||
            !M.eligible(r, issued)
        ) continue;

        const t = Date.parse(r.timestamp);
        const retrieved = Date.parse(r.retrieved_utc);

        if (
            t > report ||
            issued - t > 3 * HOUR
        ) continue;

        const old = unique.get(t);

        if (old && old.value !== r.waitMinutes) {
            conflicts.add(t);
        }

        if (!old || retrieved < old.retrieved) {
            unique.set(t, {
                time: t,
                retrieved,
                value: r.waitMinutes
            });
        }
    }

    for (const t of conflicts) {
        unique.delete(t);
    }

    // The issued forecast's live value is authoritative
    // for its own feature reconstruction.
    unique.set(report, {
        time: report,
        value: live
    });

    const recent = [...unique.values()]
        .sort((a, b) => a.time - b.time);

    const values = recent.map(r => r.value);

    const mean = values.reduce(
        (a, b) => a + b, 0
    ) / values.length;

    const variance = values.reduce(
        (s, v) => s + (v - mean) ** 2, 0
    ) / values.length;

    let hourlyTrend = null;
    let trendSpan = null;

    if (recent.length >= 2) {
        const first = recent[0];
        const last = recent[recent.length - 1];

        trendSpan = (last.time - first.time) / MINUTE;

        if (trendSpan >= 30) {
            hourlyTrend =
                (last.value - first.value) *
                60 / trendSpan;
        }
    }

    const p = M.parts(target);

    const weekdayMorning =
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
            .includes(p.weekday) &&
        +p.hour >= 4 &&
        +p.hour < 9;

    return {
        version: VERSION,
        bridge,
        lane,
        horizon,
        live,
        reportAge,
        historical: M.valid(historical)
            ? historical : null,
        historicalDifference: M.valid(historical)
            ? live - historical : null,
        recentCount: recent.length,
        recentMean: mean,
        recentVariability: Math.sqrt(variance),
        hourlyTrend,
        trendSpan,
        conflictingReports: conflicts.size,
        targetHour: +p.hour,
        weekday: p.weekday,
        weekdayMorning
    };
}

module.exports = { VERSION, features };
