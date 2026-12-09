import {drainGoodsPush,pushConfigured} from './goods-push.ts';
import {handleApi,type Env} from './api.ts';
const BROWSER_HEADERS={
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const activatePage=`<!doctype html><html lang="mk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WFAG · Поврзи го телефонот</title><script defer src="/aktiviraj.js"></script></head><body><main><h1>Поврзи го телефонот</h1><p>Потврди само ако ти го отвори овој екран од WFAG апликацијата на телефонот. Ова не префрла записи.</p><form id="owner" hidden><label>Пристап за сопственикот <input id="key" type="password" autocomplete="current-password" required></label><button>Најави се</button></form><section id="help" hidden><p>Немаш сопственички код? Копирај го барањето и прати го во твојот приватен разговор со Марк. Ова не е лозинка.</p><button type="button" id="copy-request">Копирај барање</button><label>Барање за поврзување <input id="request-link" type="url" readonly hidden></label></section><button id="allow" hidden>Потврди поврзување</button><p id="status" role="status"></p></main></body></html>`;
const activateScript=`'use strict';
const proof=new URLSearchParams(location.hash.slice(1)).get('proof')||'';
const approvalLink=location.origin+'/aktiviraj#proof='+proof;
history.replaceState(null,'',location.pathname);
const by=id=>document.getElementById(id),msg=s=>by('status').textContent=s;
const request=(url,body)=>fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
async function show(){if(!/^[a-f0-9]{64}$/.test(proof)){msg('Отвори го овој екран од WFAG апликацијата.');return;}
 try{const res=await request('/api/me'),who=res.ok?await res.json():null;
  by('owner').hidden=who?.role==='owner';by('help').hidden=who?.role==='owner';by('allow').hidden=who?.role!=='owner';
  if(who&&who.role!=='owner')msg('За поврзување е потребна сопственичка најава.');
 }catch{msg('Не можам да го отворам WFAG. Провери го интернетот.');}}
by('owner').onsubmit=async e=>{e.preventDefault();const input=by('key'),key=input.value.trim();input.value='';
 try{const res=await request('/api/login',{key});if(!res.ok){msg('Провери го пристапот за сопственикот.');return;}msg('');await show();}
 catch{msg('Не успеа најавата. Пробај повторно.');}};
by('copy-request').onclick=async()=>{if(!/^[a-f0-9]{64}$/.test(proof))return;
 try{await navigator.clipboard.writeText(approvalLink);msg('Барањето е копирано. Залепи го во приватниот чет со Марк.');}
 catch{const input=by('request-link');input.value=approvalLink;input.hidden=false;input.focus();input.select();msg('Копирај го линкот од полето.');}};
by('allow').onclick=async()=>{const button=by('allow');button.disabled=true;
 try{const res=await request('/api/device/activate',{proof});if(!res.ok)throw Error();button.hidden=true;msg('Телефонот е поврзан. Врати се во WFAG апликацијата.');}
 catch{button.disabled=false;msg('Не успеа поврзувањето. Пробај повторно.');}};
void show();`;
type DeploymentEnv=Env & {ASSETS:{fetch(r:Request):Promise<Response>}};
type Execution={waitUntil(p:Promise<unknown>):void};
const drain=(e:DeploymentEnv)=>drainGoodsPush(e).catch(()=>{console.warn('WFAG goods push dispatch failed.');});
export default {
 async scheduled(_event:unknown,e:DeploymentEnv,ctx:Execution){ctx.waitUntil(drain(e));},
 async fetch(r:Request,e:DeploymentEnv,ctx?:Execution){
  const u=new URL(r.url);
  if(u.pathname.startsWith('/api/')){
   const out=await handleApi(r,e);
   if(out.ok&&ctx&&pushConfigured(e)&&['POST','PATCH','DELETE','PUT'].includes(r.method)
    && /^\/api\/(device\/)?pickups(?:\/|$)/.test(u.pathname))ctx.waitUntil(drain(e));
   return out;
  }
  if(r.method!=='GET'&&r.method!=='HEAD')return new Response(null,{status:405});
  if(u.pathname==='/aktiviraj'||u.pathname==='/aktiviraj.js'){
   const js=u.pathname.endsWith('.js');
   return new Response(r.method==='HEAD'?null:js?activateScript:activatePage,{headers:{...BROWSER_HEADERS,'Content-Type':js?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-store'}});
  }
  const out=await e.ASSETS.fetch(r),headers=new Headers(out.headers);
  for(const [k,v] of Object.entries(BROWSER_HEADERS))headers.set(k,v);
  if(u.pathname==='/'||u.pathname==='/sw.js'||u.pathname.endsWith('.webmanifest'))headers.set('Cache-Control','no-cache');
  const role=u.searchParams.get('pristap');
  if(r.method==='GET'&&u.pathname==='/'&&out.ok&&(role==='smetkovodstvo'||role==='roba')){
   const label=role==='smetkovodstvo'?'Сметководство':'Роба';
   const html=(await out.text()).replace('/manifest.webmanifest','/'+role+'.webmanifest')
    .replace('<title>WFAG | Споделен пристап</title>','<title>WFAG | '+label+'</title>')
    .replace('<span>Споделен пристап</span>','<span>'+label+'</span>');
   return new Response(html,{status:out.status,headers});
  }
  return new Response(out.body,{status:out.status,headers});
 }
};
