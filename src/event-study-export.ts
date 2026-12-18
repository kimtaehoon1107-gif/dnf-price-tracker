// 확정된 일회성 분석을 압축해 전달한다. 배포 때 통계 규칙을 다시 계산하지 않는다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { study, HOUR, type Candle } from './event-hourly-study.ts';
const compact=(c:any)=>({beforeHours:c.beforeHours,afterHours:c.afterHours,mode:c.mode,
  actual:c.actual?{pricePct:c.actual.pricePct,qtyPct:c.actual.qtyPct}:null,
  referenceCount:c.referenceCount,median:c.median,low:c.low,high:c.high,excessPp:c.excessPp,status:c.status});
export function eventStudyForItem(report:any, itemId:string) {
  assert.equal(report.exploratory,true);
  assert.equal(report.at,'2026-10-27T10:00:00.000Z');
  assert.equal(new Set(report.items.map((x:any)=>x.id)).size,38);
  const item=report.items.find((x:any)=>x.id===itemId);
  return {at:report.at,analyzedOn:'2026-11-03',sourceUrl:'https://df.nexon.com/community/news/notice/2928724',
    reportUrl:'https://github.com/kimtaehoon1107-gif/dnf-price-tracker/blob/main/docs/d-note-event-analysis-results-2026-11-03.md',
    inputHash:report.inputHash,comparisons:item?.comparisons.map(compact)??[],sensitivities:item?.sensitivities.map(compact)??[]};
}

export const FESTIVAL = { at:'2026-12-18T11:00:00.000Z', announced:'2026-11-20T11:00:00.000Z',
  sourceUrl:'https://df.nexon.com/community/news/magazine/2929009' };

export function festivalStudies(rows:(Candle & {item_id:string})[], itemIds:string[], through:string) {
  const at=Date.parse(FESTIVAL.at), announced=Date.parse(FESTIVAL.announced), end=Date.parse(through);
  const inputHash=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const byItem=new Map<string,Candle[]>();
  for(const row of rows) {
    if(!byItem.has(row.item_id)) byItem.set(row.item_id,[]);
    byItem.get(row.item_id)!.push(row);
  }
  return new Map(itemIds.map(id=>{
    const candles=(byItem.get(id)??[]).filter(row=>Date.parse(row.hour)<end);
    const observed=new Set(candles.filter(row=>row.vwap>0&&row.qty>0&&row.n>0).map(row=>Date.parse(row.hour)));
    const count=(start:number,hours:number)=>Array.from({length:hours},(_,i)=>start+i*HOUR).filter(t=>observed.has(t)).length;
    const comparison=(beforeHours:number,afterHours:number,mode:'all'|'noThursday'|'sameWeekday'='all')=>({
      ...compact(study(candles,at,announced,beforeHours,afterHours,mode,announced)),
      observedBefore:count(at-beforeHours*HOUR,beforeHours),observedAfter:count(at,afterHours),
      pending:end<at+afterHours*HOUR,
    });
    return [id,{at:FESTIVAL.at,sourceUrl:FESTIVAL.sourceUrl,through,priceBasis:'raw-candles-1h-v1',inputHash,
      reportUrl:'https://github.com/kimtaehoon1107-gif/dnf-price-tracker/blob/main/docs/festival-event-study-2026-12-19.md',
      dynamic:true,comparisons:[1,6,24].map(h=>comparison(6,h)),
      sensitivities:[comparison(24,6),comparison(6,6,'noThursday'),comparison(6,6,'sameWeekday')]}];
  }));
}
