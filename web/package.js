const fmt = n => Math.round(n).toLocaleString('ko-KR');
const gold = n => n == null ? '계산 대기' : `${fmt(n)} 골드`;
const escapeHTML = text => String(text).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);

export function packageDailyMargins(ids, dailyBy, completeBefore, fee) {
  const series = ids.map(id => new Map((dailyBy.get(id) ?? []).filter(day => day.d < completeBefore && day.vwap > 0 && day.qty > 0).map(day => [day.d, day.vwap])));
  const dates = series.flatMap(days => [...days.keys()]).sort();
  if (!dates.length) return [];
  const rows = [];
  for (let at = Date.parse(dates[0]); at < Date.parse(completeBefore); at += 86400000) {
    const d = new Date(at).toISOString().slice(0,10);
    const [price, ...parts] = series.map(days => days.get(d) ?? null);
    const sum = parts.length && parts.every(value => value !== null) ? parts.reduce((a,b) => a+b,0) : null;
    rows.push({ d, price, parts: sum, margin: price !== null && sum !== null ? (sum * (1-fee) / price - 1)*100 : null });
  }
  return rows;
}

function marginVisual(body, parts, fee) {
  if (!(body > 0) || !(parts > 0)) return '';
  const net = parts * (1-fee), maximum = Math.max(body, parts);
  return `<div class="pkg-visual" aria-label="본체 매입가와 구성품 판매 예상액 비교">
    <div><span>본체 매입</span><span class="pkg-track"><i style="width:${100*body/maximum}%"></i></span><b>${gold(body)}</b></div>
    <div><span>구성품 판매</span><span class="pkg-track"><i class="pkg-proceeds" style="width:${100*net/maximum}%"></i><i class="pkg-fee" style="width:${100*parts*fee/maximum}%"></i></span><b>${gold(parts)}</b></div>
    <p>수수료 ${gold(parts*fee)} · 판매 후 예상 수령 ${gold(net)}</p>
  </div>`;
}

export function boxPackagePanelHTML(margin, key = 'bunny') {
  if (!margin) return '';
  const awakening = key === 'awakening';
  const title = awakening ? '2027 각성의 서 패키지' : '바니바니 윈터 아라드 패키지';
  const count = awakening ? 5 : 3;
  const [body, ...parts] = margin.items;
  if (!body) return '';
  const partsSum = parts.length === count && new Set(margin.items.map(item => item.id)).size === count + 1 && parts.every(part => part.vwap > 0)
    ? parts.reduce((sum, part) => sum + part.vwap, 0) : null;
  const difference = partsSum !== null && body.vwap > 0
    ? partsSum * (1 - margin.fee) - body.vwap : null;
  const percent = difference === null ? '' : ` (${difference >= 0 ? '+' : ''}${(100 * difference / body.vwap).toFixed(2)}%)`;
  return `<section class="panel pkg-overview" aria-label="${title} 해체 마진">
    <div class="pkg-heading"><h3>${title} 해체 마진</h3><a href="https://df.nexon.com/community/news/seriashop/${awakening ? 677 : 671}">공식 구성 보기 →</a></div>
    <div class="pkg-stats">
      <div class="pkg-net"><span>수수료 3% 반영 해체 마진</span><strong class="${difference > 0 ? 'up' : difference < 0 ? 'down' : ''}">${gold(difference)}${percent}</strong></div>
      <div><span>패키지 가격</span><strong>${gold(body.vwap)}</strong></div>
      <div><span>구성 상자 ${count}종 합계</span><strong>${gold(partsSum)}</strong></div>
    </div>
    ${marginVisual(body.vwap, partsSum, margin.fee)}
    <ul class="hint">${margin.items.map(item => `<li><a href="index.html#${encodeURIComponent(item.id)}">${escapeHTML(item.name)}</a> · ${gold(item.vwap)} · 체결 ${fmt(item.n)}건</li>`).join('')}</ul>
    <p class="hint">최근 24시간 동안 수집한 거래를 수량에 따라 가중평균했어요. 본체와 상자 ${count}종이 모두 거래돼야 계산할 수 있어요. 수집을 시작하기 전 거래는 일부 빠질 수 있어요.</p>
    ${awakening ? '<p class="hint">열지 않은 상자 5개를 한 개씩 판다고 가정해요. 세라 상자 속 증폭권이나 코인으로 교환하는 황금빛 상자는 따로 더하지 않아요. 실제 판매 금액은 달라질 수 있어요.</p>' : ''}
  </section>`;
}

export function packagePanelHTML(data, showLink = true) {
  const margin = data.margin;
  const complete = margin?.partsComplete && margin.pkg > 0;
  const net = complete ? margin.partsSum * (1 - margin.fee) : null;
  return `<section class="panel pkg-overview" aria-label="유랑악단 패키지 해체 마진">
    <div class="pkg-heading"><h3>유랑악단 패키지 해체 마진</h3>${showLink ? '<a href="research.html#package/forest">가격 추이·이벤트 관측 →</a>' : ''}</div>
    <div class="pkg-stats">
      <div class="pkg-net"><span>수수료 3% 반영 차이</span><strong class="${complete && net > margin.pkg ? 'up' : complete && net < margin.pkg ? 'down' : ''}">${gold(complete ? net - margin.pkg : null)}</strong></div>
      <div><span>패키지 가격</span><strong>${gold(margin?.pkg)}</strong></div>
      <div><span>구성 상자 5종 합계</span><strong>${gold(margin?.partsComplete ? margin.partsSum : null)}</strong></div>
    </div>
    ${complete ? marginVisual(margin.pkg, margin.partsSum, margin.fee) : ''}
    <p class="hint">최근 24시간 체결의 수량가중평균입니다. 구성 상자 5종이 모두 관측될 때 계산하며, 같은 시점에 사고팔 수 있는 차익을 뜻하지 않습니다.</p>
  </section>`;
}
