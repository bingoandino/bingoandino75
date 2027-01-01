const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const {randomBytes,createECDH}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const keys=()=>{const k=createECDH('prime256v1');k.generateKeys();return {p256dh:k.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')};};
const sub={endpoint:'https://fcm.googleapis.com/fcm/send/fixture',keys:keys()};
const req=(body,origin='https://bingoandino75.com')=>new Request('https://example.org/api',{method:'POST',headers:{origin,authorization:'Bearer fixture'},body:JSON.stringify(body)});
let mod;
test('valida proveedores de push y bloquea destinos internos o arbitrarios',async()=>{
 mod=await import('../supabase/functions/bingo-cliente-push/handler.mjs');
 assert.ok(mod.subscriptionValid(sub));
 assert.ok(mod.endpointValid('https://web.push.apple.com/Q7'));
 for(const endpoint of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://fcm.googleapis.com.evil.net/x','https://fcm.googleapis.com:444/x','https://x@fcm.googleapis.com/x'])assert.equal(mod.endpointValid(endpoint),false);
 assert.equal(mod.subscriptionValid({...sub,keys:{...sub.keys,auth:'fake'}}),false);
});
test('sólo expone clave pública, autorización obligatoria, registro y desactivación',async()=>{
 mod=mod||await import('../supabase/functions/bingo-cliente-push/handler.mjs');
 const calls=[];let existing=[];
 const api=async(p,o,t)=>{calls.push([p,o,t]);if(p.startsWith('bingo_push_keys?'))return [{public_key:'PUBLIC',private_key:'SECRET'}];
 if(p.startsWith('rpc/bingo_push_admin_autorizar'))return false;
 if(p.startsWith('bingo_push_subscriptions?')&&!o?.method)return existing;
 return null;};
 const handler=mod.createHandler({api,generateKeys:()=>{},send:()=>{throw Error('must not send');}});
 const key=await handler(req({action:'key'}));assert.deepEqual(await key.json(),{publicKey:'PUBLIC'});
 assert.equal((await handler(req({action:'admin_info',sessionToken:'invalid',deviceId:'invalid'}))).status,403);
 assert.equal((await handler(req({action:'admin_create',sessionToken:'invalid',deviceId:'invalid'}))).status,403);
 assert.equal((await handler(req({action:'subscribe',subscription:sub}))).status,200);
 assert.ok(calls.some(([p,o])=>p==='bingo_push_subscriptions'&&o.method==='POST'));
 existing=[{id:'fixture',auth_key:'different'}];
 assert.equal((await handler(req({action:'subscribe',subscription:sub}))).status,409);
 assert.equal((await handler(req({action:'unsubscribe',subscription:sub}))).status,200);
 assert.ok(calls.some(([p,o])=>p.includes('auth_key=eq.')&&o.method==='PATCH'));
 assert.equal((await handler(req({action:'key'},'https://evil.example'))).status,403);
});
test('el envío autorizado procesa lotes y distingue caducadas y aceptadas',async()=>{
 mod=mod||await import('../supabase/functions/bingo-cliente-push/handler.mjs');
 const calls=[],sent=[],id='d88c5c61-3f85-4d6f-8228-55bbfa297c89';
 const jobs=[{subscription_id:'a',endpoint:sub.endpoint,p256dh:sub.keys.p256dh,auth_key:sub.keys.auth},{subscription_id:'b',endpoint:'https://fcm.googleapis.com/fcm/send/expired',p256dh:sub.keys.p256dh,auth_key:sub.keys.auth}];
 const api=async(p,o,t)=>{calls.push([p,o,t]);
 if(p==='rpc/bingo_push_admin_autorizar')return true;
 if(p==='rpc/bingo_push_summary')return {title:'Hola',body:'Feliz año'};
 if(p==='rpc/bingo_push_claim')return jobs;
 if(p.startsWith('bingo_push_keys?'))return [{public_key:'PUBLIC',private_key:'SECRET'}];
 return null;};
 const handler=mod.createHandler({api,generateKeys:()=>{},send:async(s,p)=>{sent.push(JSON.parse(p));if(s.endpoint.endsWith('expired'))throw Object.assign(Error('expired'),{statusCode:410});}});
 assert.equal((await handler(req({action:'admin_batch',id,sessionToken:'session',deviceId:'device'}))).status,200);
 assert.equal(sent.length,2);assert.equal(sent[0].url,'/');
 assert.ok(calls.some(([p,o])=>p.includes('subscription_id=eq.a')&&JSON.parse(o.body).status==='accepted'));
 assert.ok(calls.some(([p,o])=>p.includes('subscription_id=eq.b')&&JSON.parse(o.body).status==='expired'));
});
test('service worker muestra aviso y abre el inicio sin interceptar solicitudes',async()=>{
 const listeners={},display=[],opened=[];
 const self={addEventListener:(key,fn)=>listeners[key]=fn,registration:{showNotification:(title,options)=>{display.push({title,options});return Promise.resolve();}},location:{origin:'https://bingoandino75.com'},clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}};
 const source=fs.readFileSync(path.join(root,'bingo-client-sw.js'),'utf8');vm.runInNewContext(source,{self,URL});
 let work;listeners.push({data:{json:()=>({title:'Feliz 2027',body:'Abre la app',id:'abc'})},waitUntil:p=>work=p});await work;
 assert.equal(display[0].title,'Feliz 2027');assert.equal(display[0].options.data.url,'/');
 listeners.notificationclick({notification:{close(){}},waitUntil:p=>work=p});await work;assert.deepEqual(opened,['/']);
 assert.equal(listeners.fetch,undefined);
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),js=fs.readFileSync(path.join(root,'bingo-notificaciones.js'),'utf8');
 assert.match(html,/id="bingo-push-toggle"/);assert.match(html,/id="tab-notificaciones"/);
 assert.match(js,/addEventListener\('click',async/);assert.match(js,/pushManager\.subscribe/);
 assert.doesNotMatch(js,/Notification\.requestPermission\(/);
});

test('la métrica de instalaciones acepta sólo identificadores válidos y no expone suscripciones',async()=>{
 mod=mod||await import('../supabase/functions/bingo-cliente-push/handler.mjs');
 const id='d88c5c61-3f85-4d6f-8228-55bbfa297c89',calls=[];
 const stats={installed:3,with_notifications:1,without_notifications:2};
 const api=async(p,o,t)=>{calls.push([p,o,t]);if(p==='rpc/bingo_push_admin_autorizar')return true;
 if(p==='rpc/bingo_push_count')return 1;
 if(p==='rpc/bingo_app_installation_stats')return stats;
 if(p.startsWith('bingo_push_campaigns?'))return [];
 return null;};
 const handler=mod.createHandler({api,generateKeys:()=>{},send:()=>{throw Error('no delivery');}});
 assert.equal((await handler(req({action:'installation',id:'bad',observed:false}))).status,400);
 assert.equal((await handler(req({action:'installation',id,observed:false}))).status,200);
 assert.equal((await handler(req({action:'installation',id,observed:true,subscription:sub}))).status,200);
 const links=calls.filter(([p])=>p==='rpc/bingo_app_installation_seen').map(([,o])=>JSON.parse(o.body));
 assert.deepEqual(links[0],{p_id:id,p_observed:false,p_endpoint:null,p_auth:null});
 assert.equal(links[1].p_endpoint,sub.endpoint);
 const r=await handler(req({action:'admin_info',sessionToken:'session',deviceId:'device'}));assert.deepEqual((await r.json()).installations,stats);
});
test('sólo las aperturas autónomas o eventos de instalación crean el identificador persistente',async()=>{
 const source=fs.readFileSync(path.join(root,'bingo-notificaciones.js'),'utf8');
 const storage=new Map(),id='d88c5c61-3f85-4d6f-8228-55bbfa297c89';
 let creates=0;
 function boot(standalone){
  const calls=[],listeners={},label={textContent:''},btn={querySelector:()=>label,setAttribute(){},addEventListener(){}},note={style:{}};
  const document={getElementById:name=>name==='bingo-push-toggle'?btn:name==='bingo-push-status'?note:null};
  const window={isSecureContext:false,matchMedia:()=>({matches:standalone}),addEventListener:(n,fn)=>listeners[n]=fn,supabase:{functions:{invoke:async(name,args)=>{calls.push(args.body);return {data:{ok:true}};}}}};
  const localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)};
  vm.runInNewContext(source,{document,window,navigator:{userAgent:'Android',platform:'',maxTouchPoints:1},localStorage,crypto:{randomUUID:()=>{creates++;return id;}}});
  return {calls,listeners};
 }
 const tick=()=>new Promise(r=>setImmediate(r));
 const web=boot(false);await tick();assert.equal(web.calls.length,0);assert.equal(creates,0);
 const installed=boot(true);await tick();assert.equal(installed.calls[0].action,'installation');assert.equal(creates,1);
 const reopened=boot(true);await tick();assert.equal(reopened.calls[0].id,id);assert.equal(creates,1);
 web.listeners.appinstalled();await tick();assert.equal(web.calls[0].id,id);assert.equal(creates,1);
});

test('la prueba requiere un administrador y sólo envía al dispositivo que presenta su suscripción',async()=>{
 mod=mod||await import('../supabase/functions/bingo-cliente-push/handler.mjs');
 const sent=[],paths=[],waits=[];let authorized=false,found=true;
 const api=async(p,o,t)=>{paths.push(p);if(p==='rpc/bingo_push_admin_autorizar')return authorized;
 if(p.startsWith('bingo_push_subscriptions?'))return found?[{id:'device',endpoint:sub.endpoint,p256dh:sub.keys.p256dh,auth_key:sub.keys.auth}]:[];
 if(p.startsWith('bingo_push_keys?'))return [{public_key:'PUBLIC',private_key:'SECRET'}];
 return null;};
 const handler=mod.createHandler({api,generateKeys:()=>{},wait:async ms=>waits.push(ms),send:async(s,p)=>sent.push({s,p:JSON.parse(p)})});
 const body={action:'admin_test',sessionToken:'session',deviceId:'device',subscription:sub};
 assert.equal((await handler(req(body))).status,403);assert.equal(sent.length,0);
 authorized=true;found=false;assert.equal((await handler(req(body))).status,404);assert.equal(sent.length,0);
 found=true;assert.equal((await handler(req(body))).status,200);assert.equal(sent.length,1);
 assert.equal(sent[0].s.endpoint,sub.endpoint);assert.equal(sent[0].p.url,'/');assert.ok(sent[0].p.title.includes('Prueba'));
 assert.deepEqual(waits,[6000]);assert.ok(paths.some(p=>p.includes('auth_key=eq.')&&p.includes('active=eq.true')));
 assert.ok(!paths.some(p=>p.includes('bingo_push_claim')));
});
