const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const {stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync('script.js','utf8');
const edge=fs.readFileSync('supabase/functions/verify-session/index.ts','utf8').replace(/^import .*;$/gm,'');
const midnight=Date.parse('2027-01-01T00:00:00-04:00');
test('la fecha absoluta no cambia al tocar la pantalla o al quedar inactivo',()=>{
 let clock=midnight-3*3600000,callback,delay,closed=0,listeners={};
 const DateMock={now:()=>clock,parse:Date.parse};
 const ctx={Date:DateMock,Number,sessionStorage:{getItem:()=>new Date(midnight).toISOString()},sesionActiva:true,adminServerOffsetMs:0,adminExpiryTimer:null,detectorIniciado:false,
  setTimeout:(fn,ms)=>{callback=fn;delay=ms;return 1;},clearTimeout(){},document:{hidden:false,getElementById:()=>({classList:{contains:()=>false}}),addEventListener:(n,f)=>listeners[n]=f},
  window:{addEventListener:(n,f)=>listeners[n]=f},cerrarSesionAdmin:()=>{closed++;ctx.sesionActiva=false}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('// Programar por fecha absoluta:'),source.indexOf('// Limpiar storage temporal')),ctx);
 ctx.iniciarDetectorActividad();ctx.resetInactivityTimer();assert.equal(delay,3*3600000);
 assert.equal(listeners.click,undefined);assert.equal(listeners.keypress,undefined);
 clock+=40*60000;listeners.focus();assert.equal(closed,0);assert.equal(delay,2*3600000+20*60000);
 clock=midnight;callback();assert.equal(closed,1);
});
test('al volver de suspensión después de medianoche se cierra sin esperar otro intervalo',()=>{
 let now=midnight-1000,closed=0,listeners={};
 const ctx={Date:{now:()=>now,parse:Date.parse},Number,sessionStorage:{getItem:()=>new Date(midnight).toISOString()},sesionActiva:true,adminServerOffsetMs:0,adminExpiryTimer:null,detectorIniciado:false,setTimeout:()=>1,clearTimeout(){},document:{hidden:false,getElementById:()=>null,addEventListener:(n,fn)=>listeners[n]=fn},window:{addEventListener:(n,fn)=>listeners[n]=fn},cerrarSesionAdmin:()=>closed++};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('// Programar por fecha absoluta:'),source.indexOf('// Limpiar storage temporal')),ctx);
 ctx.iniciarDetectorActividad();ctx.resetInactivityTimer();now=midnight+5000;listeners.visibilitychange();assert.equal(closed,1);
});
function edgeFixture(now){
 let handler;const updates=[],filters=[];
 class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}}
 const client={auth:{getUser:async()=>({data:{user:{id:'5121c2ba-c8f1-40f8-8b3e-130a75f60ac5',email:'admin@example.test',email_confirmed_at:'2026-01-01'}}})},from:()=>({select(){return this},eq(k,v){filters.push([k,v]);return this},single:async()=>({data:{session_token:'fixture',device_id:'device',expires_at:new Date(midnight).toISOString()}}),update(obj){updates.push(obj);return this;}})};
 vm.runInNewContext(stripTypeScriptTypes(edge),{Request,Response,Date:Clock,Number,serve:h=>handler=h,createClient:()=>client,Deno:{env:{get:()=>''}}});
 return {handler,updates,filters};
}
const request=()=>new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({sessionToken:'fixture',deviceId:'device'})});
test('verificación antes de medianoche conserva el vencimiento aunque queden menos de 30 minutos',async()=>{
 const f=edgeFixture(midnight-5*60000),r=await f.handler(request()),body=await r.json();assert.equal(body.valid,true);assert.equal(body.expiresAt,new Date(midnight).toISOString());assert.ok(body.serverNow);
 assert.equal(f.updates.length,1);assert.equal(f.updates[0].expires_at,undefined);assert.ok(f.filters.some(([k,v])=>k==='tipo'&&v==='admin'));
});
test('verificación a medianoche deniega y marca la sesión como cerrada',async()=>{
 const f=edgeFixture(midnight),r=await f.handler(request()),body=await r.json();assert.equal(body.valid,false);assert.equal(body.reason,'SESSION_EXPIRED');assert.equal(f.updates[0].activa,false);
});
test('la restauración usa JWT auténtico y la página pide la versión nueva',()=>{
 assert.match(source,/headers:await cabecerasAdminAutenticadas\(\)/);
 assert.match(source,/supabase\.auth\.getSession\(\)/);
 assert.doesNotMatch(source,/SESSION_TIMEOUT|Sesión expirada por inactividad \(30 minutos\)/);
 assert.match(fs.readFileSync('index.html','utf8'),/script\.js\?v=[^"]+sesion-medianoche/);
});
