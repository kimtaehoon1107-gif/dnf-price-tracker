import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fetchPublic } from '../src/public-fetch.ts';
import { checkForecastPreprocessing } from '../src/daily-forecast-input.ts';
import { forecast, rollingForecasts, scoreForecasts, type Point } from '../src/forecast.ts';
import { MODELS, daysBetween, fitRidge, pairedRange, predictRidge, predictors, score, selectCandidate, shift,
  type Case, type Horizon, type Model } from '../src/forecast-improvement.ts';

const ROOT = 'docs/evidence/forecast-improvement-20261219';
const BASE = 'https://kimtaehoon1107-gif.github.io/dnf-price-tracker/';
const HORIZONS: Horizon[] = [1, 7];
const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const kstDay = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const getBytes = async (path: string) => {
  const response = await fetchPublic(BASE + path, 30000, { headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
};
const LABELS: Record<Model, string> = { existing: '기존 추세+요일', last: '최근가 유지', mean3: '최근 3일 기하평균',
  mean7: '최근 7일 기하평균', blend3: '최근가·3일 평균 혼합', damped14: '감쇠 14일 추세', weekdayBlend: '같은 요일 25% 조정', ridge: '공동 Ridge' };
interface Item { id: string; name: string; category: string; display: boolean; daily: Point[]; sourceSha256: string; publishedBacktest: any[] | null }
interface Snapshot {
  builtAt: string; priceAsOf: string; through: string; before: string; summarySha256: string;
  sourceMain: string; cleaning: { version: string; timezone: string }; quality: any; items: Item[];
}

async function capture(): Promise<Snapshot> {
  const summaryBytes = await getBytes('data/summary.json');
  const s = JSON.parse(summaryBytes.toString('utf8'));
  checkForecastPreprocessing(s.cleaning);
  assert.equal(s.quality.stale, false);
  assert.equal(s.quality.mismatches, 0);
  const before = [kstDay(s.priceAsOf), kstDay(s.quality.through)].sort()[0];
  const age = Date.now() - Date.parse(s.priceAsOf);
  assert(age >= 0 && age <= 3 * 3600000, '공개 시세 최신성 확인 실패');
  const candidates = s.items.filter((x: any) => x.price_basis === 'trade');
  const items: Item[] = [];
  for (let i = 0; i < candidates.length; i += 6) {
    const batch = await Promise.all(candidates.slice(i, i + 6).map(async (item: any): Promise<Item> => {
      const bytes = await getBytes(`data/series/${item.item_id}.json`);
      const series = JSON.parse(bytes.toString('utf8'));
      assert.equal(series.completeBefore, before);
      assert.equal(series.priceBasis, 'trade');
      assert.equal(series.distribution?.asOf, s.priceAsOf);
      const daily = series.daily.filter((p: Point) => p.d < before).map(({ d, vwap, n }: Point) => ({ d, vwap, n }));
      assert(daily.every((p: Point, index: number) => Number.isFinite(p.vwap) && p.vwap > 0 && Number.isInteger(p.n) && p.n > 0
        && (index === 0 || daily[index - 1].d < p.d)), item.item_name);
      return { id: item.item_id, name: item.item_name, category: item.category, display: !!item.fc,
        daily, sourceSha256: hash(bytes), publishedBacktest: item.fc?.backtest ?? null };
    }));
    items.push(...batch);
  }
  assert.deepEqual(await getBytes('data/summary.json'), summaryBytes, '공개 배포가 바뀌었으므로 입력을 다시 읽어야 합니다.');
  return { builtAt: s.builtAt, priceAsOf: s.priceAsOf, through: s.quality.through, before, summarySha256: hash(summaryBytes),
    sourceMain: execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' }).trim(),
    cleaning: { version: s.cleaning.version, timezone: s.cleaning.timezone }, quality: s.quality, items };
}

const readSnapshot = (path: string) => JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as Snapshot;
const caseKey = (c: Pick<Case, 'origin' | 'h'>) => `${c.origin}/${c.h}`;
function evaluateSnapshot(input: Snapshot) {
  checkForecastPreprocessing(input.cleaning);
  assert(input.quality.mismatches === 0 && input.quality.stale === false);
  const market = new Map(input.items.map(i => [i.id, i.daily]));
  const rows: Case[] = [];
  for (const item of input.items) {
    const actuals = new Map(item.daily.map(p => [p.d, p]));
    const oldRows = rollingForecasts(item.daily, market);
    if (item.display) for (const h of HORIZONS) {
      const expected = item.publishedBacktest!.find(row => row.horizonDays === h);
      const recomputed = scoreForecasts(oldRows.filter(row => row.horizonDays === h));
      assert.equal(recomputed.count, expected.count, `${item.name} ${h} count`);
      for (const metric of ['mape', 'naiveMape', 'coverage'] as const) {
        if (expected[metric] === null) assert.equal(recomputed[metric], null);
        else assert(Math.abs(recomputed[metric]! - expected[metric]) < 1e-8, `${item.name} ${h} ${metric}`);
      }
    }
    for (const c of oldRows) {
      const h = c.horizonDays as Horizon;
      const p = predictors(item.daily, c.origin, h);
      assert.equal(c.naive, p.last);
      assert(c.d < input.before && daysBetween(c.d, c.origin) === h);
      rows.push({ ...p, id: item.id, origin: c.origin, target: c.d, h, actual: c.actual, trades: actuals.get(c.d)!.n,
        predictions: { existing: c.mid, ...p.fixed, ridge: p.last } });
    }
  }
  rows.sort((a, b) => a.origin.localeCompare(b.origin) || a.h - b.h || a.id.localeCompare(b.id));
  const fits = new Map<string, ReturnType<typeof fitRidge>>();
  for (const row of rows) {
    const key = caseKey(row);
    if (!fits.has(key)) fits.set(key, fitRidge(rows, row.origin, row.h));
    row.predictions.ridge = predictRidge(row, fits.get(key)!);
    assert(Object.values(row.predictions).every(v => Number.isFinite(v) && v > 0));
  }
  const firstHoldoutOrigin = shift(input.before, -28);
  const lastDevTarget = shift(firstHoldoutOrigin, -2);
  const displayIds = new Set(input.items.filter(i => i.display).map(i => i.id));
  const scored = HORIZONS.map(h => {
    const all = rows.filter(row => row.h === h);
    const development = all.filter(row => row.target <= lastDevTarget);
    const holdout = all.filter(row => row.origin >= firstHoldoutOrigin);
    assert(development.length && holdout.length);
    assert(development.every(c => c.origin < firstHoldoutOrigin));
    const selected = selectCandidate(development);
    const scores = (cases: Case[]) => Object.fromEntries(MODELS.map(m => [m, score(cases, m)]));
    const selectedScore = score(holdout, selected), lastScore = score(holdout, 'last');
    const reliable = holdout.filter(c => c.trades >= 5);
    return { h, selected, development: scores(development), holdout: scores(holdout),
      excludedBoundaryCases: all.length - development.length - holdout.length,
      all: scores(all), siteReproduction: scores(all.filter(c => displayIds.has(c.id))),
      holdoutFiveTrades: reliable.length ? scores(reliable) : null,
      holdoutSiteItems: scores(holdout.filter(c => displayIds.has(c.id))),
      rangeVsLast: pairedRange(holdout, selected, 'last'), rangeVsExisting: pairedRange(holdout, selected, 'existing'),
      relativeVsLast: (lastScore.mape - selectedScore.mape) / lastScore.mape * 100,
      developmentTargets: [...new Set(development.map(c => c.target))].sort(),
      holdoutTargets: [...new Set(holdout.map(c => c.target))].sort(),
      ridgeFitCount: [...fits].filter(([k, fit]) => k.endsWith(`/${h}`) && fit !== null).length,
      holdoutRidgeFitOrigins: [...new Set(holdout.map(c => c.origin))].filter(d => fits.get(`${d}/${h}`) !== null).length };
  });
  return { firstHoldoutOrigin, lastDevTarget, scored, rows };
}

function futureSnapshot(input: Snapshot, evaluation: ReturnType<typeof evaluateSnapshot>) {
  const generatedAt = new Date().toISOString(), origin = kstDay(generatedAt);
  // Future forecasts must be genuinely made before their target, from the current completed day snapshot.
  assert.equal(origin, input.before, '입력 날짜가 오늘과 달라 미래 기록을 만들 수 없습니다.');
  assert.equal(kstDay(input.priceAsOf), origin);
  const market = new Map(input.items.map(i => [i.id, i.daily]));
  const fits = HORIZONS.map(h => fitRidge(evaluation.rows, origin, h));
  const forecasts = input.items.flatMap(item => {
    const old = forecast(item.daily, market, 7, origin);
    if (!old) return [];
    return HORIZONS.map((h, i) => {
      const p = predictors(item.daily, origin, h);
      const model = evaluation.scored.find(s => s.h === h)!.selected;
      const predictions = { existing: old.points[h - 1].mid, ...p.fixed, ridge: predictRidge(p, fits[i]) };
      return { id: item.id, name: item.name, h, target: shift(origin, h), last: p.last, model,
        predictions: { existing: predictions.existing, last: predictions.last, candidate: predictions[model] } };
    });
  });
  return { generatedAt, origin, inputAsOf: input.priceAsOf, forecasts };
}

function writeReport(input: Snapshot, result: ReturnType<typeof evaluateSnapshot>, hashes: Record<string, string>, future: ReturnType<typeof futureSnapshot> | null) {
  const fmt = (n: number) => n.toFixed(3) + '%';
  const lines = ['# 평균 거래가 예측 개선 결과 (2026-12-19)', '',
    `- 자료 기준 ${input.priceAsOf}, 완료 일봉 ${input.before} 이전. 체결가 ${input.items.length}종, ${input.items.reduce((n, i) => n + i.daily.length, 0).toLocaleString()}개 일봉.`,
    `- 공개 summary 전후 동일, 불일치 ${input.quality.mismatches}, stale ${input.quality.stale}. 공개 정제 규칙 ${input.cleaning.version}, 시각대 ${input.cleaning.timezone}.`,
    `- 개발 목표일 ${result.lastDevTarget}까지, 검증 발행일 ${result.firstHoldoutOrigin}부터. +1일과 +7일 뒤 하루 VWAP의 실제 관측 가격을 비교했다.`,
    `- 입력 SHA-256 \`${hashes.input}\`, 압축 입력 SHA-256 \`${hashes.compressed}\`, 공개 summary SHA-256 \`${input.summarySha256}\`.`,
    `- 코드 SHA-256 \`${hashes.code}\`, 입력 시점의 main \`${input.sourceMain}\`.`,
    '', '## 1. 전체 이력의 기존 사이트 결과 재현', '', '|발행일 이후|품목|사례|기존 MAPE|최근가 유지 MAPE|', '|---|---:|---:|---:|---:|',
    ...result.scored.map(s => `|${s.h}일|${s.siteReproduction.existing.items}|${s.siteReproduction.existing.count}|${fmt(s.siteReproduction.existing.mape)}|${fmt(s.siteReproduction.last.mape)}|`), '',
    '표시 대상의 품목별 기존 오차·기준선·포함률·건수까지 공개 summary와 수치 대조했다. 아래 개발·검증에서는 현재 표시 대상에 한정하지 않고 과거 각 원점의 조건을 충족한 전체 품목을 사용한다.', ''];
  for (const s of result.scored) {
    lines.push(`## ${s.h}일 뒤 예측`, '',
      `개발 목표일 ${s.developmentTargets[0]}~${s.developmentTargets.at(-1)} (${s.development.existing.count}건), 선택 모델 **${LABELS[s.selected]}**.`,
      `검증 목표일 ${s.holdoutTargets[0]}~${s.holdoutTargets.at(-1)} (${s.holdout.existing.dates}일, ${s.holdout.existing.items}종, ${s.holdout.existing.count}건). 경계에서 개발·검증 어느 쪽에도 들어가지 않는 평가 ${s.excludedBoundaryCases}건.`, '',
      '| 모델 | 개발 MAPE | 개발 품목 동일 비중 | 검증 MAPE | 검증 품목 동일 비중 | 검증 중앙 오차 | 검증 90분위 오차 | 최근가보다 나은 품목 / 날짜 |',
      '|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const model of MODELS) { const d = s.development[model], v = s.holdout[model]; lines.push(`|${LABELS[model]}${model === s.selected ? ' (선택)' : ''}|${fmt(d.mape)}|${fmt(d.itemMape)}|${fmt(v.mape)}|${fmt(v.itemMape)}|${fmt(v.median)}|${fmt(v.p90)}|${v.itemWins}/${v.items}종 · ${v.dateWins}/${v.dates}일|`); }
    lines.push('', `선택 모델의 최근가 기준 절대 오차 차이 ${s.rangeVsLast.delta.toFixed(3)}%p, 7일 블록 재표집 참고 범위 [${s.rangeVsLast.low.toFixed(3)}, ${s.rangeVsLast.high.toFixed(3)}]%p. 기존 모델 대비 ${s.rangeVsExisting.delta.toFixed(3)}%p, 범위 [${s.rangeVsExisting.low.toFixed(3)}, ${s.rangeVsExisting.high.toFixed(3)}]%p. 음수는 오차 감소.`, '');
    if (s.holdoutFiveTrades) lines.push(`실제 거래 5건 이상 민감도 (${s.holdoutFiveTrades.last.count}건): 기존 ${fmt(s.holdoutFiveTrades.existing.mape)}, 최근가 유지 ${fmt(s.holdoutFiveTrades.last.mape)}, 선택 ${fmt(s.holdoutFiveTrades[s.selected].mape)}.`, '');
    lines.push(`현재 사이트 예측 표시 품목에 한정한 검증 (${s.holdoutSiteItems.last.count}건): 기존 ${fmt(s.holdoutSiteItems.existing.mape)}, 최근가 유지 ${fmt(s.holdoutSiteItems.last.mape)}, 선택 ${fmt(s.holdoutSiteItems[s.selected].mape)}.`, '');
    if (s.relativeVsLast > 0 && s.rangeVsLast.high < 0 && s.holdout[s.selected].itemMape < s.holdout.last.itemMape) {
      lines.push('선택 모델은 이 검증기간에서 최근가 유지보다 사례 가중·품목 동일 비중 오차가 낮았고 블록 참고 범위도 0 아래였다. 이후 실제 발행 검증이 필요하다.', '');
    } else if (s.selected === 'last') lines.push('개발에서 최근가 유지보다 두 기준을 함께 개선한 후보가 없었다. 선택 규칙은 최근가 유지를 유지했다.', '');
    else lines.push('선택 모델의 최근가 유지 대비 일반화된 우위는 확인하지 못했다. 품목별 오차와 짧은 검증 기간을 고려한다.', '');
  }
  lines.push('## 검증의 한계', '', '- 이후 데이터는 매 원점의 학습과 개발 후보 선택에서 배제했다. Ridge에는 목표일 종료 후 하루가 지난 실제값만 들어간다. 후보 유형과 설정은 결과 계산 전 계획에 고정했다.',
    '- 검증도 이미 수집된 공개 완료 일봉의 재구성이다. 백필로 정정된 과거 거래가 포함될 수 있어 당시 고정했던 발행 예측의 실측 성적은 별개다. 중첩 예측, 시장 공통 충격, 짧은 목표일 수 때문에 독립 표본에 근거한 유의성 주장에 사용하지 않는다.',
    '- 예측 구간·매매 수익·실제 체결 가능성은 이번 비교 범위에서 제외했다. 전체 기간의 최저 후보를 다시 선택하지 않는다.',
    '- 운영 예측 규약 및 R2 발행 원장은 이전 상태로 유지한다.', '');
  if (future) lines.push('## 미래 발행 기록', '', `${future.generatedAt}에 ${future.forecasts.length}개 비교 예측을 생성했다. 목표일 ${[...new Set(future.forecasts.map(f => f.target))].join(', ')}. 실제값은 목표일 종료 후 하루 이상 지난 정상 빌드에서 별도로 대조할 수 있다.`, '');
  lines.push('재현: `node --no-warnings scripts/evaluate-forecast-improvement.ts --replay docs/evidence/forecast-improvement-20261219/input.json.gz`', '');
  return lines.join('\n');
}

const replay = process.argv[2] === '--replay';
mkdirSync(ROOT, { recursive: true });
const input = replay ? readSnapshot(process.argv[3]) : await capture();
const inputBytes = Buffer.from(JSON.stringify(input));
const compressed = gzipSync(inputBytes, { level: 9 });
const hashes = { input: hash(inputBytes), compressed: hash(compressed), code: hash(Buffer.concat([
  'src/forecast.ts', 'src/forecast-improvement.ts', 'scripts/evaluate-forecast-improvement.ts'].map(f => readFileSync(f)))) };
const result = evaluateSnapshot(input);
// Replay is a read-only reproduction of the historical scores; it cannot manufacture a future forecast.
const future = replay ? null : futureSnapshot(input, result);
const report = writeReport(input, result, hashes, future);
if (replay) console.log(JSON.stringify({ inputSha256: hashes.input, scores: result.scored.map(s => ({ h: s.h, selected: s.selected,
  development: s.development[s.selected].mape, holdout: s.holdout[s.selected].mape, last: s.holdout.last.mape, existing: s.holdout.existing.mape })) }, null, 2));
else {
  writeFileSync(join(ROOT, 'input.json.gz'), compressed, { flag: 'wx' });
  writeFileSync(join(ROOT, 'evaluation.json.gz'), gzipSync(Buffer.from(JSON.stringify({ ...result, hashes })), { level: 9 }), { flag: 'wx' });
  writeFileSync(join(ROOT, 'future.json'), JSON.stringify({ ...future, hashes }, null, 2) + '\n', { flag: 'wx' });
  writeFileSync('docs/forecast-improvement-results-2026-12-19.md', report, { flag: 'wx' });
  console.log(report);
}
