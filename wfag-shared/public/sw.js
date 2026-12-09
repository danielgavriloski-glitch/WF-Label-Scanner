const cacheName='wfag-shell-goods-push-1';
// Cache only the public application shell. Hours, reports, codes and goods stay out of caches.
const files=['/','/?pristap=smetkovodstvo','/?pristap=roba','/style.css','/client.js?v=wfag-goods-push-1','/icon.svg','/icon-192.png','/icon-512.png','/manifest.webmanifest','/smetkovodstvo.webmanifest','/roba.webmanifest'];
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('wfag-shell-')&&k!==cacheName).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method==='GET'&&u.origin===location.origin&&files.includes(u.pathname+u.search)) e.respondWith(fetch(e.request).catch(()=>caches.match(u.pathname+u.search)));});

// Use the existing root worker, so push registration does not replace the offline shell.
self.addEventListener('push',event=>{
 let x={};
 try{x=event.data?.json()||{};}catch{}
 const title=typeof x.title==='string'?x.title.slice(0,100):'WFAG · Роба';
 const body=typeof x.body==='string'?x.body.slice(0,250):'Има промена во робата.';
 const tag=typeof x.tag==='string'?x.tag.slice(0,100):'wfag-goods';
 event.waitUntil(self.registration.showNotification(title,{body,tag,icon:'/icon-192.png',badge:'/icon-192.png'}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const target=new URL('/?pristap=roba',self.location.origin).href;
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=windows.find(client=>client.url===target);
  if(existing)await existing.focus();
  else await self.clients.openWindow(target);
 })());
});
