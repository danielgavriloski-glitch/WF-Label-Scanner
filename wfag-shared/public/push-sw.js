// WFAG web push display handler. No caching or interception of application requests.
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  const title = typeof payload.title === 'string' ? payload.title.slice(0,100) : 'WFAG · Роба';
  const body = typeof payload.body === 'string' ? payload.body.slice(0,250) : 'Има промена во робата.';
  const tag = typeof payload.tag === 'string' ? payload.tag.slice(0,100) : 'wfag-goods';
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, icon:'/icon-192.png', badge:'/icon-192.png',
    data:{url:'/?pristap=roba'}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/?pristap=roba', self.location.origin).href;
    const windows = await clients.matchAll({type:'window',includeUncontrolled:true});
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin && new URL(client.url).searchParams.get('pristap') === 'roba');
    if(existing){await existing.focus();return;}
    await clients.openWindow(target);
  })());
});
