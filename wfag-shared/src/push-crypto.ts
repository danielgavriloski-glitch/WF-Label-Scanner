// RFC 8291 (aes128gcm), RFC 8292 (VAPID). Web Crypto only, including on Workers.
const utf8=(value:string)=>new TextEncoder().encode(value);
const concat=(...chunks:Uint8Array[])=>{
 const bytes=new Uint8Array(chunks.reduce((n,chunk)=>n+chunk.byteLength,0));
 let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return bytes;
};
export function encode64(data:Uint8Array){return btoa(String.fromCharCode(...data)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
export function decode64(value:unknown,length:number){
 if(typeof value!=='string'||value.length!==Math.ceil(length*8/6)||!/^[A-Za-z0-9_-]+$/.test(value))throw Error('Invalid push key');
 const bytes=Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
 if(bytes.length!==length||encode64(bytes)!==value)throw Error('Invalid push key');
 return bytes;
}
const curve={name:'ECDH',namedCurve:'P-256'};
const ecPublic=(value:Uint8Array)=>crypto.subtle.importKey('raw',value,curve,false,[]);
export async function verifyPushKeys(p256dh:unknown,auth:unknown){
 await ecPublic(decode64(p256dh,65));
 decode64(auth,16);
}
// HTTPS allowlist protects the Worker from user-chosen network destinations.
// Redirects are never followed. No external probing is needed at registration.
export function pushEndpoint(value:unknown){
 if(typeof value!=='string'||value.length>2048||!/^[!-~]+$/.test(value))throw Error('Invalid push endpoint');
 const url=new URL(value);
 const host=url.hostname;
 const provider=host==='fcm.googleapis.com'||host==='android.googleapis.com'||host==='updates.push.services.mozilla.com'||host.endsWith('.push.apple.com')||host.endsWith('.notify.windows.com')||host==='web.push.apple.com';
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash||url.pathname==='/'||!provider)throw Error('Invalid push endpoint');
 return url;
}
async function hkdf(ikm:Uint8Array,salt:Uint8Array,info:Uint8Array,n:number){
 const key=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);
 return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,n*8));
}
export async function encryptPush(payload:Uint8Array,publicKey:string,authSecret:string){
 if(payload.byteLength>3993)throw Error('Push payload too large');
 const client=decode64(publicKey,65);
 const pair=await crypto.subtle.generateKey(curve,true,['deriveBits']);
 const sender=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:await ecPublic(client)},pair.privateKey,256));
 const ikm=await hkdf(shared,decode64(authSecret,16),concat(utf8('WebPush: info'),Uint8Array.of(0),client,sender),32);
 const cek=await hkdf(ikm,salt,utf8('Content-Encoding: aes128gcm\0'),16);
 const nonce=await hkdf(ikm,salt,utf8('Content-Encoding: nonce\0'),12);
 const contentKey=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},contentKey,concat(payload,Uint8Array.of(2))));
 return concat(salt,Uint8Array.of(0,0,16,0,65),sender,encrypted);
}
const json64=(x:unknown)=>encode64(utf8(JSON.stringify(x)));
export async function importVapid(jwkText:string,subject:string){
 if(!/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$|^https:\/\/[^\s]+$/.test(subject)||subject.length>256)throw Error('Invalid VAPID subject');
 if(subject.startsWith('https:')){
  const url=new URL(subject);if(url.username||url.password||url.hostname==='localhost')throw Error('Invalid VAPID subject');
 }
 const jwk=JSON.parse(jwkText) as JsonWebKey;
 if(jwk.kty!=='EC'||jwk.crv!=='P-256'||typeof jwk.d!=='string')throw Error('Invalid VAPID key');
 decode64(jwk.d,32);
 const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const publicKey=encode64(concat(Uint8Array.of(4),decode64(jwk.x,32),decode64(jwk.y,32)));
 return {key,publicKey,subject};
}
export async function vapidHeader(vapid:Awaited<ReturnType<typeof importVapid>>,audience:string,now:number){
 const input=json64({typ:'JWT',alg:'ES256'})+'.'+json64({aud:audience,exp:Math.floor(now/1000)+3600,sub:vapid.subject});
 const sig=new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},vapid.key,utf8(input)));
 return 'vapid t='+input+'.'+encode64(sig)+', k='+vapid.publicKey;
}
