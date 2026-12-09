import {pickupAgeClass,newestGoods} from './goods-view.js';
import {csv,createReport,totals,reportSheet,renderPdfDocument,dailyHeaders,dailyRow,minutesText,signedMinutes,dayText,monthBounds,validateRange,tripArrival} from './accounting-report.mjs';
import {jsPDF} from 'jspdf';
import '../../app/src/main/assets/xlsx.js';
const $=id=>document.getElementById(id),main=$('content'),note=$('notice'),nav=$('nav');
const appChoice=new URLSearchParams(location.search).get('pristap');
const expectedRole=appChoice==='smetkovodstvo'?'accountant':appChoice==='roba'?'colleague':'';
function appIdentity(role=expectedRole){
 const title=role==='accountant'?'WFAG · Сметководство':role==='colleague'?'WFAG · Роба':'WFAG';
 document.title=title;
 const label=document.querySelector('header span');if(label)label.textContent=role==='accountant'?'Сметководство · само за читање':role==='colleague'?'Роба за подигање':'Споделен пристап';
 const manifest=document.querySelector('link[rel=manifest]');if(manifest&&role!=='owner')manifest.href=role==='accountant'?'/smetkovodstvo.webmanifest':role==='colleague'?'/roba.webmanifest':'/manifest.webmanifest';
 const button=$('installButton');if(button)button.textContent='Додај '+title+' на почетен екран';
 return title;
}
appIdentity();
const statuses=['За подигање','Подигната','Не треба да се подига'];
let user=null,viewNumber=0, pickupView='active',goodsMutations=0;
let pickupRefreshTimer=null, pickupLastSeen=new Map(), pickupSnapshotReady=false;
let installEvent=null,installed=false;
const standalone=()=>installed||window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function refreshInstall(){
 const section=$('installWfag');
 if(section)section.hidden=!!window.WFAG_RPC||!user||user.role==='owner'||standalone();
}
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installEvent=event;refreshInstall();});
window.addEventListener('appinstalled',()=>{installed=true;installEvent=null;refreshInstall();});
function setupInstall(){
 const button=$('installButton'),help=$('installHelp');
 if(!button)return;
 const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 button.onclick=async()=>{
  if(installEvent){
   const event=installEvent;installEvent=null;
   try{await event.prompt();const result=await event.userChoice;if(result.outcome==='accepted'){installed=true;refreshInstall();return;}}catch{}
  }
  help.textContent=ios?'Во Safari: Сподели → Додај на почетен екран → Додај. Ако се нуди „Отвори како веб-апликација“, остави го вклучено.':'Во Chrome: ⋮ → „Инсталирај апликација“ или „Додај на почетен екран“.';
  help.hidden=false;
 };
 refreshInstall();
}
const safe=(x)=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const msg=x=>{note.textContent=x;};
const wrap=(fn)=>async ev=>{ev?.preventDefault();try{await fn(ev);}catch(err){msg(err.message);}};
const timing=new Intl.DateTimeFormat('mk-MK',{dateStyle:'medium',timeStyle:'short',hourCycle:'h23',timeZone:'Europe/Skopje'});
const fmt=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Skopje'});
const dateNow=()=>fmt.format(new Date());
const hh=minutesText;
async function api(path,method='GET',body){
 if(typeof window.WFAG_RPC==='function')return window.WFAG_RPC(path,method,body);
 const headers={...(expectedRole?{'X-WFAG-Role':expectedRole}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})};
 let r;try{r=await fetch('/api'+path,{method,cache:'no-store',credentials:'same-origin',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});}
 catch{throw Error('Нема интернет. Освежи ја страницата кога ќе се поврзеш.');}
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(d.error||'Неуспешно барање.'),{status:r.status});return d;
}
const onclick=(id,fn)=>{$(id).onclick=wrap(fn);};
const onsubmit=(id,fn)=>{$(id).onsubmit=wrap(fn);};
const field=(label,id,attrs='')=>'<label>'+label+'<input id="'+id+'" '+attrs+'></label>';
function panel(title,body){main.innerHTML='<h1>'+title+'</h1>'+body;}
function setupGoodsNotifications(){
 if(window.WFAG_RPC||!['owner','colleague'].includes(user?.role))return;
 const notify=document.createElement('button');
 notify.className='secondary';notify.textContent='Дозволи известувања';notify.disabled=true;
 nav.append(notify);
 if(!('serviceWorker' in navigator)||!('Notification' in window)||!('PushManager' in window)){
  notify.textContent='Известувања: отвори од почетниот екран';
  return;
 }
 void (async()=>{
  const {publicKey}=await api('/goods-push/key');
  if(!publicKey){notify.textContent='Известувањата не се вклучени';return;}
  const worker=await navigator.serviceWorker.register('/sw.js');
  const registration=worker.active?worker:await navigator.serviceWorker.ready;
  const manager=registration.pushManager;
  const key=Uint8Array.from(atob(publicKey.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-publicKey.length%4)%4)),v=>v.charCodeAt(0));
  const existing=await manager.getSubscription();
  let enabled=false;
  const register=async subscription=>{
   await api('/goods-push/subscription','PUT',subscription.toJSON());
   enabled=true;notify.textContent='Исклучи известувања';
  };
  if(existing&&Notification.permission==='granted'){
   try{await register(existing);}catch{/* explicitly retry from the button */}
  }
  notify.disabled=false;
  notify.onclick=wrap(async()=>{
   notify.disabled=true;
   try{
    if(enabled){
     const subscription=await manager.getSubscription();
     if(subscription){
      await api('/goods-push/subscription','DELETE',{endpoint:subscription.endpoint});
      await subscription.unsubscribe();
     }
     enabled=false;notify.textContent='Дозволи известувања';msg('Известувањата се исклучени.');
    }else {
     // subscribe must run directly in the click handler for iOS permission.
     const subscription=await manager.subscribe({userVisibleOnly:true,applicationServerKey:key});
     await register(subscription);msg('Известувањата се вклучени.');
    }
   }finally{notify.disabled=false;}
  });
 })().catch(()=>{notify.textContent='Известувањата не се достапни';});
}
function setupNav(){
 appIdentity(user.role);
 const items=user.role==='owner'?[['Роба',pickups],['Часови и извештаи',hours],['Месечен извештај',monthly],['Известувања',events],['Споделен пристап',settings]]:user.role==='colleague'?[['Роба',pickups]]:[['Часови и извештаи',hours],['Примени извештаи',received]];
 nav.replaceChildren();
 for(const [name,fn] of items){const b=document.createElement('button');b.className='secondary';b.textContent=name;b.onclick=wrap(fn);nav.append(b);}
 {
  const signout=document.createElement('button');signout.textContent='Одјави се';signout.className='secondary';signout.onclick=wrap(async()=>{await api('/logout','POST',{});location.reload();});nav.append(signout);
 }
 setupInstall();
 setupGoodsNotifications();
}
const goodsBusy=()=>goodsMutations>0||!!main.querySelector('details[open],input:focus,textarea:focus,select:focus,button:focus')||['loc','description','contact','notes'].some(id=>$(id)?.value);
const mutateGoods=async (path,method,body)=>{goodsMutations++;try{return await api(path,method,body);}finally{goodsMutations--;}};
async function pickups(background=false){
 background=background===true;
 if(background&&goodsBusy())return;
 const seq=background?viewNumber:++viewNumber,list=await api('/pickups');if(seq!==viewNumber||(background&&(!main.querySelector('#pickupFilter')||goodsBusy())))return;
 // Keep the active goods screen in sync while open; never notify on first load.
 if(pickupSnapshotReady){
  const changed=list.filter(x=>pickupLastSeen.get(x.id)!==x.updated_at);
  const removed=[...pickupLastSeen.keys()].filter(id=>!list.some(x=>x.id===id));
  const count=changed.length+removed.length;
  if(count)msg(count===1?(removed.length?'Роба е отстранета од листата.':changed[0].status===statuses[1]?'Робата е подигната: '+changed[0].location:'Нова или изменета роба: '+changed[0].location):'Има '+count+' промени во робата.');
 }
 pickupLastSeen=new Map(list.map(x=>[x.id,x.updated_at]));
 pickupSnapshotReady=true;
 panel('Роба за подигање',`<section class="card"><form id="newPickup"><h2>Додај роба</h2><div class="row">${field('Од каде','loc','required maxlength=500')}${field('Што треба да се подигне','description','required maxlength=2000')}</div><div class="row">${field('Контакт (по избор)','contact','maxlength=200')}${field('Белешка (по избор)','notes','maxlength=4000')}</div><button>Додај на заедничката листа</button></form></section><div class="row"><h2>Сите внесени товари</h2><button class="secondary" id="refresh">Освежи</button><label><span>Приказ</span><select id="pickupFilter"><option value="active" ${pickupView==='active'?'selected':''}>За подигање</option><option value="picked" ${pickupView==='picked'?'selected':''}>Подигната роба</option><option value="cancelled" ${pickupView==='cancelled'?'selected':''}>Не треба да се подига</option></select></label></div><div id="list"></div>`);
 const draw=()=>{
  const visible=newestGoods(list.filter(x=>x.status===statuses[['active','picked','cancelled'].indexOf(pickupView)]));
  const shownDate=v=>v&&Number.isFinite(Date.parse(v))?safe(timing.format(new Date(v))):'Непознат датум';
  const edit=(label,name,value,max,required=false)=>'<label>'+label+'<input name="'+name+'" maxlength="'+max+'" '+(required?'required ':'')+'value="'+safe(value||'')+'"></label>';
  $('list').innerHTML=visible.map(x=>`<article class="card"><span class="badge ${x.status===statuses[0]?pickupAgeClass(x.created_at||x.updated_at):''}">${safe(x.status)}</span><h2>${safe(x.location)}</h2><p>${safe(x.description)}</p>${x.contact?'<p>Контакт: '+safe(x.contact)+'</p>':''}${x.notes?'<p>'+safe(x.notes)+'</p>':''}<p class="muted">Додадено: ${shownDate(x.created_at||x.updated_at)} · ${x.status===statuses[1]?'Подигнато: '+shownDate(x.picked_at):'Последна промена: '+shownDate(x.updated_at)}</p><label>Смени статус<select data-pickup="${safe(x.id)}">${statuses.map(s=>'<option'+(s===x.status?' selected':'')+'>'+s+'</option>').join('')}</select></label>${window.WFAG_RPC?'':`<details><summary>Измени роба</summary><form data-edit="${safe(x.id)}">${edit('Од каде','location',x.location,500,true)}${edit('Што треба да се подигне','description',x.description,2000,true)}${edit('Контакт','contact',x.contact,200)}${edit('Белешка','notes',x.notes,4000)}<button>Зачувај промени</button></form></details>`}${['owner','colleague'].includes(user.role)?'<button class="secondary" data-delete="'+safe(x.id)+'">Отстрани</button>':''}</article>`).join('')||'<p>Нема роба за овој приказ.</p>';
  $('list').querySelectorAll('[data-edit]').forEach(form=>form.onsubmit=wrap(async()=>{
   const old=list.find(x=>x.id===form.dataset.edit);
   const fields=Object.fromEntries(new FormData(form));
   await mutateGoods('/pickups/'+old.id,'PATCH',{...fields,operation:'edit',updatedAt:old.updated_at});
   msg('Промените се зачувани.');await pickups();
  }));
  $('list').querySelectorAll('[data-pickup]').forEach(el=>el.onchange=wrap(async()=>{const old=list.find(x=>x.id===el.dataset.pickup),next=el.value;el.disabled=true;try{await mutateGoods('/pickups/'+old.id,'PATCH',{status:next,updatedAt:old.updated_at});msg('Статусот е зачуван.');await pickups();}catch(err){el.value=old.status;throw err;}finally{el.disabled=false;}}));
  $('list').querySelectorAll('[data-delete]').forEach(el=>el.onclick=wrap(async()=>{if(!confirm('Да го отстранам товарот од споделената листа?'))return;const old=list.find(x=>x.id===el.dataset.delete);await mutateGoods('/pickups/'+old.id,'DELETE',{updatedAt:old.updated_at});await pickups();}));
 };
 $('pickupFilter').onchange=()=>{pickupView=$('pickupFilter').value;draw();};draw();onclick('refresh',()=>pickups());
 onsubmit('newPickup',async()=>{const b={location:$('loc').value,description:$('description').value,contact:$('contact').value,notes:$('notes').value};await mutateGoods('/pickups','POST',b);msg('Товарот е додаден.');await pickups();});
}
function download(name,data,mime){const blob=new Blob([data],{type:mime}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),6000);}
let fontData;
async function makePdf(report,kind='work'){
 if(!fontData){
  if(window.WFAG_FONT_BASE64)fontData=window.WFAG_FONT_BASE64;
  else{const response=await fetch('/wfag-font.ttf');if(!response.ok)throw Error('PDF фонтот не се вчита. Пробај повторно.');
   const bytes=new Uint8Array(await response.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=4096)raw+=String.fromCharCode(...bytes.subarray(i,i+4096));fontData=btoa(raw);}
 }
 const doc=renderPdfDocument(report,kind,jsPDF,fontData);
 const label=kind==='travel'?'Rabota_Pat':kind==='overtime'?'Prekuvremeni':'Rabotno_vreme';
 doc.save('WFAG_'+label+'_'+report.from+'_'+report.to+'.pdf');
}
const detailList=entries=>'<dl class="report-details">'+entries.map(([label,value])=>'<dt>'+safe(label)+'</dt><dd>'+safe(value)+'</dd>').join('')+'</dl>';
const dataTable=(headers,rows,caption)=>'<div class="wrap" tabindex="0" aria-label="'+safe(caption)+'"><table class="report-table"><caption>'+safe(caption)+'</caption><thead><tr>'+headers.map(label=>'<th scope="col">'+safe(label)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(value=>'<td>'+safe(value)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
async function recordExport(kind,report){
 try{await api('/reports/event','POST',{kind,from:report.from,to:report.to});msg('Фајлот е подготвен за преземање.');}
 catch{msg('Фајлот е подготвен. Известувањето за преземање не се зачува; часовите не се променети.');}
}
let reportSelection={mode:'month',month:dateNow().slice(0,7),year:dateNow().slice(0,4),from:dateNow().slice(0,7)+'-01',to:dateNow()};
function monthlyRows(report){
 const months=[...new Set(report.rows.map(row=>row.day.slice(0,7)))];
 return months.map(month=>{const rows=report.rows.filter(row=>row.day.startsWith(month)),t=totals(rows);return [month,minutesText(t.worked),signedMinutes(t.overtime),minutesText(t.travel),t.counts.vacation,t.counts.sick,t.counts.holiday,minutesText(t.credit)];});
}
async function hours(){
 ++viewNumber;
 panel('Часови и извештаи','<p class="muted">'+(user.role==='accountant'?'Сметководство · само за читање':'Преглед на синхронизираните часови')+'</p><section class="card"><form id="period"><div class="row"><label>Извештај<select id="reportMode"><option value="month">Месечен</option><option value="range">Избран период</option><option value="year">Годишен</option><option value="all">Цела евиденција</option></select></label>'+field('Месец','reportMonth','type=month min=2000-01 max=2099-12 value="'+reportSelection.month+'"')+field('Година','reportYear','type=number min=2000 max=2099 step=1 value="'+reportSelection.year+'"')+field('Од датум','from','type=date min=2000-01-01 max=2099-12-31 value="'+reportSelection.from+'"')+field('До датум','to','type=date min=2000-01-01 max=2099-12-31 value="'+reportSelection.to+'"')+'<button>Прикажи</button><button id="refreshHours" type="button" class="secondary">Освежи</button></div><p class="muted small">Часовите и планот се од последната синхронизација со телефонот.</p></form></section><section class="card" id="results" aria-live="polite"><p>Се вчитува…</p></section>');
 $('reportMode').value=reportSelection.mode;
 const controls=()=>{const mode=$('reportMode').value;for(const [id,visible] of [['reportMonth',mode==='month'],['reportYear',mode==='year'],['from',mode==='range'],['to',mode==='range']]){const input=$(id);input.closest('label').hidden=!visible;input.disabled=!visible;input.required=visible;}};
 controls();
 const render=async()=>{
  const seq=++viewNumber;msg('');$('results').innerHTML='<p>Се вчитува…</p>';
  reportSelection={mode:$('reportMode').value,month:$('reportMonth').value,year:$('reportYear').value,from:$('from').value,to:$('to').value};
  try{
   let metadata=null;
   try{metadata=await api('/hours/meta');}catch(error){if(error.status!==404)throw error;}
   if(seq!==viewNumber)return;
   let from=reportSelection.from,to=reportSelection.to;
   if(reportSelection.mode==='month')[from,to]=monthBounds(reportSelection.month);
   if(reportSelection.mode==='year'){if(!/^20\d{2}$/.test(reportSelection.year))throw Error('Избери важечка година.');from=reportSelection.year+'-01-01';to=reportSelection.year+'-12-31';}
   if(reportSelection.mode==='all'){from=metadata?.coverage?.from||metadata?.trackStart||'2000-01-01';to=metadata?.coverage?.to||dateNow();}
   validateRange(from,to);
   const response=await api('/hours?'+new URLSearchParams({from,to,includeMetadata:'1'}));if(seq!==viewNumber)return;
   const report=createReport(Array.isArray(response)?response:response.rows,from,to,Array.isArray(response)?metadata:response.metadata);
   const t=report.totals,disabled=report.rows.length?'':' disabled';
   let content='<div class="report-heading"><div><h2>'+safe(dayText(from))+' — '+safe(dayText(to))+'</h2><p class="muted">'+safe([report.metadata?.name,report.metadata?.company].filter(Boolean).join(' · '))+'</p></div><span class="badge">Само за читање</span></div>';
   if(report.metadata?.asOf)content+='<p class="sync-status">Последни податоци од телефонот: <strong>'+safe(timing.format(new Date(report.metadata.asOf)))+'</strong>. Отвори WFAG на телефонот за најновата состојба.</p>';
   content+=report.warnings.map(text=>'<p class="report-warning">'+safe(text)+'</p>').join('');
   content+='<div class="stats report-stats"><p>Работни денови<strong>'+t.workDays+'</strong></p><p>Работени часови<strong>'+minutesText(t.worked)+'</strong></p><p>Нето прекувремено<strong>'+signedMinutes(t.overtime)+'</strong></p><p>На пат / возење<strong>'+minutesText(t.travel)+'</strong></p></div>';
   content+='<p class="muted small">Времето на пат влегува во работните часови. Одморите и платените отсуства се прикажани одделно. Идните денови се означени како план.</p>';
   content+='<div class="report-actions"><button id="pdfWork"'+disabled+'>PDF · Работно време</button><button id="pdfTravel" class="secondary"'+disabled+'>PDF · Работа и пат</button><button id="pdfOvertime" class="secondary"'+disabled+'>PDF · Само прекувремени</button><button id="xlsx" class="secondary"'+disabled+'>Преземи Excel</button><button id="csv" class="secondary"'+disabled+'>Преземи CSV</button></div>';
   if(user.role==='accountant')content+='<p><button class="secondary" id="confirmReport"'+disabled+'>Извештајот е проверен и во ред</button></p>';
   if(report.rows.length){
    content+='<details open><summary>Часови, отсуства и прекувремено</summary>'+detailList(report.summary)+'</details>';
    content+='<details><summary>Годишна состојба на одморот</summary>'+detailList(report.leave)+'</details>';
    const months=monthlyRows(report);
    if(months.length>1)content+='<details open><summary>Преглед по месеци</summary>'+dataTable(['Месец','Работено','Нето прекувремено','На пат','Одмор (дена)','Боледување (дена)','Празници (дена)','Платени отсуства'],months,'Месечни збирови за избраниот период')+'</details>';
    content+='<details open><summary>Дневни записи · '+report.rows.length+'</summary>'+dataTable(dailyHeaders,report.rows.map(dailyRow),'Дневни записи од телефонот')+'</details>';
    content+='<details><summary>Патувања · '+report.trips.length+'</summary>'+(report.trips.length?dataTable(['Датум','Поаѓање','Пристигнување','На пат','Почеток на работа','Статус','Белешка'],report.trips.map(trip=>[dayText(trip.date),trip.departure,tripArrival(trip),minutesText(trip.planned?trip.plannedMinutes:trip.travel),trip.workStart||report.metadata?.settings?.start||'—',trip.planned?'План':trip.pending?'Во тек':'Завршен',trip.note||'']),'Детали за службен пат'):'<p class="muted">Нема префрлени патувања за овој период.</p>')+'</details>';
   }else content+='<p class="empty-state">Нема синхронизирани записи за овој период. Избери друг период или отвори WFAG на телефонот и синхронизирај ги часовите.</p>';
   $('results').innerHTML=content;
   for(const [id,kind] of [['pdfWork','work'],['pdfTravel','travel'],['pdfOvertime','overtime']])onclick(id,async()=>{const button=$(id);button.disabled=true;try{await makePdf(report,kind);await recordExport('pdf',report);}finally{button.disabled=false;}});
   onclick('xlsx',async()=>{download('WFAG_'+from+'_'+to+'.xlsx',globalThis.WFXlsx.create(reportSheet(report)),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');await recordExport('excel',report);});
   onclick('csv',async()=>{download('WFAG_'+from+'_'+to+'.csv',csv(reportSheet(report)),'text/csv;charset=utf-8');await recordExport('csv',report);});
   if($('confirmReport'))onclick('confirmReport',async()=>{if(!confirm('Да потврдам дека го провери извештајот за '+dayText(from)+' — '+dayText(to)+'?'))return;await api('/reports/event','POST',{kind:'confirmed',from,to});msg('Потврдата е зачувана. Часовите не се променети.');});
  }catch(error){if(seq!==viewNumber)return;$('results').innerHTML='<p class="report-warning">'+safe(error.message)+'</p>';throw error;}
 };
 $('reportMode').onchange=wrap(async()=>{controls();await render();});
 onsubmit('period',render);onclick('refreshHours',render);await render();
}
async function settings(){
 const seq=++viewNumber,members=await api('/members');if(seq!==viewNumber)return;
 panel('Споделен пристап',`<section class="card"><h2>Линкови за покана</h2><p>Секој линк важи 7 дена и се користи еднаш. Направи посебен линк за секој колега. Одберете „Додај на почетен екран“ во прелистувачот за да се појави икона.</p><div class="row"><button id="inviteColleague">Линк за колега</button><button id="inviteAccountant">Линк за сметководство</button></div><div id="generated"></div></section><section class="card"><h2>Кој има пристап</h2>${members.map(m=>'<div class="row"><p>'+safe(m.email)+' · '+(m.role==='accountant'?'Сметководство':'Колега')+'</p><button class="secondary" data-password="'+safe(m.user_id)+'">Резервна лозинка</button><button class="secondary" data-revoke="'+safe(m.user_id)+'">Одземи пристап</button></div>').join('')||'<p>Сè уште нема прифатени покани.</p>'}<div id="memberAccess"></div></section><section class="card"><h2>Поврзи го телефонот</h2><p>Кодот внеси го само во твојата WFAG апликација, во Поставки → Споделен пристап. Нов код ја исклучува претходната врска.</p><div class="row"><button id="makeDevice">Направи код</button><button class="secondary" id="revokeDevice">Исклучи го телефонот</button></div><label id="deviceLabel" hidden>Код за телефонот<input id="deviceToken" readonly></label></section><section class="card"><h2>Префрли од WFAG</h2><form id="importer"><label>Избери копија подготвена во Поставки → Споделен пристап<input type=file id="packet" accept="application/json,.json" required></label><button>Префрли часови и роба</button></form><p class="muted">Оригиналните записи на телефонот не се менуваат.</p></section>`);
 const generate=async role=>{
  const res=await api('/invites','POST',{role});
  $('generated').innerHTML='<label>Линк за споделување<input id="inviteLink" readonly></label><button class="secondary" id="copyLink">Копирај</button>';
  $('inviteLink').value=res.link;
  onclick('copyLink',async()=>{try{await navigator.clipboard.writeText(res.link);msg('Линкот е копиран.');}catch{$('inviteLink').select();msg('Означен е линкот. Копирај го од полето.');}});
 };
 onclick('inviteColleague',()=>generate('colleague'));onclick('inviteAccountant',()=>generate('accountant'));
 main.querySelectorAll('[data-password]').forEach(b=>b.onclick=wrap(async()=>{
  if(!confirm('Да направам нова резервна лозинка за овој пристап? Старата нема да важи.'))return;
  const r=await api('/members/password','POST',{id:b.dataset.password});
  $('memberAccess').innerHTML='<p>Резервна лозинка: '+(r.role==='accountant'?'Сметководство':'Роба')+'</p><label>Линк за најава<input id="memberLoginUrl" readonly></label><label>Лозинка<input id="memberPassword" readonly autocomplete="off" spellcheck="false"></label><button id="copyMemberUrl">Копирај линк</button> <button id="copyMemberPassword">Копирај лозинка</button>';
  $('memberLoginUrl').value=r.link;$('memberPassword').value=r.password;
  for(const [button,input] of [['copyMemberUrl','memberLoginUrl'],['copyMemberPassword','memberPassword']])onclick(button,async()=>{
   const value=$(input);try{await navigator.clipboard.writeText(value.value);msg('Копирано.');}
   catch{value.focus();value.select();msg('Копирај го означеното поле.');}
  });
 }));
 main.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=wrap(async()=>{if(!confirm('Да го одземам пристапот?'))return;await api('/members/revoke','POST',{id:b.dataset.revoke});await settings();}));
 onclick('makeDevice',async()=>{if(!confirm('Правењето нов код ја исклучува претходната врска. Да продолжам?'))return;const {token}=await api('/device','POST',{});$('deviceLabel').hidden=false;$('deviceToken').value=token;$('deviceToken').select();});
 onclick('revokeDevice',async()=>{if(!confirm('Да го исклучам телефонот?'))return;await api('/device','DELETE',{});$('deviceLabel').hidden=true;$('deviceToken').value='';msg('Телефонот е исклучен.');});
 onsubmit('importer',async()=>{const file=$('packet').files[0];if(!file||file.size>12000000)throw Error('Избери валидна WFAG копија.');
  const x=JSON.parse(await file.text());if(!['wfag-shared-v1','wfag-shared-v2'].includes(x.format)||!Array.isArray(x.rows)||!Array.isArray(x.pickups)||!Number.isSafeInteger(x.revision))throw Error('Ова не е копија за споделен WFAG.');
  if(!confirm('Да префрлам '+x.rows.length+' дневни записи и '+x.pickups.length+' товари?'))return;
  if(x.format==='wfag-shared-v2'){
   if(!x.metadata||x.metadata.schemaVersion!==2)throw Error('Копијата нема целосни податоци за извештаите.');
   const chunks=[],size=value=>new TextEncoder().encode(JSON.stringify(value)).length,reserve=size(x.metadata)+2048;
   let rows=[],bytes=0;
   for(const row of x.rows){const count=size(row)+1;if(count+reserve>130000)throw Error('Еден дневен запис е преголем за префрлање.');if(rows.length&&(rows.length>=60||bytes+count+reserve>130000)){chunks.push(rows);rows=[];bytes=0;}rows.push(row);bytes+=count;}
   if(rows.length||!chunks.length)chunks.push(rows);
   for(let part=0;part<chunks.length;part++)await api('/hours/sync','POST',{revision:x.revision,rows:chunks[part],...(part===0?{metadata:x.metadata}:{}),snapshot:{part,parts:chunks.length,totalRows:x.rows.length}});
  }else for(let i=0;i<x.rows.length;i+=60)await api('/hours/sync','POST',{revision:x.revision,rows:x.rows.slice(i,i+60)});
  for(let i=0;i<x.pickups.length;i+=20)await api('/pickups/import','POST',{items:x.pickups.slice(i,i+20)});
  msg('Префрлени се '+x.rows.length+' дневни записи и обработени '+x.pickups.length+' товари.');
 });
}
async function monthly(){
 const seq=++viewNumber,[s,members]=await Promise.all([api('/reports/status'),api('/members')]);if(seq!==viewNumber)return;
 const accountants=members.filter(x=>x.role==='accountant');
 panel('Месечен извештај',`<section class="card"><p>${s.due?'Време е да го провериш месечниот извештај.':s.decision==='cancel'?'Потсетникот за овој месец е откажан.':'Можеш рачно да подготвиш извештај.'} Ништо не се праќа без твоја потврда.</p><form id="reportSend">${field('Месец','sendMonth','type=month required value="'+safe(s.month)+'"')}<label>Сметководство<select id="reportRecipient" required><option value="">Избери примач</option>${accountants.map(x=>'<option value="'+safe(x.user_id)+'">'+safe(x.email)+'</option>').join('')}</select></label><div class="row"><button id="prepareReport" ${accountants.length?'':'disabled'}>Прегледај пред испраќање</button><button type=button class=secondary id="remindLater">Подоцна</button><button type=button class=secondary id="cancelReport">Откажи</button></div></form><div id="sendPreview"></div></section>`);
 const decide=async decision=>{await api('/reports/decide','POST',{decision});msg(decision==='later'?'Одложено за два часа.':'Ништо не е испратено.');await monthly();};
 onclick('remindLater',()=>decide('later'));onclick('cancelReport',()=>decide('cancel'));
 onsubmit('reportSend',async()=>{
  const month=$('sendMonth').value,recipient=$('reportRecipient').value,today=dateNow();
  if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||month>today.slice(0,7))throw Error('Избери важечки месец.');
  const [y,m]=month.split('-').map(Number),from=month+'-01',to=month===today.slice(0,7)?today:new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);
  const rows=await api('/hours?'+new URLSearchParams({from,to})),label=accountants.find(x=>x.user_id===recipient)?.email;
  if(!rows.length)throw Error('Нема синхронизирани часови за тој период.');
  $('sendPreview').innerHTML='<p><strong>'+safe(from)+' до '+safe(to)+'</strong> · '+rows.length+' записи · '+hh(rows.reduce((n,r)=>n+r.worked,0))+' работено. Примач: '+safe(label)+'. Ќе биде достапно во неговиот WFAG, не по имејл.</p><button id="sendApproved">Испрати до сметководство</button>';
  onclick('sendApproved',async()=>{const button=$('sendApproved');button.disabled=true;try{const sent=await api('/reports/send','POST',{month,recipient,confirmed:true});msg('Извештајот е испратен до '+sent.recipient+' во WFAG.');await monthly();}finally{button.disabled=false;}});
 });
}
async function received(){
 const seq=++viewNumber,reports=await api('/reports/received');if(seq!==viewNumber)return;
 panel('Примени извештаи','<p class="muted">Ова се копии што сопственикот ги испратил во WFAG. Секој извештај ја задржува состојбата од моментот на испраќање.</p>'+(reports.map(x=>'<section class="card"><h2>'+safe(dayText(x.date_from))+' — '+safe(dayText(x.date_to))+'</h2><p>Испратено: '+safe(timing.format(new Date(x.delivered_at)))+'</p><div class="report-actions">'+[['work','PDF · Работно време'],['travel','PDF · Работа и пат'],['overtime','PDF · Само прекувремени'],['excel','Excel'],['csv','CSV']].map(([kind,label])=>'<button class="secondary" data-report="'+safe(x.id)+'" data-format="'+kind+'">'+label+'</button>').join('')+'</div></section>').join('')||'<p>Нема испратени копии. Сите синхронизирани часови и нови извештаи се достапни во „Часови и извештаи“.</p>'));
 main.querySelectorAll('[data-report]').forEach(button=>button.onclick=wrap(async()=>{
  button.disabled=true;
  try{
   const saved=await api('/reports/received/'+button.dataset.report),report=createReport(saved.rows,saved.from,saved.to,saved.metadata||null),format=button.dataset.format;
   if(format==='excel')download('WFAG_'+report.from+'_'+report.to+'.xlsx',globalThis.WFXlsx.create(reportSheet(report)),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
   else if(format==='csv')download('WFAG_'+report.from+'_'+report.to+'.csv',csv(reportSheet(report)),'text/csv;charset=utf-8');
   else await makePdf(report,format);
   await recordExport(['excel','csv'].includes(format)?format:'pdf',report);
  }finally{button.disabled=false;}
 }));
}
async function events(){
 const seq=++viewNumber,rows=await api('/events');if(seq!==viewNumber)return;
 const labels={pickup_created:'Нова роба',pickup_status:'Променет статус на роба',pickup_imported:'Префрлен товар',pickup_deleted:'Отстранет товар',report_exported:'Преземен извештај',report_confirmed:'Потврден извештај'};
 panel('Известувања',rows.map(x=>'<article class="card"><h2>'+safe(labels[x.kind]||x.kind)+'</h2><p>'+safe(x.actor)+' · '+safe(timing.format(new Date(x.at)))+'</p></article>').join('')||'<p>Нема известувања.</p>');
}
const inviteStorageKey='wfag.invite'+(expectedRole?'.'+expectedRole:'');
async function start(){
 let token=window.WFAG_INVITE||new URLSearchParams(location.hash.slice(1)).get('invite')||sessionStorage.getItem(inviteStorageKey)||'';
 window.WFAG_INVITE='';
 if(token){sessionStorage.setItem(inviteStorageKey,token);if(!window.WFAG_RPC)history.replaceState(null,'',expectedRole?'/?pristap='+appChoice:'/');}
 if(token){
  nav.replaceChildren();
  panel('Покана за WFAG','<section class="card"><p>Се отвора пристапот…</p></section>');
  try{
   await api('/invite/accept','POST',window.WFAG_RPC?{token,name:'WFAG'}:{token});
   sessionStorage.removeItem(inviteStorageKey);return start();
  }catch(err){
   if(err.status===400||err.status===410)sessionStorage.removeItem(inviteStorageKey);
   // A second tap in the same browser should reopen the portal, not ask for another invitation.
   if(err.status===410&&!window.WFAG_RPC){
    try{await api('/me');return start();}catch{}
   }
   panel('Покана за WFAG','<section class="card"><p>'+safe(err.message)+'</p><button id="retryInvite">'+(err.status===410?'Отвори WFAG':'Пробај повторно')+'</button></section>');
   onclick('retryInvite',start);return;
  }
 }
 try{user=await api('/me');}catch(err){
  if(err.status===401||err.status===403){
   nav.replaceChildren();appIdentity();
   const title=expectedRole==='accountant'?'Сметководство':expectedRole==='colleague'?'Роба':'Пристап до WFAG';
   panel(title,'<section class="card login-card"><p>Внеси го кодот што ти го даде сопственикот. Пристапот ќе остане запомнет на овој уред.</p><form id="loginForm">'+field('Код за пристап','loginKey','type=password required minlength=64 maxlength=64 autocomplete=current-password autocapitalize=none spellcheck=false')+'<button>Отвори '+(expectedRole?'WFAG · '+title:'WFAG')+'</button></form></section>');
   onsubmit('loginForm',async()=>{await api('/login','POST',{key:$('loginKey').value.trim()});await start();});return;
  }
  panel('WFAG','<section class="card"><p>'+safe(err.message)+'</p><button id="retry">Пробај повторно</button></section>');onclick('retry',start);return;
 }
 setupNav();if(pickupRefreshTimer)clearInterval(pickupRefreshTimer);
 if(user.role==='accountant')await hours();else {
  await pickups();
  // Refresh only while the goods screen is active and visible.
  pickupRefreshTimer=setInterval(()=>{if(document.visibilityState==='visible'&&main.querySelector('#pickupFilter'))refreshGoodsOnResume();},30000);
 }
}
// Refresh promptly when returning to the goods app, without interrupting edits.
let pickupResumePending=false;
function refreshGoodsOnResume(){
 if(pickupResumePending||document.visibilityState!=='visible'||!main.querySelector('#pickupFilter')||!user||user.role==='accountant')return;
 if(goodsBusy())return;
 pickupResumePending=true;
 pickups(true).catch(()=>{}).finally(()=>{pickupResumePending=false;});
}
document.addEventListener('visibilitychange',refreshGoodsOnResume);
window.addEventListener('focus',refreshGoodsOnResume);
if(!window.WFAG_RPC)window.addEventListener('hashchange',()=>{if(location.hash.startsWith('#invite='))wrap(start)();});
wrap(start)();
if(!window.WFAG_RPC&&'serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
