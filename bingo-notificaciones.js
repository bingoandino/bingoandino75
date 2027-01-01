(() => {
 'use strict';
 const btn=document.getElementById('bingo-push-toggle'),note=document.getElementById('bingo-push-status');
 const tab=document.getElementById('tab-notificaciones'),panel=document.getElementById('admin-panel');
 if(!btn||!note)return;
 const label=btn.querySelector('.inicio-etiqueta');
 let registration=null,publicKey=null,sub=null,registered=false,busy=false;
 const call=async(action,extra={})=>{
   if(!window.supabase?.functions)throw Error('Sin conexión con el servicio');
   const {data,error}=await window.supabase.functions.invoke('bingo-cliente-push',{body:{action,...extra}});
   if(error||data?.error)throw Error(data?.error||'No se pudo completar. Intenta nuevamente.');
   return data;
 };
 const keyBytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 const supported=()=>window.isSecureContext&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
 const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const standalone=()=>window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone;

 // Sólo se registra instalación detectada por el modo autónomo o appinstalled.
 // No se cuenta a todos los visitantes normales de la web.
 const INSTALL_KEY='bingo_app_installation_id_v1';
 let installationId=null,installationQueue=Promise.resolve(),observedPush=false;
 function knownInstallation(create=false){
   try{
    let id=localStorage.getItem(INSTALL_KEY);
    if(!id&&create){id=crypto.randomUUID();localStorage.setItem(INSTALL_KEY,id);}
    return id;
   }catch{return null;} // Sin almacenamiento persistente, no inflar el conteo.
 }
 function reportInstallation(observed=false,subscription=null){
   const id=installationId;if(!id)return;
   const snapshot=subscription?.toJSON()??null;
   installationQueue=installationQueue.catch(()=>{}).then(()=>call('installation',{id,observed,subscription:snapshot})).catch(()=>{});
 }
 function detectedInstallation(){
   installationId=knownInstallation(true);
   reportInstallation(false);
   if(observedPush)reportInstallation(true,registered?sub:null);
 }
 installationId=knownInstallation();
 if(standalone())detectedInstallation();
 window.addEventListener('appinstalled',detectedInstallation);
 const status=t=>{note.textContent=t;note.hidden=!t;note.style.display=t?'':'none';};
 function render(){
   btn.disabled=busy;
   if(!supported()){
    label.textContent='Activar notificaciones';
    status(ios&&!standalone()?'En iPhone o iPad, instala la app y ábrela desde la pantalla de inicio para activar avisos.':'Este navegador no admite notificaciones de la app.');
    btn.disabled=true;return;
   }
   if(Notification.permission==='denied'){
    label.textContent='Notificaciones bloqueadas';
    status('Para permitir avisos, cambia los permisos de notificaciones del navegador o de la app.');
    btn.disabled=true;return;
   }
   label.textContent=busy?'Preparando notificaciones…':registered?'Notificaciones activas · Desactivar':sub?'Completar activación':'Activar notificaciones';
   btn.setAttribute('aria-pressed',String(registered));
 }
 async function prepare(){
   if(!supported()){render();return;}
   busy=true;render();
   try{
     // No hay solicitud de permiso al entrar: sólo se prepara el servicio de recepción.
     registration=await navigator.serviceWorker.register('/bingo-client-sw.js',{scope:'/'});
     registration=await navigator.serviceWorker.ready;
     const data=await call('key');publicKey=keyBytes(data.publicKey);
     sub=await registration.pushManager.getSubscription();
     if(sub&&Notification.permission==='granted'){
       await call('subscribe',{subscription:sub.toJSON()});registered=true;
     }
     observedPush=true;
     if(standalone()||installationId)reportInstallation(true,registered?sub:null);
     status('');
   }catch{status('No se pudieron preparar los avisos. Toca el botón para reintentar.');}
   finally{busy=false;render();}
 }
 btn.addEventListener('click',async()=>{
   if(busy||!supported())return;
   if(!registration||!publicKey){await prepare();return;}
   if(Notification.permission==='denied'){render();return;}
   busy=true;render();
   try{
    if(registered&&sub){
     if(!window.confirm('¿Desactivar las notificaciones de Bingo Andino 75?'))return;
     try {await call('unsubscribe',{subscription:sub.toJSON()});}catch{}
     const removed=await sub.unsubscribe();
     if(!removed&&await registration.pushManager.getSubscription())throw Error('No se pudo desactivar.');
     registered=false;sub=null;observedPush=true;reportInstallation(true,null);status('Notificaciones desactivadas.');
    }else{
     // subscribe() desde el toque del cliente muestra la solicitud de permiso del dispositivo.
     if(!sub)sub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
     await call('subscribe',{subscription:sub.toJSON()});registered=true;observedPush=true;reportInstallation(true,sub);
     status('¡Listo! Recibirás nuestros avisos aunque cierres la app.');
    }
   }catch{status(Notification.permission==='denied'?'El permiso fue bloqueado. Puedes cambiarlo en los ajustes del dispositivo.':'No se completó la operación. Toca nuevamente para reintentar.');}
   finally{busy=false;render();}
 });
 prepare();

 if(!tab||!panel)return;
 const form=document.getElementById('bingo-push-admin-form'),count=document.getElementById('bingo-push-count'),
  installedCount=document.getElementById('bingo-install-count'),installedPush=document.getElementById('bingo-install-push'),installedNoPush=document.getElementById('bingo-install-no-push'),
  result=document.getElementById('bingo-push-admin-status'),last=document.getElementById('bingo-push-last'),
  refresh=document.getElementById('bingo-push-refresh'),resume=document.getElementById('bingo-push-resume'),
  sendBtn=document.getElementById('bingo-push-send'),testBtn=document.getElementById('bingo-push-test');
 let sending=false,lastCampaign=null,viewGeneration=0,visible=false;
 const active=()=>!panel.classList.contains('oculto')&&tab.classList.contains('active');
 const session=()=>({sessionToken:sessionStorage.getItem('admin_session_token'),deviceId:sessionStorage.getItem('device_id')||localStorage.getItem('admin_device_id')||localStorage.getItem('device_id')});
 const admin=async(action,extra={})=>{
  const s=session();if(!s.sessionToken||!s.deviceId)throw Error('Vuelve a iniciar sesión en el administrador.');
  return call(action,{...extra,...s});
 };
 function showCampaign(c){
  lastCampaign=c;resume.hidden=!c||!(c.pending||c.sending);
  resume.style.display=resume.hidden?'none':'';
  if(!c){last.textContent='Aún no hay envíos.';return;}
  last.textContent=c.title+' · '+c.total+' destinatarios · '+c.accepted+' aceptadas por el servicio · '+c.expired+' caducadas · '+c.failed+' fallidas · '+c.skipped+' omitidas · '+(c.pending+c.sending)+' pendientes.';
 }
 function showInstallations(metrics){
  installedCount.textContent=metrics?String(metrics.installed??0):'—';
  installedPush.textContent=metrics?String(metrics.with_notifications??0):'—';
  installedNoPush.textContent=metrics?String(metrics.without_notifications??0):'—';
 }
 function busyAdmin(value){sending=value;sendBtn.disabled=value;refresh.disabled=value;resume.disabled=value;testBtn.disabled=value;}
 async function info(){
  if(!active()||sending)return;
  const gen=++viewGeneration;busyAdmin(true);
  try{
   const d=await admin('admin_info');
   if(gen!==viewGeneration||!active())return;
   count.textContent=String(d.subscribers??0);showInstallations(d.installations);showCampaign(d.last);
   result.textContent='Los avisos solo se envían a dispositivos suscritos.';
  }catch(e){if(gen===viewGeneration)result.textContent=e.message;}
  finally{busyAdmin(false);}
 }
 async function deliver(id,gen){
  while(active()&&gen===viewGeneration){
   const d=await admin('admin_batch',{id}),c=d.campaign;
   if(gen!==viewGeneration||!active())return;
   showCampaign(c);
   if(!c.pending&&!c.sending){result.textContent='Envío terminado. La aceptación del servicio no garantiza que el usuario lo haya visto.';return;}
   if(!c.pending&&c.sending){result.textContent='Hay un lote en proceso. Puedes actualizar y continuar si queda pendiente.';return;}
   result.textContent='Enviando… '+(c.total-c.pending-c.sending)+' de '+c.total;
  }
 }
 testBtn.addEventListener('click',async()=>{
  if(sending||!active())return;
  if(!supported()||Notification.permission!=='granted'||!registration){result.textContent='Activa las notificaciones desde el inicio de la app en este teléfono.';return;}
  const gen=viewGeneration;busyAdmin(true);
  try{
   const current=await registration.pushManager.getSubscription();
   if(!current){result.textContent='Activa las notificaciones en este dispositivo primero.';return;}
   result.textContent='La prueba se enviará en 6 segundos. Puedes salir a la pantalla de inicio del teléfono.';
   await admin('admin_test',{subscription:current.toJSON()});
   if(gen===viewGeneration&&active())result.textContent='Prueba aceptada por el servicio. Revisa las notificaciones del teléfono.';
  }catch(e){if(gen===viewGeneration)result.textContent=e.message;}
  finally{busyAdmin(false);}
 });
 refresh.addEventListener('click',info);
 resume.addEventListener('click',async()=>{
  if(sending||!active()||!lastCampaign)return;
  const gen=viewGeneration;busyAdmin(true);
  try{await deliver(lastCampaign.id,gen);}catch(e){if(gen===viewGeneration)result.textContent=e.message;}
  finally{busyAdmin(false);}
 });
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(sending||!active())return;
  const title=form.elements.titulo.value.trim(),body=form.elements.mensaje.value.trim();
  if(!title||!body)return;
  if(lastCampaign&&(lastCampaign.pending||lastCampaign.sending)){result.textContent='Continúa primero el envío pendiente.';return;}
  if(!window.confirm('¿Enviar este anuncio a todos los dispositivos que han activado las notificaciones?'))return;
  const gen=viewGeneration;busyAdmin(true);
  try{
   const information=await admin('admin_info');if(!active()||gen!==viewGeneration)return;
   count.textContent=String(information.subscribers??0);showInstallations(information.installations);showCampaign(information.last);
   if(!information.subscribers){result.textContent='Aún no hay dispositivos suscritos. No se ha enviado nada.';return;}
   if(information.last&&(information.last.pending||information.last.sending)){result.textContent='Hay un envío pendiente. Continúalo antes de crear otro.';return;}
   const id=crypto.randomUUID();
   const d=await admin('admin_create',{id,title,body});if(gen!==viewGeneration||!active())return;
   showCampaign(d.campaign);await deliver(id,gen);
  }catch(e){if(gen===viewGeneration)result.textContent=e.message;}
  finally{busyAdmin(false);}
 });
 function update(){
  const now=active();if(now===visible)return;visible=now;
  if(now)info();else{viewGeneration++;count.textContent='—';showInstallations(null);result.textContent='';last.textContent='';lastCampaign=null;resume.hidden=true;resume.style.display='none';}
 }
 const observer=new MutationObserver(update);
 observer.observe(panel,{attributes:true,attributeFilter:['class']});observer.observe(tab,{attributes:true,attributeFilter:['class']});
 const dateParts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Caracas',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const part=type=>dateParts.find(x=>x.type===type)?.value;
 const day=part('year')+'-'+part('month')+'-'+part('day');
 if(day==='2026-12-31'||day==='2027-01-01'){
  form.elements.titulo.value='🎆 ¡Feliz Año Nuevo 2027!';
  form.elements.mensaje.value='Familia binguera, les deseamos salud, prosperidad y bendiciones. ¡Abre nuestra app y celebra con nosotros! 💜';
 }
 update();
})();
