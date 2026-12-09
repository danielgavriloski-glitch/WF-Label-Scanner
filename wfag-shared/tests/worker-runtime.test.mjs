import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const {Miniflare}=await import(process.env.WFAG_MINIFLARE_ENTRY?pathToFileURL(process.env.WFAG_MINIFLARE_ENTRY).href:'miniflare');
// Uses isolated local workerd+D1 and intercepts every push request. Never connect to production.
const project=process.cwd();
const key='e'.repeat(64);
const hex=value=>createHash('sha256').update(value).digest('hex');
const bytes=value=>Buffer.from(value).toString('base64url');
const vapid=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const deviceKey=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const endpoint='https://fcm.googleapis.com/fcm/send/synthetic-wfag-runtime';
const deliveries=[];
const mf=new Miniflare({modules:true,scriptPath:resolve('dist/server/index.js'),compatibilityDate:'2026-08-06',
 d1Databases:{DB:'wfag-isolated-pr22'},bindings:{WFAG_OWNER_EMAIL:'fixture@test.invalid',WFAG_OWNER_KEY_SHA256:hex(key),
 WFAG_PUSH_VAPID_JWK:JSON.stringify(await crypto.subtle.exportKey('jwk',vapid.privateKey)),WFAG_PUSH_SUBJECT:'mailto:wfag@example.org'},
 serviceBindings:{ASSETS:()=>new Response('unused fixture')},
 outboundService:async r=>{
  assert.equal(r.url,endpoint);
  assert.equal(r.headers.get('content-encoding'),'aes128gcm');
  assert.match(r.headers.get('authorization'),/^vapid t=.+, k=.+$/);
  assert.ok((await r.arrayBuffer()).byteLength>100);
  deliveries.push(r.headers.get('topic'));
  return new Response(null,{status:201});
 }});
const urls='https://wfag.test'; const cookies={};
const request=async (role,path,method='GET',body,expected=200,token)=>{
 const h={'Content-Type':'application/json',origin:urls,cookie:cookies[role]||''};
 if(token)h.authorization='Bearer '+token;
 if(role==='colleague'||role==='accountant')h['x-wfag-role']=role;
 const res=await mf.dispatchFetch(urls+path,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(res.headers.has('set-cookie'))cookies[role]=res.headers.get('set-cookie').split(';')[0];
 const out=await res.json();
 assert.equal(res.status,expected,JSON.stringify(out)+' on '+path);
 return out;
};
async function apply(db,name){
 const text=(await readFile(resolve(project,'migrations',name),'utf8')).replace(/^--.*$/gm,'');
 const start=text.indexOf('CREATE TRIGGER');
 const sql=(start>=0?text.slice(0,start):text).split(';').map(x=>x.trim()).filter(Boolean);
 if(start>=0)sql.push(text.slice(start));
 await db.batch(sql.map(x=>db.prepare(x)));
}
try{
 const db=await mf.getD1Database('DB');
 const migrations=(await readdir('migrations')).filter(x=>x.endsWith('.sql')).sort();
 for(const n of migrations.slice(0,5))await apply(db,n);
 const old='2025-01-01T00:00:00.000Z';
 await db.prepare("INSERT INTO pickups VALUES('cargo_old','Old','Old','','','За подигање','tester',?,?,NULL)").bind(old,old).run();
 await db.prepare("INSERT INTO events(kind,subject,actor,detail,at) VALUES('pickup_created','cargo_old','tester','{}',?)").bind(old).run();
 await request('owner','/api/login','POST',{key});
 assert.equal((await request('owner','/api/pickups'))[0].created_at,old);
 for(const n of migrations.slice(5))await apply(db,n);
 assert.equal((await request('owner','/api/pickups'))[0].created_at,old);
 assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM goods_push_deliveries').first()).n),0);
 for(const role of ['colleague','accountant']){
  const {link}=await request('owner','/api/invites','POST',{role},201);
  await request(role,'/api/invite/accept','POST',{token:new URL(link).hash.slice(8)});
 }
 await request('accountant','/api/goods-push/key','GET',undefined,403);
 assert.ok((await request('colleague','/api/goods-push/key')).publicKey);
 const subscription={endpoint,keys:{p256dh:bytes(await crypto.subtle.exportKey('raw',deviceKey.publicKey)),auth:bytes(crypto.getRandomValues(new Uint8Array(16)))}};
 await request('colleague','/api/goods-push/subscription','PUT',subscription);
 const {token}=await request('owner','/api/device','POST',{},201);
 const fromPhone={id:'cargo_native',company:'Synthetic',location:'Cloud test',goods:'Test item',status:'pending',createdAt:old};
 await request('device','/api/pickups/import','POST',{items:[fromPhone]},200,token);
 const first=(await request('colleague','/api/pickups')).find(x=>x.id===fromPhone.id);
 assert.equal(first.created_at,old);
 const edit=await request('colleague','/api/pickups/'+fromPhone.id,'PATCH',{operation:'edit',updatedAt:first.updated_at,location:'Changed',description:'Test edited'});
 assert.equal((await request('device','/api/device/pickups','GET',undefined,200,token)).items.find(x=>x.id===fromPhone.id).description,'Test edited');
 const picked=await request('device','/api/device/pickups','POST',{id:fromPhone.id,status:'Подигната',updatedAt:edit.updated_at},200,token);
 assert.equal((await request('colleague','/api/pickups')).find(x=>x.id===fromPhone.id).picked_at,picked.picked_at);
 await request('colleague','/api/pickups/'+fromPhone.id,'DELETE',{updatedAt:picked.updated_at});
 await request('device','/api/pickups/import','POST',{items:[fromPhone]},200,token);
 assert.equal((await request('colleague','/api/pickups')).some(x=>x.id===fromPhone.id),false);
 assert.ok((await request('device','/api/device/pickups','GET',undefined,200,token)).items.find(x=>x.id===fromPhone.id).deleted_at);
 for(let i=0;i<40&&deliveries.length<4;i++)await new Promise(r=>setTimeout(r,125));
 assert.equal(new Set(deliveries).size,4);
 assert.equal((await request('owner','/api/pickups'))[0].created_at,old);
 console.log('workerd / isolated D1: migrated an existing authenticated session and record in place, preserved legacy data, verified role scope, phone→web→phone edits/pickup/deletion, tombstone, and 4 actual Worker encrypted dispatches to intercepted provider.');
}finally{await mf.dispose();}
