import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleApi, type Env} from '../src/api.ts';

const db=new DatabaseSync(':memory:');
let failStatement:RegExp|null=null;
for(const migration of ['0001_shared','0002_device','0003_auth','0004_reports','0005_accounting_snapshots','0006_goods_push','0007_pickup_event_indexes'])db.exec(readFileSync(new URL('../migrations/'+migration+'.sql',import.meta.url),'utf8'));
function prepare(q:string,args:unknown[]=[]):ReturnType<Env['DB']['prepare']>{
 return {
  bind:(...a)=>prepare(q,a),
  run:async()=>{if(failStatement?.test(q))throw Error('Synthetic write failure');return {meta:{changes:Number(db.prepare(q).run(...args as never[]).changes)}};},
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
const testMemberId=(email:string)=>db.prepare('SELECT user_id FROM members WHERE email=?').get(email)!.user_id;
const accountantId=testMemberId('accountant'),driverId=testMemberId('driver1');
await expect(call('driver1','/api/members/password','POST',{id:accountantId}),403);
await expect(call('owner','/api/members/password','POST',{id:accountantId},'https://other.test'),403);
const financePassword=await expect(call('owner','/api/members/password','POST',{id:accountantId}),201);
const cargoPassword=await expect(call('owner','/api/members/password','POST',{id:driverId}),201);
assert.notEqual(financePassword.password,cargoPassword.password);
assert.match(financePassword.password,/^[a-f0-9]{64}$/);
assert.equal(financePassword.link,site+'/');
await expect(call('old-recovery','/api/login','POST',{key:keys.get('accountant')}),401);
const freshFinance=await expect(call('fresh-accounting','/api/login','POST',{key:financePassword.password}),200);
const freshCargo=await expect(call('fresh-cargo','/api/login','POST',{key:cargoPassword.password}),200);
assert.equal(freshFinance.role,'accountant');assert.equal(freshCargo.role,'colleague');
await expect(call('fresh-accounting','/api/pickups'),403);
await expect(call('fresh-cargo','/api/hours?from=2026-01-01&to=2026-12-31'),403);
await expect(call('accountant','/api/me'),200);
keys.set('accountant',financePassword.password);keys.set('driver1',cargoPassword.password);
// Phone-created invitation, no email/name or code prompt, one successful claim.
const invitePhone=await expect(call('owner','/api/device','POST',{}),201);
const installToken='c'.repeat(64);
const proof=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(installToken))),b=>b.toString(16).padStart(2,'0')).join('');
const checkToken=(token:string)=>handleApi(new Request(site+'/api/device/status',{headers:{Authorization:'Bearer '+token}}),env);
assert.equal((await checkToken(installToken)).status,403);
await expect(call('driver1','/api/device/activate','POST',{proof}),403);
await expect(call('owner','/api/device/activate','POST',{proof},'https://untrusted.example'),403);
await expect(call('owner','/api/device/activate','POST',{proof:'bad'}),400);
await expect(call('owner','/api/device/activate','POST',{proof}),201);
assert.equal((await checkToken(proof)).status,403); // Browser proof never grants bearer access.
assert.equal((await checkToken(installToken)).status,200);
assert.equal((await checkToken(invitePhone.token)).status,200); // Existing phone still works.

const issue=async(token:string,role:string)=>handleApi(new Request(site+'/api/device/invites',{
 method:'POST',headers:{authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({role})
}),env);
assert.equal((await issue('0'.repeat(64),'accountant')).status,403);
await expect(call('driver1','/api/device/invites','POST',{role:'accountant'}),403);
const deviceRolePassword=(token:string,role:string)=>handleApi(new Request(site+'/api/device/password',{
 method:'POST',headers:{authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({role})
}),env);
assert.equal((await deviceRolePassword('0'.repeat(64),'accountant')).status,403);
await expect(call('owner','/api/device/password','POST',{role:'accountant'}),403);
await expect(call('driver1','/api/device/password','POST',{role:'accountant'}),403);
assert.equal((await deviceRolePassword(invitePhone.token,'colleague')).status,409); // Do not guess among two people.
const phoneFinance=await deviceRolePassword(invitePhone.token,'accountant');assert.equal(phoneFinance.status,201);
const fp=await phoneFinance.json();assert.equal(fp.role,'accountant');
await expect(call('fresh-after-phone','/api/login','POST',{key:fp.password}),200);
await expect(call('fresh-after-phone','/api/pickups'),403);
keys.set('accountant',fp.password);
const autoInvite=await issue(invitePhone.token,'customer');assert.equal(autoInvite.status,400);
const issued=await issue(invitePhone.token,'colleague');assert.equal(issued.status,201);
const autoToken=new URL((await issued.json()).link).hash.slice(8);
const opened=await expect(call('auto-open-phone','/api/invite/accept','POST',{token:autoToken}),200);
assert.equal(opened.role,'colleague');
await expect(call('forwarded-link','/api/invite/accept','POST',{token:autoToken}),410);
await expect(call('auto-open-phone','/api/me'),200);
await expect(call('auto-open-phone','/api/pickups'),200);
await expect(call('auto-open-phone','/api/hours?from=2026-01-01&to=2026-12-31'),403);
const memberId=db.prepare("SELECT user_id FROM members WHERE email='Царина и роба'").get()?.user_id;
assert.ok(memberId);
db.prepare('UPDATE sessions SET expires=? WHERE user_id=?').run(Date.now()+86400000,memberId!);
await expect(call('auto-open-phone','/api/me'),200);
assert.ok(Number(db.prepare('SELECT expires FROM sessions WHERE user_id=?').get(memberId!)?.expires)>Date.now()+300*86400000);
await expect(call('owner','/api/members/revoke','POST',{id:memberId}),200);
await expect(call('auto-open-phone','/api/me'),401);
await expect(call('owner','/api/device','DELETE',{}),200);
assert.equal((await issue(invitePhone.token,'colleague')).status,403);

await expect(call('driver1','/api/hours?from=2026-01-01&to=2026-12-31'),403);
await expect(call('driver1','/api/invites','POST',{role:'accountant'}),403);
await expect(call('driver1','/api/pickups','POST',{location:'Охрид',description:'Пратка'},'https://other.test'),403);
await expect(call('accountant','/api/pickups'),403);
const old={id:'cargo_before_today',company:'Магацин',location:'Велес',goods:'Стара пратка',status:'delivered',documents:['not-shared'],notes:'not-shared',lat:1,lon:2};
await expect(call('owner','/api/pickups/import','POST',{items:[old]}),200);
await expect(call('owner','/api/pickups/import','POST',{items:[old]}),200);
const RealDate=Date,instant=RealDate.now();
globalThis.Date=class extends RealDate {
 constructor(arg?:string|number|Date){super(arguments.length?arg as string:instant);}
 static now(){return instant;}
} as DateConstructor;
let created;
try{
 created=await expect(call('driver1','/api/pickups','POST',{location:'Охрид',description:'Нова пратка'}),201);
 const rows=await expect(call('driver2','/api/pickups'),200);
 assert.equal(rows.length,2);
 assert.equal(rows.find((x:any)=>x.id===old.id).status,'Подигната');
 assert.ok(!JSON.stringify(rows).includes('not-shared'));
 const latest=rows.find((x:any)=>x.id===created.id),url='/api/pickups/'+created.id;
 assert.equal(latest.updated_at,new RealDate(instant).toISOString());
 const next=await expect(call('driver2',url,'PATCH',{status:'Подигната',updatedAt:latest.updated_at}),200);
 assert.equal(next.updated_at,new RealDate(instant+1).toISOString());
 await expect(call('driver1',url,'PATCH',{status:'Не треба да се подига',updatedAt:latest.updated_at}),409);
 await expect(call('driver1',url,'PATCH',{status:'Подигната',updatedAt:latest.updated_at}),409);
 await expect(call('driver2',url,'PATCH',{status:'Подигната',updatedAt:next.updated_at}),200);
 const newest=await expect(call('driver2',url,'PATCH',{status:'Не треба да се подига',updatedAt:next.updated_at}),200);
 assert.equal(newest.updated_at,new RealDate(instant+2).toISOString());
}finally{globalThis.Date=RealDate;}
await expect(call('accountant','/api/pickups/'+created.id,'DELETE',{}),403);
await expect(call('driver2','/api/pickups/'+created.id,'DELETE',{}),200);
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
const deviceCapabilities=await phone('/api/device/status','GET');assert.equal(deviceCapabilities.status,200);
assert.deepEqual(await deviceCapabilities.json(),{ok:true,hoursSnapshotVersion:2,sharedPickupsVersion:1,sharedPickupWritesVersion:2});
assert.equal((await phone('/api/hours/sync','POST',{rows:[hour],revision:4})).status,200);
assert.equal((await phone('/api/pickups/import','POST',{items:[old]})).status,200);
assert.equal((await phone('/api/hours'+query,'GET')).status,401);
assert.equal((await phone('/api/invites','POST',{role:'colleague'})).status,401);

// The two installed role apps keep independent sessions in one browser.
const jar=new Map<string,string>();
jar.set('__Host-wfag',cookies.get('owner')!.split('=')[1]);
async function roleCall(role:string,path:string,method='GET',body?:unknown){
 const headers:Record<string,string>={'X-WFAG-Role':role,cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')};
 if(body!==undefined)Object.assign(headers,{'Content-Type':'application/json',origin:site});
 const response=await handleApi(new Request(site+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 const set=response.headers.get('set-cookie');
 if(set){const [name,value]=set.split(';')[0].split('=');if(value)jar.set(name,value);else jar.delete(name);}
 return {status:response.status,body:await response.json()};
}
await expect(roleCall('accountant','/api/login','POST',{key:fp.password}),200);
assert.ok(jar.has('__Host-wfag-accountant'));
await expect(roleCall('colleague','/api/login','POST',{key:keys.get('driver1')}),200);
assert.ok(jar.has('__Host-wfag-colleague'));
assert.equal((await expect(roleCall('accountant','/api/me'),200)).role,'accountant');
assert.equal((await expect(roleCall('colleague','/api/me'),200)).role,'colleague');
await expect(roleCall('accountant','/api/login','POST',{key:keys.get('driver1')}),401);
await expect(roleCall('colleague','/api/login','POST',{key:ownerKey}),401);
await expect(roleCall('accountant','/api/pickups'),403);
await expect(roleCall('colleague','/api/hours/meta'),403);
await expect(roleCall('colleague','/api/hours'+query+'&includeMetadata=1'),403);
await expect(roleCall('accountant','/api/hours/sync','POST',{revision:99,rows:[hour]}),403);
await expect(roleCall('unexpected','/api/me'),400);
await expect(roleCall('accountant','/api/logout','POST',{}),200);
await expect(roleCall('accountant','/api/me'),401); // Owner cookie never grants a role app access.
await expect(roleCall('colleague','/api/me'),200);
await expect(call('owner','/api/me'),200); // Scoped signout does not revoke owner.
const legacyMigration=await handleApi(new Request(site+'/api/me',{headers:{cookie:cookies.get('accountant')!,'X-WFAG-Role':'accountant'}}),env);
assert.equal(legacyMigration.status,200);
assert.match(legacyMigration.headers.get('set-cookie')||'',/^__Host-wfag-accountant=/);
// Creating a phone code adds access without silently invalidating older codes.
await expect(call('preserved-code','/api/login','POST',{key:financePassword.password}),200);

// Owner receives goods created on the web, can update statuses, and sees deletion
// tombstones. A later phone import cannot bring a deleted item back.
await expect(call('accountant','/api/device/pickups'),403);
await expect(call('owner','/api/device/pickups'),403);
let page=await phone('/api/device/pickups','GET');assert.equal(page.status,200);
let goods=await page.json();
assert.ok(goods.items.some((x:any)=>x.id===created.id&&x.deleted_at));
const imported=goods.items.find((x:any)=>x.id===old.id);
const phoneChange=await phone('/api/device/pickups','POST',{id:old.id,status:'За подигање',updatedAt:imported.updated_at});
assert.equal(phoneChange.status,200);
assert.equal((await expect(call('driver1','/api/pickups'),200)).find((x:any)=>x.id===old.id).status,'За подигање');
assert.equal((await phone('/api/device/pickups','POST',{id:old.id,status:'Не треба да се подига',updatedAt:imported.updated_at})).status,409);
await expect(call('driver1','/api/pickups/'+old.id,'DELETE',{}),200);
assert.equal((await phone('/api/pickups/import','POST',{items:[old]})).status,200);
assert.ok(!(await expect(call('driver1','/api/pickups'),200)).some((x:any)=>x.id===old.id));
assert.equal((await phone('/api/device/pickups','POST',{id:old.id,status:'Подигната',updatedAt:(await phoneChange.json()).updated_at})).status,404);
// Actual Worker API with isolated SQLite/D1 adapter: web ↔ APK HTTP contract.
const readWeb=async(id:string)=>(await expect(call('driver1','/api/pickups'),200)).find((x:any)=>x.id===id);
const readPhone=async(id:string)=>(await (await phone('/api/device/pickups','GET')).json()).items.find((x:any)=>x.id===id);
const originalCreated='2026-10-01T09:10:00.000Z',originalPicked='2026-10-04T12:34:56.000Z';
const native={...old,id:'cargo_roundtrip',createdAt:originalCreated,pickedAt:originalPicked};
assert.equal((await phone('/api/pickups/import','POST',{items:[native]})).status,200);
const first=await readWeb(native.id);
assert.equal(first.created_at,originalCreated);
assert.equal(first.picked_at,originalPicked);
assert.equal((await readPhone(native.id)).picked_at,originalPicked);
const rowPath='/api/pickups/'+native.id;
const webEdit={operation:'edit',updatedAt:first.updated_at,location:'Струга',description:'Променета роба',contact:'Договорен контакт',notes:'Само споделена белешка'};
await expect(call('accountant',rowPath,'PATCH',webEdit),403);
const edited=await expect(call('driver1',rowPath,'PATCH',webEdit),200);
assert.equal((await readPhone(native.id)).location,'Струга');
assert.equal((await readPhone(native.id)).picked_at,originalPicked);
assert.equal((await phone('/api/device/pickups','POST',{id:native.id,operation:'edit',updatedAt:first.updated_at,location:'Стара измена',description:'Тест'})).status,409);
const nativeEdit={id:native.id,operation:'edit',updatedAt:edited.updated_at,location:'Охрид',description:'Ажурирано од телефон',notes:'PRIVATE_PHONE_NOTE'};
const changed=await (await phone('/api/device/pickups','POST',nativeEdit)).json();
assert.equal((await readWeb(native.id)).description,'Ажурирано од телефон');
assert.equal((await readWeb(native.id)).notes,webEdit.notes);
assert.equal((await readWeb(native.id)).created_at,originalCreated);
assert.equal((await readWeb(native.id)).picked_at,originalPicked);
const undo=await expect(call('driver1',rowPath,'PATCH',{status:'За подигање',updatedAt:changed.updated_at}),200);
assert.equal((await readPhone(native.id)).picked_at,null);
const rePicked='2026-10-05T10:12:13.000Z';
const pickup=await phone('/api/device/pickups','POST',{id:native.id,status:'Подигната',updatedAt:undo.updated_at,pickedAt:rePicked});
assert.equal(pickup.status,200);
assert.equal((await readWeb(native.id)).picked_at,rePicked);
const pickupRevision=(await pickup.json()).updated_at;
assert.equal((await phone('/api/device/pickups','POST',{id:native.id,operation:'delete',updatedAt:undo.updated_at})).status,409);
assert.equal((await phone('/api/device/pickups','POST',{id:native.id,operation:'delete',updatedAt:pickupRevision})).status,200);
assert.ok((await readPhone(native.id)).deleted_at);
assert.equal((await phone('/api/pickups/import','POST',{items:[native]})).status,200);
assert.equal(await readWeb(native.id),undefined,'A stale phone backup cannot resurrect a deleted record.');
// Reconciliation repairs only known legacy timestamps; all other state is retained.
const dates={...native,id:'cargo_legacy_dates'};
assert.equal((await phone('/api/pickups/import','POST',{items:[{...dates,createdAt:undefined,pickedAt:undefined}]})).status,200);
const legacyDates=await readWeb(dates.id);
assert.notEqual(legacyDates.created_at,originalCreated);
assert.equal(legacyDates.picked_at,null);
assert.equal((await phone('/api/pickups/import','POST',{items:[dates]})).status,200);
const repaired=await readWeb(dates.id);
assert.equal(repaired.created_at,originalCreated);
assert.equal(repaired.picked_at,originalPicked);
assert.equal(repaired.updated_at,legacyDates.updated_at);
assert.equal((await phone('/api/pickups/import','POST',{items:[{...dates,createdAt:'2025-01-01T10:00:00.000Z'}]})).status,200);
assert.equal((await readWeb(dates.id)).created_at,originalCreated);
for(let i=0;i<105;i++)db.prepare('INSERT INTO pickups VALUES(?,?,?,?,?,?,?,?,?,NULL)').run('cargo_page_'+String(i).padStart(3,'0'),'Синтетички магацин','Тест','','','За подигање','test',new Date().toISOString(),new Date().toISOString());
const pagedIds:string[]=[];let cursor:string|null='';
do{
 const response=await phone('/api/device/pickups'+(cursor?'?after='+encodeURIComponent(cursor):''),'GET');assert.equal(response.status,200);
 const p=await response.json();assert.ok(p.items.length<=100);pagedIds.push(...p.items.map((x:any)=>x.id));cursor=p.nextCursor;
}while(cursor);
assert.equal(new Set(pagedIds).size,pagedIds.length);
assert.equal(pagedIds.length,Number(db.prepare('SELECT COUNT(*) AS n FROM pickups').get()!.n));

// Canonical reports are published as one complete history, never partial chunks.
const rich={...hour,typeCode:'work',covered:true,scheduled:true,future:false,expected:480,expectedElapsed:150,planWork:510,planCredit:0,
 pausePaid:true,pendingTripReview:false,note:'ж'.repeat(1500),trips:[{id:'trip_long',date:hour.day,departure:'09:30',arrivalDate:'2026-11-23',arrival:'18:00',workStart:'09:30',travel:4830,plannedMinutes:4830,pending:false,planned:false,future:false,note:'п'.repeat(500)}],documents:['PRIVATE-DOCUMENT'],lat:44};
const richRows=[{...rich,day:'2026-11-19',type:'Боледување',typeCode:'sick',worked:0,regular:0,overtime:0,credit:480,travel:0,trips:[]},rich,{...rich,day:'2026-11-21',future:true,worked:0,regular:0,overtime:0,travel:0,trips:[]}];
const metadata={schemaVersion:2,asOf:'2026-11-20T10:30:00.000Z',trackStart:'2026-11-19',name:'Синтетички возач',company:'Тест',coverage:{from:'2026-11-19',to:'2026-11-21'},
 settings:{dayMinutes:480,weekMinutes:2400,workdays:[1,2,3,4,5],start:'08:00',end:'16:00',breaksIncluded:true},
 leaveByYear:{'2026':{annual:20,carry:2,previous:1,total:22,used:3,planned:2,sick:1,balance:18,available:16,isSet:true}},documents:['PRIVATE-METADATA']};
const upload=(revision:number,part:number,rows:unknown[],extra:Record<string,unknown>={})=>phone('/api/hours/sync','POST',{revision,rows,snapshot:{part,parts:2,totalRows:3},...(part===0?{metadata}:{}),...extra});
assert.equal((await upload(10,1,[richRows[2]])).status,200); // Out of order is safe.
assert.equal((await expect(call('accountant','/api/hours'+query),200)).length,1);
assert.equal((await expect(call('accountant','/api/hours/meta'),200)).schemaVersion,1);
assert.equal((await upload(10,1,[{...richRows[2],worked:600}])).status,409); // Conflicting duplicate part.
const published=await upload(10,0,richRows.slice(0,2));assert.equal(published.status,200);assert.equal((await published.json()).committed,true);
const canonical=await expect(call('accountant','/api/hours'+query+'&includeMetadata=1'),200);
assert.equal(canonical.rows.length,3);assert.equal(canonical.metadata.revision,10);assert.equal(canonical.metadata.count,3);
assert.deepEqual(canonical.metadata.settings,metadata.settings);assert.deepEqual(canonical.metadata.leaveByYear,metadata.leaveByYear);
assert.equal(canonical.rows[1].note.length,1500);assert.equal(canonical.rows[1].trips[0].note.length,500);assert.equal(canonical.rows[1].trips[0].travel,4830);
assert.equal(canonical.rows[1].typeCode,'work');assert.equal(canonical.rows[2].future,true);
assert.ok(!JSON.stringify(canonical).includes('PRIVATE-'));assert.ok(!Object.hasOwn(canonical.rows[1],'lat'));
assert.equal((await phone('/api/hours/sync','POST',{rows:[hour],revision:50})).status,409); // Legacy client cannot erase report detail.
await expect(call('accountant','/api/reports/event','POST',{kind:'csv',from,to}),200);
const richDelivery=await expect(call('owner','/api/reports/send','POST',{recipient,month:'2026-11',confirmed:true}),200);
const savedRich=await expect(call('accountant','/api/reports/received/'+richDelivery.id),200);
assert.equal(savedRich.metadata.revision,10);assert.equal(savedRich.rows[1].trips[0].travel,4830);

// Partial newer syncs and malformed coverage leave the previously published
// history intact; a completed higher revision wins over a late older finish.
assert.equal((await upload(11,0,richRows.slice(0,2))).status,200);
assert.equal((await expect(call('accountant','/api/hours/meta'),200)).revision,10);
assert.equal((await upload(12,0,[richRows[0],richRows[0]])).status,400);
const replacement=richRows.map(x=>({...x,note:'Нова проверена верзија'}));
assert.equal((await upload(13,0,replacement.slice(0,2))).status,200);
assert.equal((await upload(13,1,[replacement[2]])).status,200);
const late=await upload(11,1,[richRows[2]]);assert.equal(late.status,200);assert.equal((await late.json()).stale,true);
assert.equal((await expect(call('accountant','/api/hours'+query),200))[1].note,'Нова проверена верзија');
assert.equal((await expect(call('accountant','/api/reports/received/'+richDelivery.id),200)).rows[1].note.length,1500); // Sent snapshot is immutable.
const shortMeta={...metadata,trackStart:'2026-11-20',coverage:{from:'2026-11-20',to:'2026-11-21'}};
const trim=await phone('/api/hours/sync','POST',{revision:14,rows:replacement.slice(1),metadata:shortMeta,snapshot:{part:0,parts:1,totalRows:2}});
assert.equal(trim.status,200);assert.equal((await trim.json()).committed,true);
assert.equal((await expect(call('accountant','/api/hours'+query),200)).length,2); // Removed history cannot linger online.
assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM hours_sync_rows').get()!.n),0);
assert.equal((await phone('/api/hours/sync','POST',{revision:15,rows:[{...rich,trips:undefined}],metadata,snapshot:{part:0,parts:1,totalRows:1}})).status,400);
assert.equal((await expect(call('accountant','/api/hours/meta'),200)).revision,14);

// A storage failure after clearing the old rows must roll back the entire
// publication; retrying the same complete snapshot remains safe.
failStatement=/^INSERT INTO hours SELECT day,payload,revision/;
const logError=console.error;console.error=()=>{};
try{
 const failed=await phone('/api/hours/sync','POST',{revision:16,rows:replacement.slice(1),metadata:shortMeta,snapshot:{part:0,parts:1,totalRows:2}});
 assert.equal(failed.status,500);
}finally{failStatement=null;console.error=logError;}
const afterFailure=await expect(call('accountant','/api/hours'+query+'&includeMetadata=1'),200);
assert.equal(afterFailure.rows.length,2);assert.equal(afterFailure.metadata.revision,14);
const retried=await phone('/api/hours/sync','POST',{revision:16,rows:replacement.slice(1),metadata:shortMeta,snapshot:{part:0,parts:1,totalRows:2}});
assert.equal(retried.status,200);assert.equal((await retried.json()).committed,true);
assert.equal((await expect(call('accountant','/api/hours/meta'),200)).revision,16);

// Zero pre-existing recipients no longer require a separate invitation/login.
const remaining=await expect(call('owner','/api/members'),200);
for(const member of remaining.filter((x:any)=>x.role==='colleague'))await expect(call('owner','/api/members/revoke','POST',{id:member.user_id}),200);
const firstCode=await phone('/api/device/password','POST',{role:'colleague'});assert.equal(firstCode.status,201);
const firstAccess=await firstCode.json();await expect(call('new-goods','/api/login','POST',{key:firstAccess.password}),200);
const secondCode=await phone('/api/device/password','POST',{role:'colleague'});assert.equal(secondCode.status,201);
await expect(call('retained-goods-code','/api/login','POST',{key:firstAccess.password}),200);
await expect(call('new-goods','/api/hours/meta'),403);
assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM members WHERE role='colleague'").get()!.n),1);
await expect(call('owner','/api/device','DELETE',{}),200);
assert.equal((await phone('/api/device/status','GET')).status,403);
console.log('WFAG API: role-scoped sessions, preserved codes, goods deletion/sync/tombstones, canonical report parity, atomic snapshots, stale ordering, immutable reports and audit passed');
