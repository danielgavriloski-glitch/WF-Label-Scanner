function wfProps_(){return PropertiesService.getScriptProperties();}
function wfRead_(bucket,fallback){
 const id=wfProps_().getProperty('WFAG_FILE_'+bucket);
 if(!id)return fallback;
 const url='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'?alt=media';
 const response=UrlFetchApp.fetch(url,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
 if(response.getResponseCode()!==200)throw new Error('WFAG storage read unavailable');
 return JSON.parse(response.getContentText('UTF-8'));
}
function wfWrite_(bucket,value){
 const p=wfProps_(),key='WFAG_FILE_'+bucket,old=p.getProperty(key);
 const blob=Utilities.newBlob(JSON.stringify(value),'application/json','WFAG-'+bucket+'.json');
 if(old){Drive.Files.update({},old,blob,{fields:'id'});return;}
 let parent=p.getProperty('WFAG_PRIVATE_FOLDER');
 if(!parent){
   parent=Drive.Files.create({name:'WFAG - приватни податоци',mimeType:'application/vnd.google-apps.folder'},null,{fields:'id'}).id;
   p.setProperty('WFAG_PRIVATE_FOLDER',parent);
 }
 const file=Drive.Files.create({name:'WFAG-'+bucket+'.json',mimeType:'application/json',parents:[parent]},blob,{fields:'id'});
 p.setProperty(key,file.id);
}
function wfLocked_(work){
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(5000))throw new WfError_(503,'WFAG моментално зачувува друг запис. Обиди се повторно.');
 try{return work();}finally{lock.releaseLock();}
}
