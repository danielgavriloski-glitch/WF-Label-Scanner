/* Synthetic local-only UI acceptance check. Build first; never connects to WFAG production. */
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const project=path.resolve(__dirname,'../..');
const publicRoot=path.resolve(__dirname,'../dist/public');
const Core=require(path.join(project,'app/src/main/assets/core.js'));
require(path.join(project,'app/src/main/assets/v12-core.js'));
require(path.join(project,'app/src/main/assets/simple-hours.js'));
const now=new Date('2026-12-04T19:00:00+01:00'),state=Core.fresh(now);
state.settings.trackStart='2025-12-29';
state.settings.name='Синтетички тест';state.settings.company='Тест компанија';
state.budgets={'2026':{annual:22,carry:3,previous:2}};
const work=(start,end,pause=0,pausePaid=true,note='')=>({type:'work',start,end,overnight:false,pause,pausePaid,note});
state.records={
 '2026-12-01':work('08:30','18:30',30,false,'Синтетичка белешка: '+'а'.repeat(1000)),
 '2026-12-02':{...work('09:00','17:00',15,true),type:'holidayWork'},
 '2026-12-03':{type:'vacation',pause:0,note:''},
 '2026-12-04':work('09:30','16:30'),
 '2026-12-07':{type:'vacation',pause:0,note:''},
 '2027-01-04':{type:'vacation',pause:0,note:''}
};
state.trips=[{id:'trip_synthetic',date:'2026-12-01',departure:'10:00',arrivalDate:'2026-12-01',arrival:'15:00',workStart:'08:00',note:'Синтетички службен пат'}];
Core.validate(state);
const sandbox={Core,window:{addEventListener(){}},document:{addEventListener(){}},setTimeout(){},URL,TextEncoder};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(project,'app/src/main/assets/shared-ui.js'),'utf8'),sandbox);
const fixture=JSON.parse(JSON.stringify(sandbox.window.WFShared.packet(state,now)));
const errors=[],calls=[],events=[];
const codes={accountant:'a'.repeat(64),colleague:'b'.repeat(64)};
const pending={description:'Синтетичка роба',status:'За подигање',updated_at:'2026-12-04T18:00:00Z'};
let goods=[
 {...pending,id:'old-pickup',location:'Стар магацин',created_at:'2026-11-20T18:00:00Z'},
 {...pending,id:'test-pickup',location:'Тест магацин',created_at:'2026-12-04T16:00:00Z'},
 {...pending,id:'mid-pickup',location:'Среден магацин',created_at:'2026-11-27T18:00:00Z'},
];
const mime={'.js':'application/javascript','.css':'text/css','.ttf':'font/ttf','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
const server=http.createServer((request,response)=>{
 const name=new URL(request.url,'http://localhost').pathname;
 const file=path.resolve(publicRoot,'.'+(name==='/'?'/index.html':name));
 if(!file.startsWith(publicRoot+path.sep)){response.writeHead(403);response.end();return;}
 try{
  response.setHeader('content-security-policy',"default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'");
  response.setHeader('content-type',mime[path.extname(file)]||'text/html');response.end(fs.readFileSync(file));}
 catch{response.writeHead(404);response.end('Not found');}
});
let browser;
const noPageOverflow=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'Mobile page should not overflow; data tables scroll inside their containers');
async function main(){
 assert.ok(fs.existsSync(path.join(publicRoot,'client.js')),'Run npm run build before browser smoke');
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.WFAG_CHROMIUM_EXECUTABLE?{executablePath:process.env.WFAG_CHROMIUM_EXECUTABLE}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true,serviceWorkers:'block'});
 await context.addInitScript(({time})=>{
  const OriginalDate=Date;
  class FixedDate extends OriginalDate{constructor(...args){super(...(args.length?args:[time]));}static now(){return time;}}
  globalThis.Date=FixedDate;
 },{time:now.getTime()});
 // No external URL, service credentials or actual owner records are used in this test.
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin){await route.abort();throw Error('Unexpected external request: '+url.origin);}
  if(!url.pathname.startsWith('/api/')){await route.continue();return;}
  const role=request.headers()['x-wfag-role'],method=request.method(),pathname=url.pathname,headers={};
  calls.push({role,method,path:pathname});
  let status=200,body;
  const signedIn=(request.headers().cookie||'').includes('wfag-test-'+role+'=session');
  if(!['accountant','colleague'].includes(role)){status=403;body={error:'Избери ја точната апликација.'};}
  else if(pathname==='/api/login'){
   if(request.postDataJSON().key!==codes[role]){status=401;body={error:'Невалиден код.'};}
   else{headers['set-cookie']='wfag-test-'+role+'=session; Path=/; HttpOnly; SameSite=Lax';body={ok:true};}
  }else if(!signedIn){status=401;body={error:'Внеси го кодот.'};}
  else if(pathname==='/api/me')body={id:'synthetic-'+role,email:'synthetic',role};
  else if(pathname==='/api/logout'){headers['set-cookie']='wfag-test-'+role+'=; Path=/; Max-Age=0';body={ok:true};}
  else if(pathname==='/api/hours/meta'){assert.equal(role,'accountant');body=fixture.metadata;}
  else if(pathname==='/api/hours'){
   assert.equal(role,'accountant');
   const rows=fixture.rows.filter(row=>row.day>=url.searchParams.get('from')&&row.day<=url.searchParams.get('to'));
   body=url.searchParams.has('includeMetadata')?{rows,metadata:fixture.metadata}:rows;
  }else if(pathname==='/api/reports/event'){assert.equal(role,'accountant');events.push(request.postDataJSON());body={ok:true};}
  else if(pathname==='/api/reports/received'){assert.equal(role,'accountant');body=[{id:'a'.repeat(64),date_from:'2026-12-01',date_to:'2026-12-31',delivered_at:'2026-12-04T18:00:00Z'}];}
  else if(pathname.startsWith('/api/reports/received/'))body={from:'2026-12-01',to:'2026-12-31',rows:fixture.rows.filter(row=>row.day>='2026-12-01'&&row.day<='2026-12-31'),metadata:fixture.metadata};
  else if(pathname==='/api/pickups'){assert.equal(role,'colleague');body=goods;}
  else if(pathname.startsWith('/api/pickups/')&&method==='PATCH'){
   assert.equal(role,'colleague');
   const row=goods.find(x=>x.id===pathname.split('/').at(-1)),incoming=request.postDataJSON();
   assert.equal(incoming.updatedAt,row.updated_at);
   if(incoming.operation==='edit')Object.assign(row,{location:incoming.location,description:incoming.description});
   else if(incoming.status==='Подигната')Object.assign(row,{status:incoming.status,picked_at:'2026-12-04T18:45:00.000Z'});
   row.updated_at='2026-12-04T18:45:00.000Z';
   body={ok:true};
  }
  else if(pathname.startsWith('/api/pickups/')&&method==='DELETE'){assert.equal(role,'colleague');goods=goods.filter(x=>x.id!==pathname.split('/').at(-1));body={ok:true};}
  else{status=404;body={error:'Unknown synthetic route'};}
  await route.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(body)});
 });
 const account=await context.newPage();
 account.on('pageerror',error=>errors.push(error.message));
 await account.goto(origin+'/?pristap=smetkovodstvo');
 await account.getByLabel('Код за пристап').fill(codes.accountant);
 await noPageOverflow(account);
 await account.getByRole('button',{name:'Отвори WFAG · Сметководство',exact:true}).click();
 await account.locator('#pdfWork').waitFor();
 assert.equal(await account.title(),'WFAG · Сметководство');
 assert.equal(await account.locator('link[rel=manifest]').getAttribute('href'),'/smetkovodstvo.webmanifest');
 assert.equal(await account.getByRole('button',{name:'Роба',exact:true}).count(),0);
 assert.equal(await account.locator('[data-delete]').count(),0);
 await noPageOverflow(account);
 await account.locator('#reportMode').selectOption('year');
 await account.getByRole('heading',{name:'01.01.2026 — 31.12.2026',exact:true}).waitFor();
 await account.locator('#reportMode').selectOption('all');
 await account.getByRole('heading',{name:'29.12.2025 — 04.01.2027',exact:true}).waitFor();
 await account.locator('#reportMode').selectOption('range');
 await account.locator('#from').fill('2026-12-01');await account.locator('#to').fill('2026-12-04');
 await account.getByRole('button',{name:'Прикажи',exact:true}).click();
 await account.getByRole('heading',{name:'01.12.2026 — 04.12.2026',exact:true}).waitFor();
 await account.locator('#reportMode').selectOption('month');
 await account.locator('#reportMonth').fill('2026-12');
 await account.getByRole('button',{name:'Прикажи',exact:true}).click();
 await account.getByRole('heading',{name:'01.12.2026 — 31.12.2026',exact:true}).waitFor();
 for(const id of ['pdfWork','pdfTravel','pdfOvertime','xlsx','csv']){
  const pending=account.waitForEvent('download');await account.locator('#'+id).click();const download=await pending;
  assert.equal(await download.failure(),null);
  const file=await download.path();assert.ok(fs.statSync(file).size>100,'Nonempty '+id+' download');
  assert.match(download.suggestedFilename(),/^WFAG_/);
 }
 await account.getByRole('button',{name:'Примени извештаи',exact:true}).click();
 await account.locator('[data-format=travel]').waitFor();
 const saved=account.waitForEvent('download');
 await account.locator('[data-format=travel]').click();assert.equal(await (await saved).failure(),null);
 await account.getByRole('button',{name:'Часови и извештаи',exact:true}).click();
 await account.locator('#pdfWork').waitFor();
 const pickup=await context.newPage();
 pickup.on('pageerror',error=>errors.push(error.message));pickup.on('dialog',dialog=>dialog.accept());
 await pickup.goto(origin+'/?pristap=roba');
 await pickup.getByLabel('Код за пристап').fill(codes.colleague);
 await pickup.getByRole('button',{name:'Отвори WFAG · Роба',exact:true}).click();
 await pickup.getByRole('heading',{name:'Тест магацин',exact:true}).waitFor();
 assert.equal(await pickup.title(),'WFAG · Роба');
 assert.equal(await pickup.locator('link[rel=manifest]').getAttribute('href'),'/roba.webmanifest');
 assert.equal(await pickup.getByRole('button',{name:'Часови и извештаи',exact:true}).count(),0);
 await noPageOverflow(pickup);
 const cards=pickup.locator('#list article');
 assert.deepEqual(await cards.locator('h2').allTextContents(),['Тест магацин','Среден магацин','Стар магацин']);
 assert.deepEqual(await cards.locator('.badge').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).backgroundColor)),
  ['rgb(201, 242, 211)','rgb(255, 224, 166)','rgb(248, 199, 199)']);
 const editable=cards.filter({hasText:'Тест магацин'});
 await editable.getByText('Измени роба',{exact:true}).click();
 await editable.getByLabel('Од каде').fill('Променет магацин');
 await editable.getByRole('button',{name:'Зачувај промени'}).click();
 await pickup.getByRole('heading',{name:'Променет магацин',exact:true}).waitFor();
 await pickup.locator('[data-pickup=test-pickup]').selectOption('Подигната');
 await pickup.getByRole('heading',{name:'Променет магацин',exact:true}).waitFor({state:'hidden'});
 await pickup.getByLabel('Приказ').selectOption('picked');
 await pickup.getByRole('heading',{name:'Променет магацин',exact:true}).waitFor();
 assert.match(await cards.first().innerText(),/Подигнато:.*19:45/);
 await pickup.locator('[data-delete=test-pickup]').click();
 await pickup.getByText('Нема роба за овој приказ.',{exact:true}).waitFor();
 await account.reload();await account.locator('#pdfWork').waitFor();
 assert.equal(await account.getByLabel('Код за пристап').count(),0,'Accounting session remains after using goods app');
 await pickup.reload();await pickup.getByRole('heading',{name:'Роба за подигање',exact:true}).waitFor();
 assert.equal(await pickup.getByLabel('Код за пристап').count(),0,'Goods session is remembered separately');
 assert.ok(calls.every(call=>!call.path.startsWith('/api/hours')||call.role==='accountant'));
 assert.ok(calls.every(call=>!call.path.startsWith('/api/pickups')||call.role==='colleague'));
 assert.ok(events.some(event=>event.kind==='pdf')&&events.some(event=>event.kind==='excel')&&events.some(event=>event.kind==='csv'));
 assert.deepEqual(errors,[]);
 console.log('Browser smoke passed: two code apps and separate sessions, role headers, no cross-role menus/requests, month/range/year/history, three PDF/Excel/CSV downloads, received snapshots, colleague delete, mobile overflow and no JS errors.');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
 if(browser)await browser.close();
 if(server.listening)await new Promise(resolve=>server.close(resolve));
});
