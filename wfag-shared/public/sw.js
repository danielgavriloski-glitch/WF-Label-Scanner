const cacheName='wfag-shell-3-7-8';
// Cache only the public application shell. Hours, reports, codes and goods stay out of caches.
const files=['/','/?pristap=smetkovodstvo','/?pristap=roba','/style.css','/client.js?v=wfag-3-7-8','/icon.svg','/icon-192.png','/icon-512.png','/manifest.webmanifest','/smetkovodstvo.webmanifest','/roba.webmanifest'];
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('wfag-shell-')&&k!==cacheName).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method==='GET'&&u.origin===location.origin&&files.includes(u.pathname+u.search)) e.respondWith(fetch(e.request).catch(()=>caches.match(u.pathname+u.search)));});
