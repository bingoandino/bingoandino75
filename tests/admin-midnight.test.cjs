const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const {stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync('script.js','utf8');
const edge=fs.readFileSync('supabase/functions/verify-session/index.ts','utf8').replace(/^import .*;$/gm,'');
const midnight=Date.parse('2027-01-01T00:00:00-04:00');
function browserFixture(){
 let clock=midnight-3*3600000,server=clock,callback,delay,closed=0,calls=0,transient=false,listeners={};
 const values=new Map([['session_expires',new Date(midnight).toISOString()],['admin_session_token','device-token']]);
 const ctx={Date:{now:()=>clock,parse:Date.parse},Number,sessionStorage:{getItem:k=>values.get(k)},sesionActiva:true,
  adminServerOffsetMs:0,adminServerAnchor:null,adminExpiryCheck:null,adminExpiryTimer:null,detectorIniciado:false,
  setTimeout:(fn,ms)=>{callback=fn;delay=ms;return 1;},clearTimeout(){},
  document:{hidden:false,getElementById:()=>({classList:{contains:()=>false}}),addEventListener:(n,f)=>listeners[n]=f},
  window:{addEventListener:(n,f)=>listeners[n]=f},
  verificarSesionAdmin:async()=>{calls++;if(transient)return null;if(server>=midnight)return false;ctx.adminServerOffsetMs=server-clock;return true;},
  cerrarSesionAdmin:async()=>{closed++;ctx.sesionActiva=false;}};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('// El reloj del dispositivo'),source.indexOf('// Limpiar storage temporal')),ctx);
 return {ctx,listeners,get delay(){return delay;},get closed(){return closed;},get calls(){return calls;},
  advance(ms){clock+=ms;server+=ms;},changeClock(ms){clock+=ms;},setServer(n){server=n;},transient(v){transient=v;},
  async tick(){callback();await new Promise(r=>setImmediate(r));},async focus(){listeners.focus();await new Promise(r=>setImmediate(r));}};
}
test('la sesión permanece válida después de 30 minutos y al volver de suspensión',async()=>{
 const f=browserFixture();f.ctx.iniciarDetectorActividad();f.ctx.resetInactivityTimer();assert.equal(f.delay,3*3600000);
 assert.equal(f.listeners.click,undefined);assert.equal(f.listeners.keypress,undefined);
 f.advance(40*60000);await f.focus();assert.equal(f.closed,0);assert.equal(f.delay,2*3600000+20*60000);
 f.setServer(midnight);await f.focus();assert.equal(f.closed,1);
});
test('un salto del reloj local no cierra prematuramente una sesión válida',async()=>{
 const f=browserFixture();f.ctx.iniciarDetectorActividad();f.ctx.resetInactivityTimer();f.changeClock(4*3600000);
 f.ctx.programarVencimientoAdmin();await new Promise(r=>setImmediate(r));assert.equal(f.calls,1);assert.equal(f.closed,0);assert.equal(f.delay,3*3600000);
});
test('una falla de red no provoca logout ni pierde el token',async()=>{
 const f=browserFixture();f.ctx.iniciarDetectorActividad();f.ctx.resetInactivityTimer();f.transient(true);
 f.advance(3*3600000);await f.tick();assert.equal(f.closed,0);assert.equal(f.delay,15000);assert.equal(f.ctx.sesionActiva,true);
 f.transient(false);await f.tick();assert.equal(f.closed,1);
});
test('el cierre automático sólo limpia localmente y no solicita logout al servidor',()=>{
 const closure=source.slice(source.indexOf('async function cerrarSesionAdmin('),source.indexOf('// ========== FUNCIÓN LOGOUT COMPATIBLE'));
 assert.match(closure,/clearAdminSession\(\)/);assert.doesNotMatch(closure,/admin-auth|fetch\(/);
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
