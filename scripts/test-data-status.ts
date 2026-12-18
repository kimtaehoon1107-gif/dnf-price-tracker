import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as metrics from '../web/metrics.js';
import * as packageUI from '../web/package.js';
import {eventStudyForItem} from '../src/event-study-export.ts';

const elements = new Map<string, { textContent: string; stale: boolean; classList: { toggle: Function } }>();
for (const id of ['data-asof', 'data-freshness', 'watch-item']) {
  const element = { textContent: '', stale: false, classList: { toggle(_name: string, value: boolean) { element.stale = value; } } };
  elements.set(id, element);
}
const context = vm.createContext({
  console, Date, document: { getElementById: (id: string) => id === 'view' ? view : elements.get(id), querySelectorAll: () => [] },
  location: { hash: '#other-item' },
  fetch: (url: string) => url.startsWith('data/series/')
    ? Promise.resolve({ ok: true, json: async () => ({}) }) : new Promise(() => {}),
});
const view = { innerHTML: '' };
const module = new vm.SourceTextModule(readFileSync('web/app.js', 'utf8') +
  '\nexport {renderDataStatus, renderDetail, legendaryObservation, eventStudyHTML, marketQuickCardHTML}; export function fixture(data, mode = "zero") { DATA = data; cardMode = mode; }', { context, importModuleDynamically: () => import('../web/price-distribution.js') });
await module.link((name) => {
  const exports = name.includes('forecast-review.js') ? { itemForecastPanel: () => '', mountForecastReview: () => {} } : name.includes('summary-data.js') ? { loadSummary: () => new Promise(() => {}) } : name.includes('package.js') ? packageUI : metrics;
  return new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context });
});
await module.evaluate();
const now = Date.parse('2026-09-14T06:00:00Z');
const iso = (minutes: number) => new Date(now - minutes * 60000).toISOString();
assert.match(module.namespace.legendaryObservation({captured_at:iso(121)},iso(0)), /마지막 관측.*관측 지연/);
assert.doesNotMatch(module.namespace.legendaryObservation({captured_at:iso(120)},iso(0)), /관측 지연/);
assert.equal(module.namespace.legendaryObservation({captured_at:null},iso(0)), '관측 시각 확인 불가');
const notice = elements.get('data-freshness')!;
module.namespace.fixture({builtAt:'2026-10-28T03:00:00Z'});
const broadcastHTML=module.namespace.eventStudyHTML([{id:'broadcast',name:'퍼스트 서버 D-NOTE 라이브',type:'방송',starts:'2026-10-27',starts_at:'2026-10-27T10:00:00Z',source_url:'https://df.nexon.com/community/news/notice/2928724'}],[],'trade');
assert.match(broadcastHTML,/라이브 방송/);
assert.match(broadcastHTML,/방송 예정 시작/);
assert.match(broadcastHTML,/발표 당일 일봉에는 발표 전 거래도 들어 있어요/);
assert.match(broadcastHTML,/2026\. 10\. 27\. 19:00 KST/,'호스트 시간대와 무관하게 KST 날짜로 표시');
assert.match(broadcastHTML,/19:00 KST/,'UTC 10시는 KST 19시로 표시');
assert.doesNotMatch(broadcastHTML,/20:00|<span>적용<\/span>/,'서버 오픈이나 패치 적용 시각과 구분');
assert.match(broadcastHTML,/기준일 이전 관측 기록 없음/);
const event = { id: 'patch', name: '퍼스트 서버 패치', type: '퍼스트서버', starts: '2026-10-27' };
module.namespace.fixture({builtAt:'2026-11-03T00:00:00Z',weekday:Array.from({length:7},(_,i)=>({k:i+1,ret:0,vol:1}))});
const eventDays = ['2026-10-13','2026-10-14','2026-10-15','2026-10-31','2026-11-01','2026-11-02']
  .map(d => ({d, vwap: d < event.starts ? 100 : 110, qty: 2}));
const patchHTML = module.namespace.eventStudyHTML([event],eventDays,'trade');
assert.match(patchHTML,/이전 10\/13, 10\/14, 10\/15 · 당일부터 10\/31, 11\/01, 11\/02/);
assert.match(patchHTML,/\+10\.00%/,'실제 관측일 표시가 계산을 바꾸지 않는다');
assert.match(module.namespace.eventStudyHTML([event],eventDays.slice(0,4),'trade'),/이전 3\/3일 · 당일부터 1\/3일/);

const savedStudy=JSON.parse(readFileSync('docs/evidence/d-note-20261103/results.json','utf8'));
const broadcast={id:'broadcast',name:'퍼스트 서버 D-NOTE 라이브',type:'방송',starts:'2026-10-27',starts_at:'2026-10-27T10:00:00Z',source_url:'https://df.nexon.com/community/news/notice/2928724'};
const studyHTML=(name:string,basis='trade')=>module.namespace.eventStudyHTML([broadcast],[],basis,
  eventStudyForItem(savedStudy,savedStudy.items.find((x:any)=>x.name===name)?.id??'card'));
const tokenHTML=studyHTML('닳아버린 순례의 증표');
assert.match(tokenHTML,/평소 범위 밖/);assert.match(tokenHTML,/7\.90%/);
assert.match(tokenHTML,/방송 전 24시간 평균으로 바꿔도 평소 범위를 벗어났어요/);
assert.match(tokenHTML,/직후 24시간[\s\S]*?판단 보류[\s\S]*?\+6\.12%[\s\S]*?과거 비교 18일 · 최소 20일 필요/);
assert.match(tokenHTML,/2026-11-03에 분석한 결과/);
assert.match(tokenHTML,/통계적으로 의미 있는 차이인지, 방송 때문인지는 별도 검정/);
assert.doesNotMatch(tokenHTML,/요일 보정 평균 거래가/,'시간봉 분석이 일봉 결과와 섞이지 않음');
assert.match(studyHTML('레전더리 소울 결정'),/방송 전 24시간 평균과 비교하면 평소 범위 안/);
assert.match(studyHTML('에픽 소울 결정'),/첫 1시간의 변화는 평소 범위 안/);
assert.match(studyHTML('골드 코인'),/방송의 영향이 있었는지는 추가 비교가 필요/);
assert.match(studyHTML('프로스트의 전설'),/거래 기록이 빠진 시간|최소 20일이 필요/);
const cardHTML=studyHTML('unknown','askMax');
assert.match(cardHTML,/분석 대상 아님/);assert.doesNotMatch(cardHTML,/class="hourly-window /);
const otherHTML=module.namespace.eventStudyHTML([{...broadcast,source_url:'https://example.com/other'}],[],'trade',eventStudyForItem(savedStudy,savedStudy.items[0].id));
assert.doesNotMatch(otherHTML,/hourly-study-heading/,'다른 이벤트에 고정 분석을 재사용하지 않음');
for(const item of savedStudy.items) {
  const exported=eventStudyForItem(savedStudy,item.id);
  assert.equal(exported.comparisons[1].actual?.pricePct,item.comparisons[1].actual?.pricePct);
  assert.equal('references' in exported.comparisons[1],false,'전체 원본 비교일을 매 시계열에 복제하지 않음');
}

// 페이지 생성 시각이 새로워도 오래된 수집 기록을 정상으로 표시하지 않는다.
module.namespace.fixture({ builtAt: iso(0), priceAsOf: iso(5), collection: { last_success: iso(179) } });
module.namespace.renderDataStatus(now);
assert.equal(notice.stale, false);
module.namespace.renderDataStatus(now + 60000);
assert.equal(notice.stale, true, '열어 둔 화면에서도 3시간 경계에 도달하면 경고');
assert.match(elements.get('data-asof')!.textContent, /⚠ 오래된 데이터/, '색만이 아니라 글자로도 경고');
assert.match(notice.textContent, /3시간 0분 경과/);
assert.match(notice.textContent, /표시 데이터/);
assert(!notice.textContent.includes('수집이 중단'), '정적 기록으로 현재 수집 중단을 단정하지 않음');

module.namespace.fixture({ builtAt: iso(0), priceAsOf: iso(181), collection: { last_success: iso(1) } });
module.namespace.renderDataStatus(now);
assert.equal(notice.stale, true, '수집 기록과 별도로 가격 기준 시각도 검사');
for (const last of [null, 'invalid']) {
  module.namespace.fixture({ priceAsOf: iso(0), collection: { last_success: last } });
  module.namespace.renderDataStatus(now);
  assert.equal(notice.stale, true);
  assert.match(notice.textContent, /기록 없음/);
  assert.match(elements.get('data-asof')!.textContent, /⚠ 기준 시각 확인 불가/);
}
module.namespace.fixture({ priceAsOf: iso(0), collection: { last_success: iso(1) } });
module.namespace.renderDataStatus(now);
assert.equal(notice.stale, false, '새 데이터로 경고 해제');
assert.match(elements.get('data-asof')!.textContent, /09\. 14\. 15:00 기준/, '헤더 칩은 기준 시각만 짧게 표시');
assert.match(notice.textContent, /가격 계산 기준: 2026.*09.*14.*15:00.*KST/, '전체 기준 시각은 설명에 유지');

// 0업·맥스업 전환 시 빈 호가를 0골드나 일반적인 데이터 누락으로 보이지 않게 한다.
const card = { item_id: 'card', category: '카드', price_basis: 'ask0', span_days: 12,
  last_price: 100, listings: 1, chg: null, max_upgrade: 2, max_span_days: 11,
  max_last_price: null, max_listings: 0, max_vwap24: 900, max_chg: null };
module.namespace.fixture({}, 'max');
await module.namespace.renderDetail(card);
assert.match(view.innerHTML, /현재 확인된 매물 없음/);
assert.match(view.innerHTML, /<div class="bigpx">-<\/div>/);
assert.match(view.innerHTML, /24시간 평균 2업 최저 판매가<\/div><div class="v">900/, '현재 매물이 없어도 과거 평균은 보존');
module.namespace.fixture({});
await module.namespace.renderDetail({ ...card, last_price: 0, listings: 0 });
assert.match(view.innerHTML, /현재 확인된 매물 없음/);
await module.namespace.renderDetail({ ...card, last_price: null, listings: null });
assert.match(view.innerHTML, /현재 판매가 기록 없음/, '관측 기록 없음과 매물 0개를 구분');
await module.namespace.renderDetail(card);
assert.match(view.innerHTML, /<div class="bigpx">100<small>골드<\/small><\/div>/);
assert.doesNotMatch(view.innerHTML, /현재 확인된 매물 없음/);
const favorite = {
  item_id: 'sample', item_name: '관심 품목', img: 'https://img-api.neople.co.kr/df/items/sample',
  price_basis: 'trade', last_price: 1200, last_trade_at: '2026-11-27T04:10:00Z',
  vwap1h: 1500, min_ask: 1100, listings: 4, ask_observed_at: '2026-11-27T06:06:00Z',
};
const favoriteHTML = module.namespace.marketQuickCardHTML(favorite);
assert.match(favoriteHTML, /최근 거래가[\s\S]*1,200[\s\S]*13:10 KST/);
assert.match(favoriteHTML, /최저 매물가[\s\S]*1,100[\s\S]*15:06 KST/);
assert.doesNotMatch(favoriteHTML, /1,500/, '화면은 최근 한 건의 실제 거래가를 표시');
const missingQuote = module.namespace.marketQuickCardHTML({ ...favorite, price_basis: 'ask0', listings: 0 });
assert.match(missingQuote, /매물가만 확인[\s\S]*0업 최저 매물가[\s\S]*매물 없음/);
assert.doesNotMatch(missingQuote, /1,200|1,100/, '카드 매물가를 거래가로 표시하거나 매물 없음 상태에서 과거 가격을 재표시하지 않는다');
console.log('메인 기준 시각·3시간 경계·누락 기록 경고 테스트 통과');
