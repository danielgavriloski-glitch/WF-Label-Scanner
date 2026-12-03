import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleApi, type Env} from '../src/api.ts';

const db=new DatabaseSync(':memory:');
for(const migration of ['0001_shared','0002_device'])db.exec(readFileSync(new URL('../migrations/'+migration+'.sql',import.meta.url),'utf8'));
function prepare(q:string,args:unknown[]=[]):ReturnType<Env['DB']['prepare']>{
 return {
  bind:(...a)=>prepare(q,a),
  run:async()=>({meta:{changes:Number(db.prepare(q).run(...args as never[]).changes)}}),
  first:async <T>()=>(db.prepare(q).get(...args as never[])||null) as T|null,
  all:async <T>()=>({results:db.prepare(q).all(...args as never[]) as T[]}),
 };
}
const env:Env={WFAG_OWNER_EMAIL:'owner@wfag.test',DB:{prepare,batch:async qs=>{
 db.exec('BEGIN');try{const results=[];for(const q of qs)results.push(await q.run());db.exec('COMMIT');return results;}
 catch(err){db.exec('ROLLBACK');throw err;}
}}};
const site='https://wfag.test';
async function call(who:string,path:string,method='GET',body?:unknown,origin=site){
 const headers:Record<string,string>={};
 if(who)Object.assign(headers,{'oai-authenticated-user-id':who,'oai-authenticated-user-email':who+'@wfag.test'});
 if(body!==undefined)Object.assign(headers,{'Content-Type':'application/json',origin});
 const response=await handleApi(new Request(site+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 return {status:response.status,body:await response.json()};
}
const expect=async(p:ReturnType<typeof call>,s:number)=>{const r=await p;assert.equal(r.status,s,JSON.stringify(r.body));return r.body;};
async function invite(role:string,who:string){
 const x=await expect(call('owner','/api/invites','POST',{role}),201);
 const token=new URL(x.link).hash.slice(8);
 await expect(call(who,'/api/invite/accept','POST',{token}),200);
 await expect(call('other','/api/invite/accept','POST',{token}),410);
}
await expect(call('','/api/pickups'),401);
await expect(call('outsider','/api/pickups'),403);
await invite('colleague','driver1');
await invite('colleague','driver2');
await invite('accountant','accountant');
await expect(call('driver1','/api/hours?from=2026-01-01&to=2026-12-31'),403);
await expect(call('driver1','/api/invites','POST',{role:'accountant'}),403);
await expect(call('driver1','/api/pickups','POST',{location:'Охрид',description:'Пратка'},'https://other.test'),403);
await expect(call('accountant','/api/pickups'),403);
const old={id:'cargo_before_today',company:'Магацин',location:'Велес',goods:'Стара пратка',status:'delivered',documents:['not-shared'],notes:'not-shared',lat:1,lon:2};
await expect(call('owner','/api/pickups/import','POST',{items:[old]}),200);
await expect(call('owner','/api/pickups/import','POST',{items:[old]}),200);
const created=await expect(call('driver1','/api/pickups','POST',{location:'Охрид',description:'Нова пратка'}),201);
const rows=await expect(call('driver2','/api/pickups'),200);
assert.equal(rows.length,2);
assert.equal(rows.find((x:any)=>x.id===old.id).status,'Подигната');
assert.ok(!JSON.stringify(rows).includes('not-shared'));
const latest=rows.find((x:any)=>x.id===created.id);
await expect(call('driver2','/api/pickups/'+created.id,'PATCH',{status:'Подигната',updatedAt:latest.updated_at}),200);
await expect(call('driver1','/api/pickups/'+created.id,'PATCH',{status:'Не треба да се подига',updatedAt:latest.updated_at}),409);
await expect(call('driver2','/api/pickups/'+created.id,'DELETE',{}),403);
await expect(call('owner','/api/pickups/'+created.id,'DELETE',{}),200);
assert.equal((await expect(call('driver2','/api/pickups'),200)).length,1);
const from='2026-01-01',to='2026-12-31',query='?from='+from+'&to='+to;
const hour={day:'2026-11-20',type:'Работа',start:'09:30',end:'18:00',worked:510,regular:480,overtime:30,travel:75,pause:0,credit:0,auto:false};
await expect(call('accountant','/api/hours/sync','POST',{rows:[hour],revision:3}),403);
await expect(call('owner','/api/hours/sync','POST',{rows:[hour],revision:3}),200);
await expect(call('owner','/api/hours/sync','POST',{rows:[{...hour,worked:300}],revision:2}),200);
assert.equal((await expect(call('accountant','/api/hours'+query),200))[0].worked,510);
await expect(call('accountant','/api/reports/event','POST',{kind:'excel',from,to}),200);
await expect(call('accountant','/api/reports/event','POST',{kind:'confirmed',from,to}),200);
const events=await expect(call('owner','/api/events'),200);
assert.equal(events.filter((x:any)=>x.kind==='pickup_imported').length,1);
assert.deepEqual(events.slice(0,2).map((x:any)=>x.kind),['report_confirmed','report_exported']);
await expect(call('owner','/api/members/revoke','POST',{id:'driver2'}),200);
await expect(call('driver2','/api/pickups'),403);
const device=await expect(call('owner','/api/device','POST',{}),201);
async function phone(path:string,method:string,body?:unknown){
 return handleApi(new Request(site+path,{method,headers:{Authorization:'Bearer '+device.token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
}
assert.equal((await phone('/api/device/status','GET')).status,200);
assert.equal((await phone('/api/hours/sync','POST',{rows:[hour],revision:4})).status,200);
assert.equal((await phone('/api/pickups/import','POST',{items:[old]})).status,200);
assert.equal((await phone('/api/hours'+query,'GET')).status,401);
assert.equal((await phone('/api/invites','POST',{role:'colleague'})).status,401);
await expect(call('owner','/api/device','DELETE',{}),200);
assert.equal((await phone('/api/device/status','GET')).status,403);
console.log('WFAG API: shared old/new pickups, idempotent import, role isolation, full-year hours, stale sync and audit passed');
