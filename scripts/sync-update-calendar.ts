import { readFileSync, writeFileSync } from 'node:fs';
import { updateRows, updateHeadings, parsePeriodList, uniquePeriods, mergeCalendarHistory } from '../src/update-calendar.ts';
const path = 'web/update-calendar.json';
let previous: any = { checkedAt: null, entries: [], periods: [], periodCheckedAt: {}, periodStatus: {} };
try { previous = JSON.parse(readFileSync(path, 'utf8')); } catch {}
async function get(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'dnf-price-tracker official update calendar' } });
  if (!r.ok) throw Error(`HTTP ${r.status}`);
  return r.text();
}
try {
  const published = JSON.parse(await get('https://kimtaehoon1107-gif.github.io/dnf-price-tracker/update-calendar.json'));
  previous = mergeCalendarHistory(previous, published);
} catch (e) {
  console.warn('이전 공개 캘린더 불러오기 실패: 저장소 자료 사용', String(e));
}
const entries = new Map(previous.entries.map((e: any) => [e.id, e]));
let checkedAt = previous.checkedAt;
let updateStatus = 'ok';
try {
  const rows = updateRows(await get('https://df.nexon.com/community/news/update/list'));
  if (!rows.length) throw Error('공식 업데이트 목록 파싱 실패');
  for (const row of rows) {
    let headings = entries.get(row.id)?.headings ?? [];
    // 새 공지와 최근 두 공지의 수정 사항만 확인한다.
    if (!entries.has(row.id) || rows.indexOf(row) < 2) {
      try { headings = updateHeadings(await get(row.url)); }
      catch (e) { console.warn(`상세 확인 실패 ${row.id}`, String(e)); }
    }
    entries.set(row.id, { ...row, headings });
  }
  checkedAt = new Date().toISOString();
} catch (e) {
  console.warn('공식 업데이트 조회 실패: 마지막 확인 자료 유지', String(e));
  updateStatus = 'failed';
}
const periods = new Map((previous.periods ?? []).map((p: any) => [p.id, p]));
const periodCheckedAt = previous.periodCheckedAt ?? {};
const periodStatus: Record<string, { state: string; candidates?: number; parsed?: number }> = {};
for (const source of ['event', 'seriashop'] as const) {
  try {
    const found = parsePeriodList(await get(`https://df.nexon.com/community/news/${source}/list`), source);
    if (!found.periods.length) throw Error('기간 목록 파싱 실패');
    for (const period of found.periods) periods.set(period.id, period);
    periodStatus[source] = { state: found.skipped.length ? 'partial' : 'ok', candidates: found.candidates, parsed: found.periods.length };
    if (found.skipped.length) {
      console.warn(`${source} 기간 일부 파싱 실패: ${found.skipped.join(', ')}`);
    } else {
      periodCheckedAt[source] = new Date().toISOString();
    }
  } catch (e) {
    periodStatus[source] = { state: 'failed' };
    console.warn(`${source} 기간 갱신 실패: 이전 자료 유지`, String(e));
  }
}
if (!entries.size) throw Error('저장된 공식 업데이트 목록 없음');
writeFileSync(path, JSON.stringify({ periods: uniquePeriods([...periods.values()]), periodCheckedAt, periodStatus, checkedAt, updateStatus, entries: [...entries.values()].sort((a: any,b: any) => b.date.localeCompare(a.date)) }, null, 2) + '\n');
console.log(`공식 업데이트 캘린더 ${entries.size}건 · 기간 ${periods.size}건`);
