(() => {
  'use strict';
  const panel=document.getElementById('admin-panel');
  const tab=document.getElementById('tab-eliminadas');
  const form=document.getElementById('eliminadas-form');
  if (!panel || !tab || !form) return;
  const status=document.getElementById('eliminadas-status');
  const list=document.getElementById('eliminadas-resultados');
  const prev=document.getElementById('eliminadas-anterior');
  const next=document.getElementById('eliminadas-siguiente');
  const submit=form.querySelector('[type="submit"]');
  const sesion=()=>({
    _session_token:sessionStorage.getItem('admin_session_token'),
    _device_id:sessionStorage.getItem('device_id')||localStorage.getItem('admin_device_id')||localStorage.getItem('device_id')
  });
  const activa=()=>!panel.classList.contains('oculto')&&tab.classList.contains('active');
  let generation=0,page=0,query='',lastActive=false,purgePromise=null;
  function clear(){
    generation++;list.replaceChildren();status.textContent='';prev.hidden=next.hidden=true;
    submit.disabled=prev.disabled=next.disabled=false;page=0;query='';
  }
  function line(card,title,value){
    const p=document.createElement('p'),label=document.createElement('strong');label.textContent=title+' · ';
    p.append(label,document.createTextNode(value==null||value===''?'No registrado':String(value)));card.append(p);
  }
  function cardFor(row,gen){
    const card=document.createElement('article');card.className='historial-card';
    const heading=document.createElement('h4');heading.textContent=row.nombre||'Sin nombre';card.append(heading);
    line(card,'Sorteo',row.sorteo);line(card,'Eliminada',new Date(row.fecha).toLocaleString('es-VE',{timeZone:'America/Caracas'}));
    line(card,'Cédula',row.cedula);line(card,'Teléfono',row.telefono);
    line(card,'Cartones',Array.isArray(row.cartones)?row.cartones.join(', '):row.cartones);
    line(card,'Monto',row.monto==null?null:row.monto+' Bs');line(card,'Referencia',row.referencia);
    line(card,'Estado anterior',row.estado);line(card,'Motivo',row.motivo);
    line(card,'¿Se le escribió al cliente?',row.cliente_contactado===true?'Sí':row.cliente_contactado===false?'No':'No registrado');
    line(card,'Apertura desde WhatsApp del administrador',row.whatsapp_aperturas==null?'Control no disponible en este registro':row.whatsapp_aperturas>0?'Sí · '+row.whatsapp_aperturas+(row.whatsapp_aperturas===1?' apertura':' aperturas'):'No registrada');
    if(row.whatsapp_primera_apertura)line(card,'Primera apertura',new Date(row.whatsapp_primera_apertura).toLocaleString('es-VE',{timeZone:'America/Caracas'}));
    if(row.whatsapp_ultima_apertura&&row.whatsapp_ultima_apertura!==row.whatsapp_primera_apertura)line(card,'Última apertura',new Date(row.whatsapp_ultima_apertura).toLocaleString('es-VE',{timeZone:'America/Caracas'}));
    if(row.whatsapp_ultimo_dispositivo)line(card,'Dispositivo de la última apertura',row.whatsapp_ultimo_dispositivo);
    if(row.aviso_sin_contacto_confirmado===true)line(card,'Advertencia de contacto','Confirmada antes de eliminar');
    line(card,'Cuenta',row.correo);line(card,'Dispositivo',row.dispositivo);
    line(card,'N.º de registro',row.id);
    if(row.comprobante){
      const button=document.createElement('button');button.type='button';button.className='btn-admin';button.textContent='Ver comprobante';
      button.onclick=async()=>{
        button.disabled=true;button.textContent='Cargando…';
        try{
          const token=sesion()._session_token;
          const {data,error}=await window.supabase.storage.from('comprobantes').createSignedUrl(row.comprobante,120);
          if(error||!data?.signedUrl)throw error||new Error('No disponible');
          if(gen!==generation||!activa()||token!==sesion()._session_token)return;
          const url=new URL(data.signedUrl);
          if(url.protocol!=='https:'||url.hostname!=='dbkixcpwirjwjvjintkr.supabase.co')throw new Error('URL no válida');
          const a=document.createElement('a');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Abrir comprobante';
          const img=document.createElement('img');img.src=url.href;img.alt='Comprobante de la compra eliminada';
          img.onerror=()=>{img.remove();a.textContent='No se pudo cargar la vista. Vuelve a consultar.';};
          card.append(a,img);button.remove();
        }catch(e){if(gen===generation){button.textContent='Reintentar comprobante';button.disabled=false;}}
      };
      card.append(button);
    }
    return card;
  }
  async function search(target){
    const args=sesion();
    if(!args._session_token||!args._device_id){clear();status.textContent='Vuelve a entrar al administrador.';return;}
    const gen=++generation;submit.disabled=prev.disabled=next.disabled=true;list.replaceChildren();
    status.textContent='Consultando compras eliminadas…';
    try{
      const {data,error}=await window.supabase.rpc('rpc_consultar_compras_eliminadas',{...args,_texto:query,_pagina:target});
      if(gen!==generation||!activa()||sesion()._session_token!==args._session_token)return;
      if(error)throw error;
      page=target;
      for(const row of data.registros||[])list.append(cardFor(row,gen));
      status.textContent=data.total?data.total+' compras eliminadas · Página '+(page+1)+' de '+Math.ceil(data.total/50):'No hay compras eliminadas para esta búsqueda.';
      prev.hidden=page===0;next.hidden=(page+1)*50>=data.total;
    }catch(error){
      if(gen!==generation)return;
      status.textContent=error?.code==='42501'?'Tu sesión no tiene permiso o venció. Vuelve a entrar.':'No se pudo consultar. Intenta nuevamente.';
      prev.hidden=next.hidden=true;
    }finally{if(gen===generation)submit.disabled=prev.disabled=next.disabled=false;}
  }
  form.addEventListener('submit',e=>{e.preventDefault();query=form.elements.texto.value.trim();search(0);});
  prev.onclick=()=>search(page-1);next.onclick=()=>search(page+1);
  window.actualizarComprasEliminadas=()=>{if(activa())search(0);};
  // Borra físicamente únicamente los comprobantes cuyo historial ya expiró.
  // Las rutas pendientes sobreviven a errores de conexión y se reintentan al entrar.
  window.purgarComprobantesEliminados=()=>{
    if(purgePromise)return purgePromise;
    const args=sesion();
    if(!args._session_token||!args._device_id||!window.supabase)return Promise.resolve();
    purgePromise=(async()=>{
      let previous='';
      for(let i=0;i<10;i++){
        if(args._session_token!==sesion()._session_token)return;
        const {data,error}=await window.supabase.rpc('rpc_purgar_comprobantes_eliminados',args);
        if(error)throw error;
        if(!Array.isArray(data)||!data.length)return;
        const fingerprint=JSON.stringify(data);
        if(fingerprint===previous)return;
        previous=fingerprint;
        const result=await window.supabase.storage.from('comprobantes').remove(data);
        if(result.error)throw result.error;
      }
    })().finally(()=>{purgePromise=null;});
    return purgePromise;
  };
  function update(){
    const visible=activa();
    if(visible&&!lastActive){query=form.elements.texto.value.trim();search(0);}
    if(!visible&&lastActive){clear();form.reset();}
    lastActive=visible;
    if(panel.classList.contains('oculto')){clear();form.reset();}
  }
  let panelVisible=!panel.classList.contains('oculto');
  new MutationObserver(()=>{
    update();const now=!panel.classList.contains('oculto');
    if(now&&!panelVisible)window.purgarComprobantesEliminados().catch(()=>{});
    panelVisible=now;
  }).observe(panel,{attributes:true,attributeFilter:['class']});
  new MutationObserver(update).observe(tab,{attributes:true,attributeFilter:['class']});
  if(panelVisible)window.purgarComprobantesEliminados().catch(()=>{});
  update();
})();
