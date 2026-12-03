import { can, PICKUP_STATUSES, type Role } from './domain.ts';

interface Sql { bind(...args: unknown[]): Sql; run(): Promise<{meta: {changes: number}}>; first<T>(): Promise<T|null>; all<T>(): Promise<{results:T[]}> }
export interface Env { DB: {prepare(s:string): Sql; batch(s:Sql[]): Promise<unknown[]>}; WFAG_OWNER_EMAIL: string }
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
 if(!/^20\d\d-\d\d-\d\d$/.test(s)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw new HttpError(400,'Невалиден датум.');
 return s;
};
function identity(r:Request) {
 const id=r.headers.get('oai-authenticated-user-id')||'',email=(r.headers.get('oai-authenticated-user-email')||'').trim().toLowerCase();
 if(!id||!email)throw new HttpError(401,'Најави се за да продолжиш.');
 return {id,email};
}
async function actor(r:Request,env:Env):Promise<Actor>{
 const who=identity(r);
 if(env.WFAG_OWNER_EMAIL?.trim().toLowerCase()===who.email)return {...who,role:'owner'};
 const member=await sql(env,'SELECT role FROM members WHERE user_id=?',who.id).first<{role:Role}>();
 if(!member)throw new HttpError(403,'Потребен е линк за пристап од сопственикот.');
 return {...who,role:member.role};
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
function legacyPickup(input:unknown){
 if(typeof input!=='object'||input===null)throw new HttpError(400,'Невалиден товар.');
 const p=input as Payload,id=text(p.id,100,true),company=text(p.company,200,true),type=text(p.status,30,true);
 if(!/^cargo_[a-z0-9_]+$/.test(id)||!Object.hasOwn(legacyMap,type))throw new HttpError(400,'Невалиден товар.');
 return {id,location:text(p.location,500)||company,description:text(p.goods,2000)||company,status:legacyMap[type],company};
}
function hour(input:unknown) {
 if(typeof input!=='object'||input===null)throw new HttpError(400,'Невалиден запис.');
 const r=input as Payload;
 const mins=(x:unknown)=>{if(!Number.isSafeInteger(x)||Number(x)<0||Number(x)>2880)throw new HttpError(400,'Невалидни минути.');return Number(x);};
 const time=(x:unknown)=>{const s=text(x,5);if(s&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(s))throw new HttpError(400,'Невалиден час.');return s;};
 return {day:calendarDay(r.day),type:text(r.type,80,true),start:time(r.start),end:time(r.end),overnight:r.overnight===true,
   worked:mins(r.worked),regular:mins(r.regular),overtime:mins(r.overtime),travel:mins(r.travel),pause:mins(r.pause),credit:mins(r.credit),shortfall:mins(r.shortfall??0),compDebit:mins(r.compDebit??0),auto:r.auto===true,note:text(r.note,500)};
}

export async function handleApi(r:Request,e:Env):Promise<Response>{
 try {
  const u=new URL(r.url),p=u.pathname,m=r.method;
  if(p==='/api/invite/accept'&&m==='POST'){
   const who=identity(r),b=await data(r),token=text(b.token,90,true);
   if(!/^[a-f0-9]{64}$/.test(token))throw new HttpError(400,'Невалиден код.');
   const key=await digest(token);
   const invite=await sql(e,'SELECT role FROM invitations WHERE digest=? AND expires>? AND claimed_by IS NULL',key,Date.now()).first<{role:Role}>();
   if(!invite)throw new HttpError(410,'Линкот е искористен или истечен.');
   const existing=await sql(e,'SELECT role FROM members WHERE user_id=?',who.id).first<{role:Role}>();
   if(existing&&existing.role!==invite.role)throw new HttpError(409,'Оваа сметка веќе има друга улога.');
   await e.DB.batch([
    sql(e,'UPDATE invitations SET claimed_by=? WHERE digest=? AND expires>? AND claimed_by IS NULL',who.id,key,Date.now()),
    sql(e,'INSERT OR IGNORE INTO members(user_id,email,role) SELECT ?,?,role FROM invitations WHERE digest=? AND claimed_by=?',who.id,who.email,key,who.id),
   ]);
   const actual=await sql(e,'SELECT claimed_by FROM invitations WHERE digest=?',key).first<{claimed_by:string}>();
   if(actual?.claimed_by!==who.id)throw new HttpError(410,'Линкот веќе е искористен.');
   return json({role:invite.role});
  }
  const deviceRoutes=['/api/hours/sync','/api/pickups/import','/api/device/status'];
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
  if(p==='/api/device/status'&&m==='GET'){owner();return json({ok:true});}
  if(p==='/api/device'&&m==='POST'){
   owner();await data(r);const token=randomToken();
   await e.DB.batch([sql(e,'DELETE FROM devices'),sql(e,'INSERT INTO devices VALUES(?,?,?)',await digest(token),now(),Date.now()+365*86400000)]);
   return json({token},201);
  }
  if(p==='/api/device'&&m==='DELETE'){owner();await data(r);await sql(e,'DELETE FROM devices').run();return json({ok:true});}
  if(p==='/api/me'&&m==='GET')return json({role:a.role,email:a.email});
  if(p==='/api/members'&&m==='GET'){owner();return json((await sql(e,'SELECT user_id,email,role FROM members ORDER BY email').all()).results);}
  if(p==='/api/members/revoke'&&m==='POST'){owner();const b=await data(r);const id=text(b.id,200,true);await e.DB.batch([sql(e,'DELETE FROM members WHERE user_id=?',id),event(e,'member_revoked',id,a.id,{})]);return json({ok:true});}
  if(p==='/api/invites'&&m==='POST'){
   owner();const b=await data(r),role=b.role;if(role!=='colleague'&&role!=='accountant')throw new HttpError(400,'Невалидна улога.');
   const token=randomToken();
   await sql(e,'INSERT INTO invitations(digest,role,expires) VALUES(?,?,?)',await digest(token),role,Date.now()+7*86400000).run();
   return json({link:u.origin+'/#invite='+token},201);
  }
  if(p==='/api/pickups'&&m==='GET'){
   allow('pickup:read');return json((await sql(e,'SELECT id,location,description,contact,notes,status,created_by,created_at,updated_at FROM pickups WHERE deleted_at IS NULL ORDER BY updated_at DESC').all()).results);
  }
  if(p==='/api/pickups'&&m==='POST'){
   allow('pickup:create');const b=await data(r),id=crypto.randomUUID(),t=now();
   await e.DB.batch([sql(e,'INSERT INTO pickups VALUES(?,?,?,?,?,?,?,?,?,NULL)',id,text(b.location,500,true),text(b.description,2000,true),text(b.contact,200),text(b.notes,4000),PICKUP_STATUSES[0],a.email,t,t),event(e,'pickup_created',id,a.email,{},t)]);
   return json({id},201);
  }
  if(p==='/api/pickups/import'&&m==='POST'){
   owner();const b=await data(r,140_000,device);
   if(!Array.isArray(b.items)||b.items.length>40)throw new HttpError(400,'Дозволени се до 40 товари во еден пакет.');
   const all=b.items.map(legacyPickup),t=now();
   if(all.length) await e.DB.batch(all.flatMap(x=>[
    sql(e,"INSERT OR IGNORE INTO pickups VALUES(?,?,?,?,?,?,?,?,?,NULL)",x.id,x.location,x.description,'','',x.status,a.email,t,t),
    sql(e,"INSERT INTO events(kind,subject,actor,detail,at) SELECT 'pickup_imported',?,?,?,? WHERE changes()=1",x.id,a.email,JSON.stringify({company:x.company}),t),
   ]));
   return json({processed:all.length});
  }
  const change=p.match(/^\/api\/pickups\/([a-z0-9_-]{1,100})$/);
  if(change&&m==='PATCH'){
   allow('pickup:status');const b=await data(r),id=change[1],s=status(b.status),before=text(b.updatedAt,30,true),t=now();
   await e.DB.batch([
    sql(e,"INSERT INTO events(kind,subject,actor,detail,at) SELECT 'pickup_status',id,?,json_object('old',status,'new',?),? FROM pickups WHERE id=? AND deleted_at IS NULL AND updated_at=? AND status<>?",a.email,s,t,id,before,s),
    sql(e,'UPDATE pickups SET status=?,updated_at=? WHERE id=? AND deleted_at IS NULL AND updated_at=? AND status<>?',s,t,id,before,s),
   ]);
   const latest=await sql(e,'SELECT status,updated_at FROM pickups WHERE id=? AND deleted_at IS NULL',id).first<{status:string;updated_at:string}>();
   if(!latest)throw new HttpError(404,'Товарот не постои.');
   if(latest.status!==s)throw new HttpError(409,'Во меѓувреме статусот е изменет. Освежи ја листата.');
   return json(latest);
  }
  if(change&&m==='DELETE'){
   allow('pickup:delete');await data(r);const id=change[1],t=now();
   await e.DB.batch([sql(e,'UPDATE pickups SET deleted_at=? WHERE id=? AND deleted_at IS NULL',t,id),sql(e,"INSERT INTO events(kind,subject,actor,detail,at) SELECT 'pickup_deleted',?,?,'{}',? WHERE changes()=1",id,a.email,t)]);
   return json({ok:true});
  }
  if(p==='/api/events'&&m==='GET'){owner();const events=await sql(e,'SELECT * FROM events ORDER BY seq DESC LIMIT 150').all();return json(events.results);}
  if(p==='/api/hours'&&m==='GET'){
   allow('hours:read');const from=calendarDay(u.searchParams.get('from')),to=calendarDay(u.searchParams.get('to'));
   if(from>to)throw new HttpError(400,'Крајниот датум е пред почетокот.');
   const rows=await sql(e,'SELECT payload FROM hours WHERE day>=? AND day<=? ORDER BY day',from,to).all<{payload:string}>();
   return json(rows.results.map(x=>JSON.parse(x.payload)));
  }
  if(p==='/api/hours/sync'&&m==='POST'){
   allow('hours:write');const b=await data(r,140_000,device),rev=b.revision;
   if(!Number.isSafeInteger(rev)||Number(rev)<1||!Array.isArray(b.rows)||b.rows.length>80)throw new HttpError(400,'Невалидно ажурирање.');
   const rows=b.rows.map(hour);
   if(new Set(rows.map(x=>x.day)).size!==rows.length)throw new HttpError(400,'Датумите се повторуваат.');
   if(rows.length)await e.DB.batch(rows.map(x=>sql(e,'INSERT INTO hours VALUES(?,?,?) ON CONFLICT(day) DO UPDATE SET payload=excluded.payload,revision=excluded.revision WHERE excluded.revision>hours.revision',x.day,JSON.stringify(x),rev)));
   return json({processed:rows.length});
  }
  if(p==='/api/reports/event'&&m==='POST'){
   allow('reports:export');const b=await data(r),from=calendarDay(b.from),to=calendarDay(b.to);
   if(from>to||!['excel','pdf','confirmed'].includes(String(b.kind)))throw new HttpError(400,'Невалиден извештај.');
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
