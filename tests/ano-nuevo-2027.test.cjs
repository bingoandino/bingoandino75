const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ROOT=path.resolve(__dirname,'..');
const src=fs.readFileSync(path.join(ROOT,'ano-nuevo-2027.js'),'utf8');
const START=Date.parse('2027-01-01T00:00:00-04:00');
const END=Date.parse('2027-01-08T00:00:00-04:00');
const REST_END=Date.parse('2027-01-03T00:00:00-04:00');
const sections=['premios-pagados','ganadores','top-compradores','inscripcion','cantidad','cartones','pago','usuario','lista-aprobados','admin-login','admin-panel'];
const routes=["instalar.html","venezuela.html","slot/index.html","jugar/index.html","soporte/index.html","premios/index.html","asistente/index.html","prueba-juego/index.html","prueba-asistente/index.html","soporte/cartones/index.html","sorteos-instagram/index.html","privacidad.html","sorteos-instagram/conectar-instagram.html","dinamicas/index.html","index.html","andy-estudio.html","envivo.html","terminos.html"];
class Element{
 constructor(tag='div'){
  this.tagName=tag;this.children=[];this.parentNode=null;this.dataset={};this.className='';this.id='';this.textContent='';
  this.style={setProperty(){}};
  this.classList={
    add:(...names)=>{this.className=[...new Set([...this.className.split(/\s+/).filter(Boolean),...names])].join(' ');},
    remove:(...names)=>{this.className=this.className.split(/\s+/).filter(x=>!names.includes(x)).join(' ');},
    contains:x=>this.className.split(/\s+/).includes(x)
  };
  this.selectors=new Map();
 }
 append(...children){for(const c of children){c.remove();c.parentNode=this;this.children.push(c);}}
 prepend(c){c.remove();c.parentNode=this;this.children.unshift(c);}
 after(c){const p=this.parentNode;assert.ok(p);c.remove();c.parentNode=p;p.children.splice(p.children.indexOf(this)+1,0,c);}
 remove(){if(this.parentNode){const a=this.parentNode.children;a.splice(a.indexOf(this),1);this.parentNode=null;}}
 setAttribute(k,v){this[k]=v;}
 querySelector(s){if(this.selectors.has(s))return this.selectors.get(s);if(s==='.ano27-etiqueta')return descend(this).find(e=>e.classList.contains('ano27-etiqueta'))||null;return null;}
}
function descend(e){return [e,...e.children.flatMap(descend)];}
function setup({now=START-1,route='/',main=true,selector=null,animation=false,storage=new Map(),reduced=false,hidden=false}={}){
 const html=new Element('html'),head=new Element('head'),body=new Element('body');html.append(head,body);
 const docListeners={},winListeners={},selectors=new Map(),timeouts=[];
 const document={
  documentElement:html,head,body,readyState:'complete',hidden,
  createElement:t=>{
    const e=new Element(t);
    if(t==='canvas'&&animation)e.getContext=()=>new Proxy({},{get:(obj,k)=>obj[k]??(()=>{}),set:(obj,k,v)=>(obj[k]=v,true)});
    return e;
  },
  getElementById:id=>descend(html).find(e=>e.id===id)||null,
  querySelector:s=>selectors.get(s)||null,
  querySelectorAll:s=>s==='[data-navidad="true"]'?descend(html).filter(e=>e.dataset.navidad==='true'):[],
  addEventListener:(type,fn)=>docListeners[type]=fn
 };
 const window={addEventListener:(type,fn)=>winListeners[type]=fn};
 const frames=new Map();let rafId=0;
 if(animation)Object.assign(window,{innerWidth:390,innerHeight:844,devicePixelRatio:2,
   requestAnimationFrame:fn=>{frames.set(++rafId,fn);return rafId;},
   cancelAnimationFrame:id=>frames.delete(id),
   matchMedia:()=>({matches:reduced}),
   localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
   removeEventListener:()=>{}});
 const DateMock={parse:Date.parse,now:()=>now};
 const create=(parent,tag,id)=>{const e=new Element(tag);if(id)e.id=id;parent.append(e);return e;};
 if(main){
  const welcome=create(body,'section','bienvenida');welcome.dataset.navidad='true';
  create(welcome,'img','imagenPremiosInicio');
  create(welcome,'p','ayuda-flyer').className='flyer-ayuda';
  create(welcome,'div','navidad-saludo');
  create(welcome,'button','comprar');
  const old=create(body,'div','navidad-adornos-publicos');
  body.dataset.navidadPublica='true';
  for(const id of sections){
   const section=create(body,'section',id);
   const button=create(section,'button',id+'-boton');
   if(id==='admin-panel'||id==='admin-login'){
    const h=create(section,'h2');section.selectors.set(id==='admin-panel'?'.admin-header h2':'h2',h);
   }
  }
 }else if(selector){
  const anchor=create(body,'h1');selectors.set(selector,anchor);
 }
 vm.runInNewContext(src,{document,window,location:{pathname:route},Date:DateMock,setTimeout:(fn,delay)=>{timeouts.push({fn,delay});return timeouts.length;},clearTimeout:()=>{}});
 return {html,head,body,document,timeouts,storage,frames,restore(){winListeners.pageshow({persisted:true});},step(ts){const entries=[...frames.entries()];frames.clear();for(const [,fn] of entries)fn(ts);},setTime(value){now=value;docListeners.visibilitychange();},themeNodes(){return descend(html).filter(e=>e.dataset.ano27Elemento==='true');}};
}
test('horario de Venezuela, cambio y caducidad; preserva todos los botones',()=>{
 const f=setup();
 const buttons=descend(f.html).filter(e=>e.tagName==='button');
 assert.equal(f.themeNodes().length,0);
 assert.equal(f.document.getElementById('bienvenida').dataset.navidad,'true');
 assert.ok(f.timeouts[0].delay>=1);
 f.setTime(START);
 assert.equal(f.html.dataset.ano27,'true');
 assert.ok(descend(f.html).some(e=>e.classList.contains('ano27-mensaje')&&e.textContent.includes('nuestra familia binguera')));
 assert.ok(!descend(f.html).some(e=>e.textContent.includes('no habrá sorteo')));
 assert.doesNotMatch(src,/\.fillText\s*\(|titleAlpha/,'no hay texto flotante que tape el cartel');
 assert.ok(f.document.getElementById('imagenPremiosInicio'),'el flyer original queda intacto');
 assert.doesNotMatch(f.document.getElementById('ano27-estilo').textContent,/#imagenPremiosInicio|\.flyer-ayuda/,'el tema no modifica la visibilidad del cartel');
 const welcome=f.document.getElementById('bienvenida');
 const flyer=f.document.getElementById('imagenPremiosInicio');
 const actualSaludo=f.themeNodes().find(e=>e.classList.contains('ano27-banner--principal'));
 assert.equal(welcome.children.indexOf(actualSaludo),welcome.children.indexOf(f.document.getElementById('navidad-saludo'))+1);
 assert.ok(welcome.children.indexOf(flyer)<welcome.children.indexOf(actualSaludo));
 assert.equal(f.themeNodes().length,12);
 assert.equal(f.document.getElementById('bienvenida').dataset.navidad,'false');
 assert.equal(f.document.getElementById('navidad-adornos-publicos'),null);
 assert.ok(f.themeNodes().some(e=>e.classList.contains('ano27-banner--principal')));
 assert.deepEqual(descend(f.html).filter(e=>e.tagName==='button'),buttons);
 f.setTime(START+1000);assert.equal(f.themeNodes().length,12);
 f.setTime(REST_END-1);assert.ok(descend(f.html).some(e=>e.classList.contains('ano27-mensaje')));
 f.setTime(REST_END);assert.ok(descend(f.html).some(e=>e.classList.contains('ano27-mensaje')));
 assert.equal(f.html.dataset.ano27,'true');assert.ok(f.document.getElementById('imagenPremiosInicio'));
 f.setTime(END-1);assert.equal(f.themeNodes().length,12);
 f.setTime(END);assert.equal(f.themeNodes().length,0);assert.equal(f.html.dataset.ano27,undefined);
 assert.equal(f.document.getElementById('ano27-estilo'),null);
});
test('páginas independientes y aplicación de Instagram',()=>{
 const anchors=[
 ['/instalar.html','.pagina-legal .contenido h1,main h1,header h1,h1'],
 ['/venezuela.html','.pagina-legal .contenido h1,main h1,header h1,h1'],
 ['/premios/','.pagina-legal .contenido h1,main h1,header h1,h1'],
 ['/privacidad.html','.pagina-legal .contenido h1,main h1,header h1,h1'],
 ['/terminos.html','.pagina-legal .contenido h1,main h1,header h1,h1'],
 ['/asistente/','.chat-header .header-name h2'],['/prueba-asistente/','.chat-header .header-name h2'],
 ['/jugar/','main header .eyebrow'],['/prueba-juego/','main header .eyebrow'],
 ['/slot/','header .brand h1'],['/dinamicas/','header .brand small'],
 ['/soporte/','header .brand'],['/soporte/cartones/','header .brand'],
 ['/andy-estudio.html','.andy-navigation strong'],
 ['/envivo.html','.live-header h1'],
 ['/sorteos-instagram/conectar-instagram.html','header .eyebrow']
 ];
 for(const [route,selector] of anchors){
  const f=setup({now:START,route,selector,main:false});
  assert.equal(f.themeNodes().length,1,route);
  f.setTime(END);assert.equal(f.themeNodes().length,0,route);
 }
 const ig=setup({now:START,route:'/sorteos-instagram/',main:false});
 assert.ok(ig.body.classList.contains('ano27-instagram'));
 assert.match(ig.document.getElementById('ano27-estilo').textContent,/#root h1::after/);
 ig.setTime(END);assert.equal(ig.body.classList.contains('ano27-instagram'),false);
});
test('las 18 páginas estáticas cargan el mismo tema, una vez y en defer',()=>{
 for(const p of routes){
  const html=fs.readFileSync(path.join(ROOT,p),'utf8');
  const matches=html.match(/<script defer src="\/ano-nuevo-2027\.js\?v=20270101-7"><\/script>/g)||[];
  assert.equal(matches.length,1,p);
  if(p==='index.html')assert.match(matches[0],/v=20270101-7/);
 }
 const home=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
 assert.match(home,/id="control-navidad-2026"/);
 assert.match(src,/prefers-reduced-motion:reduce/);
 assert.match(src,/pointer-events:none/);
 assert.doesNotMatch(src,/\bfetch\s*\(|supabase|XMLHttpRequest/);
});

test('fiesta: se inicia a medianoche, no bloquea toques y se repite solo al abrir o recargar',()=>{
 const f=setup({animation:true});
 assert.equal(f.document.getElementById('ano27-fiesta'),null);
 f.setTime(START);
 const canvas=f.document.getElementById('ano27-fiesta');
 assert.ok(canvas);assert.equal(canvas.style.pointerEvents,'none');
 assert.equal(canvas['aria-hidden'],'true');
 assert.equal(f.storage.size,0);
 f.setTime(START+500);
 assert.equal(f.document.getElementById('ano27-fiesta'),canvas);
 for(let t=0;t<=15000;t+=16)f.step(t);
 f.step(15001);
 assert.equal(f.document.getElementById('ano27-fiesta'),null);
 assert.equal(f.frames.size,0);
 f.setTime(START+16000);
 assert.equal(f.document.getElementById('ano27-fiesta'),null);
 const reopened=setup({animation:true,storage:f.storage,now:START+90000});
 assert.ok(reopened.document.getElementById('ano27-fiesta'));
 f.restore();assert.ok(f.document.getElementById('ano27-fiesta'));
});
test('fiesta respeta movimiento reducido y solo actúa el 1 y 2 de enero visibles',()=>{
 assert.equal(setup({animation:true,reduced:true,now:START}).document.getElementById('ano27-fiesta'),null);
 assert.ok(setup({animation:true,now:Date.parse('2027-01-02T12:00:00-04:00')}).document.getElementById('ano27-fiesta'));
 assert.ok(setup({animation:true,now:REST_END-1}).document.getElementById('ano27-fiesta'));
 assert.equal(setup({animation:true,now:REST_END}).document.getElementById('ano27-fiesta'),null);
 const end=setup({animation:true,now:REST_END-1000});
 assert.ok(end.document.getElementById('ano27-fiesta'));
 end.setTime(REST_END);assert.equal(end.document.getElementById('ano27-fiesta'),null);
 const f=setup({animation:true,now:START,hidden:true});
 assert.equal(f.document.getElementById('ano27-fiesta'),null);
 f.document.hidden=false;f.setTime(START+1000);
 assert.ok(f.document.getElementById('ano27-fiesta'));
});
