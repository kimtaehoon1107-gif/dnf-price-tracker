// 임시 DB 전용. 운영 출처의 원본 ID/집계 경계를 분석 DB의 새 ID와 섞지 않는다.
import assert from 'node:assert/strict';
import type { Client } from 'pg';
import { quote } from './archive.ts';
import { mergeTradeHistory, mergeSnapshotHistory, type HistoryOwner } from './history-merge.ts';
import { endedSeasons } from './item-seasons.ts';
import { buildDisplayPrices } from './build-display-prices.ts';
import { buildPriceDistribution } from './build-price-distribution.ts';

export async function installBuildClock(client: Client) {
  await client.query(`CREATE FUNCTION public.now() RETURNS timestamptz LANGUAGE sql STABLE AS
    $$ SELECT current_setting('dnf.as_of')::timestamptz $$`);
}

// C가 생기기 전 구간까지 2개 DB의 점검을 요구하면 정상인 과거가 결측으로 바뀐다.
export async function unifyCollectionHealth(client: Client, activeSources: string[], asOf: string) {
  await client.query(`CREATE TEMP TABLE build_health ON COMMIT DROP AS ${activeSources.map(s=>
    `SELECT '${s}'::text AS source_schema,checked_at,gap_min,stale_items FROM ${quote(s)}.collection_health`).join(' UNION ALL ')}`);
  await client.query(`CREATE TABLE public.collection_health AS WITH latest AS (
      SELECT DISTINCT ON(source_schema,date_bin(interval '5 minutes',checked_at,'2000-01-01'::timestamptz)) *,
        date_bin(interval '5 minutes',checked_at,'2000-01-01'::timestamptz) AS slot
      FROM build_health WHERE checked_at<=$2
      ORDER BY source_schema,date_bin(interval '5 minutes',checked_at,'2000-01-01'::timestamptz),checked_at DESC
    ), expected AS (
      SELECT DISTINCT s.slot,o.source_schema FROM (SELECT DISTINCT slot FROM latest) s JOIN history_owners o
        ON tstzrange(o.from_at,o.to_at,'[)') && tstzrange(s.slot,s.slot+interval '5 minutes','[)')
      WHERE o.source_schema=ANY($1)
    ) SELECT coalesce(max(l.checked_at),e.slot) checked_at,
      CASE WHEN count(l.gap_min)=count(*) THEN max(l.gap_min) ELSE NULL END gap_min,
      CASE WHEN count(l.stale_items)=count(*) THEN sum(l.stale_items)::int ELSE NULL END stale_items
    FROM expected e LEFT JOIN latest l USING(slot,source_schema) GROUP BY e.slot`,[activeSources,asOf]);
}

// 공통 시각 뒤에 수집된 현재 호가는 같은 출처의 최신 매물과 함께 표시한다.
// 이 스냅샷은 시계열, 집계, 연구에 쓰는 listing_snapshots에 넣지 않는다.
export async function buildCurrentPurchaseSnapshots(client: Client, sources: string[], asOf: string) {
  const current = sources.map(source => `
    SELECT i.item_id, s.listing_count, s.min_unit_price, s.median, s.captured_at, s.total_qty
    FROM public.items i JOIN history_owners o USING (item_id)
    JOIN LATERAL (
      SELECT captured_at, listing_count, min_unit_price, median, total_qty
      FROM ${quote(source)}.listing_snapshots s
      WHERE s.item_id=i.item_id AND s.upgrade IS NULL AND s.captured_at>$1::timestamptz
        AND (o.from_at IS NULL OR s.captured_at>=o.from_at)
      ORDER BY s.captured_at DESC, s.id DESC
      LIMIT 1
    ) s ON true
    WHERE i.category IN ('재료·소모품', '소울 결정')
      AND o.source_schema='${source}' AND o.to_at IS NULL
  `).join(' UNION ALL ');
  await client.query(`CREATE TABLE public.current_purchase_snapshots AS ${current}`, [asOf]);
}

/** 호출자가 모든 입력을 복원한 뒤 repeatable read 안에서 담당 기간을 전달한다. */
export async function unifyMarket(client: Client, sources: string[], owners: HistoryOwner[], asOf: string,
  globals: { source: string; from: string | null; to: string | null }[]) {
  assert(sources.length && sources.length === new Set(sources).size);
  sources.forEach(quote);
  assert(globals.length && globals.every(g => sources.includes(g.source)));
  // 과거 시작부터 현재까지 연속된 담당 기간을 명시해야 한다.
  for (const id of new Set(owners.map(o => o.itemId))) {
    const epochs = owners.filter(o => o.itemId===id).sort((a,b) => (a.from??'').localeCompare(b.from??''));
    assert.equal(epochs[0].from,null); assert.equal(epochs.at(-1)!.to,null);
  }
  assert.equal(globals[0].from,null); assert.equal(globals.at(-1)!.to,null);
  for(let i=1;i<globals.length;i++) {
    assert.equal(globals[i-1].to,globals[i].from);
    assert(globals[i].from && (!globals[i].to || Date.parse(globals[i].from!)<Date.parse(globals[i].to!)));
  }
  const trades = await mergeTradeHistory(client,sources,asOf);
  const snapshots = await mergeSnapshotHistory(client,sources,owners,asOf);
  // ALTER로 성장한 A와 새 스키마 B/C는 물리적 열 순서가 다를 수 있다.
  const columns = new Map<string,string>();
  for(const table of ['items','listings','collection_quality']) {
    const fields=(await client.query(`SELECT * FROM ${quote(sources[0])}.${quote(table)} LIMIT 0`)).fields;
    columns.set(table,fields.map(f=>`t.${quote(f.name)}`).join(','));
  }
  const current = (table: string) => sources.map(s => `SELECT ${columns.get(table)} FROM ${quote(s)}.${quote(table)} t
    JOIN history_owners o ON o.item_id=t.item_id AND o.source_schema='${s}' AND o.to_at IS NULL`).join(' UNION ALL ');
  await client.query(`CREATE TABLE public.items AS ${current('items')}; ALTER TABLE public.items ADD PRIMARY KEY(item_id)`);
  assert.equal((await client.query('SELECT count(*)::int n FROM public.items')).rows[0].n,new Set(owners.map(o=>o.itemId)).size);
  // 이 일회성 DB에서만 종료된 담당 품목을 과거 차트·연구 대상에 포함한다.
  // 운영 DB의 tracked는 수집 스위치이고, 실시간 화면·예측 여부는 빌드 시각으로 판정한다.
  await client.query('UPDATE public.items SET tracked=true WHERE NOT tracked AND item_id=ANY($1)',
    [[...endedSeasons(asOf).keys()]]);
  await client.query(`CREATE TEMP TABLE build_source_states ON COMMIT DROP AS ${sources.map(s =>
    `SELECT '${s}'::text AS source_schema,raw_from,raw_max_id,refreshed_at FROM ${quote(s)}.candle_pipeline_state WHERE singleton`).join(' UNION ALL ')}`);
  const invalid = (await client.query(`SELECT 1 FROM build_source_states WHERE raw_max_id IS NULL OR refreshed_at IS NULL LIMIT 1`)).rowCount;
  assert.equal(invalid,0,'집계 성공 경계가 없는 출처입니다');
  const activeSources = [...new Set(owners.filter(o=>o.to===null).map(o=>o.source))];
  const state = (await client.query(`SELECT min(refreshed_at) AS refreshed_at,min(raw_from) AS raw_from
    FROM build_source_states WHERE source_schema=ANY($1)`,[activeSources])).rows[0];
  // 가장 오래된 출처의 완전한 원본 경계 전은 이미 원본이 정리된 시간봉일 수 있다.
  const rawFrom = (await client.query(`SELECT raw_from FROM build_source_states WHERE source_schema=$1`,[sources[0]])).rows[0].raw_from;
  await client.query(`CREATE TEMP TABLE build_trade_keys ON COMMIT DROP AS
    SELECT item_id,sold_date,unit_price,count,reinforce,dup_seq,bool_or(i.source_id<=s.raw_max_id) AS eligible
    FROM history_trade_input i JOIN build_source_states s USING(source_schema) GROUP BY 1,2,3,4,5,6;
    CREATE TEMP TABLE build_trade_eligible ON COMMIT DROP AS
    SELECT m.*,k.eligible FROM merged_trades m JOIN build_trade_keys k USING(item_id,sold_date,unit_price,count,reinforce,dup_seq)`);
  await client.query(`CREATE TABLE public.trades AS SELECT row_number() OVER (ORDER BY eligible DESC,id)::bigint AS id,
    item_id,sold_date,unit_price,count,price,reinforce,refine,amplification_name,dup_seq,ingested_at FROM build_trade_eligible;
    CREATE UNIQUE INDEX ON public.trades(id); CREATE INDEX ON public.trades(item_id,sold_date)`);
  const maxId = (await client.query('SELECT count(*)::text n FROM build_trade_eligible WHERE eligible')).rows[0].n;
  await client.query(`CREATE TABLE public.candles_1h AS SELECT * FROM ${quote(sources[0])}.candles_1h WHERE hour<$1`,[rawFrom]);
  await client.query(`INSERT INTO public.candles_1h (item_id,hour,o,h,l,c,vwap,qty,n,raw_complete)
    SELECT item_id,date_trunc('hour',sold_date),(array_agg(unit_price ORDER BY sold_date,id))[1],max(unit_price),min(unit_price),
      (array_agg(unit_price ORDER BY sold_date DESC,id DESC))[1],sum(unit_price::numeric*count)/sum(count),sum(count)::int,count(*)::int,true
    FROM public.trades WHERE sold_date>=$1 AND id<=$2 GROUP BY 1,2`,[rawFrom,maxId]);
  await client.query(`CREATE UNIQUE INDEX ON public.candles_1h(item_id,hour);
    CREATE TABLE public.candle_pipeline_state(singleton boolean,raw_from timestamptz,raw_max_id bigint,refreshed_at timestamptz)`);
  await client.query('INSERT INTO public.candle_pipeline_state VALUES(true,$1,$2,$3)',[state.raw_from,maxId,state.refreshed_at]);
  // 정리 전 통합 원본에서 수량 분위수를 계산한다. 오래된 불완전 원본은 봉과 대조해 제외한다.
  await buildPriceDistribution(client);
  await buildDisplayPrices(client);
  // 보관본에 남은 정리 전 원본 때문에 현재가/요일 표본의 운영 조회 창이 늘어나지 않게 한다.
  // 장기 봉은 위에서 복원했으며 원본 전체는 출처별 분석 테이블과 R2에 그대로 남아 있다.
  await client.query('DELETE FROM public.trades WHERE sold_date<$1',[state.raw_from]);
  await client.query(`CREATE TABLE public.listing_snapshots AS SELECT id,item_id,captured_at,min_unit_price,p10,p25,median,
    listing_count,total_qty,upgrade,upgrade_max FROM merged_listing_snapshots;
    CREATE INDEX ON public.listing_snapshots(item_id,captured_at);
    CREATE TABLE public.listings AS ${current('listings')}`);
  await buildCurrentPurchaseSnapshots(client, sources, asOf);
  // copied 상태가 있는 출처끼리는 자연키로 정리하고, 재관측으로 생긴 무효화는 후속 출처까지 반영한다.
  await client.query(`CREATE TEMP TABLE build_deltas ON COMMIT DROP AS ${sources.map(s=>
    `SELECT '${s}'::text AS source_schema,t.* FROM ${quote(s)}.listing_deltas t`).join(' UNION ALL ')};
    CREATE INDEX ON build_deltas(auction_no,item_id,observed_at,reason);
    CREATE TABLE public.listing_deltas AS SELECT d.id,d.auction_no,d.item_id,d.unit_price,d.qty_sold,d.prev_count,d.new_count,d.observed_at,d.reason,
      (SELECT max(x.invalidated_at) FROM build_deltas x WHERE
        (x.auction_no,x.item_id,x.observed_at,x.reason)=(d.auction_no,d.item_id,d.observed_at,d.reason)) AS invalidated_at
    FROM build_deltas d JOIN history_owners o ON d.item_id=o.item_id AND d.source_schema=o.source_schema
      AND tstzrange(o.from_at,o.to_at,'[)') @> d.observed_at`);
  await client.query(`CREATE TABLE public.collection_runs AS SELECT id,item_id,source,started_at,finished_at,sold_rows,sold_new,
    sold_span_min,saturated,listing_rows,deltas_found,CASE WHEN status='failed' THEN 'archived failure' ELSE NULL END AS error
    FROM (${current('collection_quality')}) q`);
  const globalSource = globals.at(-1)!.source;
  for(const table of ['events','research_forecast_batches','research_actuals','market_rankings'])
    await client.query(`CREATE TABLE public.${quote(table)} AS SELECT * FROM ${quote(globalSource)}.${quote(table)}`);
  for(const [table,time] of [['legendary_card_floor','captured_at'],['legendary_card_scans','started_at']]) {
    await client.query(`CREATE TABLE public.${quote(table)} (LIKE ${quote(sources[0])}.${quote(table)})`);
    if(table==='legendary_card_floor') await client.query('ALTER TABLE public.legendary_card_floor ADD COLUMN IF NOT EXISTS cheapest10 jsonb');
    const projection=table==='legendary_card_floor' ? '(jsonb_populate_record(NULL::public.legendary_card_floor,to_jsonb(source_row))).*' : '*';
    for(const epoch of globals) await client.query(`INSERT INTO public.${quote(table)} SELECT ${projection} FROM ${quote(epoch.source)}.${quote(table)} source_row
      WHERE tstzrange($1,$2,'[)') @> ${quote(time)} AND ${quote(time)}<=$3`,[epoch.from,epoch.to,asOf]);
  }
  await unifyCollectionHealth(client,activeSources,asOf);
  await installBuildClock(client);
  return { trades,snapshots,asOf,through:state.refreshed_at.toISOString() };
}
