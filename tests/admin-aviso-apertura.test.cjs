const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const script=fs.readFileSync(require('node:path').join(__dirname,'..','script.js'),'utf8');
const source=script.slice(script.indexOf('// El aviso usa la misma campaña'),script.indexOf('\nasync function reiniciarTodo()'));
const campaign=(pending,accepted=0,sending=0)=>({total:25,pending,accepted,sending,failed:0,expired:0,skipped:0});
async function run(answers,opts={}){
 let calls=[],alerts=[],reloads=0,updates=0,buttons=[{disabled:false},{disabled:false}],batch=0;
 const query={from(t){assert.equal(t,'configuracion');return this;},update(v){updates++;assert.equal(v.valor,true);return this;},eq(k,v){assert.equal(k,'clave');assert.equal(v,'ventas_abierta');return this;},async select(){return opts.updateFail?{error:Error('x')}:{data:[{clave:'ventas_abierta'}]};}};
 query.functions={invoke:async(n,{body})=>{assert.equal(n,'bingo-cliente-push');assert.equal(body.sessionToken,'tok');assert.equal(body.deviceId,'dev');calls.push(body.action);if(body.action==='admin_info')return {data:{subscribers:opts.zero?0:25,last:opts.pending?campaign(10):null}};if(body.action==='admin_create'){assert.match(body.title,/Nuevo sorteo/);if(opts.sendFail)return {error:Error('x')};return {data:{campaign:campaign(25)}};}if(body.action==='admin_batch'){batch++;return {data:{campaign:batch===1?campaign(5,20):campaign(0,25)}};}throw Error('unknown');}};
 const ctx={supabase:query,sessionStorage:{getItem:k=>k==='admin_session_token'?'tok':'dev'},localStorage:{getItem:()=>null},document:{getElementById:k=>buttons[k==='abrirVentasBtn'?0:1]},crypto:{randomUUID:()=> 'valid-uuid'},confirm:()=>answers.shift(),alert:s=>alerts.push(s),location:{reload:()=>reloads++},console:{error(){}}};
 vm.createContext(ctx);vm.runInContext(source,ctx);const p=ctx.abrirVentas();if(opts.concurrent)await ctx.abrirVentas();await p;return {calls,alerts,reloads,updates,buttons};
}
require('node:test')('apertura de ventas y consentimiento de notificación',async()=>{
 let r=await run([false]);assert.equal(r.updates,0);assert.deepEqual(r.calls,[]);
 r=await run([true,false]);assert.equal(r.updates,1);assert.deepEqual(r.calls,[]);assert.equal(r.reloads,1);assert.match(r.alerts[0],/No se envió/);
 r=await run([true,true],{concurrent:true});assert.equal(r.updates,1);assert.deepEqual(r.calls,['admin_info','admin_create','admin_batch','admin_batch']);assert.match(r.alerts[0],/25 aceptadas/);assert.equal(r.reloads,1);
 r=await run([true,true],{updateFail:true});assert.deepEqual(r.calls,[]);assert.equal(r.reloads,0);
 r=await run([true,true],{zero:true});assert.deepEqual(r.calls,['admin_info']);assert.match(r.alerts[0],/No hay dispositivos/);assert.equal(r.reloads,1);
 r=await run([true,true],{pending:true});assert.deepEqual(r.calls,['admin_info']);assert.match(r.alerts[0],/No se pudo confirmar el aviso/);assert.equal(r.reloads,1);
 r=await run([true,true],{sendFail:true});assert.deepEqual(r.calls,['admin_info','admin_create']);assert.match(r.alerts[0],/Ventas abiertas correctamente/);assert.equal(r.reloads,1);assert.ok(r.buttons.every(x=>!x.disabled));
 console.log('7 escenarios aprobados, sin conexión a producción.');
});
