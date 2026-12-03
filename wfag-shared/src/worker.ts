import assets from 'wfag:assets';
import {handleApi,type Env} from './api.ts';
const BROWSER_HEADERS={
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
export default {
 async fetch(r:Request,e:Env){
  const u=new URL(r.url);
  if(u.pathname.startsWith('/api/'))return handleApi(r,e);
  if(r.method!=='GET'&&r.method!=='HEAD')return new Response(null,{status:405});
  const asset=Object.hasOwn(assets,u.pathname)&&assets[u.pathname];
  if(!asset)return new Response('Не е пронајдено.',{status:404,headers:BROWSER_HEADERS});
  const bytes=Uint8Array.from(atob(asset.data),c=>c.charCodeAt(0));
  return new Response(r.method==='HEAD'?null:bytes,{headers:{...BROWSER_HEADERS,'Content-Type':asset.mime,'Cache-Control':u.pathname==='/'||u.pathname==='/sw.js'?'no-cache':'public,max-age=300'}});
 }
};
