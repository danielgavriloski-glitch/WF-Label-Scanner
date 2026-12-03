const WF_STATUS_=['За подигање','Подигната','Не треба да се подига'];
const WF_LEGACY_={pending:0,partial:0,picked_up:1,delivered:1,cancelled:2};
const WF_OWNER_='wfag-owner';
const WF_DAY_=86400000;
class WfError_ extends Error{constructor(status,message){super(message);this.status=status;}}
function wfFail_(status,message){throw new WfError_(status,message);}
function wfChars_(v,n,required){
 if(v===undefined&&!required)return '';
 if(typeof v!=='string'||v.length>n||required&&!v.trim())wfFail_(400,'Провери ги полињата.');
 return v.trim();
}
function wfHex_(bytes){return bytes.map(x=>(x&255).toString(16).padStart(2,'0')).join('');}
function wfHash_(key){return wfHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,key,Utilities.Charset.UTF_8));}
function wfEqual_(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
function wfToken_(){const key=wfProps_().getProperty('WFAG_SESSION_SECRET');if(!key||!/^[a-f0-9]{64}$/.test(key))wfFail_(503,'WFAG се поставува.');return wfHex_(Utilities.computeHmacSha256Signature(Utilities.getUuid()+Utilities.getUuid(),key));}
function wfKey_(v){return typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);}
function wfDate_(v){
 const x=wfChars_(v,10,true),date=new Date(x+'T00:00:00Z');
 if(!/^20\d\d-\d\d-\d\d$/.test(x)||!Number.isFinite(+date)||date.toISOString().slice(0,10)!==x)wfFail_(400,'Невалиден датум.');
 return x;
}
function wfId_(v){if(typeof v!=='string'||!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(v)||v==='constructor'||v==='prototype')wfFail_(400,'Невалиден запис.');return v;}
function wfPeriod_(month,date){
 const today=Utilities.formatDate(date,'Europe/Skopje','yyyy-MM-dd'),current=today.slice(0,7);
 if(month&&!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||month>current)wfFail_(400,'Невалиден месец.');
 const value=month||current,bits=value.split('-').map(Number),last=new Date(Date.UTC(bits[0],bits[1],0)).toISOString().slice(0,10);
 return {month:value,from:value+'-01',to:value===current?today:last,due:value===current&&today===last&&Number(Utilities.formatDate(date,'Europe/Skopje','HH'))>=12};
}
function wfBucketMonths_(from,to){
 if(from>to)wfFail_(400,'Крајниот датум е пред почетокот.');
 const parts=from.slice(0,7).split('-').map(Number);const d=new Date(Date.UTC(parts[0],parts[1]-1,1)),out=[];
 while(d.toISOString().slice(0,7)<=to.slice(0,7)){
  if(out.length>=120)wfFail_(400,'Избери период до 10 години.');
  out.push(d.toISOString().slice(0,7));d.setUTCMonth(d.getUTCMonth()+1);
 }
 return out;
}
function wfHour_(r){
 if(!r||typeof r!=='object'||Array.isArray(r))wfFail_(400,'Невалиден запис за часови.');
 const mins=x=>{if(!Number.isSafeInteger(x)||x<0||x>2880)wfFail_(400,'Невалидни минути.');return x;};
 const time=x=>{const t=wfChars_(x,5,false);if(t&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))wfFail_(400,'Невалиден час.');return t;};
 return {day:wfDate_(r.day),type:wfChars_(r.type,80,true),start:time(r.start),end:time(r.end),overnight:r.overnight===true,
  worked:mins(r.worked),regular:mins(r.regular),overtime:mins(r.overtime),travel:mins(r.travel),pause:mins(r.pause),
  credit:mins(r.credit),shortfall:mins(r.shortfall===undefined?0:r.shortfall),compDebit:mins(r.compDebit===undefined?0:r.compDebit),
  auto:r.auto===true,note:wfChars_(r.note,500)};
}
function wfRows_(from,to){
 const all=wfBucketMonths_(from,to).flatMap(m=>Object.values(wfRead_('hours-'+m,{})));
 return all.map(x=>x.row).filter(x=>x.day>=from&&x.day<=to).sort((a,b)=>a.day.localeCompare(b.day));
}
function wfAccounts_(){return wfRead_('access',{members:{},invites:{},keys:{},sessions:{},device:null});}
function wfSession_(a,id,t){
 const token=wfToken_();a.sessions=Object.fromEntries(Object.entries(a.sessions).filter(x=>x[1].expires>t));
 a.sessions[wfHash_(token)]={id:id,expires:t+30*WF_DAY_};
 return token;
}
function wfActor_(a,token,t){
 const s=wfKey_(token)&&a.sessions[wfHash_(token)];
 if(!s||s.expires<=t)wfFail_(401,'Најави се за да продолжиш.');
 if(s.id===WF_OWNER_)return {id:s.id,role:'owner',email:wfProps_().getProperty('WFAG_OWNER_LABEL')||'WFAG сопственик'};
 const m=a.members[s.id];if(!m)wfFail_(403,'Пристапот е повлечен.');return {id:s.id,role:m.role,email:m.email};
}
function wfEvent_(kind,subject,actor,detail,t){
 const log=wfRead_('events',[]);log.unshift({kind:kind,subject:subject,actor:actor,detail:detail,at:new Date(t).toISOString()});
 try{wfWrite_('events',log.slice(0,300));}catch(err){console.error('WFAG notification history unavailable');}
}
function wfPath_(url){
 const x=String(url||'');if(x.length>260||!/^\/[a-z0-9\/_?=&%.\-]*$/i.test(x))wfFail_(400,'Невалидно барање.');
 const split=x.split('?'),q={};
 if(split[1])for(const v of split[1].split('&')){const p=v.split('=');if(['from','to'].includes(p[0]))q[p[0]]=decodeURIComponent(p[1]||'');}
 return {p:split[0],q:q};
}
/** Browser RPC. Every data read/write checks the token and its role on the server. */
function access(path,method,body,token){
 try{return {ok:true,data:wfRoute_(path,method,body,token,false)};}
 catch(e){if(e instanceof WfError_)return {ok:false,status:e.status,error:e.message};console.error('WFAG request failed',e.name);return {ok:false,status:500,error:'Привремена грешка. Обиди се повторно.'};}
}
/** Native phone mode: no generic RPC access from a device token. */
function doPost(e){
 let result;
 try{
  const payload=e&&e.postData&&e.postData.contents;
  if(!payload||payload.length>160000)wfFail_(400,'Невалидно барање.');
  const b=JSON.parse(payload);
  result={ok:true,data:wfRoute_(b.path,b.method,b.body,b.token,true)};
 }catch(err){result={ok:false,status:err instanceof WfError_?err.status:500,error:err instanceof WfError_?err.message:'WFAG не одговори.'};}
 return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
function doGet(e){
 const page=HtmlService.createTemplateFromFile('Index'),invite=e&&e.parameter&&e.parameter.invite;
 page.invite=wfKey_(invite)?invite:'';
 return page.evaluate().setTitle('WFAG · Споделен пристап').addMetaTag('viewport','width=device-width,initial-scale=1');
}
function wfRoute_(url,method,body,token,device){
 const {p,q}=wfPath_(url),m=method===undefined?'GET':method,t=Date.now(),stamp=new Date(t).toISOString();
 if(!['GET','POST','PATCH','DELETE'].includes(m)||body!==undefined&&(body===null||typeof body!=='object'||Array.isArray(body)))wfFail_(400,'Невалидно барање.');
 const b=body||{};
 if(JSON.stringify(b).length>140000)wfFail_(413,'Премногу податоци.');
 const devicePaths=['/device/status','/hours/sync','/pickups/import'];
 if(device&&!devicePaths.includes(p))wfFail_(403,'Немаш пристап до овој дел.');
 const fn=()=>{
  const ac=wfAccounts_();
  if(device&&(!wfKey_(token)||!ac.device||ac.device.expires<=t||!wfEqual_(ac.device.hash,wfHash_(token))))wfFail_(403,'Телефонот нема пристап.');
  if(!device&&p==='/login'&&m==='POST'){
   if(!wfKey_(b.key))wfFail_(401,'Провери го личниот код.');
   const hash=wfHash_(b.key),id=wfEqual_(hash,wfProps_().getProperty('WFAG_OWNER_KEY_SHA256'))?WF_OWNER_:ac.keys[hash];
   if(!id||id!==WF_OWNER_&&!ac.members[id])wfFail_(401,'Провери го личниот код.');
   const session=wfSession_(ac,id,t);wfWrite_('access',ac);return {_session:session,role:id===WF_OWNER_?'owner':ac.members[id].role};
  }
  if(!device&&p==='/invite/accept'&&m==='POST'){
   const name=wfChars_(b.name,120,true),inv=wfKey_(b.token)&&ac.invites[wfHash_(b.token)];
   if(!inv||inv.expires<=t||inv.claimed)wfFail_(410,'Линкот е искористен или истечен.');
   const id=Utilities.getUuid(),loginKey=wfToken_();
   inv.claimed=true;ac.members[id]={email:name,role:inv.role};ac.keys[wfHash_(loginKey)]=id;
   const session=wfSession_(ac,id,t);wfWrite_('access',ac);return {_session:session,role:inv.role,loginKey:loginKey};
  }
  if(!device&&p==='/logout'&&m==='POST'){
   if(wfKey_(token)){delete ac.sessions[wfHash_(token)];wfWrite_('access',ac);}
   return {_logout:true};
  }
  const a=device?{id:WF_OWNER_,role:'owner',email:'Телефон WFAG'}:wfActor_(ac,token,t);
  const owner=()=>{if(a.role!=='owner')wfFail_(403,'Само сопственикот има пристап.');};
  const cargo=()=>{if(a.role==='accountant')wfFail_(403,'Немаш пристап до робата.');};
  const hours=()=>{if(a.role==='colleague')wfFail_(403,'Немаш пристап до работните часови.');};
  if(p==='/me'&&m==='GET')return a;
  if(p==='/members'&&m==='GET'){owner();return Object.entries(ac.members).map(x=>({user_id:x[0],email:x[1].email,role:x[1].role}));}
  if(p==='/members/revoke'&&m==='POST'){
   owner();const id=wfId_(b.id);delete ac.members[id];
   for(const key of Object.keys(ac.sessions))if(ac.sessions[key].id===id)delete ac.sessions[key];
   for(const key of Object.keys(ac.keys))if(ac.keys[key]===id)delete ac.keys[key];
   wfWrite_('access',ac);wfEvent_('member_revoked',id,a.email,{},t);return {ok:true};
  }
  if(p==='/invites'&&m==='POST'){
   owner();if(b.role!=='colleague'&&b.role!=='accountant')wfFail_(400,'Невалидна улога.');
   const key=wfToken_(),appUrl=ScriptApp.getService().getUrl();if(!appUrl)wfFail_(503,'WFAG не е објавен.');
   ac.invites=Object.fromEntries(Object.entries(ac.invites).filter(x=>x[1].expires>t));
   ac.invites[wfHash_(key)]={role:b.role,expires:t+7*WF_DAY_,claimed:false};wfWrite_('access',ac);return {link:appUrl+'?invite='+key};
  }
  if(p==='/device/status'&&m==='GET'){owner();return {ok:true};}
  if(p==='/device'&&m==='POST'){owner();const key=wfToken_();ac.device={hash:wfHash_(key),expires:t+365*WF_DAY_};wfWrite_('access',ac);return {token:key};}
  if(p==='/device'&&m==='DELETE'){owner();ac.device=null;wfWrite_('access',ac);return {ok:true};}
  if(p==='/pickups'&&m==='GET'){
   cargo();return Object.values(wfRead_('pickups',{})).filter(x=>!x.deleted).sort((x,y)=>y.updated_at.localeCompare(x.updated_at));
  }
  if(p==='/pickups'&&m==='POST'){
   cargo();const id=Utilities.getUuid(),list=wfRead_('pickups',{});
   if(Object.keys(list).length>20000)wfFail_(409,'Исполнет е капацитетот за роба.');
   list[id]={id:id,location:wfChars_(b.location,500,true),description:wfChars_(b.description,2000,true),contact:wfChars_(b.contact,200),notes:wfChars_(b.notes,4000),status:WF_STATUS_[0],created_by:a.email,created_at:stamp,updated_at:stamp};
   wfWrite_('pickups',list);wfEvent_('pickup_created',id,a.email,{location:list[id].location},t);return {id:id};
  }
  if(p==='/pickups/import'&&m==='POST'){
   owner();if(!Array.isArray(b.items)||b.items.length>40)wfFail_(400,'Дозволени се до 40 товари по пакет.');
   const list=wfRead_('pickups',{}),changes=[];
   for(const x of b.items){
    const id=wfId_(x&&x.id);if(!/^cargo_[a-z0-9_]+$/.test(id)||!Object.prototype.hasOwnProperty.call(WF_LEGACY_,x.status))wfFail_(400,'Невалиден товар.');
    if(Object.prototype.hasOwnProperty.call(list,id))continue;
    const company=wfChars_(x.company,200,true);
    list[id]={id:id,location:wfChars_(x.location,500)||company,description:wfChars_(x.goods,2000)||company,contact:'',notes:'',status:WF_STATUS_[WF_LEGACY_[x.status]],created_by:a.email,created_at:stamp,updated_at:stamp};
    changes.push(id);
   }
   if(changes.length){wfWrite_('pickups',list);wfEvent_('pickup_imported','',a.email,{count:changes.length},t);}
   return {processed:b.items.length};
  }
  const item=p.match(/^\/pickups\/([a-z0-9_-]+)$/);
  if(item&&(m==='PATCH'||m==='DELETE')){
   cargo();const id=wfId_(item[1]),list=wfRead_('pickups',{}),x=Object.prototype.hasOwnProperty.call(list,id)?list[id]:null;
   if(!x||x.deleted)wfFail_(404,'Товарот не постои.');
   if(m==='DELETE'){owner();x.deleted=true;wfWrite_('pickups',list);wfEvent_('pickup_deleted',id,a.email,{},t);return {ok:true};}
   if(!WF_STATUS_.includes(b.status))wfFail_(400,'Невалиден статус.');
   if(x.status!==b.status){
    if(x.updated_at!==b.updatedAt)wfFail_(409,'Во меѓувреме статусот е изменет. Освежи ја листата.');
    const old=x.status;x.status=b.status;x.updated_at=stamp;wfWrite_('pickups',list);wfEvent_('pickup_status',id,a.email,{old:old,status:x.status},t);
   }
   return {status:x.status,updated_at:x.updated_at};
  }
  if(p==='/hours'&&m==='GET'){hours();return wfRows_(wfDate_(q.from),wfDate_(q.to));}
  if(p==='/hours/sync'&&m==='POST'){
   owner();if(!Number.isSafeInteger(b.revision)||b.revision<1||!Array.isArray(b.rows)||b.rows.length>80)wfFail_(400,'Невалидно ажурирање.');
   const rows=b.rows.map(wfHour_),groups={};
   if(new Set(rows.map(x=>x.day)).size!==rows.length)wfFail_(400,'Датумите се повторуваат.');
   for(const row of rows){const month=row.day.slice(0,7);(groups[month]||(groups[month]=[])).push(row);}
   for(const month of Object.keys(groups)){
    const dest=wfRead_('hours-'+month,{});let changed=false;
    for(const row of groups[month])if(!dest[row.day]||b.revision>dest[row.day].revision){dest[row.day]={row:row,revision:b.revision};changed=true;}
    if(changed)wfWrite_('hours-'+month,dest);
   }
   return {processed:rows.length};
  }
  if(p==='/events'&&m==='GET'){owner();return wfRead_('events',[]);}
  if(p==='/reports/event'&&m==='POST'){
   hours();const from=wfDate_(b.from),to=wfDate_(b.to);
   if(from>to||!['excel','pdf','confirmed'].includes(b.kind))wfFail_(400,'Невалиден извештај.');
   if(b.kind==='confirmed'&&a.role!=='accountant')wfFail_(403,'Само сметководството ја дава оваа потврда.');
   wfEvent_(b.kind==='confirmed'?'report_confirmed':'report_exported',from+'/'+to,a.email,{kind:b.kind},t);return {ok:true};
  }
  if(p==='/reports/status'&&m==='GET'){
   owner();const w=wfPeriod_(null,new Date(t)),d=wfRead_('decisions',{})[w.month];
   return Object.assign(w,{due:w.due&&(!d||d.decision==='later'&&Date.parse(d.remindAt)<=t),decision:d&&d.decision||null,remindAt:d&&d.remindAt||null});
  }
  if(p==='/reports/decide'&&m==='POST'){
   owner();if(!['later','cancel'].includes(b.decision))wfFail_(400,'Избери „Подоцна“ или „Откажи“.');
   const w=wfPeriod_(null,new Date(t)),ds=wfRead_('decisions',{});
   if(ds[w.month]&&ds[w.month].decision==='sent')wfFail_(409,'Извештајот е веќе испратен.');
   const remindAt=b.decision==='later'?new Date(t+7200000).toISOString():null;
   ds[w.month]={decision:b.decision,remindAt:remindAt};wfWrite_('decisions',ds);return {ok:true,remindAt:remindAt};
  }
  if(p==='/reports/send'&&m==='POST'){
   owner();if(b.confirmed!==true)wfFail_(409,'Прво потврди испраќање.');
   const recipient=wfId_(b.recipient),person=ac.members[recipient];if(!person||person.role!=='accountant')wfFail_(400,'Избери активен сметководител.');
   const w=wfPeriod_(wfChars_(b.month,7,true),new Date(t)),rows=wfRows_(w.from,w.to);
   if(!rows.length)wfFail_(409,'Прво префрли ги часовите.');
   const id=wfHash_(recipient+':'+w.month+':'+JSON.stringify(rows)),index=wfRead_('report-index',[]);
   if(!index.some(x=>x.id===id)){
    wfWrite_('report-'+id,{from:w.from,to:w.to,rows:rows});
    index.unshift({id:id,recipient:recipient,report_month:w.month,date_from:w.from,date_to:w.to,delivered_at:stamp});
    wfWrite_('report-index',index);wfEvent_('report_sent',w.month,a.email,{recipient:person.email},t);
   }
   const ds=wfRead_('decisions',{});ds[w.month]={decision:'sent',remindAt:null};wfWrite_('decisions',ds);
   return {id:id,from:w.from,to:w.to,recipient:person.email};
  }
  if(p==='/reports/received'&&m==='GET'){
   if(a.role!=='accountant')wfFail_(403,'За сметководство.');return wfRead_('report-index',[]).filter(x=>x.recipient===a.id);
  }
  const report=p.match(/^\/reports\/received\/([a-f0-9]{64})$/);
  if(report&&m==='GET'){
   if(a.role!=='accountant')wfFail_(403,'За сметководство.');
   if(!wfRead_('report-index',[]).some(x=>x.id===report[1]&&x.recipient===a.id))wfFail_(404,'Извештајот не постои.');
   const found=wfRead_('report-'+report[1],null);if(!found)wfFail_(404,'Извештајот не постои.');return found;
  }
  wfFail_(404,'Непозната страница.');
 };
 return m==='GET'?fn():wfLocked_(fn);
}
