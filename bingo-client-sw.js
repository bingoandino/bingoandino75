/* Sólo Web Push: no intercepta compras, pagos ni solicitudes de la web. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
  let data={};try{data=event.data?.json()||{};}catch{}
  const title=typeof data.title==='string'&&data.title.trim()?data.title.slice(0,80):'Bingo Andino 75';
  const body=typeof data.body==='string'?data.body.slice(0,240):'Tenemos un nuevo anuncio para ti.';
  event.waitUntil(self.registration.showNotification(title,{
    body,icon:'/assets/pwa/icon-192.png',badge:'/assets/pwa/icon-192.png',
    tag:typeof data.id==='string'?'bingo-'+data.id.slice(0,80):'bingo-anuncio',
    data:{url:'/'},renotify:false
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const list=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of list){
      const url=new URL(client.url);
      if(url.origin===self.location.origin&&url.pathname==='/'){
       try{await client.focus();return;}catch{}
      }
    }
    await self.clients.openWindow('/');
  })());
});
