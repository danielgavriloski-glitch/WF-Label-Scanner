window.WFAG_RPC=function(path,method,body) {
 return new Promise((resolve,reject)=>{
  const token=sessionStorage.getItem('wfag.gas.session')||'';
  google.script.run.withFailureHandler(()=>reject(Error('WFAG не одговори. Провери го интернетот.')))
    .withSuccessHandler(r=>{
     if(!r||!r.ok)return reject(Object.assign(Error(r&&r.error||'Грешка во WFAG.'),{status:r&&r.status}));
     const data=r.data;
     if(data&&data._session){sessionStorage.setItem('wfag.gas.session',data._session);delete data._session;}
     if(data&&data._logout)sessionStorage.removeItem('wfag.gas.session');
     resolve(data);
    }).access(path,method||'GET',body||{},token);
 });
};
