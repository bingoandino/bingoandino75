const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const js=fs.readFileSync(path.join(root,'script.js'),'utf8');
const start=js.indexOf('// WhatsApp: conserva el clic');
const end=js.indexOf('async function cerrarVentas()',start);
assert.ok(start>=0&&end>start);
function setup({aperturas=0,contacto='No',confirms=[]}={}){
 const calls=[],warnings=[],alerts=[],prompts=['Pago no recibido',contacto];
 const sessionStorage={getItem:key=>key==='admin_session_token'?'sesion-test':key==='device_id'?'dispositivo-test':null};
 const localStorage={getItem:()=>null};
 const window={addEventListener(){},prompt(){return prompts.shift();},actualizarComprasEliminadas(){}};
 const document={addEventListener(){},createElement(){return{};}};
 const supabase={rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='rpc_estado_apertura_whatsapp')return{data:{aperturas,ultima_apertura:aperturas?'2026-12-31T14:00:00Z':null}};
  if(name==='rpc_registrar_apertura_whatsapp')return{data:{aperturas:1,ultima_apertura:'2026-12-31T14:00:00Z'}};
  if(name==='rpc_eliminar_compra_auditada')return{data:2};
  throw Error('unexpected '+name);
 }};
 let i=0;
 const confirm=message=>{warnings.push(message);return confirms.length?confirms.shift():true;};
 const alert=message=>alerts.push(message);
 const crypto={randomUUID:()=>('00000000-0000-4000-8000-'+String(++i).padStart(12,'0'))};
 const context={sessionStorage,localStorage,window,document,supabase,confirm,alert,crypto,console,
  setTimeout,clearTimeout,contarCartonesVendidos:async()=>{},obtenerMontoTotalRecaudado:async()=>{},cargarCartones:async()=>{}};
 const api=new Function(...Object.keys(context),js.slice(start,end)+'\nreturn {conectarAperturaWhatsApp,registrarAperturaWhatsApp,avisoEliminacionWhatsApp,eliminarInscripcion};')(...Object.values(context));
 return{api,calls,warnings,alerts};
}
const item={id:123,telefono:'04240000000',nombre:'Prueba',cartones:[1]};
test('el clic del enlace inicia el registro sin impedir que WhatsApp se abra',async()=>{
 const f=setup(), handlers={};const link={addEventListener:(name,fn)=>handlers[name]=fn};
 let prevented=false;f.api.conectarAperturaWhatsApp(link,item);
 handlers.click({type:'click',button:0,preventDefault(){prevented=true;}});
 await new Promise(r=>setImmediate(r));
 assert.equal(prevented,false);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'rpc_registrar_apertura_whatsapp');
 assert.equal(f.calls[0].args._id,123);assert.ok(f.calls[0].args._evento);
});
test('sin contacto: cancelar el aviso no ejecuta ninguna eliminación',async()=>{
 const f=setup({aperturas:0,contacto:'No',confirms:[false]});
 let removed=false;await f.api.eliminarInscripcion(item,{dataset:{},remove(){removed=true;}});
 assert.match(f.warnings[0],/sin contactar primero al cliente/);assert.equal(removed,false);
 assert.ok(!f.calls.some(x=>x.name==='rpc_eliminar_compra_auditada'));
});
test('sin contacto: continuar exige la confirmación y transmite No',async()=>{
 const f=setup({aperturas:0,contacto:'No',confirms:[true,true]});
 await f.api.eliminarInscripcion(item,{dataset:{},remove(){}});
 const c=f.calls.find(x=>x.name==='rpc_eliminar_compra_auditada');
 assert.ok(c);assert.equal(c.args._cliente_contactado,false);assert.equal(c.args._confirmar_aviso,true);
 assert.match(f.warnings.at(-1),/aún no le has escrito/);
});
test('un clic registrado no sustituye la declaración del operador',async()=>{
 const f=setup({aperturas:1,contacto:'No',confirms:[false]});
 await f.api.eliminarInscripcion(item,{dataset:{},remove(){}});
 assert.match(f.warnings[0],/aún no le has escrito/);assert.ok(!f.calls.some(x=>x.name==='rpc_eliminar_compra_auditada'));
 const yes=setup({aperturas:1,contacto:'Sí',confirms:[true]});
 await yes.api.eliminarInscripcion(item,{dataset:{},remove(){}});
 const c=yes.calls.find(x=>x.name==='rpc_eliminar_compra_auditada');
 assert.equal(c.args._cliente_contactado,true);assert.equal(c.args._confirmar_aviso,false);
});
test('el historial muestra apertura, fecha y confirmación separadas de si se escribió',()=>{
 const audit=fs.readFileSync(path.join(root,'admin-eliminadas.js'),'utf8');
 for(const field of ['cliente_contactado','whatsapp_aperturas','whatsapp_primera_apertura','whatsapp_ultima_apertura','aviso_sin_contacto_confirmado'])assert.ok(audit.includes(field));
 assert.match(js,/eliminar-contactar-whatsapp/);
});