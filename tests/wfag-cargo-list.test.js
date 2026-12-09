const {test}=require('node:test'),assert=require('node:assert/strict');
const {age,group,pickupTime}=require('../app/src/main/assets/cargo-list.js');
test('age uses the Skopje calendar: green 0–6, amber 7–13, red 14+',()=>{
 const item={createdAt:'2026-03-22T23:05:00Z'};
 assert.equal(age(item,Date.parse('2026-03-29T21:59:59Z')),'new');
 assert.equal(age(item,Date.parse('2026-03-29T22:00:00Z')),'waiting');
 assert.equal(age(item,Date.parse('2026-04-05T21:59:59Z')),'waiting');
 assert.equal(age(item,Date.parse('2026-04-05T22:00:00Z')),'overdue');
 assert.equal(age({},Date.parse('2026-04-06T00:00:00Z')),null);
});
test('newest remains first and only actual pickup moves to history',()=>{
 const item=(id,createdAt,status='pending',extra={})=>({id,createdAt,status,...extra});
 const result=group([item('old','2026-11-20'),item('new','2026-12-08'),item('done','2026-11-25','picked_up'),item('cancel','2026-11-24','cancelled'),item('gone','2026-12-09','pending',{localDeletedAt:'2026-12-09T00:00:00Z'})]);
 assert.deepEqual(result.pending.map(x=>x.id),['new','old']);
 assert.deepEqual(result.picked.map(x=>x.id),['done']);assert.deepEqual(result.cancelled.map(x=>x.id),['cancel']);
 assert.match(pickupTime('2026-12-09T07:20:00Z'),/08:20|8:20/);
 assert.match(pickupTime(null),/не е запишано/);
});
