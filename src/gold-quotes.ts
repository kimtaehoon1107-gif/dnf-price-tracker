import assert from 'node:assert/strict';

type QuoteDay = {date:string;meanWonPerMillionGold:number;sampleCount:number};
type Post = {id:number;date:string;title:string;author:string};
export type GoldBatch = {from:string;through:string;checked:string;reviewed:number;quotes:number;days:QuoteDay[]};
const nextDay=(date:string)=>new Date(Date.parse(`${date}T00:00:00Z`)+86400000).toISOString().slice(0,10);
const validDay=(day:string)=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;

export function quoteFromTitle(title:string) {
  const text=title.normalize('NFKC');
  const patterns=[/(?<!\d)(\d{3,4})\s*[:대]\s*1(?!\d)/g,/(?<!\d)1\s*[:대]\s*(\d{3,4})(?!\d)/g,
    /(?<!\d)(\d{3,4})\s*원?\s*=\s*(?:100\s*만|백만)(?!\d)/g,/(?:100\s*만|백만)\s*(?:골드)?\s*(?:당|에|\/|=)\s*(\d{3,4})(?!\d)/g];
  const prices=[...new Set(patterns.flatMap(pattern=>[...text.matchAll(pattern)].map(match=>Number(match[1]))).filter(price=>price>=100&&price<=3000))];
  return prices.length===1?prices[0]:null;
}

export function aggregateGoldQuotes(posts:Post[],from:string,through:string,checked:string):GoldBatch {
  const target=new Map(posts.filter(post=>post.date>=from&&post.date<=through).map(post=>[post.id,post]));
  const quoted=[...target.values()].flatMap(post=>{
    const price=quoteFromTitle(post.title);
    return price!==null&&post.author?[{...post,price}]:[];
  });
  const latest=new Map([...quoted].sort((a,b)=>a.id-b.id).map(post=>[`${post.date}\0${post.author}`,post]));
  const daily=new Map<string,number[]>();
  for(const post of latest.values()){
    if(!daily.has(post.date))daily.set(post.date,[]);
    daily.get(post.date)!.push(post.price);
  }
  return {from,through,checked,reviewed:target.size,quotes:quoted.length,
    days:[...daily].sort((a,b)=>a[0].localeCompare(b[0])).map(([date,values])=>({date,meanWonPerMillionGold:values.reduce((a,b)=>a+b,0)/values.length,sampleCount:values.length}))};
}

export function appendGoldBatch(data:any,batch:GoldBatch) {
  assert([batch.from,batch.through,batch.checked].every(validDay),'KST 날짜 형식 오류');
  assert.equal(batch.from,nextDay(data.throughDate),'이전에 확인한 날짜 다음 날부터 연속 확인해야 합니다');
  assert(batch.from<=batch.through&&batch.through<batch.checked,'끝난 날짜만 추가합니다');
  assert(Number.isInteger(batch.reviewed)&&Number.isInteger(batch.quotes)&&batch.reviewed>=batch.quotes&&batch.quotes>=0,'확인 게시글 수 오류');
  assert(batch.days.every((day,i)=>validDay(day.date)&&day.date>=batch.from&&day.date<=batch.through&&(!i||day.date>batch.days[i-1].date)&&
    Number.isFinite(day.meanWonPerMillionGold)&&day.meanWonPerMillionGold>=100&&day.meanWonPerMillionGold<=3000&&Number.isInteger(day.sampleCount)&&day.sampleCount>0),'일별 평균·표본 오류');
  const samples=batch.days.reduce((sum,day)=>sum+day.sampleCount,0);
  assert(samples<=batch.quotes,'중복 제거 표본 수 오류');
  assert(data.days.every((day:QuoteDay)=>day.date<batch.from),'기존 기록 덮어쓰기 금지');
  return {...data,throughDate:batch.through,totalSamples:data.totalSamples+samples,days:[...data.days,...batch.days],
    collection:{...data.collection,date:batch.checked,reviewedPostCount:data.collection.reviewedPostCount+batch.reviewed,
      titlesWithQuoteCount:data.collection.titlesWithQuoteCount+batch.quotes,
      batches:[...(data.collection.batches??[]),{from:batch.from,through:batch.through,checked:batch.checked,reviewed:batch.reviewed,quotes:batch.quotes,samples}]}};
}
