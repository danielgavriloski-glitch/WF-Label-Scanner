// Reports consume the owner's canonical minute values. No shift is recalculated here.
export const TYPES={work:'Работа',holidayWork:'Работа на празник',vacation:'Годишен одмор',sick:'Боледување',holiday:'Неработен ден – празник',paid:'Платено отсуство',unpaid:'Неплатено отсуство',absent:'Отсуство',off:'Слободен ден'};
const n=x=>Number.isFinite(x)?x:0;
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o||{},k);
export const minutesText=value=>{const m=Math.round(n(value));return (m<0?'−':'')+Math.floor(Math.abs(m)/60)+':'+String(Math.abs(m)%60).padStart(2,'0');};
export const signedMinutes=value=>(n(value)>0?'+':'')+minutesText(value);
export const dayText=day=>/^\d{4}-\d{2}-\d{2}$/.test(day||'')?day.slice(8)+'.'+day.slice(5,7)+'.'+day.slice(0,4):String(day||'');
export const typeCode=row=>has(TYPES,row.typeCode)?row.typeCode:has(TYPES,row.type)?row.type:Object.keys(TYPES).find(key=>TYPES[key]===row.type)||(row.type==='Празник'?'holiday':'unknown');
export const typeText=row=>TYPES[typeCode(row)]||String(row.type||'Непознат вид');
export const rowStatus=row=>row.future?'План':row.auto?'Автоматски':'Рачна измена';
export const netMinutes=row=>n(row.overtime)-n(row.shortfall)-n(row.compDebit);
const actual=row=>row.covered!==false&&row.future!==true;
const dateValid=value=>typeof value==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
export function validateRange(from,to){if(!dateValid(from)||!dateValid(to)||from>to)throw Error('Провери ги почетниот и крајниот датум.');return {from,to};}
export function monthBounds(month){if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))throw Error('Избери важечки месец.');return [month+'-01',new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0,12)).toISOString().slice(0,10)];}
const plus=(day,days)=>new Date(Date.parse(day+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
const monday=day=>plus(day,-((new Date(day+'T12:00:00Z').getUTCDay()+6)%7));
export function snapshotDay(metadata){
 if(!metadata?.asOf||!Number.isFinite(Date.parse(metadata.asOf)))return '';
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Skopje',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(metadata.asOf));
 const get=type=>parts.find(p=>p.type===type)?.value;
 return get('year')+'-'+get('month')+'-'+get('day');
}
export function tripArrival(trip){return trip.arrival?(trip.arrivalDate&&trip.arrivalDate!==trip.date?dayText(trip.arrivalDate)+' ':'')+trip.arrival:'Во тек';}
export function tripRows(rows){return rows.filter(r=>r.covered!==false).flatMap(row=>(Array.isArray(row.trips)?row.trips:[]).map(trip=>({...trip,date:trip.date||row.day})));}

function closedWeekMissing(rows,metadata,from,to){
 const settings=metadata?.settings,asOf=snapshotDay(metadata);
 if(!settings||!asOf||!from||!to||!Array.isArray(settings.workdays)||!settings.workdays.length||!Number.isFinite(settings.weekMinutes)||!Number.isFinite(settings.dayMinutes))return null;
 const grouped=new Map();
 for(const row of rows){if(!dateValid(row.day)||!has(row,'scheduled')||!has(row,'covered'))return null;const key=monday(row.day);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(row);}
 let missing=0;
 for(const [start,week] of grouped){
  const end=plus(start,6);
  if(start<from||end>to||end>=asOf)continue;
  // Pre-tracking dates need not be stored; otherwise every date must be present.
  const requiredStart=metadata.trackStart&&metadata.trackStart>start?metadata.trackStart:start;
  for(let day=requiredStart;day<=end;day=plus(day,1))if(!week.some(r=>r.day===day))return null;
  const scheduled=week.filter(r=>r.covered!==false&&r.scheduled);
  const target=Math.round(settings.weekMinutes*scheduled.length/settings.workdays.length);
  const normal=scheduled.reduce((sum,row)=>sum+Math.min(settings.dayMinutes,n(row.regular)+n(row.credit)),0);
  missing+=Math.max(0,target-normal);
 }
 return missing;
}
export function totals(input,metadata=null,from='',to=''){
 const rows=input.filter(row=>row.covered!==false),sum=key=>rows.reduce((a,r)=>a+n(r[key]),0),counts={},planned={};
 for(const key of Object.keys(TYPES)){
  const matches=row=>typeCode(row)===key&&(key!=='vacation'||row.scheduled!==false);
  counts[key]=rows.filter(row=>actual(row)&&matches(row)).length;
  planned[key]=rows.filter(row=>row.future===true&&matches(row)).length;
 }
 const grossOvertime=sum('overtime'),shortfall=sum('shortfall'),compTime=sum('compDebit');
 const extended=rows.every(r=>has(r,'expected')&&has(r,'planWork')&&has(r,'planCredit'));
 return {
  worked:sum('worked'),regular:sum('regular'),credit:sum('credit'),pause:sum('pause'),travel:sum('travel'),
  workplace:rows.reduce((a,r)=>a+Math.max(0,n(r.worked)-n(r.travel)),0),
  grossOvertime,shortfall,compTime,overtime:grossOvertime-shortfall-compTime,
  compDays:rows.filter(r=>n(r.compDebit)>0).length,workDays:rows.filter(r=>actual(r)&&n(r.worked)>0).length,
  holidayWork:rows.filter(r=>typeCode(r)==='holidayWork').reduce((a,r)=>a+n(r.worked),0),
  counts,planned,monthPlan:extended?sum('expected'):null,planWork:extended?sum('planWork'):null,planCredit:extended?sum('planCredit'):null,
  missing:closedWeekMissing(rows,metadata,from,to),tripCount:tripRows(rows).length,
  planningAvailable:rows.every(row=>has(row,'future')&&has(row,'expected')),tripDetailsAvailable:rows.every(row=>Array.isArray(row.trips)),
  overtimeDays:rows.filter(row=>actual(row)&&n(row.overtime)>0).length
 };
}
export function summary(rows,metadata=null,from='',to=''){
 const t=totals(rows,metadata,from,to),notSynced='Не е синхронизирано';
 return [
  ['Работни денови',String(t.workDays)],['Физички работени часови',minutesText(t.worked)],
  ['Прекувремено',signedMinutes(t.overtime)],['Создадено прекувремено',minutesText(t.grossOvertime)],
  ['Минус за кратки работни денови',t.shortfall?'−'+minutesText(t.shortfall):'0:00'],
  ['Искористени слободни денови',t.compDays+' дена · '+(t.compTime?'−':'')+minutesText(t.compTime)],
  ['Работа на празник',minutesText(t.holidayWork)],['Денови со работа на празник',String(t.counts.holidayWork)],['Денови со прекувремено',String(t.overtimeDays)],['Други прекувремени',minutesText(Math.max(0,t.grossOvertime-t.holidayWork))],
  ['Вкупно часови',minutesText(t.worked+t.credit)],['Редовен фонд',minutesText(t.regular+t.credit)],
  ['Паузи',minutesText(t.pause)],['Часови платени отсуства',minutesText(t.credit)],
  ['Годишен одмор',t.counts.vacation+' дена'],['Боледување',t.counts.sick+' дена'],
  ['Празници',t.counts.holiday+' дена'],['Платено отсуство',t.counts.paid+' дена'],
  ['Неплатено / отсуство',(t.counts.unpaid+t.counts.absent)+' дена'],
  ['Планиран годишен одмор',t.planningAvailable?t.planned.vacation+' дена':notSynced],['Планирано боледување',t.planningAvailable?t.planned.sick+' дена':notSynced],
  ['Планирани празници',t.planningAvailable?t.planned.holiday+' дена':notSynced],['Планирано платено отсуство',t.planningAvailable?t.planned.paid+' дена':notSynced],
  ['Време на пат',minutesText(t.travel)],['Работа без пат',minutesText(t.workplace)],['Патувања',t.tripDetailsAvailable?String(t.tripCount):notSynced],
  ['Планирани работни часови',t.planWork===null?notSynced:minutesText(t.planWork)],['Планирани платени отсуства (часови)',t.planCredit===null?notSynced:minutesText(t.planCredit)],
  ['План за целиот период',t.monthPlan===null?notSynced:minutesText(t.monthPlan)],
  ['Недостиг во целосни недели',t.missing===null?notSynced:minutesText(t.missing)]
 ];
}
export function leaveSummary(metadata,from,to){
 if(!metadata?.leaveByYear)return [['Годишна состојба на одморот','Не е синхронизирана од телефонот.']];
 const out=[];
 for(let year=Number(from.slice(0,4));year<=Number(to.slice(0,4));year++){
  const leave=metadata.leaveByYear[String(year)];
  if(!leave||!leave.isSet){out.push(['Одмор '+year,'Годишната состојба не е внесена.']);continue;}
  out.push(['Одобрени денови '+year,String(n(leave.annual))],['Пренесени денови '+year,String(n(leave.carry))],['Искористени пред евиденцијата '+year,String(n(leave.previous))],['Искористени во евиденцијата '+year,String(n(leave.used))],['Планирани денови '+year,String(n(leave.planned))],['Преостанати денови '+year,String(n(leave.balance))],['Слободни за планирање '+year,String(n(leave.available))]);
 }
 return out;
}
export function createReport(input,from,to,metadata=null){
 validateRange(from,to);
 if(!Array.isArray(input))throw Error('Извештајот не може да се прочита. Освежи ја страницата.');
 const rows=input.filter(row=>row&&dateValid(row.day)&&row.day>=from&&row.day<=to&&row.covered!==false).map(row=>({...row})).sort((a,b)=>a.day.localeCompare(b.day));
 if(new Set(rows.map(row=>row.day)).size!==rows.length)throw Error('Има повторени дневни записи. Потребна е повторна синхронизација.');
 const warnings=[];
 if(!metadata?.asOf)warnings.push('Времето на последната синхронизација не е достапно.');
 if(!metadata||metadata.schemaVersion<2||rows.some(row=>!has(row,'trips')||!has(row,'future')||!has(row,'expected')))warnings.push('Дел од деталите не се префрлени. Отвори WFAG на телефонот и синхронизирај ги часовите.');
 if(metadata?.coverage&&to>metadata.coverage.to)warnings.push('Последната копија содржи денови до '+dayText(metadata.coverage.to)+'. Остатокот од периодот сè уште не е синхронизиран.');
 if(rows.some(row=>row.pendingTripReview))warnings.push('Има незавршен стар пат што треба да се провери во APK. Часовите се прикажани како во телефонот.');
 return {from,to,rows,metadata,warnings,totals:totals(rows,metadata,from,to),summary:summary(rows,metadata,from,to),leave:leaveSummary(metadata,from,to),trips:tripRows(rows)};
}
const reportNotes=report=>[
 'Времето на пат е дел од работните часови; не се додава повторно.',
 'Нето прекувремено = создадено прекувремено − пократки работни денови − искористени слободни денови.',
 'Платените отсуства се прикажуваат одделно од физички работените часови. Идните денови се план.',
 ...report.warnings
];
const shift=row=>row.start?row.start+'–'+row.end+(row.overnight?' (+1)':''):'—';
const fullType=row=>typeText(row)+(row.future?' · план':'');
const detailRows=report=>report.rows.filter(row=>row.scheduled!==false||!row.auto||(row.trips||[]).length);
function overtimeReason(row){
 if(typeCode(row)==='holidayWork')return 'Работа на празник: сите '+minutesText(row.worked)+' работени часови се прекувремени.';
 if(row.scheduled===false)return 'Работа во неработен ден: сите '+minutesText(row.overtime)+' работени часови се прекувремени.';
 return 'Работено '+minutesText(row.worked)+' − редовно '+minutesText(row.regular)+' = '+minutesText(row.overtime)+' создадено прекувремено.';
}
export function pdfModel(report,kind='work'){
 const t=report.totals,base={company:report.metadata?.company||'WFAG',name:report.metadata?.name||'',from:report.from,to:report.to,asOf:report.metadata?.asOf||'',details:reportNotes(report)};
 if(kind==='overtime'){
  const rows=[];
  for(const row of report.rows){
   if(!actual(row))continue;
   const note=row.note?' Белешка: '+row.note:'';
   if(n(row.overtime)>0)rows.push([dayText(row.day),shift(row),minutesText(row.worked),minutesText(row.overtime),overtimeReason(row)+note]);
   if(n(row.shortfall)>0)rows.push([dayText(row.day),'Пократок работен ден',minutesText(row.worked),'−'+minutesText(row.shortfall),'Разлика до дневниот фонд, одземена од прекувремените.'+note]);
   if(n(row.compDebit)>0)rows.push([dayText(row.day),'Слободен ден','—','−'+minutesText(row.compDebit),'Искористено од прекувремените.'+note]);
  }
  return {...base,title:'Само прекувремени',summary:[['Нето прекувремено',signedMinutes(t.overtime)],['Создадено прекувремено',minutesText(t.grossOvertime)],['Работа на празник',minutesText(t.holidayWork)],['Други прекувремени',minutesText(Math.max(0,t.grossOvertime-t.holidayWork))],['Кратки работни денови','−'+minutesText(t.shortfall)],['Искористени слободни денови','−'+minutesText(t.compTime)]],headers:['Датум','Работно време','Работено','Прекувремено','Како е пресметано / белешка'],widths:[25,39,24,29,156],rows:rows.length?rows:[['—','—','—','0:00','Нема прекувремени часови во периодот.']]};
 }
 if(kind==='travel')return {...base,title:'Работа и службен пат',summary:[['Работни часови',minutesText(t.worked)],['На пат / возење',minutesText(t.travel)],['Работа без пат',minutesText(t.workplace)],['Патувања',String(t.tripCount)],['Нето прекувремено',signedMinutes(t.overtime)]],headers:['Датум','Вид / статус','Работен ден','Работа','На пат','Без пат','Нето прекувр.','Белешка'],widths:[24,42,30,20,20,20,25,92],rows:detailRows(report).map(row=>[dayText(row.day),fullType(row),shift(row),minutesText(row.worked),minutesText(row.travel),minutesText(Math.max(0,n(row.worked)-n(row.travel))),signedMinutes(netMinutes(row)),row.note||'']),tripHeaders:['Датум на поаѓање','Час','Пристигнување','На пат','Почеток на работа','Белешка'],tripWidths:[34,20,46,28,35,110],tripRows:report.trips.map(trip=>[dayText(trip.date),trip.departure,tripArrival(trip),minutesText(trip.planned?trip.plannedMinutes:trip.travel)+(trip.planned?' (план)':trip.pending?' (во тек)':''),trip.workStart||report.metadata?.settings?.start||'—',trip.note||''])};
 return {...base,title:'Работно време',summary:[['Работни денови',String(t.workDays)],['Работени часови',minutesText(t.worked)],['Нето прекувремено',signedMinutes(t.overtime)],['Платени отсуства (часови)',minutesText(t.credit)],['Слободни денови',String(t.compDays)]],headers:['Датум','Вид / статус','Време','Работа','Редовно','Нето прекувр.','Пауза','Белешка'],widths:[24,42,30,20,20,25,20,92],rows:detailRows(report).map(row=>[dayText(row.day),fullType(row),shift(row),minutesText(row.worked),minutesText(row.regular),signedMinutes(netMinutes(row)),minutesText(row.pause),row.note||'']),extraSummary:report.summary,leave:report.leave};
}
export const dailyHeaders=['Датум','Вид ден','Почеток','Крај','Работено','Редовно','Создадено прекувр.','Минус краток ден','Минус слободен ден','Нето прекувр.','На пат','Без пат','Пауза','Платено отсуство','План работа','План платено','Статус','Белешка'];
export function dailyRow(row){return [dayText(row.day),typeText(row),row.start||'—',(row.end||'—')+(row.overnight?' (+1)':''),...['worked','regular','overtime','shortfall','compDebit'].map(key=>minutesText(row[key])),signedMinutes(netMinutes(row)),minutesText(row.travel),minutesText(Math.max(0,n(row.worked)-n(row.travel))),minutesText(row.pause),minutesText(row.credit),has(row,'planWork')?minutesText(row.planWork):'—',has(row,'planCredit')?minutesText(row.planCredit):'—',rowStatus(row),row.note||''];}
export function reportSheet(report){
 const header=['Датум','Вид','Почеток','Крај','Работено (ч)','Редовно (ч)','Нето прекувремено (ч)','На пат (ч)','Работа без пат (ч)','Пауза (ч)','Статус','Белешка','Поаѓање на пат','Пристигнување','Почеток на работа за пат','Создадено прекувремено (ч)','Кратки денови (ч)','Слободни денови (ч)','Платени отсуства (ч)','Планирани работни (ч)','Планирани платени (ч)','Дневен фонд (ч)','Белешки за пат','Паузата е платена'];
 const rows=[header];
 for(const row of report.rows){const trips=Array.isArray(row.trips)?row.trips:[];rows.push([dayText(row.day),typeText(row),row.start||'',(row.end||'')+(row.overnight?' (+1)':''),n(row.worked)/60,n(row.regular)/60,netMinutes(row)/60,n(row.travel)/60,Math.max(0,n(row.worked)-n(row.travel))/60,n(row.pause)/60,rowStatus(row),row.note||'',trips.map(t=>t.departure).join(' | '),trips.map(tripArrival).join(' | '),trips.map(t=>t.workStart||report.metadata?.settings?.start||'').join(' | '),n(row.overtime)/60,n(row.shortfall)/60,n(row.compDebit)/60,n(row.credit)/60,has(row,'planWork')?n(row.planWork)/60:'Не е синхронизирано',has(row,'planCredit')?n(row.planCredit)/60:'Не е синхронизирано',has(row,'expected')?n(row.expected)/60:'Не е синхронизирано',trips.map(t=>t.note||'').join(' | '),has(row,'pausePaid')?(row.pausePaid?'Да':'Не'):'Не е синхронизирано']);}
 const t=report.totals;
 rows.push(['ВКУПНО','','','',t.worked/60,t.regular/60,t.overtime/60,t.travel/60,t.workplace/60,t.pause/60,'Нето = создадено − кратки денови − слободни денови','','','','',t.grossOvertime/60,t.shortfall/60,t.compTime/60,t.credit/60,t.planWork===null?'':t.planWork/60,t.planCredit===null?'':t.planCredit/60,t.monthPlan===null?'':t.monthPlan/60]);
 rows.push([],['ИЗВЕШТАЈ',report.from+' — '+report.to],['Вработен',report.metadata?.name||''],['Компанија',report.metadata?.company||''],['Податоци заклучно со',report.metadata?.asOf||'Не е познато'],[],['ЦЕЛОСЕН ПРЕГЛЕД'],...report.summary,[],['ГОДИШЕН ОДМОР'],...report.leave,[],['ПАТУВАЊА'],['Датум','Поаѓање','Пристигнување','На пат (ч)','Планиран пат (ч)','Статус','Почеток на работа','Белешка']);
 for(const trip of report.trips)rows.push([dayText(trip.date),trip.departure,tripArrival(trip),n(trip.travel)/60,n(trip.plannedMinutes)/60,trip.planned?'План':trip.pending?'Во тек':'Завршен',trip.workStart||report.metadata?.settings?.start||'',trip.note||'']);
 rows.push([],['ПОЈАСНУВАЊА'],...reportNotes(report).map(text=>[text]));
 return rows;
}
export function csv(rows){
 const cell=x=>{let s=typeof x==='number'?x.toFixed(2).replace('.',','):String(x??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 return '\ufeff'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
}

// Pure rendering entry point: tests use the same font and pagination as downloads.
export function renderPdfDocument(report,kind,Pdf,fontData){
 const formatTime=value=>new Intl.DateTimeFormat('mk-MK',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Skopje'}).format(new Date(value));
 const model=pdfModel(report,kind),doc=new Pdf({orientation:'landscape',unit:'mm',format:'a4'});
 doc.addFileToVFS('WFAG.ttf',fontData);doc.addFont('WFAG.ttf','WFAG','normal');doc.setFont('WFAG','normal');
 const left=12,right=285,bottom=194;let y=34;
 const page=()=>{doc.setTextColor(17,45,53);doc.setFontSize(14);doc.text('WFAG · '+model.title,left,13);doc.setFontSize(9);doc.text(dayText(model.from)+' — '+dayText(model.to),left,20);
  doc.setFontSize(8);doc.text(doc.splitTextToSize([model.name,model.company].filter(Boolean).join(' · '),180),left,26);
  if(model.asOf)doc.text('Податоци: '+formatTime(model.asOf),right,20,{align:'right'});y=34;};
 const next=()=>{doc.addPage();page();};
 const line=(text,size=9,indent=0)=>{doc.setFontSize(size);const lines=doc.splitTextToSize(String(text||''),right-left-indent);
  for(const value of lines){if(y+5>bottom)next();doc.setFontSize(size);doc.text(value,left+indent,y);y+=5;}};
 const pairs=(title,entries)=>{if(!entries?.length)return;if(y+15>bottom)next();y+=3;line(title,11);for(const [key,value] of entries)line(key+': '+value,9);y+=3;};
 function table(headers,rows,widths){
  if(!rows?.length){line('Нема записи во овој дел.');return;}
  const scale=(right-left)/widths.reduce((a,b)=>a+b,0),w=widths.map(value=>value*scale),font=7.5,lineHeight=3.8;
  const heading=()=>{doc.setFontSize(font);const cells=headers.map((text,i)=>doc.splitTextToSize(text,w[i]-3));const h=Math.max(...cells.map(c=>c.length))*lineHeight+4;
   if(y+h+7>bottom)next();doc.setFontSize(font);doc.setFillColor(232,241,237);doc.rect(left,y-2,right-left,h,'F');let x=left;
   cells.forEach((cell,i)=>{doc.text(cell,x+1,y+1);x+=w[i];});y+=h;};
  heading();
  for(const row of rows){
   doc.setFontSize(font);const cells=headers.map((_,i)=>doc.splitTextToSize(String(row[i]??''),w[i]-3));let offset=0;const length=Math.max(1,...cells.map(c=>c.length));
   while(offset<length){
    if(y+lineHeight+3>bottom){next();heading();}
    const count=Math.max(1,Math.min(length-offset,Math.floor((bottom-y-3)/lineHeight)));let x=left;
    doc.setFontSize(font);cells.forEach((cell,i)=>{const chunk=cell.slice(offset,offset+count);if(chunk.length)doc.text(chunk,x+1,y+1);x+=w[i];});
    y+=count*lineHeight+3;doc.setDrawColor(216,229,223);doc.line(left,y-1,right,y-1);offset+=count;
    if(offset<length){next();heading();}
   }
  }
  y+=4;
 }
 page();pairs('Преглед',model.summary);
 for(const detail of model.details)line(detail,8);
 y+=4;table(model.headers,model.rows,model.widths);
 if(model.tripRows){pairs('Патувања',[]);line('Патувања',11);table(model.tripHeaders,model.tripRows,model.tripWidths);}
 if(model.extraSummary)pairs('Целосен преглед на часови и отсуства',model.extraSummary);
 if(model.leave)pairs('Годишна состојба на одморот',model.leave);
 const pages=doc.getNumberOfPages();for(let pageNumber=1;pageNumber<=pages;pageNumber++){doc.setPage(pageNumber);doc.setFontSize(8);doc.setTextColor(67,95,99);doc.text('WFAG · '+pageNumber+' / '+pages,285,203,{align:'right'});}
 return doc;
}
