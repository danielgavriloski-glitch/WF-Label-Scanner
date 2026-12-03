'use strict';
(function(){
 const siteKey='wfag-shared-site';
 const validSite=raw=>{
  const u=new URL(raw),gas=u.hostname==='script.google.com'&&/^\/macros\/s\/[A-Za-z0-9_-]{20,200}\/exec$/.test(u.pathname);
  if(u.protocol!=='https:'||u.username||u.password||(!gas&&u.pathname!=='/')||u.search||u.hash||u.port)throw Error('Внеси ја точната HTTPS адреса на WFAG.');
  return gas?u.origin+u.pathname:u.origin;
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
   if(localStorage.getItem('wfag.share.hours')==='yes')for(let i=0;i<rows.length;i+=60)await request('/api/hours/sync',{revision,rows:rows.slice(i,i+60)});
   localStorage.setItem('wfag-shared-last-sync',new Date().toISOString());
   if(report)toast(localStorage.getItem('wfag.share.hours')==='yes'?'Робата и часовите се синхронизирани.':'Робата е синхронизирана. Часовите останаа на телефонот.');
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
  <section id="wfPhoneSettings" hidden><hr><h3>Поврзи го телефонот</h3><p class="hint">Кодот се прави во споделениот WFAG. По поврзување се префрла робата, без GPS или документи. Часовите се префрлаат само ако го вклучиш тоа.</p>
  <form id="wfDeviceForm"><label class="field"><span>Код за поврзување</span><input id="wfDeviceToken" autocomplete="off" type="password" minlength="64" maxlength="64" required></label><button class="btn secondary">Поврзи и синхронизирај</button></form><label class="field"><span>Сподели историја на часови со сметководство</span><input id="wfShareHours" type="checkbox"></label>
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
   const shareHours=get('wfShareHours');shareHours.checked=localStorage.getItem('wfag.share.hours')==='yes';
   shareHours.onchange=()=>{if(shareHours.checked&&!confirm('Да се префрли целата историја на работни часови во приватниот WFAG Drive за сметководство?')){shareHours.checked=false;return;}
    localStorage.setItem('wfag.share.hours',shareHours.checked?'yes':'no');
    if(!shareHours.checked)toast('Запрено е понатамошното префрлање. Претходно споделените записи не се избришани.');
    else queue();};
   const update=()=>{get('wfSyncNow').disabled=!linked();get('wfDisconnect').disabled=!linked();};update();
   get('wfDeviceForm').onsubmit=async event=>{event.preventDefault();try{const site=validSite(input.value.trim()),token=get('wfDeviceToken').value.trim();
    if(!/^[a-f0-9]{64}$/.test(token))throw Error('Провери го кодот за поврзување.');
    if(!confirm('Да ја поврзам робата со '+site+(shareHours.checked?' и да ја префрлам историјата за сметководство':'? Часовите нема да се префрлаат.')))return;
    await request('/api/device/status',{},site,token);localStorage.setItem(siteKey,site);get('wfDeviceToken').value='';update();await sync(true);
   }catch(err){get('wfShareError').textContent=err.message;}};
   get('wfSyncNow').onclick=()=>void sync(true);
   get('wfDisconnect').onclick=()=>{Android.disconnectSharedDevice();update();toast('Автоматското споделување од телефонот е исклучено. За да го повлечеш кодот, исклучи го и во веб-прикажувањето.');};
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
 window.WFShared={show,packet,validSite,reply,queue,monthlyPrompt};
})();
