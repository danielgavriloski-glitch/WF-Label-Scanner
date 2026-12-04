const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const elements=new Map(),calls=[],keys={};
const preferences=new Map();
let linked=false,copyOk=true,portalFails=false;
const node=()=>({children:[],hidden:true,value:'',textContent:'',focus(){this.focused=true},select(){this.selected=true},append(n){this.children.push(n)},replaceChildren(){this.children=[]},fields:new Map(),querySelector(id){if(!this.fields.has(id))this.fields.set(id,node());return this.fields.get(id)}});
const get=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id)};
const context={
 window:{addEventListener(){}},document:{addEventListener(){},getElementById:get,createElement:node},setTimeout(){return 1},clearTimeout(){},URL,
 localStorage:{getItem:k=>preferences.get(k)||null,setItem:(k,v)=>preferences.set(k,v),removeItem:k=>preferences.delete(k)},showModal(){},
 Android:{
  hasSharedDevice:()=>linked,savedWfagPassword:r=>keys[r]||'',
  copyWfagRoleLink(r){calls.push(['link',r]);return true},
  copyWfagPassword(r){calls.push(['pin',r]);return copyOk;},
  sharedDeviceRequest(id,path,body){const {role}=JSON.parse(body);calls.push([path,role]);if(!portalFails)keys[role]=(role==='accountant'?'a':'b').repeat(64);queueMicrotask(()=>context.window.WFShared.reply(id,JSON.stringify(portalFails?{ok:false,error:'Нема пристап.'}:{ok:true})));},
 }
};
(async()=>{
 vm.createContext(context);
 vm.runInContext(fs.readFileSync('app/src/main/assets/shared-ui.js','utf8').replace('setTimeout(queue,1000);',''),context);
 context.window.WFShared.show();
 let [a,b]=get('wfRoleAccess').children;
 assert.match(a.querySelector('[data-login]').value,/[?]pristap=smetkovodstvo$/);
 assert.match(b.querySelector('[data-login]').value,/[?]pristap=roba$/);
 a.querySelector('[data-copy-login]').onclick();
 await a.querySelector('[data-copy-key]').onclick();
 assert.equal(get('wfActivate').focused,true);
 assert.deepEqual(calls,[['link','accountant']]);
 linked=true;context.window.WFShared.show();[a,b]=get('wfRoleAccess').children;
 portalFails=true; await b.querySelector('[data-copy-key]').onclick();
 assert.match(b.querySelector('p').textContent,/Нема пристап/);
 portalFails=false;
 await a.querySelector('[data-copy-key]').onclick();await a.querySelector('[data-copy-key]').onclick();
 copyOk=false;await b.querySelector('[data-copy-key]').onclick();
 assert.equal(b.querySelector('[data-key]').selected,true);
 assert.notEqual(a.querySelector('[data-key]').value,b.querySelector('[data-key]').value);
 assert.equal(preferences.get('wfag.share.hours'),'yes');
 assert.equal(preferences.get('wfag.share.cargo'),'yes');
 assert.deepEqual(calls,[['link','accountant'],['/api/device/password','colleague'],['/api/device/password','accountant'],['pin','accountant'],['pin','accountant'],['/api/device/password','colleague'],['pin','colleague']]);
 console.log('WFAG: two visible links, PIN requires pairing, independent roles, copy/fallback and no credential rotation on repeated copy passed');
})().catch(e=>{console.error(e);process.exitCode=1});
