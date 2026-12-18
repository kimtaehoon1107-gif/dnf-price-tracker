import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 실제 페이지의 표시 로직을 실행해 데이터가 바뀌어도 결론이 고정되지 않게 한다.
const html = readFileSync(new URL('../web/analysis.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
const item = (vr: number, significant = false) => ({
  item_name: '검정 종목', vr, significant, bars: 40, per_bar: 10,
  from: '2026-09-06T00:00:00Z', to: '2026-09-07T15:00:00Z',
  z: vr < 1 ? -3 : 3, p: 0.003, adjustedP: significant ? 0.03 : 0.1,
});

async function render(rows: ReturnType<typeof item>[], forecasts: unknown[] = [], extra = {}, now = Date.now()) {
  const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)]
    .map((m) => [m[1], { textContent: '', innerHTML: '' }]));
  const data = {
    builtAt: '2026-09-08T14:00:00Z',
    meta: { lo: '2026-08-08', items: 68, trades: 40000, depletion_qty: 123 },
    randomWalk: {
      total: rows.length, candidates: 34, minBars: 30, q: 2,
      medianVr: rows.length ? rows[0].vr : null, items: rows,
      significant: rows.filter((r) => r.significant).length,
      negative: rows.filter((r) => r.significant && r.vr < 1).length,
      positive: rows.filter((r) => r.significant && r.vr > 1).length,
      thickness: [], excluded: [{ item_name: '공백 종목', bars: 12, reason: '연속 관측 부족' }],
    },
    items: forecasts,
    weekdaySample: { item_count: 4, minHistoryDays: 14, minTrades: 25, mde: 4 },
    health: { global_uptime24: null, checks24: 0, item_uptime24: null, item_checks24: 0 },
    ...extra,
  };
  await vm.runInNewContext(script, {
    fetch: async () => ({ ok: true, json: async () => data }),
    document: { body: {}, getElementById: (id: string) => {
      assert(nodes.has(id), `없는 표시 요소: ${id}`);
      return nodes.get(id);
    } },
    getComputedStyle: () => ({ getPropertyValue: () => '#123456' }),
    setInterval: () => 0,
    Date: class extends Date { static now() { return now; } },
    console: { error: (error: unknown) => { throw error; } },
  });
  return (id: string) => nodes.get(id)!.textContent + nodes.get(id)!.innerHTML;
}

const empty = await render([]);
assert.match(empty('vr-verdict'), /검정 결과를 제시할 수 없습니다/);
assert.match(empty('fc-summary'), /평가할 관측이 아직 없습니다/);
assert.match(empty('vr-excluded'), /연속 관측 부족/);
assert.doesNotMatch(empty('analysis-status'), /평균회귀합니다|NaN|undefined/);

const insignificant = await render([item(0.6)]);
assert.match(insignificant('vr-verdict'), /유의한 단기 신호를 확인하지 못했습니다/);
const negative = await render([item(0.6, true)]);
assert.match(negative('vr-verdict'), /단기 반전 신호/);
assert.doesNotMatch(negative('vr-verdict'), /매수는 유리|0.7%|평균회귀합니다/);
assert.match(negative('vr-verdict'), /장기 평균회귀와 실제 매수 판단의 유용성은 아직 검증하지 않았습니다/, '가장 흔한 오독에 대한 한계는 결론 바로 옆에 둠');
const positive = await render([item(1.3, true)]);
assert.match(positive('vr-verdict'), /단기 지속 신호/);
const mixed = await render([item(0.6, true), item(1.3, true)]);
assert.match(mixed('vr-verdict'), /반전과 지속 신호가 함께/);

const scored = await render([], [
  { fc: { backtest: [{ horizonDays: 1, count: 1, mape: 0, naiveMape: 10, coverage: 100 }] } },
  { fc: { backtest: [{ horizonDays: 1, count: 9, mape: 20, naiveMape: 10, coverage: 0 }] } },
]);
assert.match(scored('fc-summary'), /18%/);
assert.match(scored('fc-horizons'), /-80\.0%/);
assert.match(scored('fc-summary'), /naive 오차가 더 작았습니다/);
assert.match(scored('analysis-overview'), /최근가 유지 오차가 더 작아요/);
assert.match(scored('analysis-overview'), /18%/);
assert.match(scored('analysis-overview'), /10%/);
assert.match(scored('band-horizons'), /<td class="num"><b>-<\/b><\/td>/, '범위 평가가 없으면 비워 둠');
const banded = await render([], [
  { band: { backtest: [{ horizonDays: 1, count: 3, coverage: 100 }, { horizonDays: 7, count: 0, coverage: null }] } },
  { band: { backtest: [{ horizonDays: 1, count: 1, coverage: 0 }] } },
]);
assert.match(banded('band-horizons'), /<b>75%<\/b>/, '범위 커버리지도 평가 건수로 가중');
const pipeline = await render([], [], {
  collection: { last_success: new Date().toISOString(), stale: ['지연 종목'] },
  quality: { checkedAt: '2026-09-09T00:00:00Z', refreshedAt: '2026-09-08T23:02:00Z',
    from: '2026-08-09T14:00:00Z', through: '2026-09-08T23:00:00Z', bars: 123, mismatches: 0 },
});
assert.match(pipeline('pipeline-detail'), /원본 대조 통과/);
assert.match(pipeline('pipeline-detail'), /개별 지연 1종/);
assert.match(pipeline('built'), /페이지 생성/);
assert.doesNotMatch(pipeline('qty-limit'), /최근 7일|123개/);
assert.match(pipeline('qty-limit'), /합계는 표시하지 않습니다/);
assert.match(empty('pipeline-status'), /수집 기록 확인 불가/);
assert.match(empty('pipeline-status'), /오래된 분석 또는 기준 기록 없음/);
const old = await render([], [], { quality: { refreshedAt: new Date(Date.now()-91*60000).toISOString(),
  maxAgeMinutes: 90, mismatches: 0, bars: 5 } });
assert.match(old('pipeline-status'), /오래된 분석/);
const fresh = await render([], [], { priceAsOf: new Date().toISOString(), quality: { refreshedAt: new Date().toISOString(),
  maxAgeMinutes: 90, mismatches: 0, bars: 5, pendingTrades: 7, pendingBars: 1 } });
assert.doesNotMatch(fresh('pipeline-status'), /오래된 분석/);
assert.match(fresh('pipeline-detail'), /과거 체결 7건·1봉은 다음 집계 대기/);

// 정적 페이지가 한 시간 동안 유지돼도 빌드 당시 정상 수집을 지연으로 바꾸지 않는다.
const snapshot = Date.parse('2026-09-19T07:05:00Z');
const iso = (minutes: number) => new Date(snapshot - minutes * 60000).toISOString();
const statusData = {
  builtAt: iso(-2), priceAsOf: iso(0),
  collection: { last_success: iso(1), stale: [] },
  quality: { refreshedAt: iso(3), maxAgeMinutes: 90, mismatches: 0, bars: 5 },
};
const hourLater = await render([], [], statusData, snapshot + 60 * 60000);
assert.match(hourLater('pipeline-status'), /빌드 당시: 수집 지연 없음 · 집계 지연 없음/);
assert.match(hourLater('pipeline-status'), /표시 데이터 60분 경과/);
assert.doesNotMatch(hourLater('pipeline-status'), /오래된 분석|수집 상태 확인 필요/);
assert.match(hourLater('archive-status'), /B 확인 불가 \/ C 확인 불가/);
const withArchive = await render([], [], { ...statusData, archiveVerifiedAt: { B: iso(25 * 60), C: iso(27 * 60) } }, snapshot);
assert.match(withArchive('archive-status'), /B .*KST · 25시간 경과 \/ C .*KST · 27시간 경과/);
const aged = await render([], [], statusData, snapshot + 91 * 60000);
assert.match(aged('pipeline-status'), /빌드 당시: 수집 지연 없음/);
assert.match(aged('pipeline-status'), /⚠ 오래된 분석/);
const delayed = await render([], [], { ...statusData,
  collection: { last_success: iso(21), stale: ['지연 종목'] },
  quality: { ...statusData.quality, refreshedAt: iso(91), mismatches: 1 },
}, snapshot);
assert.match(delayed('pipeline-status'), /빌드 당시: 수집 지연 · 집계 지연 · 원본 대조 불일치/);
const boundary = await render([], [], { ...statusData,
  collection: { last_success: iso(20), stale: [] },
}, snapshot);
assert.match(boundary('pipeline-status'), /수집 지연 없음/);
const invalid = await render([], [], { ...statusData,
  collection: { last_success: 'invalid', stale: [] },
}, snapshot);
assert.match(invalid('pipeline-status'), /수집 기록 확인 불가/);
const cards = await render([], [], { weekdayTrends: { groups: [
  { basis: 'ask0', candidates: 34, eligibleItems: 0, maxWeeks: 0, points: Array.from({length:7}, (_,i) => ({k:i+1,price:null})) },
  { basis: 'askMax', candidates: 34, eligibleItems: 2, maxWeeks: 4, points: Array.from({length:7}, (_,i) => ({k:i+1,price:i===3?95:100})) },
] } });
assert.match(cards('pending-line'), /요일별 가격 트렌드/);
assert.match(cards('pending-line'), /카드 0업 0\/34종 · 카드 맥스업 2\/34종/);
assert.match(cards('pending-line'), /최대 4\/4주/);
assert.doesNotMatch(cards('pending-line'), /NaN|undefined/);
assert.match(empty('pending-line'), /집계 전/, '요일 트렌드 자료가 없어도 문장이 깨지지 않음');
console.log('분석 표시 테스트 통과');
