import { type Point } from './forecast.ts';

export const DAY = 86_400_000;
export const shift = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (later: string, earlier: string) => (Date.parse(later) - Date.parse(earlier)) / DAY;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const clamp = (value: number, bound: number) => Math.max(-bound, Math.min(bound, value));
export const CANDIDATES = ['last', 'mean3', 'mean7', 'blend3', 'damped14', 'weekdayBlend', 'ridge'] as const;
export const MODELS = ['existing', ...CANDIDATES] as const;
export type Candidate = typeof CANDIDATES[number];
export type Model = typeof MODELS[number];
export type Horizon = 1 | 7;
export interface Predictors {
  last: number;
  features: number[];
  fixed: Record<Exclude<Candidate, 'ridge'>, number>;
}
export interface Case extends Predictors {
  id: string;
  origin: string;
  target: string;
  h: Horizon;
  actual: number;
  trades: number;
  predictions: Record<Model, number>;
}

/** All inputs are filtered by calendar date, independently of the target or its observation. */
export function predictors(series: Point[], origin: string, h: Horizon): Predictors {
  const train = series.filter(p => p.d < origin).sort((a, b) => a.d.localeCompare(b.d));
  const last = train.at(-1)!;
  const target = shift(origin, h);
  const logged = train.map(p => ({ ...p, logPrice: Math.log(p.vwap / last.vwap) }));
  const recent = (days: number) => logged.filter(p => p.d >= shift(origin, -days));
  const recentMean = (days: number, minimum: number) => {
    const rows = recent(days);
    return rows.length >= minimum ? mean(rows.map(p => p.logPrice)) : 0;
  };
  const mean3 = recentMean(3, 2);
  const mean7 = recentMean(7, 4);
  const rows = recent(14);
  let trend = 0;
  if (rows.length >= 8 && daysBetween(rows.at(-1)!.d, rows[0].d) >= 10) {
    const x = rows.map(p => daysBetween(p.d, last.d));
    const xMean = mean(x), yMean = mean(rows.map(p => p.logPrice));
    const slope = rows.reduce((sum, p, i) => sum + (x[i] - xMean) * (p.logPrice - yMean), 0)
      / x.reduce((sum, value) => sum + (value - xMean) ** 2, 0);
    trend = clamp(0.25 * slope * daysBetween(target, last.d), 0.15);
  }
  const weekday = logged.findLast(p => p.d >= shift(origin, -14) && daysBetween(target, p.d) % 7 === 0);
  const weekdayAdjustment = clamp((weekday?.logPrice ?? 0) * 0.25, 0.15);
  const previous = logged.find(p => p.d === shift(last.d, -1));
  const fixed = { last: last.vwap, mean3: last.vwap * Math.exp(mean3), mean7: last.vwap * Math.exp(mean7),
    blend3: last.vwap * Math.exp(mean3 * 0.5), damped14: last.vwap * Math.exp(trend),
    weekdayBlend: last.vwap * Math.exp(weekdayAdjustment) };
  return { last: last.vwap, fixed, features: [mean3, mean7, trend, weekdayAdjustment, -(previous?.logPrice ?? 0)].map(v => clamp(v, 0.25)) };
}

interface Ridge {
  center: number[];
  scale: number[];
  coefficients: number[];
  intercept: number;
  count: number;
  targetDays: number;
}

/** Positive definite ridge normal equations. The intercept is handled by centering. */
function solve(matrix: number[][], response: number[]): number[] {
  const n = response.length;
  const augmented = matrix.map((row, i) => [...row, response[i]]);
  for (let i = 0; i < n; i++) {
    const pivot = augmented[i][i];
    for (let j = i; j <= n; j++) augmented[i][j] /= pivot;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = augmented[k][i];
      for (let j = i; j <= n; j++) augmented[k][j] -= factor * augmented[i][j];
    }
  }
  return augmented.map(row => row[n]);
}

export function fitRidge(cases: Case[], origin: string, h: Horizon): Ridge | null {
  const through = shift(origin, -2);
  const first = shift(through, -55);
  const train = cases.filter(c => c.h === h && c.target >= first && c.target <= through && c.trades >= 5);
  const targetDays = new Set(train.map(c => c.target)).size;
  if (train.length < 150 || targetDays < 14) return null;
  const n = train.length, dimension = train[0].features.length;
  const center = Array.from({ length: dimension }, (_, i) => mean(train.map(c => c.features[i])));
  const scale = center.map((m, i) => Math.sqrt(mean(train.map(c => (c.features[i] - m) ** 2))) || 1);
  const y = train.map(c => clamp(Math.log(c.actual / c.last), 0.25));
  const intercept = mean(y);
  const x = train.map(c => c.features.map((v, i) => (v - center[i]) / scale[i]));
  const matrix = center.map((_, i) => center.map((__, j) =>
    x.reduce((sum, row) => sum + row[i] * row[j], 0) / n + (i === j ? 0.05 : 0)));
  const response = center.map((_, i) => x.reduce((sum, row, j) => sum + row[i] * (y[j] - intercept), 0) / n);
  return { center, scale, coefficients: solve(matrix, response), intercept, count: n, targetDays };
}

export function predictRidge(p: Predictors, fit: Ridge | null): number {
  if (!fit) return p.last;
  const adjustment = fit.intercept + p.features.reduce((sum, v, i) =>
    sum + (v - fit.center[i]) / fit.scale[i] * fit.coefficients[i], 0);
  return p.last * Math.exp(clamp(adjustment, 0.15));
}

export const error = (c: Case, model: Model) => Math.abs(c.predictions[model] / c.actual - 1) * 100;
function percentile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q, lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
}
function groups<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const results = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row), existing = results.get(k);
    if (existing) existing.push(row);
    else results.set(k, [row]);
  }
  return results;
}

export function score(cases: Case[], model: Model) {
  if (!cases.length) throw new Error('No evaluation cases');
  const byItem = groups(cases, c => c.id), byDate = groups(cases, c => c.target);
  const errors = cases.map(c => error(c, model));
  const perItem = [...byItem].map(([id, rows]) => ({ id, count: rows.length, mape: mean(rows.map(c => error(c, model))),
    lastMape: mean(rows.map(c => error(c, 'last'))) }));
  return { count: cases.length, items: byItem.size, dates: byDate.size, mape: mean(errors),
    itemMape: mean(perItem.map(s => s.mape)), median: percentile(errors, 0.5), p90: percentile(errors, 0.9),
    itemWins: perItem.filter(s => s.mape < s.lastMape - 1e-9).length,
    dateWins: [...byDate.values()].filter(rows => mean(rows.map(c => error(c, model))) < mean(rows.map(c => error(c, 'last'))) - 1e-9).length,
    perItem };
}

export function selectCandidate(cases: Case[]): Candidate {
  if (!cases.length) return 'last';
  const last = score(cases, 'last');
  if (last.mape === 0 || last.itemMape === 0) return 'last';
  const qualified = CANDIDATES.filter(m => m !== 'last').map(model => ({ model, ...score(cases, model) }))
    .filter(s => s.mape <= last.mape * 0.99 && s.itemMape <= last.itemMape * 0.99);
  return qualified.sort((a, b) => a.mape - b.mape)[0]?.model ?? 'last';
}

/** Circular seven-calendar-day block resampling of paired errors. This is descriptive with few blocks. */
export function pairedRange(cases: Case[], model: Model, reference: Model) {
  const byDate = groups(cases, c => c.target);
  const dates = [...byDate.keys()].sort();
  const span = daysBetween(dates.at(-1)!, dates[0]) + 1;
  const daily = Array.from({ length: span }, (_, i) => {
    const rows = byDate.get(shift(dates[0], i)) ?? [];
    return { sum: rows.reduce((s, c) => s + error(c, model) - error(c, reference), 0), count: rows.length };
  });
  let state = 20261219;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  const deltas = [];
  for (let draw = 0; draw < 2000; draw++) {
    let sum = 0, count = 0;
    for (let offset = 0; offset < span; offset += 7) {
      const start = Math.floor(random() * span);
      for (let j = 0; j < Math.min(7, span - offset); j++) {
        const row = daily[(start + j) % span];
        sum += row.sum; count += row.count;
      }
    }
    if (count) deltas.push(sum / count);
  }
  return { delta: mean(cases.map(c => error(c, model) - error(c, reference))), low: percentile(deltas, 0.025), high: percentile(deltas, 0.975),
    calendarDays: span, rounds: deltas.length };
}
