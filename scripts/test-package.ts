import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { boxPackagePanelHTML, packagePanelHTML, packageDailyMargins } from '../web/package.js';
const html = packagePanelHTML({ margin: { pkg: 30e6, partsSum: 33e6, partsComplete: true, fee: .03 } });
assert.match(html, /2,010,000 골드/);
assert.doesNotMatch(html, /주또주|pkg-calculator|<input|NaN|undefined/);
const missing = packagePanelHTML({ margin: { pkg: 30e6, partsSum: 20e6, partsComplete: false, fee: .03 } });
assert.match(missing, /계산 대기/);
assert.doesNotMatch(missing, /20,000,000 골드/);
assert.doesNotMatch(packagePanelHTML({}), /NaN|undefined/);
const bunny = { fee: .03, items: [30e6, 12e6, 11e6, 10e6].map((vwap, index) => ({
  id: String(index), name: String(index), vwap, n: 20,
})) };
assert.match(boxPackagePanelHTML(bunny), /2,010,000 골드 \(\+6\.70%\)/);
bunny.items[2].vwap = null;
assert.doesNotMatch(boxPackagePanelHTML(bunny), /2,010,000|22,000,000|NaN/);
assert.match(boxPackagePanelHTML(bunny), /수수료 3% 반영 해체 마진<\/span><strong class="">계산 대기/);
const awakening = JSON.parse(readFileSync('config/awakening-package.json', 'utf8'));
const owners = JSON.parse(readFileSync('config/history-sources.json', 'utf8')).owners;
const ids = awakening.items.map((item:any) => item.id);
assert.equal(new Set(ids).size, 6);
assert.equal(awakening.items[0].role, '패키지');
assert.deepEqual(awakening.items.slice(1).map((i:any) => i.name.replace('2027 각성의 서 ','')),
  ['아바타 풀세트 선택 상자','칭호 상자','오라 상자','크리쳐 상자','세라 상자']);
for (const id of ids) assert.equal(owners.filter((o:any) => o.itemId === id && o.to === null).length, 1);
const prices = [50e6, 8e6, 4e6, 6e6, 3e6, 31e6];
const boxes = awakening.items.map((item:any,i:number) => ({...item, vwap:prices[i], n:8}));
const panel = (items:any[]) => boxPackagePanelHTML({ fee:.03, items }, 'awakening');
assert.match(panel(boxes), /440,000 골드 \(\+0\.88%\)/);
assert.match(panel(boxes), /구성 상자 5종 합계/);
assert.match(panel(boxes), /seriashop\/677/);
for (const incomplete of [boxes.slice(1), boxes.slice(0,-1), [...boxes.slice(0,5),boxes[1]],
  boxes.map((item:any,i:number) => i===3 ? {...item,vwap:null} : item)]) {
  assert.match(panel(incomplete), /해체 마진<\/span><strong class="">계산 대기/);
  assert.doesNotMatch(panel(incomplete), /NaN|undefined/);
}
const dailyBoxes = new Map(ids.map((id:string,i:number) => [id, [
  {d:'2027-01-01',vwap:prices[i],qty:2}, {d:'2027-01-02',vwap:prices[i],qty:i===4?0:1}
]]));
const newYear = packageDailyMargins(ids,dailyBoxes,'2027-01-03',.03);
assert.equal(newYear.length,2);
assert.ok(Math.abs(newYear[0].margin - .88) < 1e-9);
assert.equal(newYear[1].margin,null);
assert.deepEqual(packageDailyMargins(ids,dailyBoxes,'2027-01-01',.03),[]);
const dates = ['2026-12-16','2026-12-17','2026-12-18','2026-12-19'];
const daily = new Map(['body','a','b','c'].map((id,i) => [id,dates.filter((_,j) => i!==2 || j!==1).map(d=>({d,vwap:[100,40,30,40][i],qty:1}))]));
const rows = packageDailyMargins(['body','a','b','c'],daily,'2026-12-19',.03);
assert.equal(rows.length,3);
assert.equal(rows[0].parts,110); assert.ok(Math.abs(rows[0].margin - 6.7)<1e-9);
assert.equal(rows[1].parts,null); assert.equal(rows[1].margin,null);
assert.equal(rows[2].price,100);
assert.match(html,/pkg-visual/);
assert.doesNotMatch(missing,/pkg-visual/);
console.log('패키지 해체 마진·결측·가치계산기 제거 통과');
