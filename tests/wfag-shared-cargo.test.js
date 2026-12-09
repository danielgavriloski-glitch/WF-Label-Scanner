const assert=require('node:assert/strict');
const cargo=require('../app/src/main/assets/cargo-core.js');
const shared=require('../app/src/main/assets/shared-cargo.js');
const t0='2026-12-03T08:00:00.000Z',t1='2026-12-04T09:00:00.000Z',t2='2026-12-04T10:00:00.000Z';
const uuid='3dde8bfc-709b-4b45-9801-8d049ed72c4e';
const pending='За подигање',picked='Подигната',cancelled='Не треба да се подига';
const remote=extra=>({id:uuid,location:'Велес · магацин',description:'Материјали',contact:'Контакт за роба',notes:'Белешка од колегата',status:pending,created_by:'synthetic@example.test',created_at:t0,updated_at:t1,deleted_at:null,...extra});
const shipment=extra=>({id:'cargo_local_1',company:'Моја фирма',goods:'Моја роба',location:'Мој магацин',notes:'Моја белешка',status:'pending',createdAt:t0,updatedAt:t1,dueDate:'2026-12-05',packages:5,pickedPackages:2,weightKg:42,documents:['doc_keep'],warehouseId:'warehouse_keep',visitIds:['visit_keep'],history:[{event:'local'}],...extra});
const log=extra=>({version:1,shipments:[shipment(extra)],history:['log history']});
function check(name,fn){fn();console.log('PASS',name);}
function frozen(value){if(value&&typeof value==='object'){Object.values(value).forEach(frozen);Object.freeze(value);}return value;}

check('web goods appear once with a safe stable local ID and complete native shape',()=>{
 const row=remote(),result=shared.merge(cargo.fresh(),[row]),s=result.log.shipments[0];
 assert.equal(result.imported,1);assert.equal(result.changed,true);assert.equal(s.id,'cargo_web_'+uuid.replace(/-/g,''));
 assert.equal(s.sharedId,uuid);assert.equal(s.company,row.location);assert.equal(s.goods,row.description);assert.equal(s.notes,row.notes);assert.equal(s.sharedContact,row.contact);
 assert.equal(s.packages,0);assert.equal(s.pickedPackages,0);assert.deepEqual(s.documents,[]);cargo.validate(result.log);
 assert.equal(shared.merge(result.log,[row]).changed,false);assert.equal(shared.merge(result.log,[row]).log.shipments.length,1);
 assert.deepEqual(shared.imports(result.log),[]);
});
check('native status patch includes exactly the known optimistic server revision',()=>{
 const own=log({status:'picked_up',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1});
 const row=remote({id:'cargo_local_1'});
 assert.deepEqual(shared.plan(own,[row]),[{id:'cargo_local_1',status:picked,expectedUpdatedAt:t1}]);
 const merged=shared.merge(own,[row]);
 assert.equal(merged.log.shipments[0].status,'picked_up');assert.equal(merged.log.shipments[0].sharedStatus,pending);assert.deepEqual(merged.patches,shared.plan(own,[row]));
});
check('first synchronization establishes a remote baseline without blind writes or fake conflict',()=>{
 const own=log({status:'delivered'}),row=remote({id:'cargo_local_1'});
 assert.deepEqual(shared.plan(own,[row]),[]);
 const result=shared.merge(own,[row]);assert.equal(result.log.shipments[0].status,'pending');assert.deepEqual(result.conflicts,[]);
 assert.equal(result.log.shipments[0].sharedStatus,pending);assert.equal(result.log.shipments[0].sharedUpdatedAt,t1);
});
check('remote status applies and every local document, package and history field survives',()=>{
 const own=log({status:'partial',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1}),before=structuredClone(own.shipments[0]);
 const result=shared.merge(own,[remote({id:'cargo_local_1',status:picked,updated_at:t2})]),s=result.log.shipments[0];
 assert.equal(s.status,'picked_up');
 for(const k of ['documents','visitIds','warehouseId','notes','packages','pickedPackages','weightKg','dueDate','company','goods','location','history','createdAt','updatedAt'])assert.deepEqual(s[k],before[k],k);
 assert.deepEqual(result.log.history,own.history);assert.equal(s.sharedUpdatedAt,t2);assert.deepEqual(result.conflicts,[]);
});
check('server advancement wins a conflict and persists the displaced local status',()=>{
 const own=log({status:'delivered',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1}),row=remote({id:'cargo_local_1',status:cancelled,updated_at:t2});
 assert.deepEqual(shared.plan(own,[row]),[]);
 const result=shared.merge(own,[row]),s=result.log.shipments[0];
 assert.equal(s.status,'cancelled');assert.equal(result.conflicts.length,1);assert.equal(s.sharedConflict.localStatus,'delivered');assert.equal(s.sharedConflict.baselineUpdatedAt,t1);assert.equal(s.sharedConflict.remoteUpdatedAt,t2);
 assert.deepEqual(s.sharedConflicts,[s.sharedConflict]);assert.deepEqual(s.documents,['doc_keep']);
 const repeated=shared.merge(result.log,[row]);assert.equal(repeated.changed,false);assert.deepEqual(repeated.conflicts,[]);
});
check('equivalent server statuses preserve delivered and partial distinctions',()=>{
 for(const [status,mapped] of [['partial',pending],['delivered',picked]]){
  const own=log({status,sharedId:'cargo_local_1',sharedStatus:mapped,sharedUpdatedAt:t1});
  const result=shared.merge(own,[remote({id:'cargo_local_1',status:mapped,updated_at:t2})]);
  assert.equal(result.log.shipments[0].status,status);assert.deepEqual(result.conflicts,[]);assert.deepEqual(shared.plan(own,[remote({id:'cargo_local_1',status:mapped})]),[]);
 }
});
check('acknowledged local edit advances baseline without conflicting or changing delivered',()=>{
 const own=log({status:'delivered',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1});
 const result=shared.merge(own,[remote({id:'cargo_local_1',status:picked,updated_at:t2})]);
 assert.equal(result.log.shipments[0].status,'delivered');assert.equal(result.log.shipments[0].sharedStatus,picked);assert.equal(result.log.shipments[0].sharedUpdatedAt,t2);assert.deepEqual(result.conflicts,[]);assert.deepEqual(result.patches,[]);
});
check('an old snapshot cannot roll back a newer saved baseline',()=>{
 const own=log({status:'cancelled',sharedId:'cargo_local_1',sharedStatus:cancelled,sharedUpdatedAt:t2});
 const result=shared.merge(own,[remote({id:'cargo_local_1',status:picked,updated_at:t1})]);
 assert.deepEqual(result.log,own);assert.equal(result.changed,false);assert.equal(result.ignoredStale,1);assert.deepEqual(result.patches,[]);
});
check('tombstone retains local history and cannot be resurrected or reimported',()=>{
 const own=log({status:'picked_up',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1});
 const result=shared.merge(own,[remote({id:'cargo_local_1',deleted_at:t2})]),s=result.log.shipments[0];
 assert.equal(s.sharedDeletedAt,t2);assert.equal(s.status,'picked_up');assert.deepEqual(s.documents,['doc_keep']);assert.deepEqual(s.visitIds,['visit_keep']);assert.equal(result.conflicts[0].reason,'server_deleted');
 assert.deepEqual(shared.imports(result.log),[]);assert.deepEqual(shared.plan(result.log,[remote({id:'cargo_local_1',updated_at:t2})]),[]);
 const later=shared.merge(result.log,[remote({id:'cargo_local_1',updated_at:t2})]);assert.deepEqual(later.log,result.log);assert.equal(later.changed,false);
});
check('unseen tombstones leave a durable marker without later resurrection',()=>{
 const result=shared.merge(cargo.fresh(),[remote({deleted_at:t2})]);
 assert.equal(result.log.shipments[0].sharedDeletedAt,t2);assert.equal(result.deleted,1);cargo.validate(result.log);
 assert.equal(shared.merge(result.log,[remote({updated_at:t2})]).changed,false);assert.deepEqual(shared.imports(result.log),[]);
});
check('imports are a strict native-only whitelist with no notes, contacts, documents or hours',()=>{
 const own=log({sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1,contact:'private',hours:{worked:500}});
 const result=shared.merge(own,[remote()]).log;
 result.shipments.push(shipment({id:'cargo_deleted',deletedAt:t2}));
 result.shipments.push(shipment({id:'cargo_removed',sharedDeletedAt:t2}));
 assert.deepEqual(shared.imports(result),[{id:'cargo_local_1',company:'Моја фирма',goods:'Моја роба',location:'Мој магацин',status:'pending',createdAt:t0}]);
});
check('long web location and full notes/contact are retained without invalid native company length',()=>{
 const row=remote({location:'А'.repeat(500),notes:'Б'.repeat(4000),contact:'В'.repeat(200)}),result=shared.merge(cargo.fresh(),[row]),s=result.log.shipments[0];
 assert.equal(s.company.length,200);assert.equal(s.location,row.location);assert.equal(s.notes,row.notes);assert.equal(s.sharedContact,row.contact);assert.equal(s.sharedDetails.location,row.location);cargo.validate(result.log);
});
check('all helpers are pure even with frozen records and conflict histories',()=>{
 const own=frozen(log({status:'delivered',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1,sharedConflicts:[{previous:'kept'}]})),rows=frozen([remote({id:'cargo_local_1',status:cancelled,updated_at:t2})]),before=JSON.stringify(own);
 shared.plan(own,rows);shared.imports(own);const result=shared.merge(own,rows);
 assert.equal(JSON.stringify(own),before);assert.equal(result.log.shipments[0].sharedConflicts.length,2);assert.deepEqual(result.log.shipments[0].sharedConflicts[0],{previous:'kept'});
});
check('malformed IDs, status, timestamps, duplicate records and oversize fields fail atomically',()=>{
 const own=frozen(log()),before=JSON.stringify(own);
 for(const invalid of [{id:'../../bad'},{status:'picked_up'},{updated_at:'2026-02-30T10:00:00Z'},{created_at:'2026-12-05T10:00:00Z'},{deleted_at:'invalid'},{notes:'x'.repeat(4001)},{contact:'x'.repeat(201)},{location:''}]){
  assert.throws(()=>shared.merge(own,[remote(invalid)]));assert.throws(()=>shared.plan(own,[remote(invalid)]));
 }
 assert.throws(()=>shared.merge(own,[remote(),remote()]));assert.throws(()=>shared.merge(own,new Array(20001).fill(remote())));assert.equal(JSON.stringify(own),before);
});
check('same revision with inconsistent remote status is treated as conflict, never overwritten blindly',()=>{
 const own=log({status:'picked_up',sharedId:'cargo_local_1',sharedStatus:pending,sharedUpdatedAt:t1}),row=remote({id:'cargo_local_1',status:cancelled});
 assert.deepEqual(shared.plan(own,[row]),[]);const result=shared.merge(own,[row]);assert.equal(result.log.shipments[0].status,'cancelled');assert.equal(result.conflicts.length,1);
});
check('server IDs cannot alias a different existing shared identity',()=>{
 const own=log({sharedId:uuid,sharedStatus:pending,sharedUpdatedAt:t1});
 assert.throws(()=>shared.merge(own,[remote({id:'cargo_local_1'})]));
 assert.throws(()=>shared.plan(own,[remote({id:'cargo_local_1'})]));
});
console.log('Shared cargo: bidirectional status sync, optimistic revisions, retained documents, durable deletion and conflict provenance verified.');
