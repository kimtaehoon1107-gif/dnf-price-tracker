const fmt = (n) => n === null || n === undefined ? '-' : Math.round(n).toLocaleString('ko-KR');
const won = (n) => n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${(n / 1e4).toFixed(0)}만` : fmt(n);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BASIS = {
  collected: ['직접 수집', '24시간 동안 직접 수집한 거래대금을 합했어요.'],
  api_complete: ['하루 조회', '최근 100건으로 24시간 전체를 확인해 더했어요.'],
  estimated: ['추정', '최근 100건의 거래 속도가 하루 동안 이어졌다고 보고 계산했어요.'],
};

// 100건이 덮은 시간을 24시간으로 늘린 배수. 같은 "환산"이라도 ×1.1과 ×266은
// 신뢰도가 전혀 다르므로 배지에 배수를 함께 적는다. 실측 두 종류는 null이다.
const factor = (row) => row.span_minutes > 0 ? 1440 / row.span_minutes : null;

// 100건이 거의 하루를 덮으면 배수가 1에 가깝다. 정수로 반올림하면 "×1"이 되어
// 오류처럼 보이므로 10 미만은 소수 한 자리까지 적는다.
const factorText = (value) => value >= 10 ? `×${Math.round(value)}` : `×${value.toFixed(1)}`;

// 이 배수를 넘으면 24시간의 5%(72분)도 관측하지 못한 것이라 따로 강조한다.
const WIDE_FACTOR = 20;

function mountTurnover(history, items) {
  const host = document.getElementById('game-day-turnover');
  if (!host || !history?.days?.length) return;
  const days = history.days;
  const ended = items.filter(i => i.price_basis === 'trade' && i.endedSeason);
  let selected = days.length - 1;
  host.innerHTML = `<h3>매일 오전 6시 기준 거래대금</h3>
    <p class="desc">${esc(days[0].day)}~${esc(days.at(-1).day)} · 완료 ${days.length}일 · 매일 오전 6시부터 다음 날 오전 6시까지(KST)</p>
    <p class="desc">일반 품목에서 확인한 거래만 합했어요.${ended.length ? ' 시즌이 끝난 품목도 종료 전 거래는 포함해요.' : ''}</p>
    <svg class="turnover-chart" role="img" tabindex="0" aria-label="6시부터 다음 날 6시까지 관측 거래대금, 억 골드. 좌우 방향키로 날짜 선택"></svg>
    <div class="turnover-detail" aria-live="polite"></div>
    <p class="desc turnover-limit">API에서 확인한 거래를 그대로 더해요. 기록이 없는 시간에는 거래가 없었는지, 점검이나 수집 누락이 있었는지 알기 어려워요.</p>`;
  const svg = host.querySelector('svg');
  const ns = 'http://www.w3.org/2000/svg';
  function add(tag, attrs, text) {
    const el = document.createElementNS(ns, tag);
    for (const [key,value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    svg.append(el); return el;
  }
  function detail() {
    const d = days[selected];
    const start = Date.parse(`${d.day}T06:00:00+09:00`);
    const eligible = history.trackedItems - ended.filter(i => Date.parse(i.endedSeason.endsAt) <= start).length;
    host.querySelector('.turnover-detail').textContent = `${d.day} · ${d.amount === null ? '관측 기록 없음' : `${won(d.amount)} 골드 · 체결 ${fmt(d.trades)}건`} · 관측 품목 ${d.observedItems}/${eligible}종 · 체결 기록 ${d.observedHours}/24시간`;
    svg.querySelectorAll('[data-turnover-day]').forEach(el => el.classList.toggle('selected', Number(el.dataset.turnoverDay) === selected));
  }
  function draw() {
    const width = svg.clientWidth, height = 290, left = 64, right = width - 12, top = 35, bottom = 238;
    if (width < 150) return;
    svg.replaceChildren(); svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const values = days.filter(d => d.amount !== null).map(d => d.amount / 1e8);
    const max = Math.max(1, ...values), step = (right-left)/days.length, ceiling = max * 1.12;
    const y = v => bottom - v/ceiling*(bottom-top), x = i => left + (i+.5)*step;
    add('title', {}, '완료 게임일의 일반 품목 관측 거래대금');
    add('text',{x:left,y:18},'거래대금 (억 골드)');
    for (let i=0;i<=4;i++) {
      const value=ceiling*i/4, yy=y(value);
      add('line',{x1:left,x2:right,y1:yy,y2:yy,class:'turnover-grid'});
      add('text',{x:left-8,y:yy+4,'text-anchor':'end'},Math.round(value).toLocaleString('ko-KR'));
    }
    days.forEach((d,i) => {
      if (d.amount !== null) add('rect',{x:x(i)-step*.34,y:y(d.amount/1e8),width:step*.68,height:bottom-y(d.amount/1e8),rx:2,class:'turnover-bar','data-turnover-day':i});
      else add('text',{x:x(i),y:bottom-6,'text-anchor':'middle'},'—');
    });
    const indices = width < 480 ? [0,10,20,days.length-1] : [0,5,10,15,20,25,days.length-1];
    for (const i of [...new Set(indices)].filter(i=>i<days.length)) add('text',{x:x(i),y:bottom+22,'text-anchor':i===0?'start':i===days.length-1?'end':'middle'},days[i].day.slice(5).replace('-','/'));
    add('text',{x:right,y:height-3,'text-anchor':'end'},'기준일 · 당일 06시 시작');
    const hit = add('rect',{x:left,y:top,width:right-left,height:bottom-top,fill:'transparent'});
    function choose(event) {
      const bounds=svg.getBoundingClientRect();
      selected=Math.max(0,Math.min(days.length-1,Math.floor(((event.clientX-bounds.left)*width/bounds.width-left)/step)));
      detail();
    }
    hit.addEventListener('pointermove', event => { if(event.pointerType==='mouse') choose(event); });
    hit.addEventListener('click',choose);
    detail();
  }
  svg.addEventListener('keydown',event=>{
    if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    selected=Math.max(0,Math.min(days.length-1,selected+(event.key==='ArrowRight'?1:-1)));
    detail();
  });
  new ResizeObserver(draw).observe(svg); draw();
}

async function boot() {
  const response = await fetch('data/summary.json');
  if (!response.ok) throw new Error(`요약 데이터 HTTP ${response.status}`);
  const data = await response.json();
  const ranking = data.marketRanking;
  const rows = ranking?.items ?? [];
  const tracked = new Set(data.items.map((item) => item.item_id));
  const counts = rows.reduce((result, row) => {
    result[row.basis] = (result[row.basis] ?? 0) + 1;
    return result;
  }, {});
  const factors = rows.filter((row) => row.basis === 'estimated')
    .map(factor).filter((value) => value !== null).sort((a, b) => a - b);
  const minFactor = factors[0] ?? null;
  const maxFactor = factors.at(-1) ?? null;
  const captured = ranking?.capturedAt ? new Date(ranking.capturedAt) : null;
  document.getElementById('built').textContent = captured
    ? captured.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 기준'
    : '';

  document.getElementById('ranking-view').innerHTML = `
    <div class="ranking-title">
      <h1>24시간 거래대금 TOP100</h1>
      <p>지난 24시간 동안 거래대금이 큰 품목부터 보여줘요. 추정한 값에는 ‘추정’을 표시했어요.</p>
    </div>

    <div class="ranking-options">
      ${ranking?.gameDayTurnover?.days?.length ? `<details class="panel ranking-option" name="ranking-options">
        <summary>일간 거래대금 추이</summary>
        <div class="game-day-turnover" id="game-day-turnover" aria-label="오전 6시 기준 일간 거래대금"></div>
      </details>` : ''}
      <details class="panel ranking-option" name="ranking-options">
        <summary>순위 계산 기준</summary>
        <dl class="rank-coverage">
          <div><dt>직접 수집</dt><dd>${counts.collected ?? 0}종</dd></div>
          <div><dt>하루 조회</dt><dd>${counts.api_complete ?? 0}종</dd></div>
          <div><dt>추정</dt><dd>${counts.estimated ?? 0}종</dd></div>
        </dl>
        <p class="desc">같은 옵션으로 묶어 거래하는 품목과 시세 페이지에서 따로 추적하는 품목을 포함해요. 장비·아바타·카드는 옵션과 강화 단계가 섞여 전체 탐색에서 제외해요.</p>
        <p class="desc">직접 수집과 하루 조회는 API에서 확인한 거래만 더해요. 실제 거래대금은 이보다 클 수 있어요. 추정은 최근 100건의 거래 속도가 하루 동안 이어졌다고 보고 계산해요.</p>
        ${minFactor && maxFactor ? `<p class="desc">현재 추정 배수는 ${factorText(minFactor)}~${factorText(maxFactor)}예요. 배수가 클수록 더 짧은 시간의 거래를 바탕으로 계산했어요. ×${WIDE_FACTOR}을 넘으면 표시를 진하게 해요.</p>` : ''}
      </details>
    </div>

    ${rows.length ? `<div class="list ranking-list">
      <div class="ranking-lh">
        <span class="r">#</span><span>아이템</span><span class="r h-price">최근 체결가</span>
        <span class="r">거래대금</span><span class="r h-qty">관측 수량</span><span class="r">집계 방식</span>
      </div>
      ${rows.map((row) => {
        const [label, description] = BASIS[row.basis];
        const times = factor(row);
        const tip = times === null ? description
          : `${description} 최근 100건은 ${row.span_minutes.toFixed(0)}분 동안의 기록이라 하루로 계산하면 ${factorText(times).slice(1)}배예요.`;
        const content = `
          <span class="rank r">${row.rank}</span>
          <span class="nm"><img src="${row.img}" alt="" loading="lazy" width="32" height="32"><span class="t"><b>${esc(row.item_name)}</b><span>${esc(row.item_rarity)} · ${esc(row.item_type_detail)} · 체결 ${fmt(row.trade_count)}건</span></span></span>
          <span class="px h-price">
            <span class="rank-metric-label">개당 최근 체결가</span>
            <span>${fmt(row.last_price)}${row.last_price == null ? '' : ' <small class="rank-metric-unit">골드</small>'}</span>
          </span>
          <strong class="rank-turnover">
            <span class="rank-metric-label">24시간 ${row.basis === 'estimated' ? '추정 ' : ''}거래대금</span>
            ${won(row.turnover_24h)} <small class="rank-metric-unit">골드</small>
          </strong>
          <span class="dim h-qty">${fmt(row.observed_qty)}</span>
          <span class="basis-tag ${row.basis}${times !== null && times > WIDE_FACTOR ? ' wide' : ''}" title="${esc(tip)}">${label}${times === null ? '' : ` ${factorText(times)}`}</span>`;
        return tracked.has(row.item_id)
          ? `<a class="ranking-row" id="${esc(row.item_id)}" href="index.html#${row.item_id}">${content}</a>`
          : `<div class="ranking-row" id="${esc(row.item_id)}" tabindex="-1">${content}</div>`;
      }).join('')}
    </div>` : '<div class="panel"><h3>아직 순위 기록이 없어요</h3><p class="desc">거래대금 집계가 끝나면 순위를 볼 수 있어요.</p></div>'}`;
  const showSelectedRow = () => {
    document.querySelector('.ranking-row.is-selected')?.classList.remove('is-selected');
    const selected = document.getElementById(location.hash.slice(1));
    if (!selected?.classList.contains('ranking-row')) return;
    selected.classList.add('is-selected');
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: 'center' });
  };
  showSelectedRow();
  window.addEventListener('hashchange', showSelectedRow);
  mountTurnover(ranking?.gameDayTurnover, data.items);
}

boot().catch((error) => {
  console.error(error);
  document.getElementById('ranking-view').innerHTML = '<div class="panel"><h3>순위를 불러오지 못했어요</h3><p class="desc">잠시 뒤 새로고침해 주세요.</p></div>';
});
