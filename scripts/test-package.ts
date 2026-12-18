import assert from 'node:assert/strict';
import { bunnyPackagePanelHTML, packagePanelHTML, packageDailyMargins } from '../web/package.js';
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
assert.match(bunnyPackagePanelHTML(bunny), /2,010,000 골드 \(\+6\.70%\)/);
bunny.items[2].vwap = null;
assert.doesNotMatch(bunnyPackagePanelHTML(bunny), /2,010,000|22,000,000|NaN/);
assert.match(bunnyPackagePanelHTML(bunny), /수수료 3% 반영 해체 마진<\/span><strong class="">계산 대기/);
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
