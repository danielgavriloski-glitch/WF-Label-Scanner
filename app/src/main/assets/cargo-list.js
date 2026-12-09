(function(root,factory){
 const list=factory();
 if(typeof module==='object'&&module.exports)module.exports=list;else root.WFCargoList=list;
})(globalThis,function(){
 'use strict';
 const days=new Intl.DateTimeFormat('en',{timeZone:'Europe/Skopje',year:'numeric',month:'numeric',day:'numeric'});
 const dates=new Intl.DateTimeFormat('mk-MK',{timeZone:'Europe/Skopje',dateStyle:'medium',timeStyle:'short'});
 function calendarDay(time){
  const parts=Object.fromEntries(days.formatToParts(time).map(p=>[p.type,p.value]));
  return Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day))/86400000;
 }
 const pickupTime=value=>Number.isFinite(Date.parse(value))?dates.format(new Date(value)):'Времето не е запишано';
 const created=item=>Date.parse(item.createdAt??item.created_at);
 const order=item=>Number.isFinite(created(item))?created(item):-Infinity;
 function group(items){
  const result={pending:[],picked:[],cancelled:[]};
  for(const item of items){
   if(item.sharedDeletedAt||item.localDeletedAt||item.deleted_at)continue;
   const status=item.status;
   const key=['picked_up','delivered','Подигната'].includes(status)?'picked':
    ['cancelled','Не треба да се подига'].includes(status)?'cancelled':'pending';
   result[key].push(item);
  }
  Object.values(result).forEach(list=>list.sort((a,b)=>order(b)-order(a)||String(b.id).localeCompare(String(a.id))));
  return result;
 }
 function age(item,now=Date.now()){
  const time=created(item);
  if(!Number.isFinite(time))return null;
  const count=calendarDay(now)-calendarDay(time);
  return count>=14?'overdue':count>=7?'waiting':'new';
 }
 return {group,age,pickupTime};
});
