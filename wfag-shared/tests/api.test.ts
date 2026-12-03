import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleApi, type Env} from '../src/api.ts';

const db=new DatabaseSync(':memory:');
for(const migration of ['0001_shared','0002_device','0003_auth','0004_reports'])db.exec(readFileSync(new URL('../migrations/'+migration+'.sql',import.meta.url),'utf8'));
function prepare(q:string,args:unknown[]=[]):ReturnType<Env['DB']['prepare']>{
 return {
  bind:(...a)=>prepare(q,a),
  run:async()=>({meta:{changes:Number(db.prepare(q).run(...args as never[]).changes)}}),
  first:async <T>()=>(db.prepare(q).get(...args as never[])||null) as T|null,
  all:async <T>()=>({results:db.prepare(q).all(...args as never[]) as T[]}),
 };
}
const ownerKey='a'.repeat(64);
const ownerHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ownerKey))),b=>b.toString(16).padStart(2,'0')).join('');
const env:Env={WFAG_OWNER_EMAIL:'owner@wfag.test',WFAG_OWNER_KEY_SHA256:ownerHash,DB:{prepare,batch:async qs=>{
 db.exec('BEGIN');try{const results=[];for(const q of qs)results.push(await q.run());db.exec('COMMIT');return results;}
 catch(err){db.exec('ROLLBACK');throw err;}
}}};
import {monthWindow,dueNow} from '../src/reports.ts';
assert.equal(monthWindow(new Date('2026-03-31T10:00:00Z')).due,true);
assert.equal(monthWindow(new Date('2026-03-31T09:59:59Z')).due,false);
assert.equal(dueNow(new Date('2026-12-31T12:00:00Z'),{decision:'cancel',remind_at:null}).due,false);
assert.equal(dueNow(new Date('2026-12-31T12:00:00Z'),{decision:'later',remind_at:'2026-12-31T13:00:00Z'}).due,false);
assert.equal(dueNow(new Date('2026-12-31T13:00:00Z'),{decision:'later',remind_at:'2026-12-31T13:00:00Z'}).due,true);
const site='https://wfag.test';
const cookies=new Map<string,string>(),keys=new Map<string,string>();
async function call(who:string,path:string,method='GET',body?:unknown,origin=site){
 const headers:Record<string,string>={};
 if(cookies.has(who))headers.cookie=cookies.get(who)!;
 if(who==='spoofed')Object.assign(headers,{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@wfag.test'});
 if(body!==undefined)Object.assign(headers,{'Content-Type':'application/json',origin});
 const response=await handleApi(new Request(site+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 if(response.headers.has('set-cookie'))cookies.set(who,response.headers.get('set-cookie')!.split(';')[0]);
 return {status:response.status,body:await response.json()};
}
const expect=async(p:ReturnType<typeof call>,s:number)=>{const r=await p;assert.equal(r.status,s,JSON.stringify(r.body));return r.body;};
async function invite(role:string,who:string){
 const x=await expect(call('owner','/api/invites','POST',{role}),201);
 const token=new URL(x.link).hash.slice(8);
 const joined=await expect(call(who,'/api/invite/accept','POST',{token,name:who}),200);
 keys.set(who,joined.loginKey);
 await expect(call('other','/api/invite/accept','POST',{token,name:'other'}),410);
}
await expect(call('','/api/pickups'),401);
await expect(call('outsider','/api/pickups'),401);
await expect(call('spoofed','/api/pickups'),401);
await expect(call('owner','/api/login','POST',{key:ownerKey}),200);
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
const accountants=await expect(call('owner','/api/members'),200);
const recipient=accountants.find((x:any)=>x.role==='accountant').user_id;
await expect(call('owner','/api/reports/send','POST',{recipient,month:'2026-11',confirmed:false}),409);
await expect(call('driver1','/api/reports/send','POST',{recipient,month:'2026-11',confirmed:true}),403);
await expect(call('owner','/api/reports/decide','POST',{decision:'later'}),200);
const delivered=await expect(call('owner','/api/reports/send','POST',{recipient,month:'2026-11',confirmed:true}),200);
await expect(call('owner','/api/reports/send','POST',{recipient,month:'2026-11',confirmed:true}),200);
const received=await expect(call('accountant','/api/reports/received'),200);
assert.equal(received.length,1);
assert.equal((await expect(call('accountant','/api/reports/received/'+delivered.id),200)).rows[0].worked,510);
await expect(call('driver1','/api/reports/received/'+delivered.id),403);
const events=await expect(call('owner','/api/events'),200);
assert.equal(events.filter((x:any)=>x.kind==='pickup_imported').length,1);
assert.deepEqual(events.filter((x:any)=>['report_confirmed','report_exported'].includes(x.kind)).map((x:any)=>x.kind),['report_confirmed','report_exported']);
const members=await expect(call('owner','/api/members'),200);
await expect(call('owner','/api/members/revoke','POST',{id:members.find((m:any)=>m.email==='driver2').user_id}),200);
await expect(call('driver2','/api/pickups'),401);
await expect(call('driver2','/api/login','POST',{key:keys.get('driver2')}),401);
await expect(call('driver1','/api/logout','POST',{}),200);
await expect(call('driver1','/api/pickups'),401);
await expect(call('driver1','/api/login','POST',{key:keys.get('driver1')}),200);
await expect(call('driver1','/api/pickups'),200);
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
