import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {jsPDF} from 'jspdf';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {summary,csv,totals,createReport,pdfModel,renderPdfDocument,reportSheet,minutesText,signedMinutes,typeCode,monthBounds,validateRange,netMinutes} from '../src/accounting-report.mjs';
const require=createRequire(import.meta.url);
const Core=require('../../app/src/main/assets/core.js');
require('../../app/src/main/assets/v12-core.js');
require('../../app/src/main/assets/simple-hours.js');
const now=new Date('2026-12-04T19:00:00+01:00'),state=Core.fresh(now);
state.settings.trackStart='2025-12-29';
state.settings.name='Синтетички тест';state.settings.company='Тест компанија';
state.budgets={'2025':{annual:20,carry:2,previous:1},'2026':{annual:22,carry:3,previous:2}};
const work=(start,end,pause=0,pausePaid=true,note='')=>({type:'work',start,end,overnight:false,pause,pausePaid,note});
const leave=type=>({type,pause:0,note:''});
state.records={
 '2025-12-30':work('09:30','16:30'),
 '2025-12-31':{...work('08:00','16:00'),type:'holidayWork'},
 '2026-01-02':leave('off'),
 '2026-01-04':leave('vacation'), // Sunday vacation is not a used vacation day.
 '2026-02-01':leave('sick'), // Explicit weekend sickness remains a counted record.
 '2026-11-30':{...work('22:00','02:00'),overnight:true},
 '2026-12-01':work('08:30','18:30',30,false,'Целосна белешка: '+'а'.repeat(1000)),
 '2026-12-02':{...work('09:00','17:00',15,true),type:'holidayWork'},
 '2026-12-03':leave('vacation'),
 '2026-12-04':work('09:30','16:30'),
 '2026-12-07':leave('vacation'),
 '2026-12-08':leave('holiday'),
 '2026-12-09':leave('paid'),
 '2027-01-04':leave('vacation')
};
state.trips=[
 {id:'trip_manual',date:'2026-12-01',departure:'10:00',arrivalDate:'2026-12-01',arrival:'15:00',workStart:'08:00',note:'Детали за патот'},
 {id:'trip_overnight',date:'2026-11-30',departure:'22:00',arrivalDate:'2026-12-01',arrival:'01:00',workStart:'22:00',note:'Ноќен пат'},
 {id:'trip_future',date:'2027-01-03',departure:'10:00',arrivalDate:'2027-01-03',arrival:'16:00',workStart:'08:00',note:'Планиран пат'}
];
Core.validate(state);
const original=JSON.stringify(state);
const context={Core,window:{addEventListener(){}},document:{addEventListener(){}},setTimeout(){},URL,TextEncoder};
vm.createContext(context);
vm.runInContext(readFileSync(fileURLToPath(new URL('../../app/src/main/assets/shared-ui.js',import.meta.url)),'utf8'),context);
const transfer=JSON.parse(JSON.stringify(context.window.WFShared.packet(state,now)));
assert.equal(transfer.metadata.schemaVersion,2);
assert.ok(transfer.rows.some(row=>row.day==='2027-01-04'));
const comparisons=[
 ['2026-12-01','2026-12-31','monthly including future plan'],
 ['2026-11-27','2026-12-04','arbitrary date range and overnight'],
 ['2026-01-01','2026-12-31','annual'],
 [transfer.metadata.coverage.from,transfer.metadata.coverage.to,'entire history'],
 ['2025-12-29','2026-01-04','negative/positive balance across year'],
 ['2026-12-07','2026-12-13','future plan only']
];
for(const [from,to,label] of comparisons){
 const canonical=Core.period(state,from,to,now),report=createReport(transfer.rows,from,to,transfer.metadata),t=report.totals;
 for(const key of ['worked','regular','credit','pause','travel','workplace','workDays','grossOvertime','shortfall','compTime','compDays','overtime','monthPlan','missing','holidayWork'])assert.equal(t[key],canonical[key],label+': '+key);
 assert.deepEqual(t.counts,canonical.counts,label+': actual day counts');
 assert.deepEqual(t.planned,canonical.planned,label+': future day counts');
 assert.equal(t.tripCount,canonical.tripRows.length,label+': trip details');
 assert.equal(t.worked+t.credit,canonical.worked+canonical.credit,label+': total with leave credit');
 assert.equal(t.regular+t.credit,canonical.regular+canonical.credit,label+': regular with leave credit');
 const sheet=reportSheet(report),total=sheet.find(row=>row[0]==='ВКУПНО');
 assert.equal(total[4],canonical.worked/60,label+': numeric Excel hours');
 assert.equal(total[6],canonical.overtime/60,label+': signed Excel overtime');
 assert.equal(total[8],canonical.workplace/60,label+': travel never double counted');
 for(const row of report.rows)assert.equal(netMinutes(row),canonical.rows.find(source=>source.date===row.day).overtimeNet,label+': daily balance');
}
const midweekState=Core.fresh(now);
midweekState.settings.trackStart='2026-11-18';
midweekState.settings.weekMinutes=2700;
midweekState.records['2026-11-19']=work('09:30','15:30');
const midweekTransfer=JSON.parse(JSON.stringify(context.window.WFShared.packet(midweekState,now)));
const midweekReport=createReport(midweekTransfer.rows,'2026-11-16','2026-11-29',midweekTransfer.metadata);
assert.equal(midweekReport.totals.missing,Core.period(midweekState,'2026-11-16','2026-11-29',now).missing,'Custom weekly fund and midweek track start');
const withGap=midweekReport.rows.filter(row=>row.day!=='2026-11-19');
assert.equal(totals(withGap,midweekTransfer.metadata,'2026-11-16','2026-11-29').missing,null,'Incomplete weekly source is not invented');
const month=createReport(transfer.rows,'2026-12-01','2026-12-31',transfer.metadata);
assert.equal(month.totals.counts.vacation,1);
assert.equal(month.totals.planned.vacation,1);
assert.equal(month.totals.counts.holiday,0);
assert.equal(month.totals.planned.holiday,1);
assert.equal(month.rows.find(r=>r.day==='2026-12-01').start,'08:30');
assert.equal(month.rows.find(r=>r.day==='2026-12-01').worked,570);
assert.equal(month.rows.find(r=>r.day==='2026-12-02').worked,480);
assert.equal(month.rows.find(r=>r.day==='2026-12-01').note,state.records['2026-12-01'].note);
assert.ok(month.leave.some(([key,value])=>key==='Преостанати денови 2026'&&Number(value)===Core.leave(state,2026,now).balance));
const workPdf=pdfModel(month,'work'),travelPdf=pdfModel(month,'travel'),overtimePdf=pdfModel(month,'overtime');
assert.equal(workPdf.title,'Работно време');
assert.equal(travelPdf.title,'Работа и службен пат');
assert.equal(overtimePdf.title,'Само прекувремени');
assert.ok(workPdf.rows.some(row=>row.at(-1)===state.records['2026-12-01'].note),'PDF preserves full notes');
assert.ok(travelPdf.tripRows.some(row=>row.at(-1)==='Детали за патот'));
assert.equal(overtimePdf.rows.filter(row=>row[0]==='02.12.2026').length,1,'Holiday overtime counted once');
assert.ok(overtimePdf.rows.some(row=>row[3]==='−1:00'),'Short day deduction is explicit');
assert.equal(signedMinutes(-60),'−1:00');assert.equal(minutesText(1500),'25:00');
assert.equal(typeCode({type:'Празник'}),'holiday');assert.equal(typeCode({type:'Неработен ден – празник'}),'holiday');
const legacy=Object.fromEntries(summary([{type:'Работа на празник',worked:480,regular:0,overtime:480,credit:480,travel:60},{type:'Годишен одмор',credit:480},{type:'Работа',worked:500,regular:480,overtime:20,pause:20}]));
assert.equal(legacy['Вкупно часови'],'32:20');
assert.equal(legacy['Редовен фонд'],'24:00');
assert.equal(legacy['Прекувремено'],'+8:20');
assert.equal(legacy['Работа на празник'],'8:00');
assert.equal(legacy['Време на пат'],'1:00');
assert.equal(totals([{typeCode:'work',worked:360,overtime:0,shortfall:120},{typeCode:'off',compDebit:480}]).overtime,-600,'Unclamped negative carryover');
const legacyReport=createReport([{day:'2026-12-01',type:'Работа',worked:480,regular:480,overtime:0,travel:0,pause:0,credit:0}],'2026-12-01','2026-12-31');
assert.ok(legacyReport.warnings.length>0);
assert.equal(legacyReport.totals.monthPlan,null,'Unknown plan is not silently zero');
assert.equal(legacyReport.totals.missing,null,'Unknown weekly missing is not invented');
assert.ok(legacyReport.leave[0][1].includes('Не е синхронизирана'));
assert.throws(()=>createReport([month.rows[0],month.rows[0]],month.from,month.to,month.metadata),/повторени/);
assert.throws(()=>validateRange('2026-02-30','2026-03-01'),/датум/);
assert.throws(()=>validateRange('2026-12-04','2026-12-03'),/датум/);
assert.deepEqual(monthBounds('2024-02'),['2024-02-01','2024-02-29']);
assert.equal(csv([['=1+1','Тест;"']]),'\ufeff"\'=1+1";"Тест;"""');
assert.ok(csv([[' @SUM(A1)','+cmd','-cmd','line\nbreak',8.5]]).includes('"\' @SUM(A1)"'));
assert.ok(csv([[8.5]]).includes('"8,50"'));
const pendingState=JSON.parse(original);
pendingState.trips=[{id:'trip_pending',date:'2026-11-28',departure:'08:00',arrivalDate:'2026-11-28',arrival:'',workStart:'08:00',note:'Стар незавршен пат'}];
Core.validate(pendingState);
const pendingTransfer=JSON.parse(JSON.stringify(context.window.WFShared.packet(pendingState,now)));
const pendingReport=createReport(pendingTransfer.rows,'2026-11-28','2026-11-28',pendingTransfer.metadata);
assert.equal(pendingReport.totals.worked,0,'Past unfinished Saturday does not inflate hours');
assert.equal(pendingReport.totals.travel,0);
assert.ok(pendingReport.warnings.some(warning=>warning.includes('незавршен стар пат')));
const font=readFileSync(process.env.WFAG_FONT||'/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf').toString('base64');
for(const kind of ['work','travel','overtime']){
 const document=renderPdfDocument(month,kind,jsPDF,font),bytes=Buffer.from(document.output('arraybuffer'));
 assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
 assert.ok(bytes.length>20000,'Embedded Cyrillic font in '+kind);
 assert.ok(document.getNumberOfPages()>=(kind==='overtime'?1:2),'Full notes and rows paginate in '+kind);
 if(process.env.WFAG_REPORT_TEST_OUTPUT){mkdirSync(process.env.WFAG_REPORT_TEST_OUTPUT,{recursive:true});writeFileSync(process.env.WFAG_REPORT_TEST_OUTPUT+'/'+kind+'.pdf',bytes);}
}
if(process.env.WFAG_REPORT_TEST_OUTPUT)writeFileSync(process.env.WFAG_REPORT_TEST_OUTPUT+'/transfer.json',JSON.stringify(transfer));
assert.equal(JSON.stringify(state),original,'Reports do not alter the owner state');
console.log('Accounting parity passed: APK monthly/range/annual/all-history, signed carryover, holiday once, paid/unpaid pauses, manual start, future leave, leave balances, overnight/pending travel, full notes, three PDFs, numeric Excel, and safe CSV.');
