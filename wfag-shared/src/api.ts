import {pushVapid,removeSubscription,saveSubscription,validateSubscription,type PushEnv} from './goods-push.ts';
import {pushEndpoint} from './push-crypto.ts';
import {monthWindow,dueNow} from './reports.ts';
import { can, PICKUP_STATUSES, type Role } from './domain.ts';

interface Sql { bind(...args: unknown[]): Sql; run(): Promise<{meta: {changes: number}}>; first<T>(): Promise<T|null>; all<T>(): Promise<{results:T[]}> }
export interface Env extends PushEnv { DB: {prepare(s:string): Sql; batch(s:Sql[]): Promise<unknown[]>}; WFAG_OWNER_EMAIL: string; WFAG_OWNER_KEY_SHA256?: string }
type Actor = {id:string;email:string;role:Role};
type Payload = Record<string,unknown>;
const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json = (x:unknown,status=200)=>Response.json(x,{status,headers});
class HttpError extends Error {constructor(public status:number,message:string){super(message);}}
const sql = (env:Env,s:string,...args:unknown[])=>env.DB.prepare(s).bind(...args);
const now = ()=>new Date().toISOString();
const text = (x:unknown,limit:number,required=false)=>{
 if(x===undefined&&!required)return '';
 if(typeof x!=='string'||x.length>limit||(required&&!x.trim())) throw new HttpError(400,'Провери ги внесените полиња.');
 return x.trim();
};
const status = (x:unknown)=>{
 if(typeof x!=='string'||!(PICKUP_STATUSES as readonly string[]).includes(x))throw new HttpError(400,'Невалиден статус.');
 return x;
};
const calendarDay = (x:unknown)=>{
 const s=text(x,10,true),d=new Date(s+'T00:00:00Z');
 if(!/^(20\d\d|2100)-\d\d-\d\d$/.test(s)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw new HttpError(400,'Невалиден датум.');
 return s;
};
const OWNER='wfag-owner',OWNER_SECONDS=30*86400,MEMBER_SECONDS=365*86400;
const sessionAge=(who:string)=>who===OWNER?OWNER_SECONDS:MEMBER_SECONDS;
const appRole=(r:Request):'accountant'|'colleague'|undefined=>{
 const role=r.headers.get('x-wfag-role');
 if(role===null)return undefined;
 if(role!=='accountant'&&role!=='colleague')throw new HttpError(400,'Невалиден пристап.');
 return role;
};
const cookieName=(role?:string)=>'__Host-wfag'+(role?'-'+role:'');
const cookieToken=(r:Request,role?:string)=>(r.headers.get('cookie')||'').match(new RegExp('(?:^|;\\s*)'+cookieName(role)+'=([a-f0-9]{64})(?:;|$)'))?.[1];
const sessionToken=(r:Request)=>cookieToken(r,appRole(r))||cookieToken(r);
const cookie=(token:string,age=OWNER_SECONDS,role?:string)=>cookieName(role)+'='+token+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Strict';
function authResponse(body:unknown,token:string,age?:number,role?:string){
 const r=json(body);r.headers.set('set-cookie',cookie(token,age,role));return r;
}
async function session(e:Env,who:string){
 const token=randomToken();
 await e.DB.batch([
  sql(e,'DELETE FROM sessions WHERE expires<=?',Date.now()),
  sql(e,'INSERT INTO sessions VALUES(?,?,?)',await digest(token),who,Date.now()+sessionAge(who)*1000),
 ]);
 return token;
}
const equal=(a:string,b:string)=>{if(a.length!==b.length)return false;let delta=0;for(let i=0;i<a.length;i++)delta|=a.charCodeAt(i)^b.charCodeAt(i);return delta===0;};
async function actor(r:Request,env:Env):Promise<Actor>{
 const token=sessionToken(r);
 if(!token)throw new HttpError(401,'Најави се за да продолжиш.');
 const who=await sql(env,'SELECT user_id FROM sessions WHERE digest=? AND expires>?',await digest(token),Date.now()).first<{user_id:string}>();
 if(!who)throw new HttpError(401,'Сесијата е истечена. Најави се повторно.');
 const wanted=appRole(r);
 if(who.user_id===OWNER){
  if(wanted)throw new HttpError(401,'Внеси го кодот за овој пристап.');
  return {id:OWNER,email:env.WFAG_OWNER_EMAIL,role:'owner'};
 }
 const member=await sql(env,'SELECT email,role FROM members WHERE user_id=?',who.user_id).first<{email:string;role:Role}>();
 if(!member)throw new HttpError(403,'Пристапот е повлечен.');
 if(wanted&&member.role!==wanted)throw new HttpError(401,'Внеси го кодот за овој пристап.');
 return {id:who.user_id,...member};
}
async function data(r:Request,max=140_000,device=false):Promise<Payload>{
 if(!device&&r.headers.get('origin')!==new URL(r.url).origin)throw new HttpError(403,'Недозволено барање.');
 if(!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))throw new HttpError(415,'Потребен е JSON.');
 if(Number(r.headers.get('content-length'))>max)throw new HttpError(413,'Премногу податоци.');
 const reader=r.body?.getReader(); if(!reader)throw new HttpError(400,'Недостасуваат податоци.');
 let size=0;const decoder=new TextDecoder();let raw='';
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new HttpError(413,'Премногу податоци.');}raw+=decoder.decode(value,{stream:true});}
 let x;try{x=JSON.parse(raw+decoder.decode());}catch{throw new HttpError(400,'Невалидни податоци.');}
 if(typeof x!=='object'||x===null||Array.isArray(x))throw new HttpError(400,'Невалидни податоци.');
 return x;
}
const randomToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async (token:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
const event=(e:Env,kind:string,id:string,actorId:string,detail:unknown,t=now())=>sql(e,'INSERT INTO events(kind,subject,actor,detail,at) VALUES(?,?,?,?,?)',kind,id,actorId,JSON.stringify(detail),t);
const legacyMap:Record<string,string>={pending:PICKUP_STATUSES[0],partial:PICKUP_STATUSES[0],picked_up:PICKUP_STATUSES[1],delivered:PICKUP_STATUSES[1],cancelled:PICKUP_STATUSES[2]};
const canonicalInstant=(value:unknown)=>{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return null;
 const d=new Date(value);return Number.isFinite(+d)&&d.toISOString()===value?value:null;
};
const sourceInstant=(value:unknown)=>{
 const instant=canonicalInstant(value);
 return instant&&Date.parse(instant)>=Date.UTC(2000,0,1)&&Date.parse(instant)<=Date.now()?instant:null;
};
const pickedAtSql=`CASE WHEN p.status='Подигната' THEN (SELECT
 CASE WHEN ev.kind='pickup_status' THEN COALESCE(json_extract(ev.detail,'$.pickedAt'),ev.at)
 ELSE json_extract(ev.detail,'$.pickedAt') END
 FROM events ev WHERE ev.subject=p.id AND
 ((ev.kind='pickup_status' AND json_extract(ev.detail,'$.new')='Подигната')
 OR (ev.kind IN ('pickup_imported','pickup_dates_restored') AND json_extract(ev.detail,'$.pickedAt') IS NOT NULL))
 ORDER BY (ev.kind='pickup_status') DESC,ev.seq DESC LIMIT 1) END AS picked_at`;
const pickupFields=(p:Payload)=>[text(p.location,500,true),text(p.description,2000,true),text(p.contact,200),text(p.notes,4000)];
function legacyPickup(input:unknown){
 if(typeof input!=='object'||input===null)throw new HttpError(400,'Невалиден товар.');
 const p=input as Payload,id=text(p.id,100,true),company=text(p.company,200,true),type=text(p.status,30,true);
 if(!/^cargo_[a-z0-9_]+$/.test(id)||!Object.hasOwn(legacyMap,type))throw new HttpError(400,'Невалиден товар.');
 const createdAt=sourceInstant(p.createdAt),pickedAt=legacyMap[type]===PICKUP_STATUSES[1]?sourceInstant(p.pickedAt):null;
 return {id,location:text(p.location,500)||company,description:text(p.goods,2000)||company,status:legacyMap[type],company,
  createdAt,pickedAt:pickedAt&&(!createdAt||pickedAt>=createdAt)?pickedAt:null};
}
const object=(input:unknown):Payload=>{
 if(typeof input!=='object'||input===null||Array.isArray(input))throw new HttpError(400,'Невалиден запис.');
 return input as Payload;
};
const MAX_HISTORY_MINUTES=37000*1440;
const number=(x:unknown,min=0,max=2880)=>{
 if(!Number.isSafeInteger(x)||Number(x)<min||Number(x)>max)throw new HttpError(400,'Невалидни минути.');
 return Number(x);
};
const time=(x:unknown)=>{const s=text(x,5);if(s&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(s))throw new HttpError(400,'Невалиден час.');return s;};
const literal=(x:unknown,limit:number)=>{text(x,limit);return x===undefined?'':String(x);};
const boolean=(x:unknown)=>{if(typeof x!=='boolean')throw new HttpError(400,'Невалидна поставка.');return x;};
function trip(input:unknown){
 const t=object(input),result:Payload={id:text(t.id,80,true),date:calendarDay(t.date),departure:time(t.departure),arrivalDate:calendarDay(t.arrivalDate),arrival:time(t.arrival),
  travel:number(t.travel,0,MAX_HISTORY_MINUTES),plannedMinutes:number(t.plannedMinutes,0,MAX_HISTORY_MINUTES),note:literal(t.note,500)};
 if(!result.departure)throw new HttpError(400,'Недостасува поаѓање.');
 if(t.workStart!==undefined)result.workStart=time(t.workStart);
 for(const key of ['pending','planned','future'])if(t[key]!==undefined)result[key]=boolean(t[key]);
 return result;
}
function hour(input:unknown) {
 const r=object(input);
 const result:Payload={day:calendarDay(r.day),type:text(r.type,80,true),start:time(r.start),end:time(r.end),overnight:r.overnight===true,
  worked:number(r.worked,0,MAX_HISTORY_MINUTES),regular:number(r.regular,0,MAX_HISTORY_MINUTES),overtime:number(r.overtime,0,MAX_HISTORY_MINUTES),travel:number(r.travel,0,MAX_HISTORY_MINUTES),pause:number(r.pause,0,1440),credit:number(r.credit),
  shortfall:number(r.shortfall??0),compDebit:number(r.compDebit??0),auto:r.auto===true,note:literal(r.note,1500)};
 if(r.typeCode!==undefined)result.typeCode=text(r.typeCode,40,true);
 for(const key of ['covered','scheduled','future','pausePaid','pendingTripReview'])if(r[key]!==undefined)result[key]=boolean(r[key]);
 for(const key of ['expected','expectedElapsed','planWork','planCredit'])if(r[key]!==undefined)result[key]=number(r[key],0,MAX_HISTORY_MINUTES);
 if(r.trips!==undefined){
  if(!Array.isArray(r.trips)||r.trips.length>1440)throw new HttpError(400,'Невалидни патувања.');
  result.trips=r.trips.map(trip);
 }
 return result;
}
function accountingMetadata(input:unknown){
 const v=object(input),s=object(v.settings),c=object(v.coverage),leave=object(v.leaveByYear);
 if(v.schemaVersion!==2)throw new HttpError(400,'Непозната верзија на извештајот.');
 const asOf=text(v.asOf,30,true);
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(asOf)||!Number.isFinite(Date.parse(asOf)))throw new HttpError(400,'Невалидно време на извештајот.');
 const coverage={from:calendarDay(c.from),to:calendarDay(c.to)},trackStart=calendarDay(v.trackStart);
 if(coverage.from>coverage.to||coverage.from!==trackStart)throw new HttpError(400,'Невалиден опфат на историјата.');
 if(!Array.isArray(s.workdays)||!s.workdays.length||s.workdays.length>7||s.workdays.some(x=>!Number.isInteger(x)||x<0||x>6)||new Set(s.workdays).size!==s.workdays.length)throw new HttpError(400,'Невалиден распоред.');
 const settings={dayMinutes:number(s.dayMinutes,1,1440),weekMinutes:number(s.weekMinutes,1,10080),workdays:s.workdays,start:time(s.start),end:time(s.end),breaksIncluded:boolean(s.breaksIncluded)};
 const leaveByYear:Record<string,Payload>={};
 if(Object.keys(leave).length>101)throw new HttpError(400,'Предолга историја на одмори.');
 for(const [year,value] of Object.entries(leave)){
  if(!/^(20\d\d|2100)$/.test(year))throw new HttpError(400,'Невалидна година.');
  const l=object(value),out:Payload={isSet:boolean(l.isSet)};
  for(const key of ['annual','carry','previous','total','used','planned','sick','balance','available']){
   const n=l[key];if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>100_000)throw new HttpError(400,'Невалидна состојба на одмор.');out[key]=n;
  }
  leaveByYear[year]=out;
 }
 return {schemaVersion:2,asOf,trackStart,name:text(v.name,120),company:text(v.company,120),coverage,settings,leaveByYear};
}
// One SELECT gives metadata and rows from the same database snapshot. A publish
// between separate SELECTs must never pair a new total with an old daily table.
const metadataSql=`SELECT COALESCE(
 (SELECT json_set(payload,'$.revision',revision,'$.syncedAt',synced_at,'$.count',(SELECT COUNT(*) FROM hours)) FROM hours_metadata WHERE singleton=1),
 (SELECT json_object('schemaVersion',1,'asOf',NULL,'syncedAt',NULL,'revision',COALESCE(MAX(revision),0),'count',COUNT(*),'coverage',json_object('from',MIN(day),'to',MAX(day))) FROM hours)
) AS payload`;
async function readHours(e:Env,from:string,to:string){
 const entries=await sql(e,`SELECT 0 AS kind,'' AS day,payload FROM (${metadataSql}) UNION ALL SELECT 1 AS kind,day,payload FROM hours WHERE day>=? AND day<=? ORDER BY kind,day`,from,to).all<{kind:number;payload:string}>();
 return {metadata:JSON.parse(entries.results[0].payload),rows:entries.results.slice(1).map(x=>JSON.parse(x.payload))};
}
async function publishHours(e:Env,b:Payload,rows:Payload[],revision:number){
 const snapshot=object(b.snapshot),part=number(snapshot.part,0,36999),parts=number(snapshot.parts,1,37000),totalRows=number(snapshot.totalRows,1,37000);
 if(part>=parts||parts>totalRows||rows.length===0)throw new HttpError(400,'Невалиден пакет од историјата.');
 const required=['typeCode','covered','scheduled','future','expected','expectedElapsed','planWork','planCredit','pausePaid','pendingTripReview','trips'];
 if(rows.some(row=>required.some(key=>row[key]===undefined)))throw new HttpError(400,'Недостасуваат детали од дневниот извештај.');
 const meta=b.metadata===undefined?null:JSON.stringify(accountingMetadata(b.metadata));
 if(part===0&&!meta)throw new HttpError(400,'Недостасуваат поставките за извештајот.');
 const active=await sql(e,'SELECT revision FROM sync_state WHERE name=?','hours_snapshot').first<{revision:number}>();
 if(active&&revision<=active.revision)return {processed:0,committed:revision===active.revision,stale:revision<active.revision,revision:active.revision};
 const newest=await sql(e,'SELECT MAX(revision) AS revision FROM hours').first<{revision:number|null}>();
 if(newest?.revision&&revision<newest.revision)throw new HttpError(409,'Постои понова историја. Синхронизирај повторно.');
 const expires=Date.now()-86400000;
 await e.DB.batch([
  sql(e,'DELETE FROM hours_sync_rows WHERE revision IN(SELECT revision FROM hours_sync_batches WHERE created_at<?)',expires),
  sql(e,'DELETE FROM hours_sync_parts WHERE revision IN(SELECT revision FROM hours_sync_batches WHERE created_at<?)',expires),
  sql(e,'DELETE FROM hours_sync_batches WHERE created_at<?',expires),
  sql(e,'INSERT OR IGNORE INTO hours_sync_batches(revision,parts,total_rows,metadata,created_at) VALUES(?,?,?,?,?)',revision,parts,totalRows,meta,Date.now()),
 ]);
 const batch=await sql(e,'SELECT parts,total_rows,metadata FROM hours_sync_batches WHERE revision=?',revision).first<{parts:number;total_rows:number;metadata:string|null}>();
 if(!batch||batch.parts!==parts||batch.total_rows!==totalRows||(meta&&batch.metadata&&meta!==batch.metadata))throw new HttpError(409,'Пакетите не се од иста верзија. Синхронизирај повторно.');
 if(meta&&!batch.metadata)await sql(e,'UPDATE hours_sync_batches SET metadata=? WHERE revision=? AND metadata IS NULL',meta,revision).run();
 if(meta){
  const accepted=await sql(e,'SELECT metadata FROM hours_sync_batches WHERE revision=?',revision).first<{metadata:string|null}>();
  if(accepted&&accepted.metadata!==meta)throw new HttpError(409,'Поставките се од различна верзија. Синхронизирај повторно.');
 }
 const serialized=rows.map(x=>JSON.stringify(x)),hash=await digest(JSON.stringify(serialized));
 await e.DB.batch([
  sql(e,"INSERT OR IGNORE INTO hours_sync_parts SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM hours_sync_batches WHERE revision=?) AND ? > COALESCE((SELECT revision FROM sync_state WHERE name='hours_snapshot'),0)",revision,part,hash,revision,revision),
  ...rows.map((x,i)=>sql(e,'INSERT OR IGNORE INTO hours_sync_rows SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM hours_sync_parts WHERE revision=? AND part=? AND digest=?) AND EXISTS(SELECT 1 FROM hours_sync_batches WHERE revision=?)',revision,x.day,serialized[i],revision,part,hash,revision)),
 ]);
 const stored=await sql(e,'SELECT digest FROM hours_sync_parts WHERE revision=? AND part=?',revision,part).first<{digest:string}>();
 if(stored?.digest!==hash){
  const published=await sql(e,'SELECT revision FROM sync_state WHERE name=?','hours_snapshot').first<{revision:number}>();
  if(published&&published.revision>=revision)return {processed:0,committed:published.revision===revision,stale:published.revision>revision,revision:published.revision};
  throw new HttpError(409,'Повторениот пакет содржи различни податоци. Синхронизирај повторно.');
 }
 const progress=await sql(e,'SELECT (SELECT COUNT(*) FROM hours_sync_parts WHERE revision=?) AS parts,(SELECT COUNT(*) FROM hours_sync_rows WHERE revision=?) AS rows,metadata FROM hours_sync_batches WHERE revision=?',revision,revision,revision).first<{parts:number;rows:number;metadata:string|null}>();
 if(progress?.parts!==parts)return {processed:rows.length,committed:false,revision};
 if(progress.rows!==totalRows||!progress.metadata)throw new HttpError(409,'Историјата е нецелосна. Претходните часови не се променети.');
 const source=JSON.parse(progress.metadata),coverage=source.coverage;
 const days=(Date.parse(coverage.to+'T00:00:00Z')-Date.parse(coverage.from+'T00:00:00Z'))/86400000+1;
 const bounds=await sql(e,'SELECT MIN(day) AS first,MAX(day) AS last FROM hours_sync_rows WHERE revision=?',revision).first<{first:string;last:string}>();
 if(days!==totalRows||bounds?.first!==coverage.from||bounds?.last!==coverage.to)throw new HttpError(409,'Недостасуваат денови во историјата. Претходните часови не се променети.');
 const token=randomToken(),at=now();
 // D1 batch is transactional. The commit token prevents a late concurrent
 // request from clearing newer rows or publishing only part of the history.
 await e.DB.batch([
  sql(e,"UPDATE hours_sync_batches SET commit_token=? WHERE revision=? AND commit_token IS NULL AND ? > COALESCE((SELECT revision FROM sync_state WHERE name='hours_snapshot'),0) AND ? >= COALESCE((SELECT MAX(revision) FROM hours),0)",token,revision,revision,revision),
  sql(e,'DELETE FROM hours WHERE EXISTS(SELECT 1 FROM hours_sync_batches WHERE revision=? AND commit_token=?)',revision,token),
  sql(e,'INSERT INTO hours SELECT day,payload,revision FROM hours_sync_rows WHERE revision=? AND EXISTS(SELECT 1 FROM hours_sync_batches WHERE revision=? AND commit_token=?)',revision,revision,token),
  sql(e,'INSERT INTO hours_metadata SELECT 1,metadata,revision,? FROM hours_sync_batches WHERE revision=? AND commit_token=? ON CONFLICT(singleton) DO UPDATE SET payload=excluded.payload,revision=excluded.revision,synced_at=excluded.synced_at WHERE excluded.revision>hours_metadata.revision',at,revision,token),
  sql(e,"INSERT INTO sync_state SELECT 'hours_snapshot',revision FROM hours_sync_batches WHERE revision=? AND commit_token=? ON CONFLICT(name) DO UPDATE SET revision=excluded.revision WHERE excluded.revision>sync_state.revision",revision,token),
  sql(e,"DELETE FROM hours_sync_rows WHERE revision<=COALESCE((SELECT revision FROM sync_state WHERE name='hours_snapshot'),0)"),
  sql(e,"DELETE FROM hours_sync_parts WHERE revision<=COALESCE((SELECT revision FROM sync_state WHERE name='hours_snapshot'),0)"),
  sql(e,"DELETE FROM hours_sync_batches WHERE revision<=COALESCE((SELECT revision FROM sync_state WHERE name='hours_snapshot'),0)"),
 ]);
 const result=await sql(e,'SELECT revision FROM sync_state WHERE name=?','hours_snapshot').first<{revision:number}>();
 if(!result||result.revision<revision)throw new HttpError(409,'Постои понова верзија. Синхронизирај повторно.');
 return {processed:rows.length,committed:result.revision===revision,stale:result.revision>revision,revision:result.revision};
}

export async function handleApi(r:Request,e:Env):Promise<Response>{
 try {
  const u=new URL(r.url),p=u.pathname,m=r.method;
  if(p==='/api/login'&&m==='POST'){
   const b=await data(r,4096),key=text(b.key,70,true),wanted=appRole(r);
   if(!/^[a-f0-9]{64}$/.test(key))throw new HttpError(401,'Провери го личниот код.');
   const hash=await digest(key);
   if(e.WFAG_OWNER_KEY_SHA256&&equal(hash,e.WFAG_OWNER_KEY_SHA256)){
    if(wanted)throw new HttpError(401,'Внеси го кодот за овој пристап.');
    return authResponse({role:'owner'},await session(e,OWNER));
   }
   const member=await sql(e,'SELECT m.user_id,m.role FROM members m JOIN login_keys k ON k.user_id=m.user_id WHERE k.digest=?',hash).first<{user_id:string;role:Role}>();
   if(!member)throw new HttpError(401,'Провери го личниот код.');
   if(wanted&&member.role!==wanted)throw new HttpError(401,'Овој код е за друг пристап. Внеси го соодветниот код.');
   return authResponse({role:member.role},await session(e,member.user_id),MEMBER_SECONDS,wanted);
  }
  if(p==='/api/logout'&&m==='POST'){
   await data(r,4096);await actor(r,e);const token=sessionToken(r);
   if(token)await sql(e,'DELETE FROM sessions WHERE digest=?',await digest(token)).run();
   return authResponse({ok:true},'',0,appRole(r));
  }
  if(p==='/api/invite/accept'&&m==='POST'){
   const b=await data(r,4096),token=text(b.token,90,true),name=text(b.name,120);
   if(!/^[a-f0-9]{64}$/.test(token))throw new HttpError(400,'Невалиден код.');
   const key=await digest(token), id=crypto.randomUUID(), loginKey=randomToken(), loginDigest=await digest(loginKey), t=Date.now(),wanted=appRole(r);
   if(wanted){
    const invited=await sql(e,'SELECT role FROM invitations WHERE digest=? AND expires>? AND claimed_by IS NULL',key,t).first<{role:Role}>();
    if(invited&&invited.role!==wanted)throw new HttpError(403,'Поканата е за другиот пристап.');
   }
   await e.DB.batch([
    sql(e,'UPDATE invitations SET claimed_by=? WHERE digest=? AND expires>? AND claimed_by IS NULL',id,key,t),
    sql(e,`INSERT INTO members(user_id,email,role) SELECT ?,CASE WHEN ?<>'' THEN ? WHEN role='accountant' THEN 'Сметководство' ELSE 'Царина и роба' END,role FROM invitations WHERE digest=? AND claimed_by=?`,id,name,name,key,id),
    sql(e,'INSERT INTO login_keys(digest,user_id) SELECT ?,user_id FROM members WHERE user_id=?',loginDigest,id),
   ]);
   const actual=await sql(e,'SELECT role FROM members WHERE user_id=?',id).first<{role:Role}>();
   if(!actual)throw new HttpError(410,'Линкот е искористен или истечен.');
   return authResponse({role:actual.role,loginKey},await session(e,id),MEMBER_SECONDS,wanted);
  }
  const deviceRoutes=['/api/hours/sync','/api/pickups/import','/api/device/status','/api/device/invites','/api/device/password','/api/device/pickups'];
  let a:Actor,device=false;
  const bearer=r.headers.get('authorization');
  if(bearer&&deviceRoutes.includes(p)){
   const match=bearer.match(/^Bearer ([a-f0-9]{64})$/);
   const found=match&&await sql(e,'SELECT digest FROM devices WHERE digest=? AND expires>?',await digest(match[1]),Date.now()).first();
   if(!found)throw new HttpError(403,'Телефонот повеќе нема пристап.');
   device=true;a={id:'wfag-owner-device',email:e.WFAG_OWNER_EMAIL,role:'owner'};
  }else a=await actor(r,e);
  const allow=(perm:Parameters<typeof can>[1])=>{if(!can(a.role,perm))throw new HttpError(403,'Немаш пристап до овој дел.');};
  const owner=()=>{if(a.role!=='owner')throw new HttpError(403,'Само сопственикот има пристап.');};
  if(p==='/api/device/status'&&m==='GET'){owner();return json({ok:true,hoursSnapshotVersion:2,sharedPickupsVersion:1,sharedPickupWritesVersion:2});}
  if(p==='/api/device/activate'&&m==='POST'){
   owner();const b=await data(r,4096),proof=text(b.proof,64,true);
   if(!/^[a-f0-9]{64}$/.test(proof))throw new HttpError(400,'Неважечко барање за поврзување.');
   await sql(e,'INSERT OR IGNORE INTO devices VALUES(?,?,?)',proof,now(),Date.now()+365*86400000).run();
   return json({ok:true},201);
  }
  if(p==='/api/device'&&m==='POST'){
   owner();await data(r);const token=randomToken();
   await e.DB.batch([sql(e,'DELETE FROM devices'),sql(e,'INSERT INTO devices VALUES(?,?,?)',await digest(token),now(),Date.now()+365*86400000)]);
   return json({token},201);
  }
  if(p==='/api/device'&&m==='DELETE'){owner();await data(r);await sql(e,'DELETE FROM devices').run();return json({ok:true});}
  if(p==='/api/goods-push/key'&&m==='GET'){
   allow('pickup:read');const vapid=await pushVapid(e);
   return json({publicKey:vapid?.publicKey||null});
  }
  if(p==='/api/goods-push/subscription'&&(m==='PUT'||m==='DELETE')){
   allow('pickup:read');const token=sessionToken(r);
   if(!token)throw new HttpError(401,'Најави се за известувања.');
   const b=await data(r,4000),sessionDigest=await digest(token);
   if(m==='DELETE'){
    let endpoint:string;
    try{endpoint=pushEndpoint(b.endpoint).href;}catch{throw new HttpError(400,'Невалидна регистрација за известувања.');}
    await removeSubscription(e,sessionDigest,endpoint);return json({ok:true});
   }
   const vapid=await pushVapid(e);
   if(!vapid)throw new HttpError(503,'Известувањата не се вклучени на серверот.');
   let subscription:Awaited<ReturnType<typeof validateSubscription>>;
   try{subscription=await validateSubscription(b);}catch{throw new HttpError(400,'Невалидна регистрација за известувања.');}
   if(!await saveSubscription(e,sessionDigest,subscription))throw new HttpError(409,'Не може да се зачува регистрацијата за известувања.');
   return json({ok:true});
  }
  if(p==='/api/me'&&m==='GET'){
   const result={role:a.role,email:a.email},token=sessionToken(r),wanted=appRole(r);
   if(a.role!=='owner'&&token){
    const t=Date.now(),extended=await sql(e,'UPDATE sessions SET expires=? WHERE digest=? AND user_id=? AND expires>? AND expires<?',t+MEMBER_SECONDS*1000,await digest(token),a.id,t,t+180*86400000).run();
    if(extended.meta.changes===1||(wanted&&!cookieToken(r,wanted)))return authResponse(result,token,MEMBER_SECONDS,wanted);
   }
   return json(result);
  }
  if(p==='/api/members'&&m==='GET'){owner();return json((await sql(e,'SELECT user_id,email,role FROM members ORDER BY email').all()).results);}
  if((p==='/api/members/password'||p==='/api/device/password')&&m==='POST'){
   owner();
   if(p==='/api/device/password'&&!device)throw new HttpError(403,'Поврзи го сопственичкиот телефон.');
   const b=await data(r,4096,device);
   let id:string;
   if(device){
    const role=b.role;if(role!=='colleague'&&role!=='accountant')throw new HttpError(400,'Невалидна улога.');
    const matches=(await sql(e,'SELECT user_id FROM members WHERE role=? LIMIT 2',role).all<{user_id:string}>()).results;
    if(matches.length>1)throw new HttpError(409,'Постојат повеќе пристапи за оваа улога. Избери го точниот во споделениот WFAG.');
    if(matches.length===1)id=matches[0].user_id;
    else{
     // Fixed role id makes simultaneous first-copy requests idempotent. This
     // occurs only after the owner explicitly asks the phone to create a code.
     id='wfag-shared-'+role;
     await e.DB.batch([
      sql(e,'INSERT OR IGNORE INTO members(user_id,email,role) VALUES(?,?,?)',id,role==='accountant'?'Сметководство':'Царина и роба',role),
      sql(e,"INSERT INTO events(kind,subject,actor,detail,at) SELECT 'member_created',?,?,?,? WHERE changes()=1",id,a.id,JSON.stringify({role}),now()),
     ]);
    }
   }else id=text(b.id,64,true);
   const member=await sql(e,'SELECT role FROM members WHERE user_id=?',id).first<{role:Role}>();
   if(!member)throw new HttpError(404,'Овој пристап повеќе не постои.');
   const password=randomToken();
   await e.DB.batch([
    ...(device?[]:[sql(e,'DELETE FROM login_keys WHERE user_id=?',id)]),
    sql(e,'INSERT INTO login_keys(digest,user_id) SELECT ?,user_id FROM members WHERE user_id=?',await digest(password),id),
    event(e,device?'member_code_created':'member_password_replaced',id,a.id,{role:member.role}),
   ]);
   return json({password,role:member.role,link:u.origin+'/'},201);
  }
  if(p==='/api/members/revoke'&&m==='POST'){owner();const b=await data(r);const id=text(b.id,200,true);await e.DB.batch([sql(e,'DELETE FROM sessions WHERE user_id=?',id),sql(e,'DELETE FROM login_keys WHERE user_id=?',id),sql(e,'DELETE FROM members WHERE user_id=?',id),event(e,'member_revoked',id,a.id,{})]);return json({ok:true});}
  if((p==='/api/invites'||p==='/api/device/invites')&&m==='POST'){
   owner();if(p==='/api/device/invites'&&!device)throw new HttpError(403,'Поврзи го сопственичкиот телефон.');const b=await data(r,4096,device),role=b.role;if(role!=='colleague'&&role!=='accountant')throw new HttpError(400,'Невалидна улога.');
   const token=randomToken();
   await sql(e,'INSERT INTO invitations(digest,role,expires) VALUES(?,?,?)',await digest(token),role,Date.now()+7*86400000).run();
   return json({link:u.origin+'/#invite='+token},201);
  }
  if(p==='/api/pickups'&&m==='GET'){
   allow('pickup:read');return json((await sql(e,`SELECT p.id,p.location,p.description,p.contact,p.notes,p.status,p.created_by,p.created_at,p.updated_at,${pickedAtSql} FROM pickups p WHERE p.deleted_at IS NULL ORDER BY p.created_at DESC,p.id DESC`).all()).results);
  }
  if(p==='/api/device/pickups'&&m==='GET'){
   if(!device)throw new HttpError(403,'Поврзи го сопственичкиот телефон.');
   const after=text(u.searchParams.get('after')??'',100);
   if(after&&!/^[a-z0-9_-]{1,100}$/.test(after))throw new HttpError(400,'Невалидна страница на роба.');
   const found=(await sql(e,`SELECT p.id,p.location,p.description,p.contact,p.notes,p.status,p.created_by,p.created_at,p.updated_at,p.deleted_at,${pickedAtSql} FROM pickups p WHERE p.id>? ORDER BY p.id LIMIT 101`,after).all<{id:string}>()).results;
   const items=found.slice(0,100);
   return json({items,nextCursor:found.length>100?items[items.length-1].id:null});
  }
  if(p==='/api/pickups'&&m==='POST'){
   allow('pickup:create');const b=await data(r),id=crypto.randomUUID(),t=now();
   await e.DB.batch([sql(e,'INSERT INTO pickups VALUES(?,?,?,?,?,?,?,?,?,NULL)',id,...pickupFields(b),PICKUP_STATUSES[0],a.email,t,t),event(e,'pickup_created',id,a.email,{},t)]);
   return json({id},201);
  }
  if(p==='/api/pickups/import'&&m==='POST'){
   owner();const b=await data(r,140_000,device);
   if(!Array.isArray(b.items)||b.items.length>40)throw new HttpError(400,'Дозволени се до 40 товари во еден пакет.');
   const all=b.items.map(legacyPickup),t=now();
   if(all.length) await e.DB.batch(all.flatMap(x=>[
    sql(e,"INSERT OR IGNORE INTO pickups VALUES(?,?,?,?,?,?,?,?,?,NULL)",x.id,x.location,x.description,'','',x.status,a.email,x.createdAt||t,t),
    sql(e,"INSERT INTO events(kind,subject,actor,detail,at) SELECT 'pickup_imported',?,?,?,? WHERE changes()=1",x.id,a.email,JSON.stringify({company:x.company,createdAt:x.createdAt,pickedAt:x.pickedAt}),t),
    // Only repair dates for live records provably stamped by the legacy import.
    // No overwrite of web edits, status, revision, or tombstones.
    ...(x.createdAt?[sql(e,`UPDATE pickups SET created_at=? WHERE id=? AND deleted_at IS NULL AND created_at>?
      AND EXISTS (SELECT 1 FROM events WHERE subject=pickups.id AND kind='pickup_imported'
       AND at=pickups.created_at AND json_extract(detail,'$.createdAt') IS NULL)
      AND NOT EXISTS (SELECT 1 FROM events WHERE subject=pickups.id AND kind='pickup_dates_restored')`,
      x.createdAt,x.id,x.createdAt),
     sql(e,`INSERT INTO events(kind,subject,actor,detail,at)
      SELECT 'pickup_dates_restored',id,?,json_object('pickedAt',CASE WHEN status='Подигната' THEN ? ELSE NULL END),?
      FROM pickups WHERE id=? AND changes()=1`,a.email,x.pickedAt,t,x.id)]:[]),
   ]));
   return json({processed:all.length});
  }
  const change=p.match(/^\/api\/pickups\/([a-z0-9_-]{1,100})$/);
  const deviceChange=p==='/api/device/pickups'&&m==='POST';
  if((change&&(m==='PATCH'||m==='DELETE'))||deviceChange){
   if(deviceChange&&!device)throw new HttpError(403,'Поврзи го сопственичкиот телефон.');
   const b=await data(r,40_000,device),id=deviceChange?text(b.id,100,true):change![1];
   if(!/^[a-z0-9_-]{1,100}$/.test(id))throw new HttpError(400,'Невалиден товар.');
   const operation=m==='DELETE'?'delete':b.operation??'status';
   if(operation!=='status'&&operation!=='edit'&&operation!=='delete')throw new HttpError(400,'Невалидна промена.');
   allow(operation==='delete'?'pickup:delete':'pickup:status');
   const current=await sql(e,'SELECT status,location,description,contact,notes,created_at,updated_at,deleted_at FROM pickups WHERE id=?',id)
    .first<{status:string;location:string;description:string;contact:string;notes:string;created_at:string;updated_at:string;deleted_at:string|null}>();
   if(!current||current.deleted_at){
    if(operation==='delete')return json({ok:true,updated_at:current?.updated_at??null,deleted_at:current?.deleted_at??null});
    throw new HttpError(404,'Товарот не постои.');
   }
   const before=canonicalInstant(b.updatedAt??(operation==='delete'&&!deviceChange?current.updated_at:null));
   if(!before)throw new HttpError(400,'Невалидна верзија на товарот.');
   if(current.updated_at!==before)throw new HttpError(409,'Товарот е изменет во меѓувреме. Освежи ја листата.');
   const t=new Date(Math.max(Date.now(),Date.parse(before)+1)).toISOString();
   let update:Sql,kind:string,detail:Payload={},nextStatus=current.status;
   if(operation==='status'){
    nextStatus=status(b.status);
    if(current.status===nextStatus)return json({status:current.status,updated_at:before});
    const supplied=deviceChange&&nextStatus===PICKUP_STATUSES[1]?sourceInstant(b.pickedAt):null;
    kind='pickup_status';
    detail={old:current.status,new:nextStatus,pickedAt:supplied&&supplied>=current.created_at?supplied:null};
    update=sql(e,'UPDATE pickups SET status=?,updated_at=? WHERE id=? AND deleted_at IS NULL AND updated_at=?',nextStatus,t,id,before);
   }else if(operation==='edit'){
    const values=pickupFields(deviceChange?{...b,contact:current.contact,notes:current.notes}:b);
    if(values.every((value,i)=>value===[current.location,current.description,current.contact,current.notes][i]))return json({status:current.status,updated_at:before});
    kind='pickup_edited';
    update=sql(e,'UPDATE pickups SET location=?,description=?,contact=?,notes=?,updated_at=? WHERE id=? AND deleted_at IS NULL AND updated_at=?',...values,t,id,before);
   }else{
    kind='pickup_deleted';
    update=sql(e,'UPDATE pickups SET deleted_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL AND updated_at=?',t,t,id,before);
   }
   const [result]=await e.DB.batch([update,sql(e,'INSERT INTO events(kind,subject,actor,detail,at) SELECT ?,?,?,?,? WHERE changes()=1',kind,id,a.email,JSON.stringify(detail),t)]);
   if((result as {meta?:{changes?:number}})?.meta?.changes!==1)throw new HttpError(409,'Товарот е изменет во меѓувреме. Освежи ја листата.');
   return json({ok:true,status:nextStatus,updated_at:t,...(operation==='delete'?{deleted_at:t}:operation==='status'?{picked_at:nextStatus===PICKUP_STATUSES[1]?(detail.pickedAt??t):null}:{})});
  }
  if(p==='/api/events'&&m==='GET'){owner();const events=await sql(e,'SELECT * FROM events ORDER BY seq DESC LIMIT 150').all();return json(events.results);}
  if(p==='/api/hours/meta'&&m==='GET'){
   allow('hours:read');const row=await sql(e,metadataSql).first<{payload:string}>();return json(JSON.parse(row!.payload));
  }
  if(p==='/api/hours'&&m==='GET'){
   allow('hours:read');const from=calendarDay(u.searchParams.get('from')),to=calendarDay(u.searchParams.get('to'));
   if(from>to)throw new HttpError(400,'Крајниот датум е пред почетокот.');
   const result=await readHours(e,from,to);
   return json(u.searchParams.get('includeMetadata')==='1'?result:result.rows);
  }
  if(p==='/api/hours/sync'&&m==='POST'){
   allow('hours:write');const b=await data(r,140_000,device),rev=b.revision;
   if(!Number.isSafeInteger(rev)||Number(rev)<1||!Array.isArray(b.rows)||b.rows.length>80)throw new HttpError(400,'Невалидно ажурирање.');
   const rows=b.rows.map(hour);
   if(new Set(rows.map(x=>x.day)).size!==rows.length)throw new HttpError(400,'Датумите се повторуваат.');
   if(b.snapshot!==undefined)return json(await publishHours(e,b,rows,Number(rev)));
   // Old phones remain supported until the first complete v2 snapshot. After
   // that, do not silently replace rich reports with incomplete legacy rows.
   if(await sql(e,'SELECT revision FROM sync_state WHERE name=?','hours_snapshot').first())throw new HttpError(409,'Користи ја надградената WFAG апликација за целосна синхронизација.');
   if(rows.length)await e.DB.batch(rows.map(x=>sql(e,"INSERT INTO hours SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM sync_state WHERE name='hours_snapshot') ON CONFLICT(day) DO UPDATE SET payload=excluded.payload,revision=excluded.revision WHERE excluded.revision>hours.revision",x.day,JSON.stringify(x),rev)));
   return json({processed:rows.length});
  }
  if(p==='/api/reports/status'&&m==='GET'){
   owner();const at=new Date(),period=monthWindow(at);
   const decision=await sql(e,'SELECT decision,remind_at FROM report_decisions WHERE month=?',period.month).first<{decision:string;remind_at:string|null}>();
   return json({...dueNow(at,decision),decision:decision?.decision||null,remindAt:decision?.remind_at||null});
  }
  if(p==='/api/reports/decide'&&m==='POST'){
   owner();const b=await data(r,4096),at=new Date();
   if(b.decision!=='later'&&b.decision!=='cancel')throw new HttpError(400,'Избери „Подоцна“ или „Откажи“.');
   const w=monthWindow(at),remind=b.decision==='later'?new Date(+at+2*3600000).toISOString():null;
   await e.DB.batch([
    sql(e,"INSERT INTO report_decisions VALUES(?,?,?,?) ON CONFLICT(month) DO UPDATE SET decision=excluded.decision,changed_at=excluded.changed_at,remind_at=excluded.remind_at WHERE report_decisions.decision<>'sent'",w.month,b.decision,at.toISOString(),remind),
    event(e,'report_'+String(b.decision),w.month,a.email,{},at.toISOString())
   ]);
   return json({ok:true,remindAt:remind});
  }
  if(p==='/api/reports/send'&&m==='POST'){
   owner();const b=await data(r,4096);
   if(b.confirmed!==true)throw new HttpError(409,'Потребна е потврда пред испраќање.');
   const at=new Date(),month=text(b.month,7,true),recipient=text(b.recipient,100,true);
   let w;try{w=monthWindow(at,month);}catch{throw new HttpError(400,'Невалиден месец.');}
   const allowed=await sql(e,"SELECT email FROM members WHERE user_id=? AND role='accountant'",recipient).first<{email:string}>();
   if(!allowed)throw new HttpError(400,'Избери активен пристап за сметководство.');
   const source=await readHours(e,w.from,w.to);
   if(!source.rows.length)throw new HttpError(409,'Прво синхронизирај ги часовите за овој месец.');
   const snapshot=JSON.stringify(source),t=at.toISOString();
   const id=await digest(recipient+':'+w.month+':'+snapshot);
   await e.DB.batch([
    sql(e,"INSERT OR IGNORE INTO report_deliveries SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM members WHERE user_id=? AND role='accountant')",id,recipient,w.month,w.from,w.to,t,snapshot,recipient),
    sql(e,"INSERT INTO events(kind,subject,actor,detail,at) SELECT 'report_sent',?,?,json_object('recipient',?),? WHERE changes()=1",w.month,a.email,allowed.email,t),
    sql(e,"INSERT INTO report_decisions SELECT ?, 'sent', ?, NULL WHERE EXISTS(SELECT 1 FROM report_deliveries WHERE id=?) ON CONFLICT(month) DO UPDATE SET decision='sent',changed_at=excluded.changed_at,remind_at=NULL",w.month,t,id)
   ]);
   if(!await sql(e,'SELECT id FROM report_deliveries WHERE id=?',id).first())throw new HttpError(409,'Пристапот е повлечен. Избери друг примач.');
   return json({id,from:w.from,to:w.to,recipient:allowed.email});
  }
  if(p==='/api/reports/received'&&m==='GET'){
   if(a.role!=='accountant')throw new HttpError(403,'За сметководство.');
   const rows=await sql(e,'SELECT id,report_month,date_from,date_to,delivered_at FROM report_deliveries WHERE recipient=? ORDER BY delivered_at DESC',a.id).all();
   return json(rows.results);
  }
  const delivery=p.match(/^\/api\/reports\/received\/([a-f0-9]{64})$/);
  if(delivery&&m==='GET'){
   if(a.role!=='accountant')throw new HttpError(403,'За сметководство.');
   const r=await sql(e,'SELECT date_from,date_to,rows_json FROM report_deliveries WHERE id=? AND recipient=?',delivery[1],a.id).first<{date_from:string;date_to:string;rows_json:string}>();
   if(!r)throw new HttpError(404,'Извештајот не постои.');
   const saved=JSON.parse(r.rows_json);
   return json({from:r.date_from,to:r.date_to,...(Array.isArray(saved)?{rows:saved,metadata:null}:saved)});
  }
  if(p==='/api/reports/event'&&m==='POST'){
   allow('reports:export');const b=await data(r),from=calendarDay(b.from),to=calendarDay(b.to);
   if(from>to||!['excel','pdf','csv','confirmed'].includes(String(b.kind)))throw new HttpError(400,'Невалиден извештај.');
   if(b.kind==='confirmed'&&a.role!=='accountant')throw new HttpError(403,'Ова е потврда од сметководството.');
   await event(e,b.kind==='confirmed'?'report_confirmed':'report_exported',from+'/'+to,a.email,{kind:b.kind}).run();
   return json({ok:true});
  }
  return json({error:'Непозната страница.'},404);
 }catch(err){
  if(err instanceof HttpError)return json({error:err.message},err.status);
  console.error('WFAG API failure',err instanceof Error?err.name:'Error');
  return json({error:'Привремена грешка. Обиди се повторно.'},500);
 }
}
