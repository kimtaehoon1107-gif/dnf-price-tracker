// 전역 작업은 B에 기록하지만 수집 상태와 종목 목록은 모든 현재 담당 DB에서 읽는다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { endedSeasons } from './item-seasons.ts';

export function liveProjects() {
  const path='config/history-sources.json';
  if(!existsSync(path)) return [{name:'current',connectionString:process.env.DATABASE_URL!,ids:null as string[]|null}];
  const config=JSON.parse(readFileSync(path,'utf8'));
  return config.live.map((source:{schema:string;secret:string;project:string})=>{
    assert(['DATABASE_URL_B','DATABASE_URL_C'].includes(source.secret));
    const connectionString=process.env[source.secret];
    assert(connectionString,`${source.secret} 연결 설정이 없습니다`);
    assert.equal(new URL(connectionString).username,`postgres.${source.project}`);
    return {name:source.schema,connectionString,
      ids:config.owners.filter((o:any)=>o.source===source.schema&&o.to===null).map((o:any)=>o.itemId) as string[]};
  }) as {name:string;connectionString:string;ids:string[]|null}[];
}

export function liveClient(connectionString:string) {
  return new pg.Client({connectionString,connectionTimeoutMillis:15000,query_timeout:30000,
    ssl:{ca:readFileSync(new URL('../certs/supabase-prod-ca-2021.crt',import.meta.url),'utf8'),rejectUnauthorized:true}});
}

// 담당 이력은 유지한다. 종료된 담당 품목만 tracked 해제를 허용하며,
// 다른 DB의 중복 추적이나 담당 행 자체의 누락은 계속 차단한다.
export async function ownedItems(client: pg.Client, ids: string[] | null, asOf: number | string = Date.now()) {
  const ended = endedSeasons(asOf);
  const paused = (ids ?? []).filter(id => ended.has(id));
  const { rows } = await client.query<{item_id:string;item_name:string;tracked:boolean}>(
    'SELECT item_id,item_name,tracked FROM items WHERE tracked OR item_id=ANY($1) ORDER BY item_id', [paused]);
  if (ids) assert.deepEqual(rows.map(r => r.item_id), [...ids].sort(), '수집 담당 종목 불일치');
  return rows;
}

export async function trackedItems() {
  const result: {item_id:string;item_name:string}[]=[];
  for(const source of liveProjects()) {
    const client=liveClient(source.connectionString);
    try {
      await client.connect();
      const rows = await ownedItems(client, source.ids);
      for (const {item_id, item_name, tracked} of rows) if (tracked) result.push({item_id, item_name});
    } finally {await client.end();}
  }
  assert.equal(new Set(result.map(r=>r.item_id)).size,result.length,'종목 담당 중복');
  return result;
}
