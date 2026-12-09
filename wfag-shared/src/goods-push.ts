import type {Env} from './api.ts';
import {encryptPush,importVapid,pushEndpoint,vapidHeader,verifyPushKeys} from './push-crypto.ts';

export type PushEnv={WFAG_PUSH_VAPID_JWK?:string;WFAG_PUSH_SUBJECT?:string};
const q=(e:Env,s:string,...args:unknown[])=>e.DB.prepare(s).bind(...args);
const messages:Record<string,string>={
 created:'Додадена е нова роба.',edited:'Има измена во робата.',
 deleted:'Роба е избришана од листата.',picked:'Робата е подигната.'
};
const ttl=86400;
export const pushConfigured=(e:PushEnv)=>Boolean(e.WFAG_PUSH_VAPID_JWK&&e.WFAG_PUSH_SUBJECT);
export async function pushVapid(e:PushEnv){
 return pushConfigured(e)?importVapid(e.WFAG_PUSH_VAPID_JWK!,e.WFAG_PUSH_SUBJECT!):null;
}
export async function validateSubscription(b:Record<string,unknown>){
 const endpoint=pushEndpoint(b.endpoint).href;
 if(typeof b.keys!=='object'||!b.keys)throw Error('Invalid push subscription');
 const {p256dh,auth}=b.keys as Record<string,unknown>;
 await verifyPushKeys(p256dh,auth);
 return {endpoint,p256dh:p256dh as string,auth:auth as string};
}
export async function saveSubscription(e:Env,session:string,s:Awaited<ReturnType<typeof validateSubscription>>){
 const result=await q(e,`INSERT INTO goods_push_subscriptions (endpoint,session_digest,p256dh,auth)
  SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE digest=? AND expires>?)
   AND ((SELECT COUNT(*) FROM goods_push_subscriptions)<64
      OR EXISTS(SELECT 1 FROM goods_push_subscriptions WHERE endpoint=?))
  ON CONFLICT(endpoint) DO UPDATE SET session_digest=excluded.session_digest,p256dh=excluded.p256dh,auth=excluded.auth`,
  s.endpoint,session,s.p256dh,s.auth,session,Date.now(),s.endpoint).run();
 return result.meta.changes===1;
}
export async function removeSubscription(e:Env,session:string,endpoint:string){
 await q(e,'DELETE FROM goods_push_subscriptions WHERE endpoint=? AND session_digest=?',endpoint,session).run();
}
type Delivery={event_seq:number;endpoint:string;kind:string;created_ms:number;attempts:number;p256dh:string;auth:string;session_digest:string};
const validSession=`a.expires>? AND (a.user_id='wfag-owner' OR EXISTS(
 SELECT 1 FROM members m WHERE m.user_id=a.user_id AND m.role='colleague'
))`;
export async function drainGoodsPush(e:Env,send:typeof fetch=fetch,now=Date.now){
 const vapid=await pushVapid(e);
 if(!vapid)return;
 const clock=now(),lease=crypto.randomUUID();
 // One SQL claim, bounded to a small batch; no lock held while sending.
 const claimed=await q(e,`UPDATE goods_push_deliveries SET lease=?, due_ms=?, attempts=attempts+1
  WHERE (event_seq,endpoint) IN (
   SELECT d.event_seq,d.endpoint FROM goods_push_deliveries d
   JOIN goods_push_subscriptions s ON s.endpoint=d.endpoint
   JOIN sessions a ON a.digest=s.session_digest
   WHERE d.due_ms<=? AND d.created_ms>? AND d.attempts<8 AND ${validSession}
   ORDER BY d.due_ms,d.event_seq LIMIT 12
  ) RETURNING event_seq,endpoint`,lease,clock+60_000,clock,clock-ttl*1000,clock).all();
 if(claimed.results.length){
  const {results}=await q(e,`SELECT d.event_seq,d.endpoint,d.kind,d.created_ms,d.attempts,s.p256dh,s.auth,s.session_digest
   FROM goods_push_deliveries d JOIN goods_push_subscriptions s ON s.endpoint=d.endpoint
   JOIN sessions a ON a.digest=s.session_digest WHERE d.lease=? AND ${validSession}`,lease,clock).all<Delivery>();
  const headers=new Map<string,Promise<string>>();
  await Promise.all(results.map(async d=>{
   const where=' WHERE event_seq=? AND endpoint=? AND lease=?';
   const args=[d.event_seq,d.endpoint,lease];
   let terminal=false,stale=false,retryAfter=0;
   try{
    const url=pushEndpoint(d.endpoint);
    const body=await encryptPush(new TextEncoder().encode(JSON.stringify({
     title:'WFAG · Роба',body:messages[d.kind]||messages.edited,tag:'wfag-goods-'+d.event_seq
    })),d.p256dh,d.auth);
    if(!headers.has(url.origin))headers.set(url.origin,vapidHeader(vapid,url.origin,clock));
    const res=await send(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10_000),
     headers:{Authorization:await headers.get(url.origin)!, 'Content-Encoding':'aes128gcm',
      'Content-Type':'application/octet-stream',TTL:String(Math.max(1,Math.floor((d.created_ms+ttl*1000-clock)/1000))),
      Urgency:'normal',Topic:'wfag-'+d.event_seq},body});
    stale=res.status===404||res.status===410;
    terminal=res.ok||stale||(res.status>=300&&res.status<400)||(res.status>=400&&res.status<500&&![401,403,408,429].includes(res.status));
    const retry=res.headers.get('retry-after');
    if(retry)retryAfter=/^\d+$/.test(retry)?Number(retry)*1000:Math.max(0,Date.parse(retry)-clock)||0;
    if(res.body)await res.body.cancel();
   }catch{
    // Transient provider/network error. Do not log endpoint or keys.
   }
   if(stale)await q(e,'DELETE FROM goods_push_subscriptions WHERE endpoint=? AND session_digest=? AND p256dh=? AND auth=?',d.endpoint,d.session_digest,d.p256dh,d.auth).run();
   if(terminal||d.attempts>=8)await q(e,'DELETE FROM goods_push_deliveries'+where,...args).run();
   else {
    const delay=Math.min(ttl*1000,Math.max(retryAfter,Math.min(3600,30*2**(d.attempts-1))*1000));
    await q(e,'UPDATE goods_push_deliveries SET lease=NULL,due_ms=?'+where,clock+delay,...args).run();
   }
  }));
 }
 await e.DB.batch([
  q(e,'DELETE FROM goods_push_deliveries WHERE created_ms<=? OR (attempts>=8 AND due_ms<=?)',clock-ttl*1000,clock),
  q(e,`DELETE FROM goods_push_subscriptions WHERE NOT EXISTS(
   SELECT 1 FROM sessions a WHERE a.digest=goods_push_subscriptions.session_digest AND ${validSession})`,clock)
 ]);
}
