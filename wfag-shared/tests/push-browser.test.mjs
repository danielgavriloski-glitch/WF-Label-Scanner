import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,sep} from 'node:path';
import {chromium} from 'playwright';

const dir=resolve('dist/public');
const received=[];
const browserFixture=`
self.registration.showNotification=async (title,options)=>{
 await fetch('/probe-notification',{method:'POST',body:JSON.stringify({title,body:options.body})});
};
self.addEventListener('message',event=>{
 const push=new Event('push');
 push.data={json:()=>event.data};
 push.waitUntil=p=>event.waitUntil(p);
 self.dispatchEvent(push);
});
`;
const web=http.createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/probe-notification'&&req.method==='POST'){
  let body='';for await(const chunk of req)body+=chunk;
  received.push(JSON.parse(body));res.writeHead(204).end();return;
 }
 if(path==='/probe'){res.setHeader('Content-Type','text/html');res.end('Test controller, not WFAG');return;}
 const file=resolve(dir,'.'+(path==='/'?'/index.html':path));
 if(!file.startsWith(dir+sep)){res.writeHead(404).end();return;}
 try{
  if(path.endsWith('.js'))res.setHeader('Content-Type','text/javascript');
  else if(path==='/'||path.endsWith('.html'))res.setHeader('Content-Type','text/html');
  const content=await readFile(file);
  res.end(path==='/sw.js'?content.toString()+browserFixture:content);
 }catch{res.writeHead(404).end();}
});
await new Promise((done,reject)=>{web.once('error',reject);web.listen(0,'127.0.0.1',done);});
const origin='http://127.0.0.1:'+web.address().port;
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 const context=await browser.newContext({permissions:['notifications']});
 const app=await context.newPage();
 const control=await context.newPage();
 // The probe tab never opens the application's goods view.
 await control.goto(origin+'/probe');
 await app.goto(origin+'/?pristap=roba');
 await app.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;});
 await app.close();
 assert.ok(context.pages().every(p=>!p.url().includes('pristap=roba')));
 await control.evaluate(async()=>{
  const sw=await navigator.serviceWorker.getRegistration('/');
  sw.active.postMessage({title:'WFAG · Роба',body:'Робата е подигната.',tag:'wfag-test-closed'});
 });
 for(let i=0;i<50&&!received.length;i++)await new Promise(r=>setTimeout(r,100));
 assert.deepEqual(received,[{title:'WFAG · Роба',body:'Робата е подигната.'}]);
 console.log('Chromium: actual service worker processes a simulated push and calls the notification API with goods page closed (OS notification sink mocked).');
}finally{
 await browser?.close();await new Promise(r=>web.close(r));
}
