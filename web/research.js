import { esc, fmt, timeText, plot, renderForecast, palette, legendKey } from './research-ui.js?v=20261226-season';
import { boxPackagePanelHTML, packagePanelHTML } from './package.js?v=20270101-awakening';

let data, disposers = [], generation = 0;
const requests = new Map();
const view = document.getElementById('view');
const review = document.getElementById('forecast-review-panel');
const clearCharts = () => { disposers.forEach((f) => f()); disposers = []; };
const signed = (v, unit = '%') => v == null ? '관측 대기' : `${v >= 0 ? '+' : ''}${fmt(v, 2)}${unit}`;

// 화면 정리 기준: 기본 목록에는 구성 4종 이상인 지수만 둔다. 1~3종 구성은 개별 아이템의 흐름에 가깝다.
// 구성과 사전 예측 기록은 그대로 두며 "소수 구성도 보기"로 언제든 연다.
const MIN_MEMBERS = 4;
let showSmall = false;

async function groups(version) {
  const all = data.series.filter((s) => s.basket);
  const small = all.filter((s) => s.basket.members.length < MIN_MEMBERS);
  const selected = location.hash.split('/')[1];
  // 링크로 소수 구성을 직접 열었으면 목록에서도 보여 준다.
  if (small.some((g) => g.id === selected)) showSmall = true;
  const options = showSmall ? all : all.filter((s) => s.basket.members.length >= MIN_MEMBERS);
  const option = options.find((g) => g.id === selected) ?? options[0];
  let s = option;
  if(option.file) {
    const payload = await requestData(`data/${option.file}`);
    if(version!==generation) return;
    if(payload.asOf!==data.asOf) {
      const latest=await requestData('data/research.json');
      if(version!==generation) return;
      data=latest;
      document.getElementById('built').textContent=`${timeText(data.asOf)} KST 기준`;
      return groups(version);
    }
    s=payload.series;
  }
  const b = s.basket, lastDay = s.daily.at(-1), lastValid = s.daily.filter((p) => p.value != null).at(-1);
  const basis = { trade: '일별 체결 VWAP(수량 가중 평균가)', ask0: '0업 일평균 최저호가', askMax: '맥스업 일평균 최저호가' }[b.basis];
  const colors = palette();
  view.innerHTML = `<h2 class="sr-only">종류별 지수·예측</h2>
    <label class="research-label" for="group-select">비교할 종류</label>
    <select id="group-select" class="research-select">${options.map((g) => `<option value="${g.id}" ${g.id === s.id ? 'selected' : ''}>${esc(g.label)} · ${g.basket.members.length}종</option>`).join('')}</select>
    ${small.length ? `<button type="button" class="link-btn" id="toggle-small">${showSmall ? '기본 목록으로' : `소수 구성 ${small.length}개도 보기`}</button>` : ''}
    <section class="panel"><h3>${esc(s.label)} 지수${s.seasonEnded ? ' · 시즌 종료' : ''}</h3>
      ${s.seasonEnded ? '<p class="desc">구성 품목의 사용 기한이 끝나 새 예측을 중지했어요. 종료 전 지수와 기존 예측 성적은 계속 볼 수 있어요.</p>' : ''}
      <div class="kv research-kv group-summary"><div><div class="k">${s.seasonEnded ? '마지막 지수' : '최근 지수'}</div><div class="v">${fmt(lastValid?.value, 2)}</div></div>
        <div><div class="k">기준 대비</div><div class="v">${lastValid ? signed(lastValid.value - 100) : '관측 대기'}</div></div>
        <div><div class="k">관측 품목</div><div class="v">${lastDay?.coverage ?? 0}<small> / ${b.members.length}종</small></div></div></div>
      <p class="desc">자료 ${esc(lastValid?.d ?? '없음')} · 기준 ${esc(b.baseDate)} = 100</p>
      <label for="member-select" class="research-label">비교할 구성 아이템</label>
      <select id="member-select" class="research-select">${s.members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
      <div class="stock-legend">${legendKey(colors.ink, '전체 지수')}${legendKey(colors.blue, '선택한 아이템')}</div><div id="member-chart" class="chart"></div>
      <details class="research-details"><summary>지수 계산 방법</summary><p class="desc">${esc(basis)} · 기준 주간의 각 종목 기준 가격으로 나눈 뒤 동일 비중으로 평균합니다. 선택한 아이템도 자신의 기준 주간 평균이 100입니다. ${b.basis === 'trade' ? '이상치 제외 일평균이며 기존 기준 가격·구성은 유지합니다.' : '카드 호가는 체결 이상치 제외 대상이 아닙니다.'}</p>
      <p class="hint">${b.members.length < MIN_MEMBERS ? `구성이 ${b.members.length}종이라 개별 아이템의 흐름에 가깝습니다. ` : ''}매일 동일한 종목을 비교하며 하나라도 관측이 없으면 그날 지수는 공백입니다. ${b.basis === 'trade' ? '무거래일·수집 누락은 보간하지 않습니다. 적은 체결로 계산된 일평균도 포함됩니다.' : '카드 호가는 시간별 마지막 관측을 평균하며 하루 18시간 이상이어야 사용합니다.'} 2026-09-16에 정한 구성을 과거에도 적용한 설명용 지수입니다.</p></details>
      <details class="research-details"><summary>고정 구성 ${b.members.length}종 · 제외 ${b.excluded?.length ?? 0}종과 기준 가격</summary>
        <div class="table-scroll"><table><thead><tr><th>아이템</th><th>기준 주간 평균</th><th>기준 관측일</th></tr></thead><tbody>
          ${b.members.map((m) => `<tr><th><a href="index.html#${m.id}">${esc(m.name)}</a></th><td>${fmt(m.base, 0)} 골드</td><td>${m.baseDays}일</td></tr>`).join('')}
        </tbody></table></div>${(b.excluded ?? []).map((m) => `<p>${esc(m.name)}: ${esc(m.reason)}</p>`).join('')}
        <p class="hint">기준 주간에 유효 관측 3일 이상인 종목으로 고정했습니다. 신규 종목은 자동 편입하지 않습니다. 종결 교체 시에는 새 버전 지수로 분리해야 합니다.</p>
      </details></section>
    <details class="panel"><summary>정제 전 발행 예측·평가 기록 보기</summary><p class="hint">기존 발행 기록은 원본 체결 기준입니다. 아래 실측·예측·성적은 정제한 현재 지수와 구분해 보존합니다.</p><div id="group-forecast"></div></details>`;
  document.getElementById('group-select').onchange = (e) => { location.hash = `groups/${e.target.value}`; };
  const toggle = document.getElementById('toggle-small');
  if (toggle) toggle.onclick = () => {
    showSmall = !showSmall;
    if (!showSmall && small.some((g) => g.id === selected)) location.hash = 'groups';
    else render();
  };
  const record = document.getElementById('group-forecast');
  let recordDrawn = false;
  record.parentElement.ontoggle = () => {
    if (!record.parentElement.open || recordDrawn) return;
    recordDrawn = true;
    disposers.push(renderForecast(record, {...s, daily: s.originalDaily ?? s.daily}, data));
  };
  let disposeMember;
  const draw = () => {
    disposeMember?.();
    const member = s.members.find((m) => m.id === document.getElementById('member-select').value);
    disposeMember = plot(document.getElementById('member-chart'), [
      { label: s.label, color: colors.ink, points: s.daily.slice(-90) },
      { label: member.name, color: colors.blue, points: member.daily.slice(-90) },
    ]);
  };
  document.getElementById('member-select').onchange = draw;
  draw();
  disposers.push(() => disposeMember?.());
}


function packageStudy() {
  const key = location.hash === '#package/awakening' ? 'awakening' : location.hash === '#package/bunny' ? 'bunny' : 'forest';
  const choices = { awakening: '각성의 서', bunny: '바니바니', forest: '숲속의 유랑악단' };
  const picker = `<nav class="research-tabs package-picker" aria-label="패키지 선택">${Object.entries(choices).map(([id, name]) =>
    `<a href="#package/${id}"${key === id ? ' class="on" aria-current="page"' : ''}>${name}</a>`).join('')}</nav>`;
  const p = data.package;
  if (key !== 'forest') {
    const isNewYear = key === 'awakening';
    const panel = boxPackagePanelHTML(data[key + 'Margin'], key);
    const days = data[key + 'Daily'] ?? [];
    const colors = palette();
    const points = key => days.map(day => ({d:day.d,value:day[key]}));
    view.innerHTML = `${picker}${panel || `<div class="panel">${choices[key]} 자료를 기다리고 있어요.</div>`}
      <p class="hint">${isNewYear ? '판매 기간 2027.1.1 0시부터 1.28 점검 전까지 · 패키지와 상자는 1.28 오전 6시 삭제 예정' : '판매 기간 2026.11.12~12.31'}</p>
      <section class="panel"><h3>본체와 구성 상자 가격</h3><p class="desc">하루가 끝나면 그날의 평균 거래가를 표시해요. 같은 날 상자 ${isNewYear ? 5 : 3}종이 모두 거래되면 합계도 볼 수 있어요.</p>
        <div class="stock-legend">${legendKey(colors.ink,'본체')}${legendKey(colors.warm,'구성품 합계')}</div><div class="chart" id="box-price-chart"></div></section>
      <section class="panel"><h3>일별 해체 마진</h3><p class="desc">같은 날 모든 구성품과 본체 거래가 확인되면 수수료 3%를 반영해 계산해요. 빠진 날짜는 공백이에요.</p><div class="chart" id="box-margin-chart"></div></section>`;
    if (days.some(day => day.price !== null || day.parts !== null)) disposers.push(plot(document.getElementById('box-price-chart'),[{label:'본체',color:colors.ink,points:points('price')},{label:'구성품 합계',color:colors.warm,points:points('parts')}],'골드'));
    else document.getElementById('box-price-chart').textContent = '첫날 거래가 마감된 뒤 일별 가격이 표시돼요.';
    if (days.some(day => day.margin !== null)) disposers.push(plot(document.getElementById('box-margin-chart'),[{label:'해체 마진',color:colors.blue,points:points('margin')}],'%'));
    else document.getElementById('box-margin-chart').textContent = '본체와 모든 구성 상자의 관측을 기다리고 있어요.';
    return;
  }
  if (!p.event) { view.innerHTML = picker + '<div class="panel">연결된 패키지 이벤트가 없습니다.</div>'; return; }
  const labels = { price: '패키지 체결 VWAP', parts: '구성품 5종 합계', margin: '수수료 반영 해체 마진', qty: 'API 관측 체결 수량', stock: '관측 매물 잔량', benchmark: p.benchmark };
  const colors = palette();
  // 판매 종료는 대상이 삭제돼 사후 비교가 불가능하고, 출시는 관측 시작 전이다. 계산 가능한 단계만 고르게 한다.
  const usable = p.stages.map((s, i) => ({ s, i })).filter(({ s }) => !s.unavailableReason && s.label !== '판매 종료' && s.metrics?.price?.ready);
  const why = (s) => s.unavailableReason ?? (s.date < p.firstObserved ? `관측 시작(${p.firstObserved}) 전이라 이전 가격을 복원할 수 없습니다.` : '전후 7일 관측이 아직 채워지지 않았습니다.');
  view.innerHTML = `<h2 class="sr-only">패키지 이벤트</h2>
  ${picker}${data.forestMargin ? packagePanelHTML({margin:data.forestMargin}, false) : ''}
  <section class="panel"><h3>${esc(p.event.name)} · 이벤트 관측</h3>
    <p class="desc">출시 ${esc(p.event.starts)} · 판매 종료 ${esc(p.event.ends)} · 완료 일봉 첫 관측 ${esc(p.firstObserved ?? '없음')}</p>
    ${p.schedule ? `<div class="research-status"><b>판매 기간 연장 · 구성품 삭제 12월 31일 06:00 KST</b>
      <p>${esc(p.schedule.historicalInterpretation)} 아래 가격과 해체 마진은 연장 기간의 관측도 포함합니다.</p>
      <a href="${esc(p.schedule.notice)}" target="_blank" rel="noopener">공식 연장 공지 ↗</a></div>` : ''}
    <p><a href="package-study.html">11월 5일 기준 연구 기록과 21종 자료 점검 →</a></p>
    <p class="hint">전 7일(-7~-1)과 이후 7일(0~+6)을 달력 날짜로 비교합니다. 양쪽 7일을 모두 관측해야 변화율을 계산합니다.
      관측 전후 차이이며, 다른 패치·공급 변화·요일 효과를 제거한 인과효과 추정은 아닙니다.</p>
    <a href="${esc(p.event.source_url)}" target="_blank" rel="noopener">공식 판매 공지 ↗</a>
    ${usable.length ? `<label class="research-label" for="stage-select">비교할 사건</label>
    <select class="research-select" id="stage-select">${usable.map(({ s, i }) => `<option value="${i}">${s.label} · ${s.date}</option>`).join('')}</select>
    <div id="event-window"></div>`
      : `<div class="research-status" role="status"><b>지금 계산할 수 있는 전후 비교가 없습니다.</b><ul>${p.stages.map((s) => `<li>${esc(s.label)} · ${esc(s.date)} — ${esc(why(s))}</li>`).join('')}</ul></div>`}
  </section>
  <section class="panel"><h3>패키지와 구성품 가격</h3><p class="desc">패키지 체결 VWAP과 구성품 5종의 일별 VWAP 합계입니다. 다섯 가격이 모두 있는 날에만 합산합니다.</p>
    <div class="stock-legend">${legendKey(colors.ink, '패키지')}${legendKey(colors.warm, '구성품 합계')}</div><div id="package-price" class="chart"></div>
    <label class="research-label" for="part-select">구성품 개별 가격</label><select class="research-select" id="part-select">${p.components.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
    <div id="part-chart" class="chart"></div>
  </section>
  <section class="panel"><h3>관측 가격 기준 해체 마진</h3><p class="desc">(구성품 합계 × 0.97 ÷ 패키지 가격 − 1) × 100. 같은 날에도 체결 시점이 다르고 현재 매물·실제 판매 가능성을 반영하지 않아 실행 가능한 차익을 뜻하지 않습니다.</p><div id="package-margin" class="chart"></div></section>
  <section class="panel"><h3>API 관측 수량과 매물 잔량</h3><p class="desc">파랑은 하루 관측 체결 수량, 회색은 시간별 마지막 매물 잔량의 일평균입니다. 잔량은 하루 18시간 이상 관측한 날만 표시합니다. 신규 등록량·전체 거래량이 아니며 두 값을 합산하지 않습니다.</p><div id="package-qty" class="chart"></div></section>
  <section class="panel"><h3>다른 품목과의 비교</h3><p class="desc">패키지와 소울 결정 지수를 두 값이 모두 있는 첫날 100으로 맞췄습니다. 소울 결정 6종은 패키지·구성품을 포함하지 않지만 시장 전체를 대표하거나 적절한 인과 비교군임을 보장하지 않습니다.</p><div id="package-context" class="chart"></div></section>`;
  const renderStage = () => {
    const s = p.stages[Number(document.getElementById('stage-select').value)];
    const w = s.metrics.price;
    document.getElementById('event-window').innerHTML = `<p><b>${s.label}</b> 전 ${w.preFrom} ~ ${w.preTo} / 이후 ${w.postFrom} ~ ${w.postTo}</p>
      <div class="table-scroll"><table><thead><tr><th>관측 항목</th><th>전 / 후 관측일</th><th>전 평균</th><th>후 평균</th><th>변화</th></tr></thead><tbody>
      ${Object.entries(s.metrics).map(([key, m]) => `<tr><th>${labels[key]}</th><td>${m.preN}/7 · ${m.postN}/7</td><td>${fmt(m.pre, 2)}</td><td>${fmt(m.post, 2)}</td><td>${key === 'margin' ? signed(m.ready ? m.post - m.pre : null, '%p') : signed(m.change)}</td></tr>`).join('')}
      ${s.components.map((c) => `<tr><th>${esc(c.name)}</th><td>${c.preN}/7 · ${c.postN}/7</td><td>${fmt(c.pre, 0)}</td><td>${fmt(c.post, 0)}</td><td>${signed(c.change)}</td></tr>`).join('')}
      </tbody></table></div><p class="hint">${s.date < p.firstObserved ? '사건이 관측 시작 전이라 이전 가격을 복원할 수 없습니다.' : !w.ready ? '예정된 비교 기간 또는 관측이 아직 완성되지 않았습니다. 조건 충족 시 자동 계산합니다.' : '기간 전체 관측을 충족했습니다. 전후 차이를 사건의 영향으로 단정하지 않습니다.'}</p>`;
  };
  if (usable.length) {
    document.getElementById('stage-select').onchange = renderStage;
    renderStage();
  }
  const points = (key) => p.daily.map((r) => ({ d: r.d, value: r[key] }));
  disposers.push(plot(document.getElementById('package-price'), [
    { label: '패키지', color: colors.ink, points: points('price') }, { label: '구성품 합계', color: colors.warm, points: points('parts') },
  ], '골드'));
  disposers.push(plot(document.getElementById('package-margin'), [{ label: '해체 마진', color: colors.ink, points: points('margin') }], '%'));
  disposers.push(plot(document.getElementById('package-qty'), [
    { label: '관측 체결 수량', color: colors.blue, points: points('qty') }, { label: '관측 매물 잔량', color: colors.gray, points: points('stock') },
  ], '개'));
  const base = p.daily.find((d) => d.price > 0 && d.benchmark > 0);
  if (base) disposers.push(plot(document.getElementById('package-context'), ['price', 'benchmark'].map((key, i) => ({
    label: i ? p.benchmark : '패키지', color: i ? colors.blue : colors.ink, points: p.daily.filter((d) => d.d >= base.d).map((d) => ({ d: d.d, value: d[key] === null ? null : d[key] / base[key] * 100 })),
  }))));
  else document.getElementById('package-context').textContent = '공통 관측일을 기다리고 있습니다.';
  let disposePart;
  const drawPart = () => {
    disposePart?.();
    const c = p.components.find((c) => c.id === document.getElementById('part-select').value);
    disposePart = plot(document.getElementById('part-chart'), [{ label: c.name, color: colors.blue, points: c.daily }], '골드');
  };
  document.getElementById('part-select').onchange = drawPart;
  drawPart(); disposers.push(() => disposePart?.());
}

// 탭 세 개가 같은 방식으로 동작한다: 종류별 지수·예측 / 품목별 예측 비교 / 패키지 이벤트.
// 예측 비교는 research.json 없이 자기 자료만 쓰므로 그 탭에서는 기다리지 않는다.
const TABS = { groups: '#groups', review: '#forecast-review', package: '#package/awakening' };
const TITLES = { groups: '종류별 추세와 패키지 분석', review: '품목별 예측 비교', package: '패키지 가격 분석' };
const currentTab = () => location.hash.startsWith('#forecast-review') ? 'review' : location.hash === '#package' || location.hash.startsWith('#package/') ? 'package' : 'groups';
// 첫 방문은 작은 목록 또는 패키지 자료부터 받으며 선택한 종류의 시계열을 이어서 요청한다.
function requestData(path, fallback = false) {
  if (!requests.has(path)) {
    const started = window.__researchPath===path ? window.__research : null;
    requests.set(path, Promise.resolve(started ?? fetch(path,{cache:'no-cache'})).then(response=>{
      if(response.status===404&&fallback) return requestData('data/research.json');
      if(!response.ok) throw Error('데이터 응답 실패');
      return response.json();
    }).catch(error=>{requests.delete(path);if(window.__researchPath===path) window.__research=undefined;throw error;}));
  }
  return requests.get(path);
}

async function render() {
  const version=++generation;
  clearCharts();
  const tab = currentTab();
  document.querySelectorAll('.research-tabs a[href^="#"]').forEach((a) => {
    const on = a.hash === TABS[tab];
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  review.hidden = tab !== 'review';
  view.hidden = tab === 'review'; // 비어 있는 본문이 미리 잡아 둔 높이만큼 빈 공간을 만들지 않게 한다.
  document.title = `${TITLES[tab]} — 던파 경매장`;
  if (tab === 'review') { view.replaceChildren(); return; }
  try {
    view.innerHTML='<div class="panel" role="status">분석 데이터를 불러오는 중이에요.</div>';
    const next=await requestData(tab==='package'?'data/research-package.json':'data/research-index.json',true);
    if (version!==generation) return;
    data=next;
    document.getElementById('built').textContent = `${timeText(data.asOf)} KST 기준`;
    if (tab === 'package') packageStudy(); else await groups(version);
  } catch (error) {
    if(version!==generation)return;
    clearCharts();
    view.innerHTML = '<div class="panel">분석 데이터를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.</div>';
    console.error(error);
  }
}
addEventListener('hashchange', render);
render();
