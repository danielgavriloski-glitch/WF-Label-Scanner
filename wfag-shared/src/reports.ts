import {isLastDayOfMonth} from './domain.ts';
const fmt=new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Skopje'});
export function monthWindow(at:Date,requested?:string){
 const bits=Object.fromEntries(fmt.formatToParts(at).map(x=>[x.type,x.value]));
 const today=bits.year+'-'+bits.month+'-'+bits.day;
 const current=today.slice(0,7),month=requested||current;
 if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||month>current)throw new Error('Невалиден месец.');
 const [y,m]=month.split('-').map(Number);
 const end=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);
 return {month,from:month+'-01',to:month===current?today:end,
   due:month===current&&isLastDayOfMonth(Number(bits.year),Number(bits.month),Number(bits.day))&&Number(bits.hour)>=12};
}
export function dueNow(at:Date,decision?:{decision:string;remind_at:string|null}|null){
 const period=monthWindow(at);
 return {...period,due:period.due&&(!decision||(decision.decision==='later'&&decision.remind_at!==null&&Date.parse(decision.remind_at)<=+at))};
}
