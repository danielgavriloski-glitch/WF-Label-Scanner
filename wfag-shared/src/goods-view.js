const days = new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Skopje'});
const dayNumber = (date) => {
 const p=Object.fromEntries(days.formatToParts(date).map(x=>[x.type,x.value]));
 return Date.UTC(+p.year,+p.month-1,+p.day)/86400000;
};
export function pickupAgeDays(created,now=new Date()){
 const c=new Date(created);
 return created&&Number.isFinite(+c)&&Number.isFinite(+now)?Math.max(0,dayNumber(now)-dayNumber(c)):null;
}
export function pickupAgeClass(created,now){
 const age=pickupAgeDays(created,now);
 return age===null?'':age>=14?'age-red':age>=7?'age-orange':'age-green';
}
const creation=x=>Date.parse(x.created_at||x.updated_at)||0;
export const newestGoods = rows => [...rows].sort((a,b)=>creation(b)-creation(a)||String(b.id).localeCompare(String(a.id)));
