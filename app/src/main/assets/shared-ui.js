'use strict';
(function(){
 const siteKey='wfag-shared-site', defaultSite='https://wfag-access-pilot.daniel-gavriloski.workers.dev';
 const validSite=raw=>{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.port||u.hostname==='script.google.com')throw Error('Внеси ја точната HTTPS адреса на WFAG.');
  return u.origin;
 };
 function packet(s,now=new Date(),includePickups=true){
  const today=Core.today(now),first=s.settings.trackStart,rows=[],weeks=new Map();
  // The phone's loaded Core includes the manual-start and signed-overtime rules.
  // Export its results, including planned days, rather than recalculating online.
  const savedDates=Object.keys(s.records||{}).concat((s.trips||[]).flatMap(t=>[t.date,t.arrivalDate]));
  const last=[today.slice(0,4)+'-12-31',first,...savedDates.filter(Core.dateValid)].sort().at(-1);
  for(let day=first;day<=last;day=Core.plus(day,1)){
   if(rows.length>=37000)throw Error('Периодот е преголем.');
   const monday=Core.weekStart(day);if(!weeks.has(monday))weeks.set(monday,Core.week(s,monday,now).rows);
   const r=weeks.get(monday).find(r=>r.date===day);
   if(!r.covered)continue;
   const rec=s.records?.[day];
   rows.push({day,type:Core.TYPES[r.type]||r.type,typeCode:r.type,start:r.start||'',end:r.end||'',overnight:!!r.overnight,
    worked:r.worked||0,regular:r.regular||0,overtime:r.overtime||0,travel:r.travel||0,pause:r.pause||0,credit:r.credit||0,
    shortfall:r.shortfall||0,compDebit:r.compDebit||0,auto:!!r.auto,note:String(r.note||''),
    covered:!!r.covered,scheduled:!!r.scheduled,future:!!r.future,expected:r.expected||0,expectedElapsed:r.expectedElapsed||0,
    planWork:r.planWork||0,planCredit:r.planCredit||0,pausePaid:rec&&typeof rec.pausePaid==='boolean'?rec.pausePaid:s.settings.breaksIncluded,
    pendingTripReview:!!r.pendingTripReview,trips:(r.trips||[]).map(t=>({id:t.id,date:t.date,departure:t.departure,arrivalDate:t.arrivalDate,
     arrival:t.arrival||'',workStart:t.workStart||'',travel:t.travel||0,plannedMinutes:t.plannedMinutes||0,
     pending:!!t.pending,planned:!!t.planned,future:!!t.future,note:t.note||''}))});
  }
  const pickups=includePickups?pickupRows(s):[];
  const settings={};for(const k of ['dayMinutes','weekMinutes','workdays','start','end','breaksIncluded'])settings[k]=s.settings[k];
  const leaveByYear={};
  for(let year=Number(first.slice(0,4));year<=Number(last.slice(0,4));year++)leaveByYear[year]=Core.leave(s,year,now);
  const metadata={schemaVersion:2,asOf:now.toISOString(),trackStart:first,name:s.settings.name,company:s.settings.company,
   coverage:{from:first,to:last},settings,leaveByYear};
  return {format:'wfag-shared-v2',revision:now.getTime(),rows,pickups,metadata};
 }
 function pickupRows(s){
  if(typeof WFCargoShared!=='undefined')return WFCargoShared.imports(s.cargoLog||{version:1,shipments:[]});
  return (s.cargoLog?.shipments||[]).filter(x=>!x.sharedDeletedAt).map(({id,company,goods,location,status})=>({id,company,goods,location,status}));
 }
 function pickupChunks(items){
  const chunks=[];let chunk=[],bytes=0;
  for(const item of items){const n=new TextEncoder().encode(JSON.stringify(item)).length+1;
   if(n>128000)throw Error('Товарот е преголем за споделување.');
   if(chunk.length&&(chunk.length>=20||bytes+n>128000)){chunks.push(chunk);chunk=[];bytes=0;}
   chunk.push(item);bytes+=n;
  }
  if(chunk.length)chunks.push(chunk);return chunks;
 }
 async function remotePickups(){
  const items=[],seen=new Set();let cursor='';
  do{
   const result=await request('/api/device/pickups'+(cursor?'?after='+encodeURIComponent(cursor):''));
   if(!Array.isArray(result.items))throw Error('Нецелосен одговор за робата.');
   items.push(...result.items);if(items.length>40000)throw Error('Премногу записи за роба. Оригиналната листа не е променета.');
   cursor=result.nextCursor||'';
   if(cursor&&(seen.has(cursor)||!/^[a-z0-9_-]{1,100}$/.test(cursor)))throw Error('Неуспешно вчитување на целата роба.');
   seen.add(cursor);
  }while(cursor);
  return items;
 }
 function checkpointCargoBaselines(updates){
  if(!updates.length)return;
  const next=JSON.parse(JSON.stringify(state));let changed=false;
  for(const update of updates){
   const item=next.cargoLog?.shipments.find(x=>(x.sharedId||x.id)===update.id||x.id===WFCargoShared.localId(update.id));
   if(!item||item.sharedDeletedAt)continue;
   item.sharedId=update.id;
   if(update.status)item.sharedStatus=update.status;
   item.sharedUpdatedAt=update.updatedAt;
   if(update.operation==='edit'&&WFCargoShared.editFields(item).location===update.location&&WFCargoShared.editFields(item).description===update.description)delete item.sharedDraft;
   if(update.operation==='delete'){item.sharedDeletedAt=update.deletedAt;delete item.localDeletedAt;delete item.sharedDraft;}
   changed=true;
  }
  if(changed){Core.validate(next);persist(next);state=next;}
 }
 async function syncCargo(writes=1){
  if(typeof WFCargoShared==='undefined')throw Error('Модулот за споделена роба не е вчитан.');
  const starting=new Map((state.cargoLog?.shipments||[]).map(x=>[x.id,{status:x.status,fields:WFCargoShared.editFields(x),hasBaseline:!!x.sharedUpdatedAt&&!!x.sharedStatus}]));
  const datedImportKey='wfag-shared-pickup-dates-v2',repairDates=writes===2&&localStorage.getItem(datedImportKey)!=='yes';
  const outgoing=pickupRows(state).filter(x=>writes!==2||repairDates||!starting.get(x.id)?.hasBaseline);
  for(const items of pickupChunks(outgoing))await request('/api/pickups/import',{items});
  if(repairDates)localStorage.setItem(datedImportKey,'yes');
  let remote=await remotePickups(),refresh=false;
  const firstEdits=[];
  for(const item of remote){const current=state.cargoLog?.shipments.find(x=>(x.sharedId||x.id)===item.id||x.id===WFCargoShared.localId(item.id)),before=current&&starting.get(current.id);
   if(before&&!before.hasBaseline&&!current.sharedUpdatedAt&&(current.status!==before.status||
     (writes===2&&(current.sharedDraft||current.localDeletedAt)&&WFCargoShared.sharedStatus(before.status)===item.status&&before.fields.location===item.location&&before.fields.description===item.description)))
    firstEdits.push({id:item.id,status:WFCargoShared.sharedStatus(before.status),updatedAt:item.updated_at});
  }
  // An edit while the first import is in flight must not be undone by the
  // unchanged import response. A conflicting remote value is retained as a
  // conflict by the normal reconciliation helper.
  checkpointCargoBaselines(firstEdits);
  for(const patch of WFCargoShared.plan(state.cargoLog||{version:1,shipments:[]},remote,writes)){
   try{
    const {expectedUpdatedAt,...change}=patch;
    const response=await request('/api/device/pickups',{...change,updatedAt:expectedUpdatedAt});
    const item=remote.find(x=>x.id===patch.id),status=response.pickupStatus||response.status;
    if(!item||!response.updated_at||(patch.status&&status!==patch.status))throw Error('Промената на робата не е потврдена.');
    const acknowledgement={...patch,updatedAt:response.updated_at,deletedAt:response.deleted_at||response.updated_at};
    checkpointCargoBaselines([acknowledgement]);
    item.updated_at=response.updated_at;
    if(patch.status){item.status=patch.status;if(response.picked_at)item.picked_at=response.picked_at;}
    if(patch.operation==='edit'){item.location=patch.location;item.description=patch.description;}
    if(patch.operation==='delete')item.deleted_at=acknowledgement.deletedAt;
   }catch(err){if(err.status===409||err.status===404)refresh=true;else throw err;}
  }
  if(refresh)remote=await remotePickups();
  // Reconcile into the latest state, not the pre-request snapshot.
  const next=JSON.parse(JSON.stringify(state)),local=next.cargoLog||{version:1,shipments:[]};
  const result=WFCargoShared.merge(local,remote,writes);
  if(JSON.stringify(state.cargoLog||{version:1,shipments:[]})!==JSON.stringify(result.log)){
   next.cargoLog=result.log;next.audit=next.audit||[];
   next.audit.push({at:new Date().toISOString(),text:'Синхронизирана роба'+(result.conflicts.length?' · '+result.conflicts.length+' изменети статуси за проверка':'')});
   if(next.audit.length>10000)next.audit=next.audit.slice(-10000);
   Core.validate(next);persist(next);state=next;render();
  }
  if(result.conflicts.length)toast('Статусот на '+result.conflicts.length+' товари е сменет преку веб. Провери ја робата.');
  if(WFCargoShared.plan(state.cargoLog||{version:1,shipments:[]},remote,writes).length)scheduled=true;
 }
 function hourChunks(transfer){
  const chunks=[];let rows=[],bytes=0;
  // Count UTF-8 bytes: Macedonian notes take more bytes than characters.
  // Keep room for metadata and the snapshot envelope under the API's 140 kB cap.
  const size=x=>new TextEncoder().encode(JSON.stringify(x)).length;
  const reserve=size(transfer.metadata)+2048;
  for(const row of transfer.rows){
   const n=size(row)+1;
   if(n+reserve>130000)throw Error('Еден дневен запис е преголем за споделување.');
   if(rows.length&&(rows.length>=60||bytes+n+reserve>130000)){chunks.push(rows);rows=[];bytes=0;}
   rows.push(row);bytes+=n;
  }
  if(rows.length||!chunks.length)chunks.push(rows);
  return chunks.map((rows,part)=>({revision:transfer.revision,rows,...(part===0?{metadata:transfer.metadata}:{}),
   snapshot:{part,parts:chunks.length,totalRows:transfer.rows.length}}));
 }
 const requests=new Map();
 let sequence=0,timer=0,working=false,scheduled=false,checking=false;
 function reply(id,raw){const pending=requests.get(id);if(!pending)return;requests.delete(id);clearTimeout(pending.timer);try{const r=JSON.parse(raw);if(r.ok)pending.resolve(r);else{const error=Error(r.error||'Синхронизацијата не успеа.');error.status=r.status;pending.reject(error);}}catch(err){pending.reject(err);}}
 function request(path,body={},origin='',token=''){
  return new Promise((resolve,reject)=>{const id=(++sequence).toString(36);
   const timer=setTimeout(()=>{requests.delete(id);reject(Error('Нема одговор од споделениот WFAG.'));},22000);
   requests.set(id,{resolve,reject,timer});try{Android.sharedDeviceRequest(id,path,JSON.stringify(body),origin,token);}catch(err){clearTimeout(timer);requests.delete(id);reject(err);}
  });
 }
 const linked=()=>typeof Android!=='undefined'&&typeof Android.hasSharedDevice==='function'&&Android.hasSharedDevice();
 async function checkActivation(){
  if(checking||linked()||typeof Android==='undefined'||!Android.hasPendingWfagActivation?.())return;
  checking=true;
  const feedback=message=>{const box=document.getElementById('wfActivationMessage');if(box)box.textContent=message;};
  feedback('Се проверува поврзувањето…');
  try{await request('/api/device/status',{},defaultSite,'@pending');localStorage.setItem(siteKey,defaultSite);localStorage.removeItem('wfag.share.cargo');
   if(document.getElementById('wfActivationMessage')&&!document.getElementById('modal')?.hidden){show();toast('Телефонот е поврзан. Ништо не е префрлено.');}
  }catch{feedback('Ако не си потврдил, отвори „Поврзи го телефонот“ и стисни „Потврди поврзување“.');}
  finally{checking=false;}
 }
 async function sync(report=false,cargoOnly=false){
  const shareCargo=localStorage.getItem('wfag.share.cargo')==='yes',shareHours=localStorage.getItem('wfag.share.hours')==='yes';
  const runHours=!cargoOnly&&shareHours&&(report||localStorage.getItem('wfag-shared-stale-block')!=='yes');
  if(!linked()||(!runHours&&!shareCargo)){if(report)toast('Вклучи споделување за сметководство или роба.');return;}
  if(working){scheduled=true;return;}
  working=true;
  try{
   const capabilities=await request('/api/device/status');
   if(runHours){
    try{
     if(capabilities.hoursSnapshotVersion!==2)throw Error('Веб-пристапот треба да ја добие новата верзија пред префрлање на часовите.');
     const transfer=packet(state,new Date(),false);
     transfer.revision=Math.max(transfer.revision,Number(localStorage.getItem('wfag-shared-revision')||0)+1);
     localStorage.setItem('wfag-shared-revision',String(transfer.revision));
     let result;
     for(const chunk of hourChunks(transfer)){
      result=await request('/api/hours/sync',chunk);
      if(result.stale){
       if(Number.isSafeInteger(result.revision))localStorage.setItem('wfag-shared-revision',String(Math.max(transfer.revision,result.revision)));
       localStorage.setItem('wfag-shared-stale-block','yes');
       throw Error('Постои понова синхронизација на часовите. Провери ги записите, па избери „Синхронизирај сега“ за да се префрлат овие од телефонот.');
      }
     }
     if(result?.committed!==true||result.revision!==transfer.revision)throw Error('Преносот не е завршен. Претходниот извештај остана зачуван.');
     localStorage.setItem('wfag-shared-hours-sync',new Date().toISOString());
     localStorage.removeItem('wfag-shared-stale-block');localStorage.removeItem('wfag-shared-hours-error');
    }catch(err){localStorage.setItem('wfag-shared-hours-error',err.message);}
   }
   if(shareCargo){
    try{
     if(capabilities.sharedPickupsVersion!==1)throw Error('Веб-пристапот треба да ја добие новата верзија пред префрлање на робата.');
     await syncCargo(capabilities.sharedPickupWritesVersion===2?2:1);localStorage.setItem('wfag-shared-cargo-sync',new Date().toISOString());localStorage.removeItem('wfag-shared-cargo-error');
    }catch(err){localStorage.setItem('wfag-shared-cargo-error',err.message);}
   }
   const errors=[];
   if(shareHours&&localStorage.getItem('wfag-shared-hours-error'))errors.push('Часови: '+localStorage.getItem('wfag-shared-hours-error'));
   if(shareCargo&&localStorage.getItem('wfag-shared-cargo-error'))errors.push('Роба: '+localStorage.getItem('wfag-shared-cargo-error'));
   if(errors.length){localStorage.setItem('wfag-shared-last-error',errors.join(' · '));if(report)toast(errors.join(' · '));}
   else{
    localStorage.setItem('wfag-shared-last-sync',new Date().toISOString());localStorage.removeItem('wfag-shared-last-error');
    if(report)toast(shareHours&&shareCargo?'Часовите и робата се синхронизирани.':shareHours?'Часовите и извештаите се синхронизирани.':'Робата е синхронизирана.');
   }
  }catch(err){localStorage.setItem('wfag-shared-last-error',err.message);if(report)toast(err.message);}
  finally{working=false;if(scheduled){scheduled=false;queue();}}
 }
 function queue(){clearTimeout(timer);if(linked())timer=setTimeout(()=>void sync(),3500);}
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)queue();});
 window.addEventListener('online',queue);
 if(typeof setInterval==='function')setInterval(()=>{if(!document.hidden&&!working&&localStorage.getItem('wfag.share.cargo')==='yes')void sync(false,true);},30000);
 setTimeout(queue,1000);
 function show(){
  showModal('Сметководство и роба',`<p>Две одделни веб-апликации. Сметководството ги гледа часовите и извештаите само за читање. Робата има свој пристап и свој код.</p><div id="wfActivation"><button class="btn full" id="wfActivate">Поврзи го телефонот</button><p id="wfActivationMessage" role="status"></p></div><section id="wfRoleAccess"></section>
  <details id="wfPhoneSettings" hidden><summary>Синхронизација</summary>
  <label class="field"><span>Сподели историја на часови со сметководство</span><input id="wfShareHours" type="checkbox"></label>
  <label class="field"><span>Сподели роба</span><input id="wfShareCargo" type="checkbox"></label>
  <p id="wfSyncStatus" role="status"></p>
  <div class="actions"><button class="btn secondary" id="wfSyncNow">Синхронизирај сега</button><button class="btn light" id="wfDisconnect">Исклучи го телефонот</button></div>
  <button class="btn secondary full" id="wfShareExport">Зачувај копија за префрлање</button><p id="wfShareError" role="status"></p></details>`);
  const get=id=>document.getElementById(id);
  const native=typeof Android!=='undefined'&&typeof Android.hasSharedDevice==='function';
  const renderRoles=()=>{
   const box=get('wfRoleAccess');if(!box)return;
   box.replaceChildren();
   for(const [role,label,slug] of [['accountant','Сметководство','smetkovodstvo'],['colleague','Роба','roba']]){
    const section=document.createElement('section');section.className='card';
    section.innerHTML='<h3>'+label+'</h3><div class="hint">'+(role==='accountant'?'Сите часови и извештаи, без менување или бришење.':'Додавање, бришење и статус на робата. Без часови и извештаи.')+' Со копирањето код се вклучува синхронизацијата за овој пристап.</div><label class="field"><span>Веб-линк</span><input readonly data-login></label><label class="field"><span>Код за пристап</span><input readonly autocomplete="off" spellcheck="false" data-key></label><div class="actions"><button class="btn secondary" data-copy-login>Копирај линк</button><button class="btn secondary" data-copy-key>Копирај код</button></div><p role="status"></p>';
    const find=s=>section.querySelector(s),login=find('[data-login]'),key=find('[data-key]'),out=find('p'),copyKey=find('[data-copy-key]');
    login.value=defaultSite+'/?pristap='+slug;
    const refresh=()=>{key.value=native?Android.savedWfagPassword(role):'';key.placeholder=linked()?'Се создава со „Копирај код“':'Потребно е еднократно поврзување';};
    refresh();
    const select=field=>{field.focus();field.select();};
    find('[data-copy-login]').onclick=()=>{if(native&&Android.copyWfagRoleLink(role))out.textContent='Линкот е копиран.';else select(login);};
    copyKey.onclick=async()=>{
     if(!linked()){out.textContent='Прво стисни „Поврзи го телефонот“ горе.';if(native)get('wfActivate').focus();return;}
     if(!key.value){
      copyKey.disabled=true;out.textContent='Се подготвува код…';
      try{await request('/api/device/password',{role});refresh();}catch(err){out.textContent=err.message;return;}finally{copyKey.disabled=false;}
     }
     const kind=role==='accountant'?'hours':'cargo';localStorage.setItem('wfag.share.'+kind,'yes');
     const checkbox=get(role==='accountant'?'wfShareHours':'wfShareCargo');if(checkbox)checkbox.checked=true;
     queue();
     if(Android.copyWfagPassword(role))out.textContent='Кодот е копиран. Синхронизацијата е вклучена.';else{select(key);out.textContent='Копирај го кодот од полето. Синхронизацијата е вклучена.';}
    };
    box.append(section);
   }
  };
  renderRoles();
  get('wfActivation').hidden=!native||linked();
  if(native){
   get('wfPhoneSettings').hidden=!linked();
   get('wfActivate').onclick=()=>{get('wfActivationMessage').textContent=Android.startWfagActivation()?'Потврди во прелистувачот, па врати се во WFAG.':'Не можам да го отворам поврзувањето.';};
   void checkActivation();
   const shareHours=get('wfShareHours');shareHours.checked=localStorage.getItem('wfag.share.hours')==='yes';
   shareHours.onchange=()=>{
    localStorage.setItem('wfag.share.hours',shareHours.checked?'yes':'no');
    if(!shareHours.checked)toast('Запрено е понатамошното префрлање. Претходно споделените записи не се избришани.');
    else queue();};
   const shareCargo=get('wfShareCargo');shareCargo.checked=localStorage.getItem('wfag.share.cargo')==='yes';
   shareCargo.onchange=()=>{localStorage.setItem('wfag.share.cargo',shareCargo.checked?'yes':'no');if(shareCargo.checked)queue();};
   const error=localStorage.getItem('wfag-shared-last-error'),lastHours=localStorage.getItem('wfag-shared-hours-sync'),lastCargo=localStorage.getItem('wfag-shared-cargo-sync');
   get('wfSyncStatus').textContent=(error?'Потребна е синхронизација: '+error+' · ':'')+'Часови: '+(lastHours?new Date(lastHours).toLocaleString('mk-MK'):'сè уште не се префрлени')+' · Роба: '+(lastCargo?new Date(lastCargo).toLocaleString('mk-MK'):'сè уште не е префрлена');
   const update=()=>{get('wfSyncNow').disabled=!linked();get('wfDisconnect').disabled=!linked();};update();
   get('wfSyncNow').onclick=()=>void sync(true);
   get('wfDisconnect').onclick=()=>{Android.disconnectSharedDevice();localStorage.removeItem('wfag.share.cargo');show();toast('Автоматското споделување од телефонот е исклучено. За да го повлечеш кодот, исклучи го и во веб-прикажувањето.');};
  }
  get('wfShareExport').onclick=()=>{try{
   if(!confirm('Оваа копија содржи роба и историја на часови. Да ја зачувам само како фајл, без испраќање?'))return;
   exportText('WFAG-споделен-пристап-'+Core.today()+'.json',JSON.stringify(packet(state)),'application/json');
  }catch(err){get('wfShareError').textContent=err.message;}};
 }
 function monthlyPrompt(key){
  if(!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(key)||!state)return;
  const [from,end]=Core.monthBounds(key),today=Core.today(),to=today<end?today:end,p=Core.period(state,from,to);
  showModal('Месечен извештај',`<p><strong>${Core.displayDate(from)} – ${Core.displayDate(to)}</strong></p>
   <p>Работени часови: ${Core.hh(p.worked)}. Ништо не е испратено.</p>
   <div class="actions"><button class="btn" id="wfReportExport">Зачувај PDF</button><button class="btn secondary" id="wfReportExcel">Зачувај Excel</button></div>
   <div class="actions"><button class="btn secondary" id="wfReportPortal">Отвори за испраќање</button><button class="btn light" id="wfReportLater">Подоцна</button><button class="btn light" id="wfReportCancel">Откажи</button></div>`);
  const get=id=>document.getElementById(id);
  const current=key===today.slice(0,7);get('wfReportLater').disabled=!current;get('wfReportCancel').disabled=!current;
  get('wfReportExport').onclick=()=>safeExport(()=>exportPdf(p));get('wfReportExcel').onclick=()=>safeExport(()=>exportExcel(p));
  get('wfReportPortal').onclick=()=>{const site=localStorage.getItem(siteKey);if(!site){toast('Прво поврзи го споделениот WFAG во Поставки.');return;}if(!linked())toast('Провери дали часовите се префрлени пред испраќање.');Android.openSharedPortal(site);};
  const decide=(decision,message)=>{if(Android.monthlyReportDecision(key,decision)){closeModal();toast(message);}};
  get('wfReportLater').onclick=()=>decide('later','Ќе те потсетам повторно за два часа.');
  get('wfReportCancel').onclick=()=>decide('cancel','Од овој потсетник ништо не е испратено.');
 }
 window.WFShared={show,packet,hourChunks,pickupChunks,sync,syncCargo,validSite,reply,queue,monthlyPrompt,checkActivation};
})();
