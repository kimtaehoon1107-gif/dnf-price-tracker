const byId = id => document.getElementById(id);
const graph = byId('gold-chart');
const sliderButtons = [...document.querySelectorAll('[data-days]')];
const priceFormat = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dayMs = 86_400_000;
const shortDate = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
const valueLabel = value => `${priceFormat.format(value)}원`;
let visibleDays = [];
let selectedIndex = 0;
let selectPoint;

function draw() {
  const { width, height } = graph.getBoundingClientRect();
  if (!visibleDays.length || !width || !height) return;
  const left = 39, right = width - 19, top = 16, bottom = height - 27;
  const prices = visibleDays.map(day => day.meanWonPerMillionGold);
  const floor = Math.floor((Math.min(...prices) - 2) / 20) * 20;
  const ceiling = Math.ceil((Math.max(...prices) + 2) / 20) * 20;
  const first = Date.parse(visibleDays[0].date);
  const span = Date.parse(visibleDays.at(-1).date) - first;
  const x = day => span ? left + (right - left) * (Date.parse(day.date) - first) / span : (left + right) / 2;
  const y = value => bottom - (bottom - top) * (value - floor) / (ceiling - floor);
  const step = Math.ceil((ceiling - floor) / 100) * 20;
  let ticks = '';
  for (let value = floor; value <= ceiling; value += step) {
    ticks += `<line class="gold-grid" x1="${left}" y1="${y(value)}" x2="${right}" y2="${y(value)}"/><text x="${left - 8}" y="${y(value) + 4}" text-anchor="end">${value}</text>`;
  }
  const steps = Math.min(width < 430 ? 3 : 5, Math.round(span / dayMs));
  let dates = [visibleDays[0].date];
  if (span > 45 * dayMs) {
    for (const day of visibleDays) {
      if (day.date.endsWith('-01') && x(day) - x({ date: dates.at(-1) }) >= 44 && right - x(day) >= 44) {
        dates.push(day.date);
      }
    }
    dates.push(visibleDays.at(-1).date);
  } else {
    dates = Array.from({ length: steps + 1 }, (_, i) =>
      new Date(first + (steps ? Math.round(span / dayMs * i / steps) * dayMs : 0)).toISOString().slice(0, 10));
  }
  for (const date of dates) {
    ticks += `<text x="${x({date})}" y="${height - 6}" text-anchor="middle">${shortDate(date)}</text>`;
  }
  const line = visibleDays.map((day, index) => {
    const continuous = index && Date.parse(day.date) - Date.parse(visibleDays[index - 1].date) === dayMs;
    return `${continuous ? 'L' : 'M'}${x(day)} ${y(day.meanWonPerMillionGold)}`;
  }).join(' ');
  graph.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const isolated=visibleDays.filter((day,i)=> (!i||Date.parse(day.date)-Date.parse(visibleDays[i-1].date)>dayMs)&&
    (i===visibleDays.length-1||Date.parse(visibleDays[i+1].date)-Date.parse(day.date)>dayMs))
    .map(day=>`<circle class="gold-observation" cx="${x(day)}" cy="${y(day.meanWonPerMillionGold)}" r="3"/>`).join('');
  graph.innerHTML = `${ticks}<path class="gold-series" d="${line}"/>${isolated}<line class="gold-cursor" y1="${top}" y2="${bottom}"/><circle class="gold-marker" r="5"/>`;
  const guide = graph.querySelector('.gold-cursor');
  const marker = graph.querySelector('.gold-marker');
  selectPoint = index => {
    selectedIndex = index;
    const day = visibleDays[index];
    const position = x(day);
    guide.setAttribute('x1', position);
    guide.setAttribute('x2', position);
    marker.setAttribute('cx', position);
    marker.setAttribute('cy', y(day.meanWonPerMillionGold));
    byId('gold-selection').textContent = `${day.date} · ${valueLabel(day.meanWonPerMillionGold)} · 판매글 ${day.sampleCount}건`;
  };
  graph.onpointermove = graph.onpointerdown = event => {
    const position = event.clientX - graph.getBoundingClientRect().left;
    const index = visibleDays.reduce((nearest, day, i) =>
      Math.abs(x(day) - position) < Math.abs(x(visibleDays[nearest]) - position) ? i : nearest, 0);
    if (index !== selectedIndex) selectPoint(index);
  };
  selectPoint(selectedIndex);
}

graph.addEventListener('keydown', event => {
  if (!selectPoint || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const shift = event.key === 'ArrowLeft' ? -1 : 1;
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? visibleDays.length - 1 : selectedIndex + shift;
  selectPoint(Math.max(0, Math.min(visibleDays.length - 1, index)));
});

async function init() {
  const response = await fetch('gold-data.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error('Gold quote data unavailable');
  const { days, collection, throughDate } = await response.json();
  if (!days?.length || days.some((day, i) => !/^\d{4}-\d{2}-\d{2}$/.test(day.date)
    || !Number.isFinite(Date.parse(day.date)) || (i && day.date <= days[i - 1].date)
    || !Number.isFinite(day.meanWonPerMillionGold) || day.meanWonPerMillionGold <= 0
    || !Number.isInteger(day.sampleCount) || day.sampleCount < 1)) {
    throw new Error('Invalid gold quote data');
  }
  const latest = days.at(-1);
  byId('gold-latest-date').textContent = `${shortDate(latest.date)} 평균 · 판매글 ${latest.sampleCount}건`;
  byId('gold-latest-price').textContent = priceFormat.format(latest.meanWonPerMillionGold);
  byId('gold-checked').textContent = ` · 자료 확인 ${collection.date}`;
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
  const yesterday=new Date(Date.parse(today)-dayMs).toISOString().slice(0,10);
  const reviewed=throughDate??latest.date;
  const status=byId('gold-review-status');
  status.hidden=false;
  status.textContent=`${reviewed}까지 게시판 확인${reviewed<yesterday?' · 최신 날짜 확인 대기':''}${latest.date<reviewed?' · 일부 날짜의 제시가 없음':''}`;
  byId('gold-rows').innerHTML = [...days].reverse().map(day =>
    `<tr><th scope="row">${day.date}</th><td>${valueLabel(day.meanWonPerMillionGold)}</td><td>${day.sampleCount}건</td></tr>`).join('');
  byId('gold-status').hidden = true;
  byId('gold-card').hidden = false;
  byId('gold-details').hidden = false;
  function setPeriod(button) {
    const period = Number(button.dataset.days);
    const cutoff = Date.parse(latest.date) - (period - 1) * dayMs;
    visibleDays = period ? days.filter(day => Date.parse(day.date) >= cutoff) : days;
    selectedIndex = visibleDays.length - 1;
    for (const option of sliderButtons) option.setAttribute('aria-pressed', String(option === button));
    const start = visibleDays[0];
    const change = (latest.meanWonPerMillionGold / start.meanWonPerMillionGold - 1) * 100;
    const trend = change > 0 ? '상승' : '하락';
    byId('gold-change').textContent = visibleDays.length < 2 ? '' : Math.abs(change) < 0.05
      ? `${shortDate(start.date)}과 거의 같음`
      : `${shortDate(start.date)} 대비 ${priceFormat.format(Math.abs(change))}% ${trend}`;
    byId('gold-range').textContent = `${shortDate(start.date)}–${shortDate(latest.date)} · ${visibleDays.length}일치`;
    draw();
  }
  for (const button of sliderButtons) button.addEventListener('click', () => setPeriod(button));
  setPeriod(sliderButtons.at(-1));
  new ResizeObserver(draw).observe(graph);
}

init().catch(() => {
  byId('gold-status').textContent = '골드 시세를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.';
});
