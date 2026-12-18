import { calendarThumbnail } from '../web/sidebar-model.js';

// 공식 목록의 날짜와 제목에 명시된 적용일만 사용한다. 날짜 추정은 하지 않는다.
export const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
export function updateRows(html: string) {
  return [...html.matchAll(/<ul[^>]*>[\s\S]*?<li class="category">([\s\S]*?)<\/li>[\s\S]*?<li class="title"[^>]*data-no="(\d+)"[^>]*>([\s\S]*?)<div class="iconset">[\s\S]*?<li class="date">\s*(\d{4}\.\d{2}\.\d{2})/g)].map(m => {
    const title = text(m[3]), publishedDate = m[4].replaceAll('.', '-');
    const explicit = title.match(/(\d{1,2})\/(\d{1,2})\([월화수목금토일]\)/);
    let date = publishedDate;
    if (explicit) {
      let year = +publishedDate.slice(0, 4);
      if (+explicit[1] === 1 && publishedDate.slice(5, 7) === '12') year++;
      date = `${year}-${explicit[1].padStart(2,'0')}-${explicit[2].padStart(2,'0')}`;
    }
    return { id: m[2], category: text(m[1]), title, publishedDate, date, dateBasis: explicit ? '적용일 · 제목 명시' : '공지 게시일 · 적용일 미확인', url: `https://df.nexon.com/community/news/update/${m[2]}` };
  });
}
export function updateHeadings(html: string) {
  const body = html.split('<div class="bd_viewcont">')[1]?.split('<article class="bdview_btnarea')[0] ?? '';
  return [...new Set([...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map(m => text(m[1])).filter(Boolean))].slice(0, 3);
}

export function parsePeriodList(html: string, source: 'event' | 'seriashop') {
  const blocks = source === 'event'
    ? [...html.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/g)]
    : [...html.matchAll(/<ul\b([^>]*)>([\s\S]*?)<\/ul>/g)];
  const skipped: string[] = [];
  const periods = blocks.flatMap(m => {
    const title = text(m[2].match(/<b\b[^>]*>([\s\S]*?)<\/b>/)?.[1] ?? '');
    const range = m[2].match(/(\d{4}\.\d{2}\.\d{2})\s*~\s*(\d{4}\.\d{2}\.\d{2})?/);
    if (!title || (source === 'seriashop' && !title.includes('패키지'))) return [];
    if (source === 'event' && /\bopenCouponPop\s*\(/.test(m[1])) return [];
    if (!range) {
      if (/\b(?:data-(?:no|id)|onclick)\s*=/.test(m[1])) skipped.push(title);
      return [];
    }
    const id = m[1].match(/data-(?:no|id)="(\d+)"/)?.[1];
    // 공식 목록에는 onclick의 슬래시가 이스케이프된 링크도 포함된다.
    const target = m[1].replace(/\\\//g, '/').match(/window\.location\.href='(\/(?:pg|pr)\/[A-Za-z0-9_/-]+|\/community\/news\/seriashop\/\d+)'/)?.[1];
    const url = id ? `https://df.nexon.com/community/news/${source}/${id}` : target ? `https://df.nexon.com${target}` : null;
    const startDate = range[1].replaceAll('.', '-'), endDate = range[2]?.replaceAll('.', '-') ?? null;
    if (!url || (endDate && endDate < startDate)) {
      skipped.push(title);
      return [];
    }
    const thumbnail = [...m[2].matchAll(/<img\b[^>]*\ssrc=(["'])([^"']+)\1/gi)]
      .map(match => calendarThumbnail(match[2])).find(Boolean);
    return [{ id: `${source}:${id ?? target}`, source, title, category: title.includes('패키지') ? '패키지' : '이벤트', startDate, endDate, url,
      ...(thumbnail ? { thumbnail } : {}) }];
  });
  return { periods, skipped, candidates: periods.length + skipped.length };
}

export function periodRows(html: string, source: 'event' | 'seriashop') {
  return parsePeriodList(html, source).periods;
}
export function uniquePeriods(rows: any[]) {
  // 같은 패키지가 이벤트와 상점 양쪽에 나올 때 상점 판매기간을 우선한다.
  const result = new Map();
  for (const row of [...rows].sort((a,b) => Number(a.source === 'seriashop') - Number(b.source === 'seriashop'))) result.set(`${row.title.replace(/\s+/g,'')}:${row.startDate}`, row);
  // 상시 성장·정착 지원 패키지는 시세 캘린더에서 제외한다.
  return [...result.values()].filter(row => row.title.replace(/\s+/g, '') !== '세리아의성장/정착지원패키지');
}

export function mergeCalendarHistory(seed: any, published: any) {
  // 공개 사이트는 매번 새 checkout에서 빌드된다. 마지막 공개본과 함께 수동 등록한 seed를 유지한다.
  if (!Array.isArray(published?.entries) || !Array.isArray(published?.periods)
      || !Number.isFinite(Date.parse(published.checkedAt))) throw Error('공개 캘린더 형식 오류');
  const validUrl = (url: unknown) => typeof url === 'string' && /^https:\/\/df\.nexon\.com\/(?:community\/news\/(?:update|notice|magazine|event|seriashop)\/\d+|(?:pg|pr)\/[A-Za-z0-9_/-]+)$/.test(url);
  if (!published.entries.every((row: any) => row.id && row.title && row.date && Array.isArray(row.headings) && validUrl(row.url))
      || !published.periods.every((row: any) => row.id && row.title && row.startDate && ['event', 'seriashop'].includes(row.source) && validUrl(row.url))) {
    throw Error('공개 캘린더 항목 형식 오류');
  }
  const newer = !seed.checkedAt || Date.parse(published.checkedAt) >= Date.parse(seed.checkedAt);
  const combine = (older: any[], latest: any[]) => [...new Map([...older, ...latest].map((row) => [row.id, row])).values()];
  const periodCheckedAt = { ...seed.periodCheckedAt };
  const periodStatus = { ...seed.periodStatus };
  for (const source of ['event', 'seriashop']) {
    if (Date.parse(published.periodCheckedAt?.[source]) >= Date.parse(periodCheckedAt[source] ?? '1970-01-01')) {
      periodCheckedAt[source] = published.periodCheckedAt[source];
      if (published.periodStatus?.[source]) periodStatus[source] = published.periodStatus[source];
    }
  }
  return { ...seed, ...(newer ? published : {}),
    entries: newer ? combine(seed.entries, published.entries) : combine(published.entries, seed.entries),
    periods: uniquePeriods(combine(seed.periods ?? [], published.periods)), periodCheckedAt, periodStatus };
}
