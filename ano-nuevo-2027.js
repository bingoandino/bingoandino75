/* Bingo Andino 75 — celebración de Año Nuevo 2027.
 * Solo decoración. Horario de Venezuela: 01/01 00:00 hasta 08/01 00:00.
 */
(function () {
  'use strict';
  const START = Date.parse('2027-01-01T00:00:00-04:00');
  const END = Date.parse('2027-01-08T00:00:00-04:00');
  const REST_END = Date.parse('2027-01-02T00:00:00-04:00');
  const SECTION_IDS = [
    'premios-pagados','ganadores','top-compradores','inscripcion','cantidad',
    'cartones','pago','usuario','lista-aprobados','admin-login','admin-panel'
  ];
  const CSS = `
html[data-ano27="true"] .ano27-banner,html[data-ano27="true"] .ano27-etiqueta {
  box-sizing:border-box;font-family:inherit;isolation:isolate;line-height:1.2;pointer-events:none;
  -webkit-tap-highlight-color:transparent;
}
.ano27-banner {
  position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;
  width:min(100%,420px);margin:8px auto 10px;padding:7px 10px;border:1px solid #d4ad56;border-radius:12px;
  color:#fff5db;background:radial-gradient(ellipse at 0% 0%,#7948a1 0%,transparent 50%),
  radial-gradient(ellipse at 100% 100%,#512773 0%,transparent 48%),linear-gradient(125deg,#2b1040,#3c1756 55%,#240e39);
  box-shadow:0 2px 9px #40206622;text-align:center;
}
.ano27-banner--principal {
  width:min(var(--inicio-ancho,100%),420px);min-height:120px;padding:11px 34px 12px;margin:8px auto 12px;
  border:1px solid #ddb96a;border-radius:15px;
  background:radial-gradient(ellipse at 9% 12%,#79529b80 0%,transparent 43%),
  radial-gradient(ellipse at 92% 80%,#94604d3a 0%,transparent 44%),linear-gradient(132deg,#250e3b,#4b236e 50%,#26103b);
}
.ano27-copia{position:relative;z-index:2;max-width:100%;display:flex;flex-direction:column;align-items:center;gap:3px}
.ano27-saludo{font-size:12px;font-weight:800;letter-spacing:.045em;color:#fff1c6;line-height:1.1}
.ano27-banner--principal .ano27-saludo {font-size:12px;letter-spacing:.12em;text-transform:uppercase}
.ano27-ano{font-size:52px;font-weight:950;line-height:.92;letter-spacing:.065em;color:#f5d88f;
  font-variant-numeric:lining-nums tabular-nums;text-shadow:0 2px 15px #e5bf6350}
@supports(background-clip:text) or (-webkit-background-clip:text) {
  .ano27-ano{background:linear-gradient(180deg,#fff7cf 5%,#f7df99 30%,#dcae55 62%,#fff0b1 91%);
   -webkit-background-clip:text;background-clip:text;color:transparent}
}
.ano27-mensaje{font-size:11.5px;line-height:1.35;color:#fff5e4;max-width:260px;margin:1px 0 0;font-weight:500}
/* El 1 de enero el saludo ocupa el lugar del flyer. El archivo sigue intacto. */
.ano27-descanso{display:none}
html[data-ano27-descanso="true"] #bienvenida #imagenPremiosInicio,
html[data-ano27-descanso="true"] #bienvenida .flyer-ayuda{display:none!important}
html[data-ano27-descanso="true"] #bienvenida .ano27-banner--principal{min-height:170px;padding-top:15px;padding-bottom:15px}
html[data-ano27-descanso="true"] #bienvenida .ano27-mensaje{display:none}
html[data-ano27-descanso="true"] #bienvenida .ano27-descanso{display:flex;flex-direction:column;align-items:center;gap:6px;margin:6px 0 0;padding:9px 9px 8px;border:1px solid #dbb56665;border-radius:10px;background:#1d0b31a8;color:#fff5e4;font-size:12px;line-height:1.4}
.ano27-descanso strong{color:#ffebac;font-size:14px;font-weight:800;line-height:1.3}
.ano27-descanso span{font-size:12px;line-height:1.38;font-weight:500}
.ano27-fuego{position:absolute;z-index:0;width:90px;height:90px;border-radius:50%;
  background:repeating-conic-gradient(from 12deg,transparent 0deg 12deg,#f9d981b0 12deg 13.5deg,transparent 14deg 24deg);
  mask-image:radial-gradient(circle,transparent 0 15%,#000 19% 38%,transparent 40% 44%,#000 45% 65%,transparent 69%);
  -webkit-mask-image:radial-gradient(circle,transparent 0 15%,#000 19% 38%,transparent 40% 44%,#000 45% 65%,transparent 69%);
  opacity:.73;animation:ano27-destello 3.8s ease-in-out 2;transform-origin:center}
.ano27-fuego--izq{top:-15px;left:-10px;transform:scale(.95)}
.ano27-fuego--der{top:-8px;right:-13px;transform:scale(.87);animation-delay:.7s}
.ano27-confeti{position:absolute;width:5px;height:3px;border-radius:1px;background:#f8d98a;
  left:var(--x);top:var(--y);transform:rotate(var(--r));opacity:.7;pointer-events:none;
  animation:ano27-confeti 3.3s ease-in-out 1 both;animation-delay:var(--d)}
.ano27-confeti:nth-of-type(3n){background:#d3a4ef}
.ano27-bola{position:absolute;bottom:9px;width:27px;height:27px;display:grid;place-items:center;border-radius:50%;
  background:radial-gradient(circle at 30% 25%,#fff6c5 0%,#e6bd62 42%,#9e671f 100%);
  color:#392046;font-size:11px;font-weight:850;box-shadow:0 2px 6px #140a2366;border:1px solid #fff0ad7a}
.ano27-bola--izq{left:10px;transform:rotate(-12deg)}
.ano27-bola--der{right:10px;transform:rotate(10deg)}
.ano27-banner--compacto {min-height:32px;max-width:min(100%,420px);padding:6px 14px;margin:3px auto 8px;border-radius:10px}
.ano27-banner--compacto .ano27-copia{flex-direction:row;gap:6px;flex-wrap:wrap;justify-content:center}
.ano27-banner--compacto .ano27-saludo{font-size:12px;letter-spacing:.02em}
.ano27-banner--compacto .ano27-ano{font-size:19px;letter-spacing:.025em;line-height:1}
.ano27-banner--compacto .ano27-fuego{width:55px;height:55px;top:-10px;opacity:.65;animation:none}
.ano27-banner--compacto .ano27-fuego--izq{left:3px}
.ano27-banner--compacto .ano27-fuego--der{right:3px}
.ano27-etiqueta {display:inline-flex;align-items:center;vertical-align:middle;white-space:nowrap;max-width:100%;
  font-size:10px;font-weight:800;letter-spacing:.035em;margin:3px 0 3px 6px;padding:4px 7px;border-radius:20px;
  background:linear-gradient(115deg,#3d1a57,#663489);border:1px solid #d8b85e;color:#fff2c7;
  box-shadow:0 1px 5px #35104419}
.ano27-etiqueta::before{content:"✦";color:#f7d57a;margin-right:4px}
html[data-ano27="true"] body.ano27-instagram #root h1::after {
  content:"✦ Feliz 2027";display:inline-block;vertical-align:middle;white-space:nowrap;
  font-family:inherit;font-size:10px;line-height:1.25;font-weight:800;margin:3px 0 3px 6px;padding:4px 7px;border-radius:20px;
  background:#3d1a57;border:1px solid #d8b85e;color:#fff2c7;pointer-events:none;
}
html[data-ano27="true"] #bienvenida>button.inicio-comprar {box-shadow:0 0 0 1px #d4af3755,0 3px 12px #c29d4740}
html[data-ano27="true"] #bienvenida>button.inicio-enlace {border-color:#dcc6a0}
html[data-ano27="true"] #bienvenida #hora-venezuela {border-color:#dbc690!important}
html[data-ano27="true"] #cartones #contadorCartones {border-color:#dbc690}
html[data-ano27="true"] #cartones #resumen-seleccion-cartones {border-color:#cba34b}
html[data-ano27="true"] .ano27-borde {box-shadow:inset 0 2px 0 #dfbf6a80}
@keyframes ano27-destello{0%,100%{opacity:.6}45%{opacity:1}70%{opacity:.7}}
@keyframes ano27-confeti{0%{opacity:0;translate:0 -6px}40%,80%{opacity:.8}100%{opacity:.7;translate:0 0}}
@media(max-width:365px){.ano27-banner--principal{min-height:112px;padding:9px 31px}.ano27-ano{font-size:46px}.ano27-mensaje{max-width:220px;font-size:11px}.ano27-bola{width:23px;height:23px;font-size:10px;bottom:7px}.ano27-bola--izq{left:7px}.ano27-bola--der{right:7px}}
@media(prefers-reduced-motion:reduce){.ano27-fuego,.ano27-confeti{animation:none!important}}
`;
  let enabled = false, timer = null;
  const created = [];
  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function decorative(tag, className, text) {
    const el = node(tag, className, text);
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  function remember(el, anchor, method) {
    if (!anchor || !el) return;
    if (method === 'after') anchor.after(el);
    else if (method === 'prepend') anchor.prepend(el);
    else anchor.append(el);
    created.push(el);
  }
  function banner(principal) {
    const el = node('div','ano27-banner '+(principal?'ano27-banner--principal':'ano27-banner--compacto'));
    el.dataset.ano27Elemento='true';
    el.append(decorative('span','ano27-fuego ano27-fuego--izq'),decorative('span','ano27-fuego ano27-fuego--der'));
    if (principal) {
      const sparks = [[12,30,22],[23,13,61],[33,24,105],[66,14,30],[79,32,-25],[91,52,40],[17,67,-10],[81,76,61],[9,50,90],[94,21,-30]];
      sparks.forEach(([x,y,r],i)=>{
        const spark=decorative('i','ano27-confeti');
        spark.style.setProperty('--x',x+'%');spark.style.setProperty('--y',y+'%');
        spark.style.setProperty('--r',r+'deg');spark.style.setProperty('--d',(i%4)*.18+'s');el.append(spark);
      });
      el.append(decorative('span','ano27-bola ano27-bola--izq','75'),decorative('span','ano27-bola ano27-bola--der','27'));
    }
    const copy = node('div','ano27-copia');
    copy.append(node('span','ano27-saludo','¡Feliz Año Nuevo!'),node('span','ano27-ano','2027'));
    if (principal) {
      copy.append(node('span','ano27-mensaje','Que este nuevo año esté lleno de alegría, prosperidad y muchos bingos.'));
      const descanso=node('div','ano27-descanso');
      descanso.append(node('strong','','Hoy, 1 de enero, no habrá sorteo.'),node('span','','¡Gracias por acompañarnos en 2026, familia binguera! Disfruten este día con sus seres queridos. Nos vemos en nuestro próximo sorteo.'));
      copy.append(descanso);
    }
    el.append(copy);
    return el;
  }
  function tag(anchor) {
    if (!anchor || anchor.querySelector('.ano27-etiqueta')) return false;
    const label=node('span','ano27-etiqueta','Feliz 2027');label.dataset.ano27Elemento='true';
    remember(label,anchor,'append');
    return true;
  }
  function placeStandalone() {
    const p=location.pathname.replace(/index\.html$/,'').replace(/\/$/,'') || '/';
    if (p==='/asistente'||p==='/prueba-asistente') {
      tag(document.querySelector('.chat-header .header-name h2'));
      tag(document.querySelector('.intro .eyebrow'));
    } else if (p==='/jugar'||p==='/prueba-juego') {
      tag(document.querySelector('main header .eyebrow'));
    } else if (p==='/slot') {
      tag(document.querySelector('header .brand h1'));
    } else if (p==='/dinamicas') {
      tag(document.querySelector('header .brand small')||document.querySelector('header .brand'));
    } else if (p==='/soporte'||p==='/soporte/cartones') {
      tag(document.querySelector('header .brand')||document.querySelector('header h1'));
    } else if (p==='/andy-estudio.html') {
      tag(document.querySelector('.andy-navigation strong'));
    } else if (p==='/envivo.html') {
      tag(document.querySelector('.live-header h1'));
    } else if (p==='/sorteos-instagram') {
      // El título se decora con CSS incluso cuando React lo monta o vuelve a renderizar.
      document.body.classList.add('ano27-instagram');
    } else if (p==='/sorteos-instagram/conectar-instagram.html') {
      tag(document.querySelector('header .eyebrow')||document.querySelector('header h1'));
    } else {
      const anchor=document.querySelector('.pagina-legal .contenido h1,main h1,header h1,h1');
      if (anchor) remember(banner(false),anchor,'after');
    }
  }
  function activate() {
    if (enabled) return;
    enabled=true;
    document.documentElement.dataset.ano27='true';
    const style=node('style');style.id='ano27-estilo';style.textContent=CSS;document.head.append(style);created.push(style);
    // Si una página permaneció abierta durante la medianoche, retira el tema de diciembre.
    document.querySelectorAll('[data-navidad="true"]').forEach(el=>{el.dataset.navidad='false';});
    document.body.dataset.navidadPublica='false';
    document.getElementById('navidad-adornos-publicos')?.remove();
    const inicio=document.getElementById('bienvenida');
    if (inicio) {
      const photo=document.getElementById('imagenPremiosInicio')||inicio.querySelector('.logo');
      const anchor=inicio.querySelector('.flyer-ayuda')||photo;
      if (anchor) remember(banner(true),anchor,'after'); else remember(banner(true),inicio,'prepend');
      for (const id of SECTION_IDS) {
        const section=document.getElementById(id); if(!section)continue;
        // La barra queda en el flujo normal de la página, sin cubrir controles ni formularios.
        if(id==='admin-panel'){
          const header=section.querySelector('.admin-header h2');
          if(header){tag(header);continue;}
        }
        if(id==='admin-login'){const heading=section.querySelector('h2');if(heading){tag(heading);continue;}}
        remember(banner(false),section,'prepend');
      }
    } else {
      placeStandalone();
      document.body.classList.add('ano27-borde');
    }
  }
  function deactivate() {
    if(!enabled)return;
    enabled=false;
    for(const el of created.splice(0))el.remove();
    delete document.documentElement.dataset.ano27;delete document.documentElement.dataset.ano27Descanso;document.body.classList.remove('ano27-borde','ano27-instagram');
  }

  // Fiesta visual de medianoche: una sola vez por navegador durante el 1 de enero.
  const CELEBRATION_KEY = 'bingoandino75-ano27-fuegos-v1';
  const CELEBRATION_MS = 15000;
  let celebrated = false, closeCelebration = null;
  function celebrate(now) {
    if (celebrated || document.hidden || now < START || now >= REST_END) return;
    if (typeof window.requestAnimationFrame !== 'function' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    try { if (window.localStorage.getItem(CELEBRATION_KEY)) { celebrated=true; return; } } catch (_) {}
    const canvas = decorative('canvas','ano27-fiesta');
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;
    celebrated = true;
    try { window.localStorage.setItem(CELEBRATION_KEY,'1'); } catch (_) {}
    canvas.id='ano27-fiesta';
    Object.assign(canvas.style,{
      position:'fixed',inset:'0',width:'100%',height:'100%',
      zIndex:'2147483640',pointerEvents:'none',display:'block',
      margin:'0',padding:'0',border:'0',background:'transparent'
    });
    document.body.append(canvas);
    const palette=['#f9ce55','#fff2ba','#fffaf1','#bd7af5','#8f43d1','#e0a7ff'];
    const random=(a,b)=>a+Math.random()*(b-a);
    const particles=[],rockets=[],confetti=[];
    let w=0,h=0,ratio=1,frame=0,first=null,last=null,next=0,nextConfetti=0,finished=false,cleanupTimer=null;
    function resize(){
      const nw=Math.max(1,window.innerWidth),nh=Math.max(1,window.innerHeight);
      if(nw===w&&nh===h)return;
      w=nw;h=nh;ratio=Math.min(window.devicePixelRatio||1,1.5);
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
      ctx.setTransform(ratio,0,0,ratio,0,0);
    }
    function launch(){
      const x=random(w*.13,w*.87),y=random(h*.12,h*.69);
      const sx=Math.max(0,Math.min(w,x+random(-w*.26,w*.26)));
      rockets.push({x,y,sx,age:0,life:random(.48,.83),color:palette[Math.floor(random(0,palette.length))]});
    }
    function explode(r){
      const n=w<550?46:70, phase=random(0,Math.PI*2), speed=Math.min(w,h)*.37;
      for(let i=0;i<n;i++){
        const a=phase+i/n*Math.PI*2+random(-.045,.045),v=random(.45,1.15)*speed;
        particles.push({x:r.x,y:r.y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,life:random(.83,1.55),age:0,size:random(1.3,2.7),color:i%5===0?'#fffaf1':r.color});
      }
      if(particles.length>1050)particles.splice(0,particles.length-1050);
    }
    function confettiBurst(){
      for(let i=0;i<17&&confetti.length<140;i++)confetti.push({x:random(0,w),y:random(-70,-10),vx:random(-30,30),vy:random(55,145),a:random(0,6.28),spin:random(-4,4),size:random(3,7),color:palette[i%palette.length]});
    }
    function stop(){
      if(finished)return;finished=true;
      if(cleanupTimer!==null)clearTimeout(cleanupTimer);
      window.cancelAnimationFrame?.(frame);
      canvas.remove();
      window.removeEventListener?.('resize',resize);
      window.removeEventListener?.('pagehide',stop);
      if(closeCelebration===stop)closeCelebration=null;
    }
    function render(ts){
      if(finished)return;
      if(first===null){first=ts;last=ts;}
      const elapsed=ts-first,dt=Math.min(.045,Math.max(0,(ts-last)/1000));last=ts;
      if(elapsed>=CELEBRATION_MS){stop();return;}
      const fade=Math.min(1,(CELEBRATION_MS-elapsed)/1600);
      ctx.clearRect(0,0,w,h);
      // Cadencia constante, con ráfagas dobles y gran final; nunca destello de pantalla completa.
      if(elapsed>=next&&elapsed<CELEBRATION_MS-1500){
        launch();if(elapsed<350||elapsed>10500||Math.random()<.38)launch();
        next=elapsed+(elapsed>10500?210:370);
      }
      if(elapsed>=nextConfetti&&elapsed<11000){confettiBurst();nextConfetti=elapsed+760;}
      for(let i=rockets.length-1;i>=0;i--){
        const r=rockets[i];r.age+=dt;const t=Math.min(1,r.age/r.life);
        const px=r.sx+(r.x-r.sx)*t,py=h+(r.y-h)*t;
        ctx.globalAlpha=fade*.9;ctx.strokeStyle=r.color;ctx.lineWidth=2.3;ctx.beginPath();
        ctx.moveTo(px,py);ctx.lineTo(px-(r.x-r.sx)*.055,py+Math.min(37,(h-r.y)*.07));ctx.stroke();
        if(t>=1){explode(r);rockets.splice(i,1);}
      }
      for(let i=particles.length-1;i>=0;i--){
        const p=particles[i];p.age+=dt;
        if(p.age>=p.life){particles.splice(i,1);continue;}
        const ox=p.x,oy=p.y,drag=Math.pow(.36,dt);
        p.vx*=drag;p.vy=p.vy*drag+65*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;
        ctx.globalAlpha=fade*Math.pow(1-p.age/p.life,.82);
        ctx.strokeStyle=p.color;ctx.lineWidth=p.size;ctx.lineCap='round';ctx.beginPath();
        ctx.moveTo(p.x,p.y);ctx.lineTo(ox-p.vx*.025,oy-p.vy*.025);ctx.stroke();
      }
      for(let i=confetti.length-1;i>=0;i--){
        const p=confetti[i];p.x+=p.vx*dt;p.y+=p.vy*dt;p.a+=p.spin*dt;
        if(p.y>h+15){confetti.splice(i,1);continue;}
        ctx.globalAlpha=fade*.8;ctx.fillStyle=p.color;ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.a);
        ctx.fillRect(-p.size/2,-p.size/3,p.size,p.size*.65);ctx.restore();
      }
      // Saludo legible sobre una franja discreta; el lienzo deja pasar todos los toques.
      const titleAlpha=Math.min(1,elapsed/650,fade);
      const size=Math.min(52,Math.max(25,w*.094));
      const cy=h*.23;
      ctx.globalAlpha=titleAlpha*.88;ctx.fillStyle='#351044';
      ctx.fillRect(Math.max(10,w/2-size*4.05),cy-size*.84,Math.min(w-20,size*8.1),size*1.55);
      ctx.globalAlpha=titleAlpha;ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='900 '+size+'px system-ui,sans-serif';
      ctx.fillStyle='#ffdf86';ctx.fillText('¡Feliz 2027!',w/2,cy);
      ctx.globalAlpha=1;
      frame=window.requestAnimationFrame(render);
    }
    closeCelebration=stop;
    resize();window.addEventListener('resize',resize);window.addEventListener('pagehide',stop);
    cleanupTimer=setTimeout(stop,CELEBRATION_MS+500);
    frame=window.requestAnimationFrame(render);
  }
  function sync() {
    if(timer!==null)clearTimeout(timer);
    const now=Date.now(),active=now>=START&&now<END;
    if(active){
      activate();
      const descanso=now<REST_END;
      if(descanso)document.documentElement.dataset.ano27Descanso='true';
      else delete document.documentElement.dataset.ano27Descanso;
      if(descanso)celebrate(now);else closeCelebration?.();
    }else {closeCelebration?.();deactivate();}
    const next=now<START?START:now<REST_END?REST_END:now<END?END:null;
    if(next!==null)timer=setTimeout(sync,Math.max(250,Math.min(next-now,3600000)));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});
  else sync();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
  window.addEventListener('pageshow',sync);
})();
