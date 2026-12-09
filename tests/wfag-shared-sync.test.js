const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const assets=path.join(__dirname,'../app/src/main/assets');
const NOW='2026-12-04T12:00:00.000Z',T0='2026-12-03T08:00:00.000Z',T1='2026-12-04T09:00:00.000Z',T2='2026-12-04T10:00:00.000Z',T3='2026-12-04T11:00:00.000Z';
const OLD='2026-12-02T10:00:00.000Z',PENDING='За подигање',PICKED='Подигната';
const clone=value=>JSON.parse(JSON.stringify(value));
class FixedDate extends Date {
 constructor(...args){super(...(args.length?args:[NOW]));}
 static now(){return Date.parse(NOW);}
}
function shipment(id='cargo_local_1',extra={}){
 return {id,company:'SYNTHETIC GOODS COMPANY',goods:'Synthetic goods',location:'Synthetic warehouse',notes:'Local notes',
  status:'pending',createdAt:T0,updatedAt:T0,dueDate:'',packages:1,pickedPackages:0,weightKg:null,
  documents:[],warehouseId:'',visitIds:[],...extra};
}
function row(id='cargo_local_1',extra={}){
 return {id,location:'Synthetic warehouse',description:'Synthetic goods',contact:'',notes:'',status:PENDING,
  created_by:'synthetic@example.test',created_at:T0,updated_at:T1,deleted_at:null,...extra};
}
const capabilities=()=>({ok:true,status:200,hoursSnapshotVersion:2,sharedPickupsVersion:1});
function hoursAck(body){return {ok:true,status:200,committed:body.snapshot.part===body.snapshot.parts-1,revision:body.revision,processed:body.rows.length};}

function harness({shareHours=false,shareCargo=false,shipments=[],handler}={}){
 const calls=[],saved=[],messages=[],bridgeErrors=[],timers=new Map();let timerId=0;
 const store=new Map([['wfag.share.hours',shareHours?'yes':'no'],['wfag.share.cargo',shareCargo?'yes':'no'],
  ['wfag-shared-hours-sync',OLD],['wfag-shared-cargo-sync',OLD],['wfag-shared-last-sync',OLD]]);
 const context={console,URL,TextEncoder,Date:FixedDate,
  setTimeout(fn,delay){const id=++timerId;timers.set(id,{fn,delay});return id;},clearTimeout(id){timers.delete(id);},
  addEventListener(){},document:{addEventListener(){},hidden:false},
  localStorage:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,String(value)),removeItem:key=>store.delete(key)},
  persist:next=>saved.push(clone(next)),render(){},toast:message=>messages.push(String(message))};
 context.window=context;
 context.Android={hasSharedDevice:()=>true,hasPendingWfagActivation:()=>false,
  sharedDeviceRequest(id,requestPath,payload,origin,token){
   const call={path:requestPath,body:JSON.parse(payload),origin,token};calls.push(clone(call));
   // Use actual promise microtasks: edits in handlers happen while request() is
   // suspended, rather than before synchronization starts.
   Promise.resolve().then(()=>handler({...call,context,calls,saved,store})).then(response=>{
    context.WFShared.reply(id,JSON.stringify(response));
   },error=>{
    bridgeErrors.push(error);
    context.WFShared.reply(id,JSON.stringify({ok:false,status:500,error:'Synthetic bridge assertion: '+error.message}));
   });
  }};
 vm.createContext(context);
 for(const name of ['core.js','v12-core.js','simple-hours.js','cargo-core.js','shared-cargo.js'])
  vm.runInContext(fs.readFileSync(path.join(assets,name),'utf8'),context,{filename:name});
 context.state=context.Core.fresh(new FixedDate());
 context.state.settings.trackStart='2026-11-01';
 context.state.records['2026-11-18']={type:'work',start:'09:30',end:'18:30',overnight:false,pause:0,pausePaid:true,note:'Manual hours'};
 context.state.cargoLog={version:1,shipments:clone(shipments)};
 context.Core.validate(context.state);
 vm.runInContext(fs.readFileSync(path.join(assets,'shared-ui.js'),'utf8'),context,{filename:'shared-ui.js'});
 return {context,calls,saved,messages,store,timers,clean(){if(bridgeErrors.length)throw bridgeErrors[0];}};
}

test('first sync keeps a pickup made while the initial native import is in flight',async()=>{
 let server=[];
 const h=harness({shipments:[shipment()],handler:({path,body,context})=>{
  if(path==='/api/pickups/import'){
   server=body.items.map(item=>row(item.id,{location:item.location,description:item.goods,status:context.WFCargoShared.sharedStatus(item.status)}));
   const next=clone(context.state);next.cargoLog=context.WFCargo.pickup(next.cargoLog,'cargo_local_1',1);
   next.cargoLog.shipments[0].visitIds=['visit_created_during_request'];next.cargoLog.shipments[0].pickedAt=T2;
   context.persist(next);context.state=next;
   return {ok:true,processed:body.items.length};
  }
  if(path==='/api/device/pickups'&&!body.id)return {ok:true,items:clone(server),nextCursor:null};
  if(path==='/api/device/pickups'&&body.id){
   assert.equal(body.status,PICKED);assert.equal(body.updatedAt,T1);
   Object.assign(server[0],{status:body.status,updated_at:T2});
   return {ok:true,pickupStatus:body.status,updated_at:T2};
  }
  throw Error('Unexpected route '+path);
 }});
 await h.context.WFShared.syncCargo();h.clean();
 const current=h.context.state.cargoLog.shipments[0];
 assert.equal(current.status,'picked_up');assert.equal(current.pickedPackages,1);
 assert.deepEqual(clone(current.visitIds),['visit_created_during_request']);
 assert.equal(current.sharedStatus,PICKED);assert.equal(current.sharedUpdatedAt,T2);assert.equal(server[0].status,PICKED);
});

test('acknowledged status baseline survives a later failed request and preserves a newer local edit',async()=>{
 const initial=['cargo_a','cargo_b'].map(id=>shipment(id,{status:'picked_up',pickedPackages:1,sharedId:id,sharedStatus:PENDING,sharedUpdatedAt:T1}));
 const server=initial.map(item=>row(item.id));let failed=false;
 const h=harness({shipments:initial,handler:({path,body,context})=>{
  if(path==='/api/pickups/import')return {ok:true,processed:body.items.length};
  if(path==='/api/device/pickups'&&!body.id)return {ok:true,items:clone(server),nextCursor:null};
  if(body.id==='cargo_b'&&!failed){failed=true;return {ok:false,status:503,error:'Synthetic offline failure'};}
  if(path==='/api/device/pickups'&&body.id){
   const item=server.find(item=>item.id===body.id);assert.equal(body.updatedAt,item.updated_at);
   const at=item.updated_at===T1?T2:T3;Object.assign(item,{status:body.status,updated_at:at});
   if(body.id==='cargo_a'&&body.status===PICKED){
    const next=clone(context.state);next.cargoLog.shipments[0].status='pending';next.cargoLog.shipments[0].updatedAt=T2;
    next.cargoLog.shipments[0].documents=['document_added_during_request'];context.persist(next);context.state=next;
   }
   return {ok:true,pickupStatus:body.status,updated_at:at};
  }
  throw Error('Unexpected route '+path);
 }});
 await assert.rejects(h.context.WFShared.syncCargo(),/Synthetic offline failure/);h.clean();
 assert.equal(h.context.state.cargoLog.shipments[0].status,'pending');
 assert.equal(h.context.state.cargoLog.shipments[0].sharedUpdatedAt,T2);
 assert.equal(h.saved.at(-1).cargoLog.shipments[0].sharedUpdatedAt,T2,'The accepted baseline must be durable before the later request fails');
 await h.context.WFShared.syncCargo();h.clean();
 const current=h.context.state.cargoLog.shipments[0];
 assert.equal(current.status,'pending');assert.equal(current.sharedStatus,PENDING);assert.equal(server[0].status,PENDING);
 assert.deepEqual(clone(current.documents),['document_added_during_request']);assert.equal(current.sharedConflict,undefined);
});

test('accounting-only sync never invokes the goods exporter or sends cargo fields',async()=>{
 const h=harness({shareHours:true,shipments:[shipment('cargo_private',{documents:['DO_NOT_SHARE_WITH_ACCOUNTING']})],handler:({path,body})=>{
  if(path==='/api/device/status')return {ok:true,hoursSnapshotVersion:2};
  assert.equal(path,'/api/hours/sync');assert.equal(body.pickups,undefined);assert.ok(!JSON.stringify(body).includes('DO_NOT_SHARE_WITH_ACCOUNTING'));
  return hoursAck(body);
 }});
 h.context.WFCargoShared.imports=()=>{throw Error('Goods exporter must not run when goods sharing is off');};
 await h.context.WFShared.sync(true);h.clean();
 const writes=h.calls.filter(call=>call.path==='/api/hours/sync');assert.ok(writes.length>=2);
 const day=writes.flatMap(call=>call.body.rows).find(row=>row.day==='2026-11-18');
 assert.equal(day.start,'09:30');assert.equal(day.worked,540);assert.equal(day.overtime,60);
 assert.notEqual(h.store.get('wfag-shared-hours-sync'),OLD);assert.equal(h.store.get('wfag-shared-cargo-sync'),OLD);
 assert.equal(h.store.has('wfag-shared-last-error'),false);assert.ok(!h.calls.some(call=>call.path.includes('pickups')));
});

test('old backend capability preflight prevents all hours and goods writes',async()=>{
 const h=harness({shareHours:true,shareCargo:true,shipments:[shipment()],handler:({path})=>{
  assert.equal(path,'/api/device/status');return {ok:true};
 }});
 const before=JSON.stringify(h.context.state);
 await h.context.WFShared.sync(true);h.clean();
 assert.equal(h.calls.length,1);assert.equal(JSON.stringify(h.context.state),before);
 assert.equal(h.store.get('wfag-shared-hours-sync'),OLD);assert.equal(h.store.get('wfag-shared-cargo-sync'),OLD);
 assert.equal(h.store.get('wfag-shared-last-sync'),OLD);assert.ok(h.store.get('wfag-shared-last-error'));
});

test('partial hours snapshot failure preserves prior success timestamps and reports failure',async()=>{
 let parts=0;
 const h=harness({shareHours:true,handler:({path,body})=>{
  if(path==='/api/device/status')return capabilities();
  assert.equal(path,'/api/hours/sync');parts++;
  return parts===1?{ok:true,committed:false,revision:body.revision}:{ok:false,status:503,error:'Synthetic second-part failure'};
 }});
 await h.context.WFShared.sync(true);h.clean();
 assert.equal(parts,2);assert.equal(h.store.get('wfag-shared-hours-sync'),OLD);assert.equal(h.store.get('wfag-shared-last-sync'),OLD);
 assert.match(h.store.get('wfag-shared-last-error'),/Synthetic second-part failure/);
});

test('HTTP success without a committed matching hours revision is not reported as synchronized',async()=>{
 for(const mode of ['uncommitted','different-revision']){
  const h=harness({shareHours:true,handler:({path,body})=>{
   if(path==='/api/device/status')return capabilities();
   assert.equal(path,'/api/hours/sync');return {ok:true,committed:mode==='different-revision',revision:body.revision+(mode==='different-revision'?1:0)};
  }});
  await h.context.WFShared.sync(true);h.clean();
  assert.equal(h.store.get('wfag-shared-hours-sync'),OLD,mode);assert.equal(h.store.get('wfag-shared-last-sync'),OLD,mode);
  assert.ok(h.store.get('wfag-shared-last-error'),mode);
 }
});

test('stale hours response blocks automatic hours retry but goods continue and explicit retry advances revision',async()=>{
 let rejectFirst=true,serverRevision=0,hoursCalls=0,goodsReads=0;
 const h=harness({shareHours:true,shareCargo:true,handler:({path,body})=>{
  if(path==='/api/device/status')return capabilities();
  if(path==='/api/device/pickups'){assert.equal(body.id,undefined);goodsReads++;return {ok:true,items:[],nextCursor:null};}
  assert.equal(path,'/api/hours/sync');hoursCalls++;
  if(rejectFirst){rejectFirst=false;serverRevision=body.revision+100;return {ok:true,stale:true,committed:false,revision:serverRevision};}
  assert.ok(body.revision>serverRevision,'Explicit retry must exceed the observed server revision');return hoursAck(body);
 }});
 await h.context.WFShared.sync(true);h.clean();
 assert.equal(hoursCalls,1);assert.equal(goodsReads,1);assert.equal(h.store.get('wfag-shared-hours-sync'),OLD);
 assert.notEqual(h.store.get('wfag-shared-cargo-sync'),OLD);assert.equal(h.store.get('wfag-shared-last-sync'),OLD);
 assert.ok(Number(h.store.get('wfag-shared-revision'))>=serverRevision);assert.ok(h.store.get('wfag-shared-hours-error'));
 await h.context.WFShared.sync(false);h.clean();
 assert.equal(hoursCalls,1,'An automatic retry must not overwrite a newer server snapshot');assert.equal(goodsReads,2,'Goods must continue despite blocked hours');
 await h.context.WFShared.sync(true);h.clean();
 assert.ok(hoursCalls>=3);assert.equal(goodsReads,3);assert.notEqual(h.store.get('wfag-shared-hours-sync'),OLD);
 assert.equal(h.store.has('wfag-shared-hours-error'),false);assert.equal(h.store.has('wfag-shared-last-error'),false);
});

test('a failed hours transfer does not prevent goods synchronization',async()=>{
 const webId='3dde8bfc-709b-4b45-9801-8d049ed72c4e';
 const h=harness({shareHours:true,shareCargo:true,handler:({path})=>{
  if(path==='/api/device/status')return capabilities();
  if(path==='/api/hours/sync')return {ok:false,status:503,error:'Synthetic hours outage'};
  assert.equal(path,'/api/device/pickups');return {ok:true,items:[row(webId)],nextCursor:null};
 }});
 await h.context.WFShared.sync(true);h.clean();
 assert.equal(h.context.state.cargoLog.shipments[0].sharedId,webId);
 assert.equal(h.store.get('wfag-shared-hours-sync'),OLD);assert.notEqual(h.store.get('wfag-shared-cargo-sync'),OLD);
 assert.equal(h.store.get('wfag-shared-last-sync'),OLD);assert.match(h.store.get('wfag-shared-hours-error'),/Synthetic hours outage/);
 assert.equal(h.store.has('wfag-shared-cargo-error'),false);
});

test('a failed goods transfer does not undo a committed hours success',async()=>{
 const h=harness({shareHours:true,shareCargo:true,handler:({path,body})=>{
  if(path==='/api/device/status')return capabilities();
  if(path==='/api/hours/sync')return hoursAck(body);
  assert.equal(path,'/api/device/pickups');return {ok:false,status:503,error:'Synthetic goods outage'};
 }});
 await h.context.WFShared.sync(true);h.clean();
 assert.notEqual(h.store.get('wfag-shared-hours-sync'),OLD);assert.equal(h.store.get('wfag-shared-cargo-sync'),OLD);
 assert.equal(h.store.get('wfag-shared-last-sync'),OLD);assert.equal(h.store.has('wfag-shared-hours-error'),false);
 assert.match(h.store.get('wfag-shared-cargo-error'),/Synthetic goods outage/);
});

test('failed goods pagination never applies a partial remote list to local state',async()=>{
 const webId='3dde8bfc-709b-4b45-9801-8d049ed72c4e';
 const h=harness({handler:({path})=>{
  if(path==='/api/device/pickups')return {ok:true,items:[row(webId)],nextCursor:webId};
  assert.equal(path,'/api/device/pickups?after='+webId);return {ok:false,status:503,error:'Synthetic next-page failure'};
 }});
 const before=JSON.stringify(h.context.state);
 await assert.rejects(h.context.WFShared.syncCargo(),/Synthetic next-page failure/);h.clean();
 assert.equal(JSON.stringify(h.context.state),before);assert.equal(h.saved.length,0);
});

test('new worker receives Android edits, original timestamps, local delete and web pickup without losing private attachments',async()=>{
 const id='cargo_existing',idNew='cargo_added_while_offline',idWeb='3dde8bfc-709b-4b45-9801-8d049ed72c4e';
 const server=new Map([[id,row(id)],[idWeb,row(idWeb,{status:PICKED,picked_at:T0})]]);
 let extended=true;
 const h=harness({shareCargo:true,shipments:[
  shipment(id,{location:'Edited locally',goods:'Fixed goods',sharedId:id,sharedUpdatedAt:T1,sharedStatus:PENDING,sharedDraft:true,notes:'Private memo',documents:['keep-local-pdf']}),
  shipment(idNew,{status:'picked_up',pickedAt:T0,createdAt:T0})
 ],handler:({path,body})=>{
  if(path==='/api/device/status')return {...capabilities(),sharedPickupWritesVersion:extended?2:1};
  if(path==='/api/pickups/import'){
   for(const item of body.items){
    assert.ok(!('notes' in item)&&!('documents' in item)&&!('contact' in item));
    if(item.id===idNew){assert.equal(item.createdAt,T0);assert.equal(item.pickedAt,T0);}
    if(!server.has(item.id))server.set(item.id,row(item.id,{status:item.status==='picked_up'?PICKED:PENDING,picked_at:item.pickedAt||null}));
   }
   return {ok:true,processed:body.items.length};
  }
  if(path==='/api/device/pickups'&&!body.id)return {ok:true,items:[...server.values()],nextCursor:null};
  if(path==='/api/device/pickups'){
   const current=server.get(body.id);assert.equal(body.updatedAt,current.updated_at);
   if(body.operation==='edit'){assert.deepEqual(Object.keys(body).sort(),['description','id','location','operation','updatedAt']);Object.assign(current,{location:body.location,description:body.description,updated_at:T2});return {ok:true,updated_at:T2};}
   if(body.operation==='delete'){assert.equal(current.deleted_at,null);current.deleted_at=current.updated_at=T3;return {ok:true,updated_at:T3,deleted_at:T3};}
  }
  throw Error('Unexpected route '+path);
 }});
 const find=id=>h.context.state.cargoLog.shipments.find(s=>s.id===id||s.sharedId===id);
 extended=false;await h.context.WFShared.sync();h.clean();
 assert.ok(find(id).sharedDraft);assert.equal(server.get(id).location,'Synthetic warehouse');
 extended=true;await h.context.WFShared.sync();h.clean();
 assert.equal(server.get(id).location,'Edited locally');assert.equal(find(id).sharedDraft,undefined);
 assert.equal(find(idWeb).pickedAt,T0);assert.equal(find(id).notes,'Private memo');
 // A colleague edits published fields without replacing local notes, files or dates.
 Object.assign(server.get(id),{description:'Edited in web',updated_at:T3});
 await h.context.WFShared.sync();h.clean();
 assert.equal(find(id).goods,'Edited in web');assert.equal(find(id).notes,'Private memo');assert.equal(find(id).createdAt,T0);
 find(id).localDeletedAt=T3;server.get(id).updated_at=T3;
 await h.context.WFShared.sync();h.clean();
 assert.equal(find(id).sharedDeletedAt,T3);assert.deepEqual(clone(find(id).documents),['keep-local-pdf']);
 assert.ok(!h.context.WFCargoShared.imports(h.context.state.cargoLog).some(row=>row.id===id));
 const repaired=h.calls.filter(x=>x.path==='/api/pickups/import');
 assert.equal(repaired.length,2,'legacy upload plus one additional date repair; no polling reimports');
});

test('Android Java bridge forwards the goods capability and exact mutation timestamps',()=>{
 const source=fs.readFileSync(path.join(assets,'../java/mk/workfashion/personal/MainActivity.java'),'utf8');
 assert.match(source,/"hoursSnapshotVersion","sharedPickupsVersion","sharedPickupWritesVersion"/);
 assert.match(source,/new String\[\]\{"picked_at","deleted_at"\}[^\n]*response\.getString\(field\)/);
});
