/* Pure goods reconciliation. Documents and accounting never enter its uploads. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WFCargoShared=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const MAX_RECORDS=20000,MAX_REMOTE_TEXT=32000000;
const LOCAL=['pending','partial','picked_up','delivered','cancelled'];
const SHARED=['За подигање','Подигната','Не треба да се подига'];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NATIVE=/^cargo_[a-z0-9_]{1,94}$/;
const clone=value=>JSON.parse(JSON.stringify(value));
const fresh=()=>({version:1,shipments:[]});
const fail=()=>{throw Error('Невалидни податоци за споделената роба.');};
function sharedStatus(status){
 if(!LOCAL.includes(status))fail();
 return SHARED[status==='cancelled'?2:(status==='picked_up'||status==='delivered')?1:0];
}
function localStatus(status,previous){
 if(!SHARED.includes(status))fail();
 if(LOCAL.includes(previous)&&sharedStatus(previous)===status)return previous;
 return status===SHARED[0]?'pending':status===SHARED[1]?'picked_up':'cancelled';
}
function validId(id){return typeof id==='string'&&(NATIVE.test(id)||UUID.test(id));}
const identity=id=>UUID.test(id)?id.toLowerCase():id;
function localId(id){if(!validId(id))fail();return UUID.test(id)?'cargo_web_'+id.toLowerCase().replace(/-/g,''):id;}
function stamp(value){
 if(typeof value!=='string'||value.length>35)return false;
 const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/.exec(value);
 if(!m)return false;
 const year=+m[1],month=+m[2],day=+m[3],hour=+m[4],minute=+m[5],second=+m[6];
 if(year<1970||month<1||month>12||day<1||hour>23||minute>59||second>59||+(m[8]||0)>23||+(m[9]||0)>59)return false;
 return day<=new Date(Date.UTC(year,month,0)).getUTCDate()&&Number.isFinite(Date.parse(value));
}
function text(value,max,required=false){
 if(value===null||value===undefined)value='';
 if(typeof value!=='string'||value.length>max||(required&&!value.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))fail();
 return value;
}
function local(log){
 const value=log??fresh();
 if(!value||value.version!==1||!Array.isArray(value.shipments)||value.shipments.length>MAX_RECORDS)fail();
 const ids=new Set(),shared=new Set();
 for(const s of value.shipments){
  if(!s||!NATIVE.test(s.id)||ids.has(s.id)||!LOCAL.includes(s.status))fail();
  ids.add(s.id);
  if(s.sharedId!==undefined&&s.sharedId!==null&&s.sharedId!==''){
   if(!validId(s.sharedId)||shared.has(identity(s.sharedId)))fail();
   shared.add(identity(s.sharedId));
  }
 }
 return value;
}
function remote(items){
 if(!Array.isArray(items)||items.length>MAX_RECORDS)fail();
 const ids=new Set();let size=0;
 return items.map(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||!validId(raw.id)||ids.has(identity(raw.id))||!SHARED.includes(raw.status))fail();
  ids.add(identity(raw.id));
  if(!stamp(raw.created_at)||!stamp(raw.updated_at)||Date.parse(raw.updated_at)<Date.parse(raw.created_at))fail();
  const deleted=raw.deleted_at==null||raw.deleted_at===''?null:raw.deleted_at;
  if(deleted!==null&&(!stamp(deleted)||Date.parse(deleted)<Date.parse(raw.created_at)))fail();
  const result={id:raw.id,status:raw.status,created_at:raw.created_at,updated_at:raw.updated_at,deleted_at:deleted,picked_at:stamp(raw.picked_at)?raw.picked_at:null,
   location:text(raw.location,500,true),description:text(raw.description,2000,true),contact:text(raw.contact,200),
   notes:text(raw.notes,4000),created_by:text(raw.created_by,320)};
  size+=result.location.length+result.description.length+result.contact.length+result.notes.length+result.created_by.length;
  if(size>MAX_REMOTE_TEXT)fail();
  return result;
 });
}
function index(log){
 return {ids:new Map(log.shipments.map(s=>[s.id,s])),shared:new Map(log.shipments.filter(s=>s.sharedId).map(s=>[identity(s.sharedId),s]))};
}
function find(indexed,item){
 const found=indexed.shared.get(identity(item.id))||indexed.ids.get(localId(item.id));
 if(found?.sharedId&&identity(found.sharedId)!==identity(item.id))fail();
 return found;
}
const baseline=s=>stamp(s.sharedUpdatedAt)&&SHARED.includes(s.sharedStatus);
const dirty=s=>baseline(s)&&sharedStatus(s.status)!==s.sharedStatus;
const removed=s=>!!(s.sharedDeletedAt||s.deletedAt||s.deleted_at||s.deleted);
const revision=r=>Math.max(Date.parse(r.updated_at),r.deleted_at?Date.parse(r.deleted_at):0);
const stale=(s,r)=>baseline(s)&&revision(r)<Date.parse(s.sharedUpdatedAt);
// Only the fields already exposed by import may travel from Android.
function editFields(s){const company=text(s.company,200,true);return {location:text(s.location,500).trim()||company,description:text(s.goods,2000).trim()||company};}
const sameFields=(a,b)=>a.location===b.location&&a.description===b.description;
function patches(log,items,writes=1){
 const indexed=index(log),out=[];
 for(const r of items){
  const s=find(indexed,r);
  if(!s||removed(s)||r.deleted_at||stale(s,r))continue;
  if(r.updated_at===s.sharedUpdatedAt&&r.status===s.sharedStatus){
   const expectedUpdatedAt=s.sharedUpdatedAt;
   if(s.localDeletedAt){if(writes===2)out.push({id:r.id,operation:'delete',expectedUpdatedAt});continue;}
   if(writes===2&&s.sharedDraft&&!sameFields(editFields(s),r)){out.push({id:r.id,operation:'edit',...editFields(s),expectedUpdatedAt});continue;}
   if(dirty(s)){
    const status=sharedStatus(s.status), pickedAt=stamp(s.pickedAt)?new Date(s.pickedAt).toISOString():null;
    out.push({id:r.id,status,expectedUpdatedAt,...(writes===2&&status===SHARED[1]&&pickedAt?{pickedAt}:{})});
   }
  }
 }
 return out;
}
function plan(log,items,writes=1){return patches(local(log),remote(items),writes);}
function provenance(s,r,reason){
 return {id:s.id,sharedId:r.id,reason,localStatus:s.status,localSharedStatus:sharedStatus(s.status),
  localUpdatedAt:typeof s.updatedAt==='string'?s.updatedAt:null,
  baselineStatus:s.sharedStatus??null,baselineUpdatedAt:s.sharedUpdatedAt??null,
  remoteStatus:r.status,remoteUpdatedAt:r.updated_at,remoteDeletedAt:r.deleted_at,
  ...(s.sharedDraft?{localFields:{company:s.company,goods:s.goods,location:s.location}}:{}),
  ...(s.localDeletedAt?{localDeletedAt:s.localDeletedAt}:{})};
}
function remember(s,conflict,conflicts){
 // Never replace the local audit/history fields or silently discard an older conflict.
 if(s.sharedConflicts!==undefined&&!Array.isArray(s.sharedConflicts))fail();
 s.sharedConflicts=[...(s.sharedConflicts||[]),clone(conflict)];
 s.sharedConflict=clone(conflict);conflicts.push(clone(conflict));
}
function metadata(s,r){
 s.sharedId=r.id;s.sharedUpdatedAt=r.updated_at;s.sharedStatus=r.status;
 s.sharedOrigin=UUID.test(r.id)?'web':'native';s.sharedContact=r.contact;
 if(r.picked_at)s.sharedPickedAt=r.picked_at;
 if(r.status!==SHARED[1])delete s.sharedPickedAt;
 s.sharedDetails={location:r.location,description:r.description,contact:r.contact,notes:r.notes,createdBy:r.created_by,createdAt:r.created_at};
}
function merge(log,items,writes=1){
 const original=local(log),all=remote(items),pending=patches(original,all,writes),next=clone(original),indexed=index(next),conflicts=[];
 let imported=0,updated=0,deleted=0,ignoredStale=0;
 for(const r of all){
  let s=find(indexed,r);
  if(!s){
   if(next.shipments.length>=MAX_RECORDS)fail();
   s={id:localId(r.id),company:r.location.trim().slice(0,200),goods:r.description,location:r.location,notes:r.notes,
    status:localStatus(r.status),createdAt:r.created_at,updatedAt:r.updated_at,dueDate:'',packages:0,pickedPackages:0,
    weightKg:null,documents:[],warehouseId:'',visitIds:[]};
   if(r.status===SHARED[1]&&r.picked_at)s.pickedAt=r.picked_at;
   metadata(s,r);if(r.deleted_at){s.sharedDeletedAt=r.deleted_at;deleted++;}
   next.shipments.push(s);indexed.ids.set(s.id,s);indexed.shared.set(identity(r.id),s);imported++;continue;
  }
  // A server deletion is durable. Even an accidentally restored or stale remote
  // row cannot make this historical local record active or upload it again.
  if(removed(s)){ignoredStale++;continue;}
  if(stale(s,r)){ignoredStale++;continue;}
  const before=JSON.stringify(s),isDirty=dirty(s),sameRevision=r.updated_at===s.sharedUpdatedAt&&r.status===s.sharedStatus;
  const draftChanged=s.sharedDraft&&!sameFields(editFields(s),r);
  if(r.deleted_at){
   if(isDirty||draftChanged)remember(s,provenance(s,r,'server_deleted'),conflicts);
   s.sharedDeletedAt=r.deleted_at;delete s.localDeletedAt;delete s.sharedDraft;deleted++;
   // Keep its last local status, package counts and document/visit history.
   metadata(s,r);
  }else{
   if(s.localDeletedAt&&!sameRevision&&baseline(s)&&writes===2){
    remember(s,provenance(s,r,'server_changed_before_delete'),conflicts);delete s.localDeletedAt;
   }
   if(!sameRevision){
    if((isDirty&&sharedStatus(s.status)!==r.status)||(draftChanged&&writes===2&&baseline(s)&&s.sharedDetails&&!sameFields(s.sharedDetails,r)))
     remember(s,provenance(s,r,'server_changed'),conflicts);
    if(!(draftChanged&&writes!==2)){
     const prev=s.sharedDetails;
     if(prev&&r.location!==prev.location){s.location=r.location;if(UUID.test(r.id))s.company=r.location.trim().slice(0,200);}
     if(prev&&r.description!==prev.description)s.goods=r.description;
     if(draftChanged&&prev&&writes===2){
      // Leave an offline local edit intact unless we have a genuine remote
      // content conflict; a server status-only change must not discard it.
      if(!sameFields(prev,r))delete s.sharedDraft;
     }
    }
    const previousStatus=sharedStatus(s.status);
    s.status=localStatus(r.status,s.status);
    if(r.status===SHARED[1]&&r.picked_at&&(previousStatus!==r.status||!s.pickedAt||s.sharedOrigin==='web'))s.pickedAt=r.picked_at;
    if(previousStatus===SHARED[1]&&r.status!==SHARED[1]&&s.pickedAt){
     s.previousPickedAt=s.pickedAt;delete s.pickedAt;
    }
   }
   if(r.status===SHARED[1]&&sharedStatus(s.status)===SHARED[1]&&r.picked_at&&!s.pickedAt)s.pickedAt=r.picked_at;
   if(s.sharedDraft&&sameFields(editFields(s),r))delete s.sharedDraft;
   metadata(s,r);
  }
  indexed.shared.set(identity(r.id),s);
  if(JSON.stringify(s)!==before)updated++;
 }
 return {log:next,changed:JSON.stringify(next)!==JSON.stringify(original),conflicts,patches:pending,imported,updated,deleted,ignoredStale};
}
function imports(log){
 return local(log).shipments.filter(s=>!removed(s)&&!s.localDeletedAt&&!s.id.startsWith('cargo_web_')&&s.sharedOrigin!=='web'&&!UUID.test(s.sharedId||'')).map(s=>({
  id:s.id,company:text(s.company,200,true),goods:text(s.goods,2000),location:text(s.location,500),status:s.status,
  ...(stamp(s.createdAt)?{createdAt:new Date(s.createdAt).toISOString()}:{}),
  ...(sharedStatus(s.status)===SHARED[1]&&stamp(s.pickedAt)?{pickedAt:new Date(s.pickedAt).toISOString()}:{}),
 }));
}
return {plan,merge,imports,editFields,localId,sharedStatus,localStatus};
});
