import {handleApi,type Env} from './api.ts';
const BROWSER_HEADERS={
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
type DeploymentEnv=Env & {ASSETS:{fetch(r:Request):Promise<Response>}};
export default {
 async fetch(r:Request,e:DeploymentEnv){
  const u=new URL(r.url);
  if(u.pathname.startsWith('/api/'))return handleApi(r,e);
  if(r.method!=='GET'&&r.method!=='HEAD')return new Response(null,{status:405});
  const out=await e.ASSETS.fetch(r),headers=new Headers(out.headers);
  for(const [k,v] of Object.entries(BROWSER_HEADERS))headers.set(k,v);
  if(u.pathname==='/'||u.pathname==='/sw.js')headers.set('Cache-Control','no-cache');
  return new Response(out.body,{status:out.status,headers});
 }
};
