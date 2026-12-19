import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync,readFileSync,writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { shift } from '../src/forecast-improvement.ts';

const ROOT = 'docs/evidence/forecast-improvement-20261219';
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const validPrice = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const day = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
const mean = (values: number[]) => values.length ? values.reduce((sum,v) => sum + v, 0) / values.length : null;

/** Use only the v1 actuals that were fixed once and the forecasts frozen before the target. */
export function settleComparison(original: any, supplement: any, ledger: any, target: string) {
  const spec = supplement.targets.find((s: any) => s.target === target);
  assert(spec, '사전에 고정한 목표일만 채점할 수 있습니다.');
  assert.equal(original.origin, supplement.origin);
  assert.equal(original.hashes.input, supplement.inputSha256);
  assert.equal(target, shift(original.origin, spec.h));
  for (const timestamp of [original.generatedAt, supplement.recordedAt, supplement.v1InitialArtifact.generatedAt]) {
    assert(day(timestamp) === original.origin && Date.parse(timestamp) < Date.parse(`${target}T00:00:00+09:00`));
  }
  assert.equal(ledger.version, supplement.v1InitialArtifact.version);
  const settleFrom = shift(target, 2);
  assert(Number.isFinite(Date.parse(ledger.generatedAt)), '평가 생성 시각 누락');
  if (day(ledger.generatedAt) < settleFrom) return { status: 'pending', target, settleFrom, reason: '실측 확정 가능 날짜 이전' };

  const expected = new Set<string>(spec.v1IssuedIds);
  assert.equal(expected.size, spec.v1IssuedIds.length);
  const matching = (r: any) => r.origin === original.origin && r.h === spec.h && r.target === target;
  const fixedRows = ledger.rows.filter(matching), excluded = ledger.excluded.filter(matching), pending = ledger.pending.filter(matching);
  const accounted = [...fixedRows, ...excluded, ...pending];
  assert.equal(new Set(accounted.map((r: any) => r.id)).size, accounted.length, '동일 발행·목표 품목 중복');
  assert.deepEqual(accounted.map((r: any) => r.id).sort(), [...expected].sort(), '최초 발행 목록과 비교 결과 불일치');
  if (pending.length) return { status:'pending',target,settleFrom,reason:'원장 실측 확정 대기',pending:pending.length };

  const initial = original.forecasts.filter((r: any) => r.h === spec.h && r.target === target);
  const ridge = supplement.forecasts.filter((r: any) => r.h === spec.h && r.target === target);
  const byId = new Map<string, any>(initial.map((r: any) => [r.id,r]));
  const ridgeById = new Map<string, any>(ridge.map((r: any) => [r.id,r]));
  assert.equal(byId.size, initial.length);
  assert.equal(ridgeById.size, ridge.length);
  assert.deepEqual([...ridgeById.keys()].sort(), [...byId.keys()].sort());
  assert.equal([...expected].filter(id => byId.has(id)).length, spec.matchedAtFreeze);
  const unmatched = [...expected].filter(id => !byId.has(id));
  const rows = fixedRows.flatMap((r: any) => {
    const p = byId.get(r.id);
    if (!p) return [];
    const values = { existing: p.predictions.existing, ets: r.values.ets_level, ridge: ridgeById.get(r.id).ridge,
      last: p.predictions.last, selected: p.predictions.candidate, v1Existing: r.values.existing, v1Last: r.values.last };
    assert(validPrice(r.actual) && Object.values(values).every(validPrice), `${r.id} 유효 가격 검사`);
    if (spec.h === 1) assert.equal(values.selected, values.ridge);
    if (spec.h === 7) assert.equal(values.selected, values.last);
    return [{ id:r.id, name:r.name, actual:r.actual, values, selectedModel:p.model,
      ape:Object.fromEntries(Object.entries(values).map(([model,value]) => [model, Math.abs(value / r.actual - 1) * 100])) }];
  });
  const models = ['existing','ets','ridge','last','selected','v1Existing','v1Last'];
  const scores = Object.fromEntries(models.map(model => [model, { mape:mean(rows.map((r: any) => r.ape[model])),
    winsVsLast:rows.filter((r: any) => r.ape[model] < r.ape.last - 1e-9).length }]));
  return { status:'settled',target,origin:original.origin,h:spec.h,settleFrom,actualEvaluationAt:ledger.generatedAt,
    frozenAt:{existing:original.generatedAt,ridge:supplement.recordedAt,v1IssueConfirmedBy:supplement.v1InitialArtifact.generatedAt},
    expectedV1:expected.size,matchedAtFreeze:spec.matchedAtFreeze,matchedScored:rows.length,unmatched,
    excluded:excluded.map((r: any) => ({id:r.id,name:r.name,reason:r.reason})),scores,rows,
    note:'ETS와 v1 비교값은 실제 사전 발행 원장의 예측입니다. 기존 사이트 및 Ridge는 같은 완료일의 별도 스냅샷에서 더 늦게 고정했습니다. 동일 품목·목표일·고정 실측으로 비교하지만 입력 시각은 다릅니다. 7일 Ridge는 추가 탐색 후보이며 원래 선택 모형은 최근가 유지입니다.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [target, source, output, runId, artifactId, zipSha256] = process.argv.slice(2);
  assert(target && source && output && /^\d+$/.test(runId) && /^\d+$/.test(artifactId) && /^[a-f0-9]{64}$/i.test(zipSha256),
    '사용법: node scripts/settle-forecast-improvement.ts <목표일> <evaluation.json> <결과.json> <runId> <artifactId> <zipSha256>');
  if (existsSync(output)) {
    const saved = JSON.parse(readFileSync(output,'utf8'));
    assert(saved.status === 'settled' && saved.target === target);
    console.log(JSON.stringify({status:'already-settled',target,matchedScored:saved.matchedScored,scores:saved.scores}));
  } else {
    const originalText = readFileSync(`${ROOT}/future.json`,'utf8');
    const original = JSON.parse(originalText), supplement = JSON.parse(readFileSync(`${ROOT}/future-ridge.json`,'utf8'));
    assert.equal(hash(originalText.replace(/\r\n/g,'\n')), supplement.forecastCanonicalSha256);
    const bytes = readFileSync(source), ledger = JSON.parse(bytes.toString('utf8'));
    assert(Date.parse(ledger.generatedAt) <= Date.now(), '미래의 원장 평가 시각');
    const result = settleComparison(original,supplement,ledger,target);
    if (result.status === 'settled') writeFileSync(output,JSON.stringify({...result,source:{runId,artifactId,zipSha256,evaluationSha256:hash(bytes)}},null,2)+'\n',{flag:'wx'});
    const {rows: _rows,...summary} = result as any;
    console.log(JSON.stringify(summary,null,2));
  }
}
