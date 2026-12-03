import {jsPDF} from 'jspdf';
import '../../app/src/main/assets/xlsx.js';
const $=id=>document.getElementById(id),main=$('content'),note=$('notice'),nav=$('nav');
const statuses=['За подигање','Подигната','Не треба да се подига'];
let user=null,viewNumber=0, activeOnly=false;
const safe=(x)=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const msg=x=>{note.textContent=x;};
const wrap=(fn)=>async ev=>{ev?.preventDefault();try{await fn(ev);}catch(err){msg(err.message);}};
const timing=new Intl.DateTimeFormat('mk-MK',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Skopje'});
const fmt=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Skopje'});
const dateNow=()=>fmt.format(new Date());
const hh=m=>(m<0?'−':'')+String(Math.floor(Math.abs(m)/60))+':'+String(Math.abs(m)%60).padStart(2,'0');
async function api(path,method='GET',body){
 let r;try{r=await fetch('/api'+path,{method,cache:'no-store',credentials:'same-origin',...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});}
 catch{throw Error('Нема интернет. Освежи ја страницата кога ќе се поврзеш.');}
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(d.error||'Неуспешно барање.'),{status:r.status});return d;
}
const onclick=(id,fn)=>{$(id).onclick=wrap(fn);};
const onsubmit=(id,fn)=>{$(id).onsubmit=wrap(fn);};
const signIn=(token='')=>'/signin-with-chatgpt?return_to='+encodeURIComponent(token?'/?wfag-invite=1':'/');
const field=(label,id,attrs='')=>'<label>'+label+'<input id="'+id+'" '+attrs+'></label>';
function panel(title,body){main.innerHTML='<h1>'+title+'</h1>'+body;}
function setupNav(){
 const items=user.role==='owner'?[['Роба',pickups],['Часови и извештаи',hours],['Известувања',events],['Споделен пристап',settings]]:user.role==='colleague'?[['Роба',pickups]]:[['Часови и извештаи',hours]];
 nav.replaceChildren();
 for(const [name,fn] of items){const b=document.createElement('button');b.className='secondary';b.textContent=name;b.onclick=wrap(fn);nav.append(b);}
}
async function pickups(){
 const seq=++viewNumber,list=await api('/pickups');if(seq!==viewNumber)return;
 panel('Роба за подигање',`<section class="card"><form id="newPickup"><h2>Додај роба</h2><div class="row">${field('Од каде','loc','required maxlength=500')}${field('Што треба да се подигне','description','required maxlength=2000')}</div><div class="row">${field('Контакт (по избор)','contact','maxlength=200')}${field('Белешка (по избор)','notes','maxlength=4000')}</div><button>Додај на заедничката листа</button></form></section><div class="row"><h2>Сите внесени товари</h2><button class="secondary" id="refresh">Освежи</button><label><span>Приказ</span><select id="pickupFilter"><option value="0">Сите, вклучувајќи ја историјата</option><option value="1" ${activeOnly?'selected':''}>Само за подигање</option></select></label></div><div id="list"></div>`);
 const draw=()=>{
  const visible=activeOnly?list.filter(x=>x.status===statuses[0]):list;
  $('list').innerHTML=visible.map(x=>`<article class="card"><span class="badge">${safe(x.status)}</span><h2>${safe(x.location)}</h2><p>${safe(x.description)}</p>${x.contact?'<p>Контакт: '+safe(x.contact)+'</p>':''}${x.notes?'<p>'+safe(x.notes)+'</p>':''}<p class="muted">${safe(timing.format(new Date(x.updated_at)))}</p><label>Смени статус<select data-pickup="${safe(x.id)}">${statuses.map(s=>'<option'+(s===x.status?' selected':'')+'>'+s+'</option>').join('')}</select></label>${user.role==='owner'?'<button class="secondary" data-delete="'+safe(x.id)+'">Отстрани</button>':''}</article>`).join('')||'<p>Нема роба за овој приказ.</p>';
  $('list').querySelectorAll('[data-pickup]').forEach(el=>el.onchange=wrap(async()=>{const old=list.find(x=>x.id===el.dataset.pickup),next=el.value;el.disabled=true;try{await api('/pickups/'+old.id,'PATCH',{status:next,updatedAt:old.updated_at});msg('Статусот е зачуван.');await pickups();}catch(err){el.value=old.status;throw err;}finally{el.disabled=false;}}));
  $('list').querySelectorAll('[data-delete]').forEach(el=>el.onclick=wrap(async()=>{if(!confirm('Да го отстранам товарот од споделената листа?'))return;await api('/pickups/'+el.dataset.delete,'DELETE',{});await pickups();}));
 };
 $('pickupFilter').onchange=()=>{activeOnly=$('pickupFilter').value==='1';draw();};draw();onclick('refresh',pickups);
 onsubmit('newPickup',async()=>{const b={location:$('loc').value,description:$('description').value,contact:$('contact').value,notes:$('notes').value};await api('/pickups','POST',b);msg('Товарот е додаден.');await pickups();});
}
const hrHeaders=['Датум','Вид ден','Почеток','Крај','Работено','Редовно','Прекувремено','На пат','Пауза','Платено отсуство','Нето прекувремено'];
function showRow(x){return [x.day,x.type,x.start||'—',(x.end||'—')+(x.overnight?' (+1)':''),...['worked','regular','overtime','travel','pause','credit'].map(k=>hh(x[k])),hh(x.overtime-(x.shortfall||0)-(x.compDebit||0))];}
function download(name,data,mime){const blob=new Blob([data],{type:mime}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),6000);}
let fontData;
async function makePdf(rows,from,to){
 if(!fontData){
  const response=await fetch('/wfag-font.ttf');if(!response.ok)throw Error('PDF фонтот не се вчита.');
  const bytes=new Uint8Array(await response.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=4096)raw+=String.fromCharCode(...bytes.subarray(i,i+4096));fontData=btoa(raw);
 }
 const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4'});doc.addFileToVFS('WFAG.ttf',fontData);doc.addFont('WFAG.ttf','WFAG','normal');doc.setFont('WFAG','normal');
 const page=()=>{doc.setFontSize(15);doc.text('WFAG · Извештај за работни часови',13,15);doc.setFontSize(10);doc.text(from+' до '+to,13,22);
  doc.setFontSize(8);hrHeaders.forEach((h,i)=>doc.text(h,13+i*24,31));doc.line(13,33,284,33);return 39;};
 let y=page();for(const row of rows){if(y>191){doc.addPage();y=page();}showRow(row).forEach((cell,i)=>doc.text(String(doc.splitTextToSize(String(cell),23)[0]||''),13+i*24,y));y+=5.5;}
 doc.save('WFAG-'+from+'-'+to+'.pdf');
}
async function hours(){
 ++viewNumber;const today=dateNow(),first=today.slice(0,7)+'-01';
 panel('Часови и извештаи',`<section class="card"><form id="period"><div class="row">${field('Од датум','from','type=date required value="'+first+'"')}${field('До датум','to','type=date required value="'+today+'"')}<button>Прикажи</button></div><p class="muted">Избери ден, месец или произволен период од целата синхронизирана евиденција.</p></form></section><section class="card" id="results"><p>Се вчитува…</p></section>`);
 const render=async()=>{
 const from=$('from').value,to=$('to').value,seq=++viewNumber;
 const rows=await api('/hours?'+new URLSearchParams({from,to}));if(seq!==viewNumber)return;
 const sum=key=>hh(rows.reduce((a,b)=>a+b[key],0));
 $('results').innerHTML=`<div class="stats"><p>Работено<strong>${sum('worked')}</strong></p><p>Редовно<strong>${sum('regular')}</strong></p><p>Прекувремено<strong>${sum('overtime')}</strong></p><p>Нето прекувремено<strong>${hh(rows.reduce((a,r)=>a+r.overtime-(r.shortfall||0)-(r.compDebit||0),0))}</strong></p><p>На пат<strong>${sum('travel')}</strong></p></div><div class="row"><button id="pdf" ${rows.length?'':'disabled'}>Преземи PDF</button><button id="xlsx" ${rows.length?'':'disabled'}>Преземи Excel</button>${user.role==='accountant'?'<button class="secondary" id="confirmReport" '+(rows.length?'':'disabled')+'>Извештајот е проверен и во ред</button>':''}</div><div class="wrap"><table><thead><tr>${hrHeaders.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+showRow(r).map(c=>'<td>'+safe(c)+'</td>').join('')+'</tr>').join('')}</tbody></table></div>${rows.length?'':'<p>Нема префрлени записи за овој период.</p>'}`;
 onclick('pdf',async()=>{await makePdf(rows,from,to);await api('/reports/event','POST',{kind:'pdf',from,to});msg('PDF е подготвен за преземање.');});
 onclick('xlsx',async()=>{download('WFAG-'+from+'-'+to+'.xlsx',globalThis.WFXlsx.create([hrHeaders,...rows.map(showRow)]),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');await api('/reports/event','POST',{kind:'excel',from,to});msg('Excel е подготвен за преземање.');});
 if($('confirmReport'))onclick('confirmReport',async()=>{if(!confirm('Да потврдам дека го провери овој извештај?'))return;await api('/reports/event','POST',{kind:'confirmed',from,to});msg('Потврдата е зачувана.');});
 };
 onsubmit('period',render);await render();
}
async function settings(){
 const seq=++viewNumber,members=await api('/members');if(seq!==viewNumber)return;
 panel('Споделен пристап',`<section class="card"><h2>Линкови за покана</h2><p>Секој линк важи 7 дена и се користи еднаш. Направи посебен линк за секој колега. Одберете „Додај на почетен екран“ во прелистувачот за да се појави икона.</p><div class="row"><button id="inviteColleague">Линк за колега</button><button id="inviteAccountant">Линк за сметководство</button></div><div id="generated"></div></section><section class="card"><h2>Кој има пристап</h2>${members.map(m=>'<div class="row"><p>'+safe(m.email)+' · '+(m.role==='accountant'?'Сметководство':'Колега')+'</p><button class="secondary" data-revoke="'+safe(m.user_id)+'">Одземи пристап</button></div>').join('')||'<p>Сè уште нема прифатени покани.</p>'}</section><section class="card"><h2>Поврзи го телефонот</h2><p>Кодот внеси го само во твојата WFAG апликација, во Поставки → Споделен пристап. Нов код ја исклучува претходната врска.</p><div class="row"><button id="makeDevice">Направи код</button><button class="secondary" id="revokeDevice">Исклучи го телефонот</button></div><label id="deviceLabel" hidden>Код за телефонот<input id="deviceToken" readonly></label></section><section class="card"><h2>Префрли од WFAG</h2><form id="importer"><label>Избери копија подготвена во Поставки → Споделен пристап<input type=file id="packet" accept="application/json,.json" required></label><button>Префрли часови и роба</button></form><p class="muted">Оригиналните записи на телефонот не се менуваат.</p></section>`);
 const generate=async role=>{
  const res=await api('/invites','POST',{role});
  $('generated').innerHTML='<label>Линк за споделување<input id="inviteLink" readonly></label><button class="secondary" id="copyLink">Копирај</button>';
  $('inviteLink').value=res.link;
  onclick('copyLink',async()=>{try{await navigator.clipboard.writeText(res.link);msg('Линкот е копиран.');}catch{$('inviteLink').select();msg('Означен е линкот. Копирај го од полето.');}});
 };
 onclick('inviteColleague',()=>generate('colleague'));onclick('inviteAccountant',()=>generate('accountant'));
 main.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=wrap(async()=>{if(!confirm('Да го одземам пристапот?'))return;await api('/members/revoke','POST',{id:b.dataset.revoke});await settings();}));
 onclick('makeDevice',async()=>{if(!confirm('Правењето нов код ја исклучува претходната врска. Да продолжам?'))return;const {token}=await api('/device','POST',{});$('deviceLabel').hidden=false;$('deviceToken').value=token;$('deviceToken').select();});
 onclick('revokeDevice',async()=>{if(!confirm('Да го исклучам телефонот?'))return;await api('/device','DELETE',{});$('deviceLabel').hidden=true;$('deviceToken').value='';msg('Телефонот е исклучен.');});
 onsubmit('importer',async()=>{const file=$('packet').files[0];if(!file||file.size>12000000)throw Error('Избери валидна WFAG копија.');
  const x=JSON.parse(await file.text());if(x.format!=='wfag-shared-v1'||!Array.isArray(x.rows)||!Array.isArray(x.pickups)||!Number.isSafeInteger(x.revision))throw Error('Ова не е копија за споделен WFAG.');
  if(!confirm('Да префрлам '+x.rows.length+' дневни записи и '+x.pickups.length+' товари?'))return;
  for(let i=0;i<x.pickups.length;i+=20)await api('/pickups/import','POST',{items:x.pickups.slice(i,i+20)});
  for(let i=0;i<x.rows.length;i+=60)await api('/hours/sync','POST',{revision:x.revision,rows:x.rows.slice(i,i+60)});
  msg('Префрлени се '+x.rows.length+' дневни записи и обработени '+x.pickups.length+' товари.');
 });
}
async function events(){
 const seq=++viewNumber,rows=await api('/events');if(seq!==viewNumber)return;
 const labels={pickup_created:'Нова роба',pickup_status:'Променет статус на роба',pickup_imported:'Префрлен товар',pickup_deleted:'Отстранет товар',report_exported:'Преземен извештај',report_confirmed:'Потврден извештај'};
 panel('Известувања',rows.map(x=>'<article class="card"><h2>'+safe(labels[x.kind]||x.kind)+'</h2><p>'+safe(x.actor)+' · '+safe(timing.format(new Date(x.at)))+'</p></article>').join('')||'<p>Нема известувања.</p>');
}
async function start(){
 let token=new URLSearchParams(location.hash.slice(1)).get('invite')||sessionStorage.getItem('wfag.invite')||'';
 if(token){sessionStorage.setItem('wfag.invite',token);history.replaceState(null,'','/');}
 try{user=await api('/me');}catch(err){
  if(err.status===401){panel('Пристап до WFAG','<section class="card"><p>Најави се со својата сметка за да продолжиш.</p><a class="button" target="_top" href="'+safe(signIn(token))+'">Најави се</a></section>');return;}
  if(err.status===403&&token){panel('Покана за WFAG','<section class="card"><p>Прифати ја поканата со сметката што ја користиш сега.</p><button id="accept">Прифати покана</button></section>');onclick('accept',async()=>{await api('/invite/accept','POST',{token});sessionStorage.removeItem('wfag.invite');await start();});return;}
  if(err.status===403){panel('Пристап до WFAG','<section class="card"><p>Оваа сметка нема пристап. Отвори ја поканата што ти ја прати сопственикот.</p><a href="/signout-with-chatgpt" target="_top">Одјави се</a></section>');return;}
  panel('WFAG','<section class="card"><p>'+safe(err.message)+'</p><button id="retry">Пробај повторно</button></section>');onclick('retry',start);return;
 }
 sessionStorage.removeItem('wfag.invite');setupNav();if(user.role==='accountant')await hours();else await pickups();
}
wrap(start)();
if('serviceWorker'in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
