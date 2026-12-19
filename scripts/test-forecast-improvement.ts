import assert from 'node:assert/strict';
import { fitRidge, pairedRange, predictRidge, predictors, selectCandidate, shift, type Case } from '../src/forecast-improvement.ts';

const origin = '2026-10-01';
const history = Array.from({ length: 40 }, (_, i) => ({ d: shift(origin, i - 35), vwap: 100 + i, n: 10 }));
const changed = history.map(p => p.d >= origin ? { ...p, vwap: p.vwap * 1000 } : p);
const p = predictors(history, origin, 1);
assert.deepEqual(p, predictors(changed, origin, 1));
assert.equal(p.last, 134);
assert(Math.abs(p.fixed.mean3 - Math.cbrt(132 * 133 * 134)) < 1e-10);
const sparse = predictors(history.filter(p => p.d < shift(origin, -4)), origin, 1);
assert.equal(sparse.fixed.mean3, sparse.last);

const rows: Case[] = Array.from({ length: 30 * 8 }, (_, i) => {
  const date = shift(origin, -31 + Math.floor(i / 8));
  const factor = (i % 8 - 3.5) / 20;
  return { ...p, h: 1, origin: shift(date, -1), target: date, id: String(i % 8), actual: p.last * Math.exp(factor), trades: 10,
    features: [factor, 0, 0, 0, 0], predictions: { ...p.fixed, existing: p.last, ridge: p.last } };
});
const expired = rows.filter(c => c.target <= shift(origin, -2));
const mature = fitRidge(expired, origin, 1);
assert(mature && mature.count === expired.length);
const future = [...rows, ...rows.map(c => ({ ...c, target: origin, actual: 1_000_000 }))];
assert.deepEqual(mature, fitRidge(future, origin, 1));
assert.equal(fitRidge(rows, origin, 7), null);
assert.equal(predictRidge(p, null), p.last);
assert(predictRidge({ ...p, features: [0.15, 0, 0, 0, 0] }, mature) > p.last);
assert.equal(selectCandidate(rows.map(c => ({ ...c, actual: c.last }))), 'last');
const improved = rows.map(c => ({ ...c, predictions: { ...c.predictions, ridge: c.actual } }));
assert.equal(selectCandidate(improved), 'ridge');
assert(pairedRange(improved, 'ridge', 'last').high < 0);
console.log('forecast-improvement: calendar cutoff, settled labels, fixed candidate and paired block checks passed');
