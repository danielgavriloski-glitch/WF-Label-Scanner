import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleApi,type Env} from '../src/api.ts';
import {drainGoodsPush,validateSubscription} from '../src/goods-push.ts';
import {decode64,encode64} from '../src/push-crypto.ts';

const db=new DatabaseSync(':memory:');
for(const n of ['0001_shared','0002_device','0003_auth','0004_reports','0005_accounting_snapshots'])
 db.exec(readFileSync(new URL('../migrations/'+n+'.sql',import.meta.url),'utf8'));
db.exec("INSERT INTO pickups VALUES('legacy','OLD','old test','','','За подигање','test','2025-01-01','2025-01-01',NULL)");
db.exec("INSERT INTO events(kind,subject,actor,detail,at) VALUES('pickup_created','legacy','test','{}','2025-01-01')");
db.exec(readFileSync(new URL('../migrations/0006_goods_push.sql',import.meta.url),'utf8'));
assert.equal(db.prepare('SELECT created_at FROM pickups WHERE id=?').get('legacy')?.created_at,'2025-01-01');
assert.equal(db.prepare('SELECT count(*) AS n FROM goods_push_deliveries').get()?.n,0);
function prepare(s:string,args:unknown[]=[]):ReturnType<Env['DB']['prepare']>{
 const statement=()=>db.prepare(s);
 return {bind:(...next)=>prepare(s,next),
  run:async()=>({meta:{changes:Number(statement().run(...args as never[]).changes)}}),
  first:async <T>()=>(statement().get(...args as never[])||null) as T|null,
  all:async <T>()=>({results:statement().all(...args as never[]) as T[]})};
}
const enc=(v:string)=>new TextEncoder().encode(v),bytes=(v:ArrayBuffer)=>new Uint8Array(v);
const ownerKey='a'.repeat(64),digest=async (v:string)=>Array.from(bytes(await crypto.subtle.digest('SHA-256',enc(v))),b=>b.toString(16).padStart(2,'0')).join('');
const vapid=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const env:Env={DB:{prepare,batch:async qs=>{
 db.exec('BEGIN');try{const results=[];for(const q of qs)results.push(await q.run());db.exec('COMMIT');return results;}
 catch(e){db.exec('ROLLBACK');throw e;}
}},WFAG_OWNER_EMAIL:'owner@test.invalid',WFAG_OWNER_KEY_SHA256:await digest(ownerKey),
 WFAG_PUSH_VAPID_JWK:JSON.stringify(await crypto.subtle.exportKey('jwk',vapid.privateKey)),WFAG_PUSH_SUBJECT:'mailto:wfag@example.org'};
const cookies=new Map<string,string>(),site='https://wfag.test';
async function call(who:string,path:string,method='GET',body?:unknown,expected=200,token?:string){
 const headers:Record<string,string>={cookie:cookies.get(who)||''};
 if(body!==undefined)Object.assign(headers,{'content-type':'application/json',origin:site});
 if(token)headers.authorization='Bearer '+token;
 const res=await handleApi(new Request(site+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 if(res.headers.has('set-cookie'))cookies.set(who,res.headers.get('set-cookie')!.split(';')[0]);
 const out=await res.json();
 assert.equal(res.status,expected,JSON.stringify(out));
 return out;
}
await call('owner','/api/login','POST',{key:ownerKey});
for(const [name,role] of [['driver','colleague'],['driver2','colleague'],['bookkeeper','accountant']]){
 const invite=await call('owner','/api/invites','POST',{role},201);
 await call(name,'/api/invite/accept','POST',{token:new URL(invite.link).hash.slice(8),name});
}
assert.equal(typeof (await call('driver','/api/goods-push/key')).publicKey,'string');
await call('','/api/goods-push/key','GET',undefined,401);
await call('bookkeeper','/api/goods-push/key','GET',undefined,403);
const keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const p256dh=encode64(bytes(await crypto.subtle.exportKey('raw',keys.publicKey))),auth=encode64(crypto.getRandomValues(new Uint8Array(16)));
const endpoint='https://fcm.googleapis.com/fcm/send/fixture-driver';
const subscription={endpoint,keys:{p256dh,auth}};
await call('bookkeeper','/api/goods-push/subscription','PUT',subscription,403);
for(const bad of ['https://localhost/push','https://evil.example/push','https://fcm.googleapis.com.evil.example/push','https://fcm.googleapis.com:444/push','https://admin@fcm.googleapis.com/push']){
 await call('driver','/api/goods-push/subscription','PUT',{...subscription,endpoint:bad},400);
}
await assert.rejects(validateSubscription({...subscription,keys:{...subscription,p256dh:encode64(new Uint8Array(65))}}));
await call('driver','/api/goods-push/subscription','PUT',subscription);
await call('driver','/api/goods-push/subscription','PUT',subscription);
await call('driver2','/api/goods-push/subscription','DELETE',{endpoint});
assert.equal(db.prepare('SELECT count(*) AS n FROM goods_push_subscriptions').get()?.n,1);
await call('driver2','/api/goods-push/subscription','PUT',{...subscription,endpoint:endpoint+'2'});
await call('driver2','/api/logout','POST',{});
assert.equal(db.prepare('SELECT count(*) AS n FROM goods_push_subscriptions').get()?.n,1);

const joined=await call('driver','/api/pickups','GET');
assert.equal(joined[0].id,'legacy');
await call('driver','/api/pickups','POST',{location:'private client',description:'private cargo'},201);
const item=(await call('driver','/api/pickups')).find((x:{location:string})=>x.location==='private client');
await call('driver','/api/pickups/'+item.id,'PATCH',{status:'Подигната',updatedAt:item.updated_at});
await call('driver','/api/pickups/'+item.id,'DELETE',{});
const device=await call('owner','/api/device','POST',{},201);
await call('','/api/pickups/import','POST',{items:[{id:'cargo_sample_1',company:'private native',status:'pending'}]},200,device.token);
db.exec("INSERT INTO events(kind,subject,actor,detail,at) VALUES('pickup_edited','legacy','private name','{}','2025-01-01')");
assert.deepEqual(db.prepare('SELECT kind FROM goods_push_deliveries ORDER BY event_seq').all().map(r=>r.kind),['created','picked','deleted','created','edited']);

// Independent decryption uses RFC 5869 HMAC extract/expand, not the sender's HKDF code.
const decodeText=(v:BufferSource)=>new TextDecoder().decode(v);
const hmac=async(key:Uint8Array,input:Uint8Array)=>bytes(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']),input));
const join=(...vs:Uint8Array[])=>Uint8Array.from(vs.flatMap(v=>Array.from(v)));
const expand=async(prk:Uint8Array,info:Uint8Array,n:number)=>(await hmac(prk,join(info,Uint8Array.of(1)))).slice(0,n);
async function decodePayload(v:Uint8Array){
 assert.equal(v[20],65);
 const raw=v.slice(21,86),salt=v.slice(0,16);
 assert.equal(new DataView(v.buffer,v.byteOffset).getUint32(16),4096);
 const pub=await crypto.subtle.importKey('raw',raw,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const shared=bytes(await crypto.subtle.deriveBits({name:'ECDH',public:pub},keys.privateKey,256));
 const ikm=await expand(await hmac(decode64(auth,16),shared),join(enc('WebPush: info\0'),decode64(p256dh,65),raw),32);
 const prk=await hmac(salt,ikm);
 const key=await crypto.subtle.importKey('raw',await expand(prk,enc('Content-Encoding: aes128gcm\0'),16),'AES-GCM',false,['decrypt']);
 const result=bytes(await crypto.subtle.decrypt({name:'AES-GCM',iv:await expand(prk,enc('Content-Encoding: nonce\0'),12)},key,v.slice(86)));
 assert.equal(result.at(-1),2);
 return decodeText(result.slice(0,-1));
}
const sent:string[]=[];
let allowRetry=false,retryCount=0;
const provider:typeof fetch=async(input,init)=>{
 assert.equal(String(input),endpoint);
 assert.equal(init?.redirect,'manual');
 const h=new Headers(init?.headers);
 assert.equal(h.get('content-encoding'),'aes128gcm');
 const [token,key]=h.get('authorization')!.slice(8).split(', k=');
 assert.equal(decode64(key,65)[0],4);
 const [head,payload,sig]=token.split('.');
 assert.equal(JSON.parse(Buffer.from(payload,'base64url').toString()).aud,'https://fcm.googleapis.com');
 assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},vapid.publicKey,decode64(sig,64),enc(head+'.'+payload)),true);
 const raw=await decodePayload(new Uint8Array(init!.body as Uint8Array));
 assert.doesNotMatch(raw,/private|legacy|cargo_sample/);
 const {body}=JSON.parse(raw);
 if(body.includes('измена')&&!allowRetry){retryCount++;return new Response(null,{status:503,headers:{'retry-after':'60'}});}
 sent.push(body);return new Response(null,{status:201});
};
const now=Date.now();
await drainGoodsPush(env,provider,()=>now);
await drainGoodsPush(env,provider,()=>now+1000);
assert.equal(sent.length,4);
assert.equal(retryCount,1);
allowRetry=true;
await drainGoodsPush(env,provider,()=>now+61_000);
assert.equal(sent.length,5);
assert.equal(new Set(sent).size,4);
assert.equal(db.prepare('SELECT count(*) AS n FROM goods_push_deliveries').get()?.n,0);
db.exec("INSERT INTO events(kind,subject,actor,detail,at) VALUES('pickup_edited','legacy','private name','{}','2025-01-01')");
await drainGoodsPush(env,async()=>new Response(null,{status:410}),()=>now+62_000);
assert.equal(db.prepare('SELECT count(*) AS n FROM goods_push_subscriptions').get()?.n,0);
console.log('Web Push: additive migration, role/endpoint checks, four event types, native import, RFC decryption, VAPID signature, retries and cleanup passed.');
