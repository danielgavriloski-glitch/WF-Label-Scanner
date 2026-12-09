import test from 'node:test';
import assert from 'node:assert/strict';
import {pickupAgeDays,pickupAgeClass,newestGoods} from '../src/goods-view.js';
test('age boundaries and midnight are calendar days in Skopje, including DST',()=>{
 const created='2026-10-20T22:40:00.000Z'; // Oct 21 00:40 in Skopje
 const date=s=>new Date(s);
 for (const [clock,age,color] of [
  ['2026-10-21T08:00:00Z',0,'age-green'],
  ['2026-10-27T22:59:59Z',6,'age-green'],
  ['2026-10-27T23:00:00Z',7,'age-orange'],
  ['2026-11-03T22:59:59Z',13,'age-orange'],
  ['2026-11-03T23:00:00Z',14,'age-red'],
 ]) {
  assert.equal(pickupAgeDays(created,date(clock)),age);
  assert.equal(pickupAgeClass(created,date(clock)),color);
 }
 assert.equal(pickupAgeDays('missing'),null);
 assert.equal(pickupAgeDays(null),null);
});
test('a recent edit to old goods does not move it above newly added goods',()=>{
 const rows=[{id:'old',created_at:'2026-10-01',updated_at:'2026-10-31'},{id:'new',created_at:'2026-10-30',updated_at:'2026-10-30'}];
 assert.deepEqual(newestGoods(rows).map(x=>x.id),['new','old']);
 assert.equal(rows[0].id,'old');
});
