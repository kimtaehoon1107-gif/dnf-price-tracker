import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Client } from 'pg';
import { endedSeasons, reissuedSeason } from '../src/item-seasons.ts';
import { ownedItems } from '../src/live-projects.ts';
import { activeForecastItems } from '../src/daily-forecast-input.ts';
import { rankedItems } from '../web/sidebar-model.js';

const before = '2026-12-24T05:59:59.999+09:00';
const end = '2026-12-23T21:00:00Z';
const ended = endedSeasons(end);
const returned = '2027-01-01T00:00:00+09:00';
const ticket = '2fa4e7695e0525198410238b68145800';
const box = 'c056e9b960204ed75706447b437c91df';
assert.equal(endedSeasons(Date.parse(returned) - 1).size, 13);
assert.equal(endedSeasons(returned).size, 0);
assert.equal(reissuedSeason(ticket, end), undefined);
assert.equal(reissuedSeason(ticket, returned)?.previousEnd, '2026-12-24T06:00:00+09:00');
assert.equal(reissuedSeason(box, returned), undefined);
assert.equal(endedSeasons('2027-01-28T05:59:59+09:00').size, 0);
assert.deepEqual([...endedSeasons('2027-01-28T06:00:00+09:00').keys()], [box]);
assert.equal(endedSeasons('2027-12-23T05:59:59+09:00').has(ticket), false);
assert.equal(endedSeasons('2027-12-23T06:00:00+09:00').get(ticket)?.label, '2027 시즌');
assert.equal(reissuedSeason(ticket, '2027-12-23T06:00:00+09:00'), undefined);
const catalog = JSON.parse(readFileSync('data/market-items.json', 'utf8'));
const names = catalog.filter((r:any) => ended.has(r.itemId)).map((r:any) => r.itemName);
assert.deepEqual(names.sort(), Array.from({length:13}, (_,i) => `+${i+3} 장비 증폭권[골고라이언]`).sort());
const baskets = JSON.parse(readFileSync('data/research-baskets.json', 'utf8'));
const tickets = baskets.find((b:any) => b.id === 'amp-ticket').members;
assert.equal(tickets.length, 9);
assert(tickets.every((t:any) => ended.has(t.id) && !endedSeasons(before).has(t.id)));
const members = JSON.parse(readFileSync('config/package-study-members.json', 'utf8'));
assert.equal(members.filter((m:any) => m.group === 'control' && ended.has(m.id)).length, 4);

const items = [...tickets, { ...tickets[0], id:'new-season-id' }].map(t => ({
  item_id:t.id, item_name:t.name, price_basis:'trade', vwap24:120, vwap_prev:100, api_qty24:300,
}));
assert.equal(activeForecastItems(items, before).length, 10);
assert.deepEqual(activeForecastItems(items, end), items.slice(-1));
assert.deepEqual(activeForecastItems(items, returned), items);
const ranks = rankedItems(items.map(i => ({ ...i, endedSeason:ended.get(i.item_id) })), 'up');
assert.deepEqual(ranks.map(i => i.item_id), ['new-season-id']);

const ids = [tickets[0].id, 'new-season-id'];
const db = (tracked:string[], present = ids) => ({
  async query(sql:string, [paused]:string[][]) {
    assert.match(sql, /WHERE tracked OR item_id=ANY/);
    return { rows:present.filter(id => tracked.includes(id) || paused.includes(id)).sort()
      .map(item_id => ({ item_id, tracked:tracked.includes(item_id) })) };
  },
}) as unknown as Client;
assert.equal((await ownedItems(db(ids), ids, end)).length, 2);
assert.equal((await ownedItems(db([ids[1]]), ids, end)).filter(r => r.tracked).length, 1);
await assert.rejects(ownedItems(db([ids[1]]), ids, before), /담당 종목 불일치/);
await assert.rejects(ownedItems(db([]), ids, end), /담당 종목 불일치/);
await assert.rejects(ownedItems(db([ids[1]], [ids[1]]), ids, end), /담당 종목 불일치/);
await assert.rejects(ownedItems(db(ids), [ids[1]], end), /담당 종목 불일치/);
console.log('시즌 종료 시각·담당 이력·순위·예측 검증 통과');
