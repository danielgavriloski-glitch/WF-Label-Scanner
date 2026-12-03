import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import vm from 'node:vm';
const props=new Map(),files=new Map(),date=Intl.DateTimeFormat;
const key='b'.repeat(64);
props.set('WFAG_OWNER_KEY_SHA256',createHash('sha256').update(key).digest('hex'));
props.set('WFAG_SESSION_SECRET','c'.repeat(64));
let seq=0,locks=0;
const mock={
 console,PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v)})},
 ScriptApp:{getOAuthToken:()=>'mock',getService:()=>({getUrl:()=>'https://script.google.test/macros/s/wfag/example/exec'})},
 Utilities:{
  computeDigest:(_,s)=>[...createHash('sha256').update(s).digest()],
  computeHmacSha256Signature:(s,k)=>[...createHmac('sha256',k).update(s).digest()],
  DigestAlgorithm:{SHA_256:'SHA_256'},Charset:{UTF_8:'UTF-8'},getUuid:randomUUID,
  newBlob:(contents,type,name)=>({contents,type,name}),
  formatDate:(d,tz,pat)=>{const p=Object.fromEntries(new date('en-GB',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));return pat==='HH'?p.hour:p.year+'-'+p.month+'-'+p.day;}
 },
 Drive:{Files:{
  create:(m,b)=>{const id='file'+ ++seq;files.set(id,{meta:m,content:b?.contents});return {id};},
  update:(_,id,b)=>{files.get(id).content=b.contents;return {id};}
 }},
 UrlFetchApp:{fetch:(url,opt)=>{assert.match(opt.headers.Authorization,/^Bearer mock$/);const id=url.match(/\/files\/(.*?)\?alt=media$/)[1],file=files.get(id);return {getResponseCode:()=>file?200:404,getContentText:()=>file.content};}},
 LockService:{getScriptLock:()=>({tryLock:()=>{assert.equal(++locks,1);return true;},releaseLock:()=>{--locks;}})},
 ContentService:{createTextOutput:value=>({setMimeType:()=>value}),MimeType:{JSON:'json'}}
};
const context=vm.createContext(mock);
for(const name of ['Code.gs','DriveStore.gs'])vm.runInContext(readFileSync(new URL('../apps-script/'+name,import.meta.url),'utf8'),context,{filename:name});
const access=(path,method='GET',body={},token='')=>context.access(path,method,body,token);
const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
const denied=(r,status)=>{assert.equal(r.ok,false);assert.equal(r.status,status,JSON.stringify(r));};
denied(access('/pickups'),401);
assert.equal(files.size,0,'anonymous reads must not write storage');
const owner=ok(access('/login','POST',{key}))._session;
function invite(role,name){
 const x=ok(access('/invites','POST',{role},owner)), token=new URL(x.link).searchParams.get('invite');
 const result=ok(access('/invite/accept','POST',{token,name}));
 denied(access('/invite/accept','POST',{token,name:'Unwanted'}),410);
 return result;
}
const colleague=invite('colleague','Колега 1'),other=invite('colleague','Колега 2'),accountant=invite('accountant','Сметководство');
const c=colleague._session,a=accountant._session;
const old={id:'cargo_legacy',company:'Фирма',goods:'Внесена роба',status:'delivered',notes:'do-not-copy',lat:41};
ok(access('/pickups/import','POST',{items:[old]},owner));
ok(access('/pickups/import','POST',{items:[old]},owner));
const row=ok(access('/pickups','POST',{location:'Струга',description:'Нова роба'},c));
const all=ok(access('/pickups','GET',{},other._session));
assert.equal(all.length,2);
assert.equal(all.find(x=>x.id===old.id).status,'Подигната');
assert.ok(!JSON.stringify(all).includes('do-not-copy'));
const created=all.find(x=>x.id===row.id);
ok(access('/pickups/'+row.id,'PATCH',{status:'Подигната',updatedAt:created.updated_at},c));
denied(access('/pickups/'+row.id,'PATCH',{status:'Не треба да се подига',updatedAt:'outdated'},c),409);
denied(access('/pickups/'+row.id,'DELETE',{},c),403);
denied(access('/pickups','GET',{},a),403);
denied(access('/pickups/__proto__','PATCH',{status:'Подигната'},owner),400);
const h='/hours?from=2026-01-01&to=2026-12-31',hours={day:'2026-11-20',type:'Работа',start:'09:30',end:'18:00',worked:510,regular:480,overtime:30,travel:75,pause:0,credit:0};
denied(access(h,'GET',{},c),403);
denied(access('/hours/sync','POST',{rows:[hours],revision:3},a),403);
ok(access('/hours/sync','POST',{rows:[hours],revision:3},owner));
ok(access('/hours/sync','POST',{rows:[{...hours,worked:360}],revision:2},owner));
assert.equal(ok(access(h,'GET',{},a))[0].worked,510);
const recipient=ok(access('/members','GET',{},owner)).find(x=>x.role==='accountant').user_id;
const report={month:'2026-11',recipient};
denied(access('/reports/send','POST',{...report,confirmed:false},owner),409);
denied(access('/reports/send','POST',{...report,confirmed:true},c),403);
const send=ok(access('/reports/send','POST',{...report,confirmed:true},owner));
ok(access('/reports/send','POST',{...report,confirmed:true},owner));
assert.equal(ok(access('/reports/received','GET',{},a)).length,1);
assert.equal(ok(access('/reports/received/'+send.id,'GET',{},a)).rows[0].worked,510);
denied(access('/reports/received/'+send.id,'GET',{},c),403);
const device=ok(access('/device','POST',{},owner));
const phone=(path,method='GET',body={})=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({path,method,token:device.token,body})}}));
ok(phone('/device/status'));ok(phone('/hours/sync','POST',{rows:[hours],revision:4}));
denied(phone(h),403);
ok(access('/device','DELETE',{},owner));denied(phone('/device/status'),403);
ok(access('/members/revoke','POST',{id:recipient},owner));
denied(access(h,'GET',{},a),401);
denied(access('/login','POST',{key:accountant.loginKey}),401);
assert.equal(locks,0);
console.log('Apps Script: private Drive store, single-use links, roles, old/new pickups, offline import, months, approvals, report delivery, and phone revocation passed.');
