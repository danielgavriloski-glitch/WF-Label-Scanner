'use strict';
(function(){
 const siteKey='wfag-shared-site';
 const validSite=raw=>{
  const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Внеси ја точната HTTPS адреса на WFAG.');
  return u.origin;
 };
 function packet(s,now=new Date()){
  const last=Core.today(now),first=s.settings.trackStart,rows=[],weeks=new Map();
  for(let day=first;day<=last;day=Core.plus(day,1)){
   if(rows.length>=37000)throw Error('Периодот е преголем.');
   const monday=Core.weekStart(day);if(!weeks.has(monday))weeks.set(monday,Core.week(s,monday,now).rows);
   const r=weeks.get(monday).find(r=>r.date===day);
   if(!r.covered)continue;
   rows.push({day,type:Core.TYPES[r.type]||r.type,start:r.start||'',end:r.end||'',overnight:!!r.overnight,worked:r.worked||0,regular:r.regular||0,overtime:r.overtime||0,travel:r.travel||0,pause:r.pause||0,credit:r.credit||0,shortfall:r.shortfall||0,compDebit:r.compDebit||0,auto:!!r.auto,note:String(r.note||'').slice(0,500)});
  }
  const pickups=(s.cargoLog?.shipments||[]).map(({id,company,goods,location,status})=>({id,company,goods,location,status}));
  return {format:'wfag-shared-v1',revision:now.getTime(),rows,pickups};
 }
 const requests=new Map();
 let sequence=0,timer=0,working=false,scheduled=false;
 function reply(id,raw){const pending=requests.get(id);if(!pending)return;requests.delete(id);clearTimeout(pending.timer);try{const r=JSON.parse(raw);r.ok?pending.resolve(r):pending.reject(Error(r.error||'Синхронизацијата не успеа.'));}catch(err){pending.reject(err);}}
 function request(path,body={},origin='',token=''){
  return new Promise((resolve,reject)=>{const id=(++sequence).toString(36);
   const timer=setTimeout(()=>{requests.delete(id);reject(Error('Нема одговор од споделениот WFAG.'));},22000);
   requests.set(id,{resolve,reject,timer});try{Android.sharedDeviceRequest(id,path,JSON.stringify(body),origin,token);}catch(err){clearTimeout(timer);requests.delete(id);reject(err);}
  });
 }
 const linked=()=>typeof Android!=='undefined'&&typeof Android.hasSharedDevice==='function'&&Android.hasSharedDevice();
 async function sync(report=false){
  if(!linked())return;
  if(working){scheduled=true;return;}
  working=true;
  try{
   const {revision,rows,pickups}=packet(state);
   for(let i=0;i<pickups.length;i+=20)await request('/api/pickups/import',{items:pickups.slice(i,i+20)});
   for(let i=0;i<rows.length;i+=60)await request('/api/hours/sync',{revision,rows:rows.slice(i,i+60)});
   localStorage.setItem('wfag-shared-last-sync',new Date().toISOString());
   if(report)toast('Робата и часовите се синхронизирани.');
  }catch(err){if(report)toast(err.message);}
  finally{working=false;if(scheduled){scheduled=false;queue();}}
 }
 function queue(){clearTimeout(timer);if(linked())timer=setTimeout(()=>void sync(),3500);}
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)queue();});
 window.addEventListener('online',queue);
 setTimeout(queue,1000);
 function show(){
  showModal('Споделен пристап',`<p>Колегите гледаат само роба. Сметководството ги гледа часовите и извештаите без право на измена.</p>
  <form id="wfShareForm"><label class="field"><span>Адреса за споделениот WFAG</span><input id="wfShareSite" type="url" required placeholder="https://…"></label><button class="btn full">Отвори пристап и линкови</button></form>
  <section id="wfPhoneSettings" hidden><hr><h3>Поврзи го телефонот</h3><p class="hint">Кодот се прави во споделениот WFAG. По поврзување се префрлаат полињата за роба и работни часови, без GPS или документи.</p>
  <form id="wfDeviceForm"><label class="field"><span>Код за поврзување</span><input id="wfDeviceToken" autocomplete="off" type="password" minlength="64" maxlength="64" required></label><button class="btn secondary">Поврзи и синхронизирај</button></form>
  <div class="actions"><button class="btn secondary" id="wfSyncNow">Синхронизирај сега</button><button class="btn light" id="wfDisconnect">Исклучи го телефонот</button></div></section>
  <hr><p class="hint">Подготви копија за првото префрлање на внесената роба и работните часови. Не содржи GPS податоци и не менува ништо на телефонот.</p>
  <button class="btn secondary full" id="wfShareExport">Подготви копија за префрлање</button><p id="wfShareError" role="status"></p>`);
  const get=id=>document.getElementById(id),input=get('wfShareSite');input.value=localStorage.getItem(siteKey)||'';
  get('wfShareForm').onsubmit=event=>{event.preventDefault();try{
   const site=validSite(input.value.trim());localStorage.setItem(siteKey,site);
   if(typeof Android!=='undefined'){if(!Android.openSharedPortal(site))throw Error('Не можам да го отворам прелистувачот.');}
   else window.open(site,'_blank','noopener,noreferrer');
  }catch(err){get('wfShareError').textContent=err.message;}};
  if(typeof Android!=='undefined'&&typeof Android.hasSharedDevice==='function'){
   get('wfPhoneSettings').hidden=false;
   const update=()=>{get('wfSyncNow').disabled=!linked();get('wfDisconnect').disabled=!linked();};update();
   get('wfDeviceForm').onsubmit=async event=>{event.preventDefault();try{const site=validSite(input.value.trim()),token=get('wfDeviceToken').value.trim();
    if(!/^[a-f0-9]{64}$/.test(token))throw Error('Провери го кодот за поврзување.');
    if(!confirm('Да ги споделам часовите со сметководство и робата со колегите преку '+site+'?'))return;
    await request('/api/device/status',{},site,token);localStorage.setItem(siteKey,site);get('wfDeviceToken').value='';update();await sync(true);
   }catch(err){get('wfShareError').textContent=err.message;}};
   get('wfSyncNow').onclick=()=>void sync(true);
   get('wfDisconnect').onclick=()=>{Android.disconnectSharedDevice();update();toast('Автоматското споделување од телефонот е исклучено. За да го повлечеш кодот, исклучи го и во веб-прикажувањето.');};
  }
  get('wfShareExport').onclick=()=>{try{
   exportText('WFAG-споделен-пристап-'+Core.today()+'.json',JSON.stringify(packet(state)),'application/json');
  }catch(err){get('wfShareError').textContent=err.message;}};
 }
 window.WFShared={show,packet,validSite,reply,queue};
})();
