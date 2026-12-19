import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settleComparison } from './settle-forecast-improvement.ts';
const dir = 'docs/evidence/forecast-improvement-20261219/';
const original = JSON.parse(readFileSync(dir+'future.json','utf8'));
const supplement = JSON.parse(readFileSync(dir+'future-ridge.json','utf8'));
const {target,h,v1IssuedIds,matchedAtFreeze} = supplement.targets[0];
const version = supplement.v1InitialArtifact.version;
const base = (id: string) => ({id,name:id,origin:original.origin,h,target});
const rows = v1IssuedIds.map((id: string) => ({...base(id),actual:100,values:{ets_level:100,existing:110,last:120}}));
const early = settleComparison(original,supplement,{version,generatedAt:'2026-12-21T14:59:00Z',rows,excluded:[],pending:[]},target);
assert.equal(early.status,'pending');
const ledger = {version,generatedAt:'2026-12-22T01:00:00Z',rows,excluded:[],pending:[]};
const result = settleComparison(original,supplement,ledger,target);
assert.equal(result.status,'settled');
if (result.status === 'settled') {
  assert.equal(result.matchedScored,matchedAtFreeze);
  assert.equal(result.scores.ets.mape,0);
  assert.equal(result.scores.selected.mape,result.scores.ridge.mape);
}
const first = rows[0];
assert.equal(settleComparison(original,supplement,{...ledger,rows:rows.slice(1),pending:[base(first.id)]},target).status,'pending');
assert.throws(()=>settleComparison(original,supplement,{...ledger,rows:rows.slice(1)},target));
assert.throws(()=>settleComparison(original,supplement,{...ledger,rows:[...rows,first]},target));
const settledMissing = settleComparison(original,supplement,{...ledger,rows:rows.slice(1),excluded:[{...base(first.id),reason:'missing actual'}]},target);
assert.equal(settledMissing.status,'settled');
if(settledMissing.status==='settled') assert.equal(settledMissing.excluded.length,1);
assert.throws(()=>settleComparison(original,supplement,{...ledger,version:'new'},target));
console.log('forecast settlement: calendar, original issue identities, pending, missing actual and same-case scoring passed');
