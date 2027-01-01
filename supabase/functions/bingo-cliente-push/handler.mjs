const ORIGINS=new Set(['https://bingoandino75.com','https://www.bingoandino75.com']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function endpointValid(value){
 if(typeof value!=='string'||value.length>2048)return false;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&u.pathname.length>1&&(
 /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com)$/.test(u.hostname)||
 /^[a-z0-9-]+\.push\.apple\.com$/.test(u.hostname)||/^[a-z0-9-]+\.notify\.windows\.com$/.test(u.hostname));}catch{return false;}
}
function bytes(value,length,first){
 if(typeof value!=='string'||!/^[\w-]+={0,2}$/.test(value)||value.length>100)return false;
 try{const b=atob(value.replace(/-/g,'+').replace(/_/g,'/'));return b.length===length&&(first===undefined||b.charCodeAt(0)===first);}catch{return false;}
}
export function subscriptionValid(s){return !!s&&endpointValid(s.endpoint)&&bytes(s.keys?.p256dh,65,4)&&bytes(s.keys?.auth,16);}
const q=encodeURIComponent;
const post=body=>({method:'POST',body:JSON.stringify(body)});
const patch=body=>({method:'PATCH',body:JSON.stringify(body)});
export function createHandler({api,generateKeys,send,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 const rpc=(n,body,token)=>api('rpc/'+n,post(body),token);
 async function keys(){
  let rows=await api('bingo_push_keys?singleton=eq.true&select=public_key,private_key');
  if(!rows.length){
   const k=generateKeys();
   await api('bingo_push_keys?on_conflict=singleton',{...post({singleton:true,public_key:k.publicKey,private_key:k.privateKey}),headers:{Prefer:'resolution=ignore-duplicates'}});
   rows=await api('bingo_push_keys?singleton=eq.true&select=public_key,private_key');
  }
  if(!rows[0])throw Error('No keys');return rows[0];
 }
 return async req=>{
  const origin=req.headers.get('origin')||'';
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
  if(ORIGINS.has(origin))Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'});
  const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
  if(origin&&!ORIGINS.has(origin))return json({error:'Origen no permitido'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return json({error:'Método inválido'},405);
  try{
   const raw=await req.text();if(raw.length>6500)return json({error:'Solicitud demasiado grande'},413);
   let data;try{data=JSON.parse(raw);}catch{return json({error:'Solicitud inválida'},400);}
   if(!data||typeof data!=='object')return json({error:'Solicitud inválida'},400);
   const action=data.action;
   if(action==='key'){const k=await keys();return json({publicKey:k.public_key});}
   if(action==='subscribe'||action==='unsubscribe'){
    const sub=data.subscription;if(!subscriptionValid(sub))return json({error:'Suscripción inválida'},400);
    const path='bingo_push_subscriptions?endpoint=eq.'+q(sub.endpoint)+'&auth_key=eq.'+q(sub.keys.auth);
    if(action==='unsubscribe'){
     await api(path,patch({active:false,updated_at:new Date().toISOString()}));
    }else{
     // El secreto auth del navegador prueba la posesión al actualizar un endpoint ya registrado.
     const existing=await api('bingo_push_subscriptions?endpoint=eq.'+q(sub.endpoint)+'&select=id,auth_key');
     if(existing.length){
      if(existing[0].auth_key!==sub.keys.auth)return json({error:'Suscripción inválida'},409);
      await api(path,patch({p256dh:sub.keys.p256dh,active:true,updated_at:new Date().toISOString()}));
     }else{
      await api('bingo_push_subscriptions',{...post({endpoint:sub.endpoint,p256dh:sub.keys.p256dh,auth_key:sub.keys.auth}),headers:{Prefer:'return=minimal'}});
     }
    }
    return json({ok:true});
   }
   if(action==='installation'){
    // Identificador aleatorio de la instalación, sin identidad ni datos de compra.
    if(typeof data.id!=='string'||!UUID.test(data.id)||typeof data.observed!=='boolean')return json({error:'Instalación inválida'},400);
    const sub=data.subscription;
    if(sub!=null&&(!data.observed||!subscriptionValid(sub)))return json({error:'Suscripción inválida'},400);
    await rpc('bingo_app_installation_seen',{p_id:data.id,p_observed:data.observed,p_endpoint:sub?.endpoint??null,p_auth:sub?.keys.auth??null});
    return json({ok:true});
   }
   if(!['admin_info','admin_create','admin_batch','admin_test'].includes(action))return json({error:'Acción inválida'},400);
   const token=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'')||'';
   if(!token||typeof data.sessionToken!=='string'||typeof data.deviceId!=='string'||data.sessionToken.length>1024||data.deviceId.length>256)return json({error:'Sesión no autorizada'},403);
   let allowed=false;try{allowed=await rpc('bingo_push_admin_autorizar',{p_token:data.sessionToken,p_device:data.deviceId},token);}catch{}
   if(allowed!==true)return json({error:'Sesión no autorizada'},403);
   if(action==='admin_test'){
    const sub=data.subscription;
    if(!subscriptionValid(sub))return json({error:'Activa los avisos en este dispositivo primero.'},400);
    // La prueba sólo usa la suscripción currente con su secreto de posesión.
    const rows=await api('bingo_push_subscriptions?endpoint=eq.'+q(sub.endpoint)+'&auth_key=eq.'+q(sub.keys.auth)+'&active=eq.true&select=id,endpoint,p256dh,auth_key');
    if(!rows.length||rows[0].p256dh!==sub.keys.p256dh)return json({error:'No hay una suscripción activa en este dispositivo.'},404);
    const row=rows[0],vapid=await keys();
    await wait(6000);
    try{
     await send({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth_key}},JSON.stringify({
      title:'🔔 Prueba de Bingo Andino 75',body:'¡Tus notificaciones funcionan! Toca para abrir la app.',id:'prueba-'+crypto.randomUUID(),url:'/'
     }),{subject:'mailto:bingoandino75@gmail.com',publicKey:vapid.public_key,privateKey:vapid.private_key});
    }catch(e){
     if([404,410].includes(e?.statusCode))await api('bingo_push_subscriptions?id=eq.'+q(row.id),patch({active:false,updated_at:new Date().toISOString()}));
     return json({error:'No se pudo entregar la prueba al servicio de notificaciones.'},502);
    }
    return json({ok:true});
   }
   if(action==='admin_info'){
    // El conteo exacto se obtiene con el RPC dedicado; nunca enviamos los endpoints.
    const count=await rpc('bingo_push_count',{});
    const last=await api('bingo_push_campaigns?select=id&order=created_at.desc&limit=1');
    return json({subscribers:count,installations:await rpc('bingo_app_installation_stats',{}),last:last.length?await rpc('bingo_push_summary',{p_id:last[0].id}):null});
   }
   if(!UUID.test(data.id||''))return json({error:'Envío inválido'},400);
   if(action==='admin_create'){
    const title=typeof data.title==='string'?data.title.trim():'',body=typeof data.body==='string'?data.body.trim():'';
    if(!title||title.length>80||!body||body.length>240)return json({error:'Revisa el título y el mensaje'},400);
    try{await rpc('bingo_push_create_campaign',{p_id:data.id,p_title:title,p_body:body});}
    catch{return json({error:'Hay un envío pendiente o acaba de realizarse otro. Actualiza e intenta después.'},409);}
    return json({campaign:await rpc('bingo_push_summary',{p_id:data.id})});
   }
   const campaign=await rpc('bingo_push_summary',{p_id:data.id});if(!campaign)return json({error:'Envío no encontrado'},404);
   const vapid=await keys();
   const claimed=await rpc('bingo_push_claim',{p_id:data.id});
   const payload=JSON.stringify({title:campaign.title,body:campaign.body,id:data.id,url:'/'});
   await Promise.all(claimed.map(async sub=>{
    let status='failed';
    if(!endpointValid(sub.endpoint))status='expired';
    else try{
     await send({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth_key}},payload,{subject:'mailto:bingoandino75@gmail.com',publicKey:vapid.public_key,privateKey:vapid.private_key});status='accepted';
    }catch(e){if([404,410].includes(e?.statusCode))status='expired';}
    if(status==='expired')await api('bingo_push_subscriptions?id=eq.'+q(sub.subscription_id),patch({active:false,updated_at:new Date().toISOString()}));
    await api('bingo_push_targets?campaign_id=eq.'+q(data.id)+'&subscription_id=eq.'+q(sub.subscription_id)+'&status=eq.sending',patch({status,updated_at:new Date().toISOString()}));
   }));
   return json({campaign:await rpc('bingo_push_summary',{p_id:data.id})});
  }catch{return json({error:'No se pudo completar la operación. Intenta nuevamente.'},503);}
 };
}
