function escaparHTML(valor) { return String(valor ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function comprobanteURLSegura(valor) { try { const url=new URL(String(valor)); return url.protocol==='https:' && url.hostname==='dbkixcpwirjwjvjintkr.supabase.co' && /^\/storage\/v1\/object\/(public|sign)\/comprobantes\//.test(url.pathname) ? url.href : ''; } catch { return ''; } }
var supabase = window.supabase;
// Configuración del amin
let sistemaListo = false;
// Variables globales
let cartonesOcupados = [];
let precioPorCarton = 0;
let cantidadPermitida = 0;
let promocionSeleccionada = null;
let modoCartones = "libre";
let cantidadFijaCartones = 1;
let detectorIniciado = false;

// Variables de sesión
let adminSession = null;
let sesionActiva = false;

const ultimoEstadoProcesado = new Map();
const estadoEnProceso = new Set();

async function solicitudEstadoAdmin(consulta) {
  const controlador = new AbortController();
  let temporizador;
  const operacion = typeof consulta.abortSignal === 'function' ? consulta.abortSignal(controlador.signal) : consulta;
  const limite = new Promise((_, reject) => {
    temporizador = setTimeout(() => {
      controlador.abort();
      reject(new Error('La operación tardó demasiado. Pulsa Recargar para comprobar el estado antes de volver a intentarlo.'));
    }, 15000);
  });
  try { return await Promise.race([Promise.resolve(operacion), limite]); }
  finally { clearTimeout(temporizador); }
}

async function procesarEstadoUnaVez(id, fila, nuevoEstado, accion) {
  const claveProceso = String(id);

  const estadoActualFila = fila?.dataset?.estadoActual || '';
  // Una fila recargada prevalece sobre el estado guardado en esta pestaña.
  const ultimoEstado = estadoActualFila || ultimoEstadoProcesado.get(id);

  // Si ya está en ese mismo estado, no hace nada
  if (ultimoEstado === nuevoEstado) {
    console.log(`Inscripción ${id} ya está en estado ${nuevoEstado}. No se repite.`);
    return;
  }

  // Si ya se está procesando esa misma acción, no repite
  if (estadoEnProceso.has(claveProceso)) {
    console.log(`Ya se está procesando ${nuevoEstado} para inscripción ${id}`);
    return;
  }

  estadoEnProceso.add(claveProceso);
  const botones = Array.from(fila?.querySelectorAll('.btn-accion') || []);
  const previos = botones.map(boton => boton.disabled);
  botones.forEach(boton => { boton.disabled = true; });
  fila?.setAttribute('aria-busy', 'true');
  let aviso = fila?.querySelector('.estado-operacion-admin');
  if (fila && !aviso) {
    aviso = document.createElement('small');aviso.className = 'estado-operacion-admin';
    aviso.setAttribute('role', 'status');fila.lastElementChild?.appendChild(aviso);
  }
  if (aviso) aviso.textContent = ' Comprobando…';

  try {
    const ok = await accion();

    if (ok === true) {
      ultimoEstadoProcesado.set(id, nuevoEstado);

      if (fila) {
        fila.dataset.estadoActual = nuevoEstado;
      }
    }
    if (aviso) aviso.textContent = ok === true ? ' Guardado' : ' No se cambió el estado';
  } catch (error) {
    console.error('Error procesando estado:', error);
    if (aviso) aviso.textContent = ' No se pudo confirmar el cambio';
    alert('No se pudo confirmar el cambio. Revisa tu conexión y pulsa Recargar para comprobar el estado antes de intentarlo de nuevo.');
  } finally {
    estadoEnProceso.delete(claveProceso);
    fila?.removeAttribute('aria-busy');
    botones.forEach((boton, indice) => { boton.disabled = previos[indice]; });
  }
}
const CONFIG_OTP = {
  ACTIVADO: true,                     // Activar/desactivar OTP
  TIEMPO_EXPIRACION: 10,              // Minutos para usar el código
  REENVIOS_MAXIMOS: 2,                // Máximo de reenvíos
  REQUERIDO_SIEMPRE: true             // Siempre pedir OTP
};

let credencialesVerificadas = {
  email: '',
  password: '',
  deviceId: '',
  timestamp: 0
};

let reenviosRealizados = 0;
// El código del administrador se envía por Supabase Auth; no afecta el sistema de compras.
const ADMIN_OTP_ESPERA_MS = 60000;
let adminOtpEnviando = false;
let adminOtpReloj = null;
function segundosEsperaAdminOTP(){
  const t=Number(sessionStorage.getItem('admin_otp_solicitado_en')||0);
  return Math.max(0,Math.ceil((t+ADMIN_OTP_ESPERA_MS-Date.now())/1000));
}
function actualizarReenvioAdminOTP(){
  const b=document.getElementById('otp-resend');
  if(!b)return;
  const segundos=segundosEsperaAdminOTP();
  b.disabled=adminOtpEnviando||segundos>0;
  b.textContent=adminOtpEnviando?'Solicitando código…':segundos>0?'Solicitar otro código ('+segundos+' s)':'Solicitar otro código';
}
function iniciarEsperaAdminOTP(){
  sessionStorage.setItem('admin_otp_solicitado_en',String(Date.now()));
  actualizarReenvioAdminOTP();
  if(adminOtpReloj)clearInterval(adminOtpReloj);
  adminOtpReloj=setInterval(()=>{
    actualizarReenvioAdminOTP();
    if(segundosEsperaAdminOTP()===0){clearInterval(adminOtpReloj);adminOtpReloj=null;}
  },1000);
}
function mensajeErrorAdminOTP(e){
  const codigo=String(e?.code||'').toLowerCase();
  const mensaje=String(e?.message||'');
  if(e?.status===429||codigo.includes('rate_limit')||/rate.limit|only request this after/i.test(mensaje))
    return '⏳ Supabase está limitando las solicitudes de código. Espera al menos 1 minuto antes de volver a pedirlo.';
  return '❌ No se pudo solicitar el código: '+(mensaje||'error del servicio de correo');
}
// Vencimiento diario fijo del administrador, definido por el servidor.
let adminExpiryTimer;
let adminServerOffsetMs=0;
let adminServerAnchor=null;
let adminExpiryCheck=null;

// Timeout OTP (10 minutos)
let otpTimeout = null;
const OTP_TIMEOUT = 10 * 60 * 1000;

const promociones = [
  { id: 1, activa: false, descripcion: '', cantidad: 0, precio: 0 },
  { id: 2, activa: false, descripcion: '', cantidad: 0, precio: 0 },
  { id: 3, activa: false, descripcion: '', cantidad: 0, precio: 0 },
  { id: 4, activa: false, descripcion: '', cantidad: 0, precio: 0 }
];

let usuario = {
  nombre: '',
  telefono: '',
  cedula: '',
  referido: '',
  cartones: [],
};

let totalCartones = 0;
let versionCartones = localStorage.getItem('version_cartones') || '1';
let timerReserva = null;
// ==================== VERSIÓN MÁS SIMPLE ====================
let contador = 0;

// Registrar listener en el logo después de cargar
setTimeout(() => {
  const logo = document.querySelector('#bienvenida .logo');

  if (logo) {
    logo.addEventListener('click', () => {
      contador++;

      // Reset del contador en 3 segundos
      setTimeout(() => { contador = 0; }, 3000);

      // Diez clics en el logo conservan el acceso al administrador.
      if (contador === 10) {
        contador = 0;

        const botonAdmin = document.getElementById('boton-admin-oculto');
        if (botonAdmin) {
          botonAdmin.style.display = 'inline-block';
          const accesos = document.getElementById('accesos-privados');
          const botonCompras = document.getElementById('boton-compras-oculto');
          if (accesos) accesos.style.display = 'flex';
          if (botonCompras) botonCompras.style.display = 'inline-block';
          alert('🔓 Accesos Admin y Compras activados');
        }
      }
    });
  }
}, 1000);

// Registrar listener del botón Admin **solo una vez**
const botonAdmin = document.getElementById('boton-admin-oculto');
if (botonAdmin) {
  botonAdmin.addEventListener('click', async () => {
    if (sesionActiva) {
      await entrarAdmin(); // Abre panel admin si ya hay sesión activa
    } else {
      mostrarVentana('admin-login'); // Solo muestra el login
    }
  });
}
// ==================== FUNCIONES DE CONFIGURACIÓN ====================
async function getConfigValue(clave, fallback = null) {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valore, valor')
    .eq('clave', clave)
    .single();

  if (error || !data) return fallback;
  return (data.valore ?? data.valor ?? fallback);
}

async function setConfigValue(clave, value) {
  const { error } = await supabase
    .from('configuracion')
    .upsert([{ clave, valore: value }], { onConflict: 'clave' });
  return !error;
}

async function cargarVersionCartones() {
  const valor = await getConfigValue('version_cartones', localStorage.getItem('version_cartones') || '1');
  versionCartones = String(valor || '1');
  localStorage.setItem('version_cartones', versionCartones);
  return versionCartones;
}

async function actualizarVersionCartones() {
  const nuevaVersion = String(Date.now());
  versionCartones = nuevaVersion;
  localStorage.setItem('version_cartones', nuevaVersion);

  const guardado = await setConfigValue('version_cartones', nuevaVersion);
  if (!guardado) {
    console.warn('No se pudo guardar version_cartones en Supabase, pero se actualizó localmente.');
  }

  return nuevaVersion;
}

function agregarVersionCacheUrl(url) {
  const version = encodeURIComponent(versionCartones || '1');
  const separador = String(url).includes('?') ? '&' : '?';
  return `${url}${separador}v=${version}`;
}


// ==================== SISTEMA DE SESIÓN ÚNICA ====================
// Función para cerrar sesión
// Cierre automático: el servidor ya confirmó la expiración o invalidez.
// Nunca se envía un logout al servidor por un reloj local o un fallo de conexión.
async function cerrarSesionAdmin(mostrarLogin=true){
  clearAdminSession();
  if(mostrarLogin)resetToLoginState();
  if(!sessionStorage.getItem('admin_session_token')&&!sessionStorage.getItem('pending_admin_login_proof')){
    try{await supabase.auth.signOut({scope:'local'});}catch(e){console.warn('No se pudo revocar la sesión local de autenticación:',e);}
  }
}

// ========== FUNCIÓN LOGOUT COMPATIBLE CON TU CÓDIGO ==========
async function logoutAdmin() {
  // TÚ usas sessionStorage, no localStorage:
  const email = sessionStorage.getItem('admin_email');
  const deviceId = localStorage.getItem('admin_device_id');
  const sessionToken = sessionStorage.getItem('admin_session_token');
  
  
  if (!email || !deviceId) {
    console.log("⚠️ No hay sesión activa completa");
    // Aún así redirigir
    resetToLoginState();
    return;
  }

  try {
    // Opcional: confirmación
    if (!confirm('¿Estás seguro de cerrar sesión?\n\n✅ Esto liberará tu dispositivo para iniciar en otro lugar.')) {
      return;
    }
    
    console.log('🔄 Enviando logout al servidor...');
    
    const response = await fetch(
      'https://dbkixcpwirjwjvjintkr.supabase.co/functions/v1/admin-auth',
      {
        method: 'POST',
        headers: await cabecerasAdminAutenticadas(),
        body: JSON.stringify({
          action: 'logout',
          email: email,
          deviceId: deviceId,
          sessionToken: sessionToken
        })
      }
    );
    
    console.log('📡 Estado respuesta logout:', response.status);
    const result = await response.json();
    
    if (result.success) {
      console.log('✅ Logout exitoso en servidor');
      clearAdminSession();
      alert('✅ Sesión cerrada. Ahora puedes iniciar en otro dispositivo.');
      resetToLoginState();
    } else {
      console.error("❌ Error del servidor al cerrar sesión:", result.error);
      // Aún así limpiar localmente
      clearAdminSession();
      resetToLoginState();
    }
    
  } catch (error) {
    console.error("❌ Error en logout:", error);
    // Aún así limpiar localmente
    clearAdminSession();
    resetToLoginState();
  }
}

// ========== FUNCIÓN PARA LIMPIAR SESIÓN (COMPATIBLE) ==========
function clearAdminSession() {
  console.log('🧹 Limpiando sesión...');
  
  // Limpiar sessionStorage (lo que TÚ usas)
  sessionStorage.removeItem('admin_session_token');
  sessionStorage.removeItem('admin_vista_panel_v1');
  sessionStorage.removeItem('admin_tab_activa_v1');
  sessionStorage.removeItem('admin_email');
  sessionStorage.removeItem('session_expires');
  sessionStorage.removeItem('device_id');
  
  // NO limpiar el device_id de localStorage, se reutiliza
  // localStorage.removeItem('admin_device_id');  // ← NO hacer esto
  
  // Limpiar variables globales (si las tienes)
  if (typeof adminSession !== 'undefined') {
    adminSession = null;
  }
  if (typeof sesionActiva !== 'undefined') {
    sesionActiva = false;
  }
  
  // Detener timers si existen
  if (adminExpiryTimer) clearTimeout(adminExpiryTimer);
  adminExpiryTimer=null;
  adminServerOffsetMs=0;
  adminServerAnchor=null;
  if (typeof sessionCheckInterval !== 'undefined' && sessionCheckInterval) {
    clearInterval(sessionCheckInterval);
  }
  
  // Eliminar elementos del DOM que puedan existir
  const sessionInfo = document.getElementById('session-info');
  if (sessionInfo) sessionInfo.remove();
  
  console.log('✅ Sesión limpiada localmente');
}

// ========== FUNCIÓN PARA VOLVER A LOGIN (COMPATIBLE) ==========
function resetToLoginState() {
  console.log('🔄 Regresando a estado de login...');
  
  // Ocultar panel, mostrar login
  const adminPanel = document.getElementById('admin-panel');
  const adminLogin = document.getElementById('admin-login');
  
  if (adminPanel) adminPanel.classList.add('oculto');
  if (adminLogin) adminLogin.classList.remove('oculto');
  
  // Limpiar campos
  const adminPassword = document.getElementById('admin-password');
  const adminError = document.getElementById('admin-error');
  
  if (adminPassword) adminPassword.value = '';
  if (adminError) {
    adminError.textContent = '';
    adminError.className = '';
  }
}

// ========== CONFIGURAR EVENT LISTENER ==========
document.addEventListener('DOMContentLoaded', function() {
  const logoutBtn = document.getElementById('logoutBtn');
  
  if (logoutBtn) {
    logoutBtn.addEventListener('click', logoutAdmin);
    console.log('✅ Botón de logout configurado');
  }
});



// ==================== NUEVA: VERIFICACIÓN SESIÓN ÚNICA POR USUARIO ====================
// Función para verificar si el usuario YA tiene sesión activa (en cualquier navegador)
async function cabecerasAdminAutenticadas() {
  const {data,error}=await supabase.auth.getSession();
  const accessToken=data?.session?.access_token;
  if(error)throw error;
  if(!accessToken)throw Object.assign(new Error('Vuelve a iniciar sesión en el administrador.'),{code:'ADMIN_AUTH_REQUIRED'});
  return {'Content-Type':'application/json','apikey':'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRia2l4Y3B3aXJqd2p2amludGtyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDYwNjYxNDksImV4cCI6MjA2MTY0MjE0OX0.QJmWLWSe-pRYwxWeel8df7JLhNUvMKaTpL0MCDorgho','Authorization':'Bearer '+accessToken};
}
async function verificarSesionAdmin() {
  const sessionToken=sessionStorage.getItem('admin_session_token');
  const deviceId=sessionStorage.getItem('device_id')||localStorage.getItem('admin_device_id');
  if(!sessionToken||!deviceId)return false;
  try{
    const response=await fetch('https://dbkixcpwirjwjvjintkr.supabase.co/functions/v1/verify-session',{
      method:'POST',headers:await cabecerasAdminAutenticadas(),
      body:JSON.stringify({sessionToken,deviceId})
    });
    if(sessionStorage.getItem('admin_session_token')!==sessionToken)return null;
    if(!response.ok)return response.status===401||response.status===403?false:null;
    const result=await response.json();
    if(result.reason==='SERVER_ERROR')return null;
    if(result.valid!==true||result.sameDevice!==true)return false;
    const expires=Date.parse(result.expiresAt);
    if(!Number.isFinite(expires))return null;
    const serverNow=Date.parse(result.serverNow);
    adminServerOffsetMs=Number.isFinite(serverNow)?serverNow-Date.now():0;
    adminServerAnchor=Number.isFinite(serverNow)&&typeof performance!=='undefined'
      ? {serverNow,monotonic:performance.now()} : null;
    sessionStorage.setItem('session_expires',result.expiresAt);
    localStorage.removeItem('session_expires');
    return true;
  }catch(err){
    console.error('Error verificando sesión:',err);
    if(err?.code==='ADMIN_AUTH_REQUIRED')return false;
    return null; // Una falla transitoria no equivale a una sesión vencida.
  }
}

// Función para mostrar alerta de sesión duplicada
function mostrarAlertaSesionDuplicada() {
  // Crear overlay bloqueante
  const overlay = document.createElement('div');
  overlay.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: rgba(0,0,0,0.8);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 9999;
  `;
  
  const alerta = document.createElement('div');
  alerta.style.cssText = `
    background: white;
    padding: 30px;
    border-radius: 10px;
    text-align: center;
    max-width: 500px;
    width: 90%;
    box-shadow: 0 5px 15px rgba(0,0,0,0.3);
  `;
  
  
  overlay.appendChild(alerta);
  document.body.appendChild(overlay);
}

// ==================== FIN NUEVAS FUNCIONES ====================


// ==================== LOGIN CON DOBLE FACTOR ====================
// ==================== LOGIN SEGURO CON EDGE FUNCTION ====================
async function loginAdmin() {
  sessionStorage.removeItem('pending_admin_login_proof');
  const email = document.getElementById('admin-email').value.trim();
  const password = document.getElementById('admin-password').value;
  const errorDiv = document.getElementById('admin-error');
  
  errorDiv.textContent = '';
  errorDiv.className = '';
  errorDiv.style.whiteSpace = 'pre-line';
  
  if (!email || !password) {
    errorDiv.textContent = 'Por favor ingresa email y contraseña';
    errorDiv.className = 'error';
    return;
  }
  
  console.log('🔄 Iniciando login con sesión única + OTP...');
  
  try {
    errorDiv.textContent = '🔐 Verificando credenciales...';
    errorDiv.className = 'info';
    
    // Obtener o generar deviceId único
    let deviceId = localStorage.getItem('admin_device_id');
    if (!deviceId) {
      deviceId = `device_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      localStorage.setItem('admin_device_id', deviceId);
    }
    
    console.log('📱 Device ID:', deviceId);
    
    // ========== PASO 1: VERIFICAR CREDENCIALES ==========
    errorDiv.textContent = '🔐 Verificando email y contraseña...';
    
    const response = await fetch(
      'https://dbkixcpwirjwjvjintkr.supabase.co/functions/v1/admin-auth',
      {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRia2l4Y3B3aXJqd2p2amludGtyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDYwNjYxNDksImV4cCI6MjA2MTY0MjE0OX0.QJmWLWSe-pRYwxWeel8df7JLhNUvMKaTpL0MCDorgho'
        },
        body: JSON.stringify({ 
          email: email.toLowerCase().trim(), 
          password: password,
          deviceId: deviceId,
          action: 'verify_credentials' // Nueva acción para solo verificar
        })
      }
    );
    
    console.log('📡 Estado respuesta:', response.status);
    const result = await response.json();
    
    if (!response.ok) {
      // MANEJO DE ERRORES ESPECÍFICOS
      if (result.error === "SESION_ACTIVA_OTRO_DISPOSITIVO") {
        errorDiv.innerHTML = `
          ⚠️ <strong>¡Ya hay 4 sesiones activas!</strong><br><br>
          Se permiten hasta 4 dispositivos/navegadores al mismo tiempo.<br><br>
          <strong>Solución:</strong><br>
          1. Ve al otro dispositivo/navegador<br>
          2. Cierra sesión allí primero<br>
          3. Intenta de nuevo aquí
        `;
        errorDiv.className = 'warning';
      } else if (result.error === "SESION_ACTIVA") {
        errorDiv.innerHTML = '⚠️ Ya hay 4 sesiones activas. Cierra sesión manualmente en uno de los otros dispositivos para entrar aquí.';
        errorDiv.className = 'warning';
      } else {
        errorDiv.textContent = result.error || 'Error de autenticación';
        errorDiv.className = 'error';
      }
      
      document.getElementById('admin-password').value = '';
      return;
    }
    
    // ========== PASO 2: CREDENCIALES CORRECTAS - ENVIAR OTP ==========
    console.log('✅ Credenciales verificadas correctamente');
    
    // Guardar credenciales temporalmente
    // Guardar solo datos necesarios, nunca la contraseña
sessionStorage.setItem('pending_email', email.toLowerCase().trim());
sessionStorage.setItem('pending_deviceId', deviceId);
if (!result.loginProof) {
  errorDiv.textContent = 'Actualiza la página e intenta el acceso nuevamente.';
  errorDiv.className = 'error';
  return;
}
sessionStorage.setItem('pending_admin_login_proof', result.loginProof);

errorDiv.innerHTML = '✅ <strong>Credenciales correctas</strong><br>📧 Enviando código de verificación...';
errorDiv.className = 'success';

// Evitar solicitar varias veces durante el límite del proveedor.
const esperaOTP=segundosEsperaAdminOTP();
if(esperaOTP>0){
  errorDiv.textContent='⏳ Se solicitó un código recientemente. Espera '+esperaOTP+' segundos antes de pedir otro.';
  errorDiv.className='info';
  document.getElementById('admin-password').value='';
  return;
}
// Enviar OTP
const { error: otpError } = await supabase.auth.signInWithOtp({
  email: email.toLowerCase().trim(),
  options: {
    shouldCreateUser: false,
    emailRedirectTo: window.location.origin
  }
});

if (otpError) {
  console.error('❌ Error enviando OTP:', otpError);

  errorDiv.textContent = mensajeErrorAdminOTP(otpError);
  if(otpError.status===429)iniciarEsperaAdminOTP();
  errorDiv.className = 'error';

  document.getElementById('admin-password').value = '';
  return;
}

document.getElementById('admin-password').value = '';
    
    console.log('✅ Solicitud OTP aceptada por Supabase');
    iniciarEsperaAdminOTP();
    
    // ========== PASO 3: MOSTRAR INTERFAZ OTP ==========
    mostrarInterfazOTP(email);
    
  } catch (error) {
    console.error('❌ Error en login:', error);
    
    let errorMsg = 'Error de conexión';
    if (error.message.includes('Failed to fetch')) {
      errorMsg = 'Error de red. Verifica tu conexión a internet';
    } else {
      errorMsg = error.message;
    }
    
    errorDiv.textContent = errorMsg;
    errorDiv.className = 'error';
    document.getElementById('admin-password').value = '';
  }
}

// ==================== FUNCIONES OTP ====================

function mostrarInterfazOTP(email) {
  // Ocultar campos de login
  const emailField = document.getElementById('admin-email').parentElement;
  const passwordField = document.getElementById('admin-password').parentElement;
  const loginButton = document.querySelector('button[onclick="loginAdmin()"]');
  
  if (emailField) emailField.style.display = 'none';
  if (passwordField) passwordField.style.display = 'none';
  if (loginButton) loginButton.style.display = 'none';
  
  // Crear o mostrar contenedor OTP
  let otpContainer = document.getElementById('otp-container');
  
  if (!otpContainer) {
    otpContainer = document.createElement('div');
    otpContainer.id = 'otp-container';
    otpContainer.style.cssText = `
      margin-top: 20px;
      padding: 20px;
      border: 2px solid #4CAF50;
      border-radius: 10px;
      background: #f9f9f9;
    `;
    
    otpContainer.innerHTML = `
      <h3 style="color: #4CAF50; margin-top: 0;">🔐 Verificación en Dos Pasos</h3>
      <p>✅ <strong>Credenciales verificadas</strong></p>
      <p>📧 Código solicitado para: <strong id="otp-email-display">${escaparHTML(email)}</strong></p>
      
      <div style="margin: 15px 0;">
        <label for="otp-code"><strong>Código de 6 dígitos:</strong></label><br>
        <input type="text" id="otp-code" 
               placeholder="123456" 
               maxlength="6" 
               style="font-size: 20px; text-align: center; letter-spacing: 8px; padding: 10px; width: 160px; border: 2px solid #ddd; border-radius: 5px;"
               oninput="this.value = this.value.replace(/\D/g, '').slice(0,6)">
      </div>
      
      <div style="margin: 15px 0;">
        <button onclick="verificarOTP()" 
                style="background: #4CAF50; color: white; padding: 10px 20px; border: none; border-radius: 5px; font-size: 16px; cursor: pointer;">
          ✅ Verificar Código
        </button>
        
        <button id="otp-resend" onclick="reenviarOTP()" 
                style="background: #FF9800; color: white; padding: 10px 20px; border: none; border-radius: 5px; font-size: 16px; cursor: pointer; margin-left: 10px;">
          🔄 Solicitar otro código
        </button>
        
        <button onclick="cancelarOTP()" 
                style="background: #f44336; color: white; padding: 10px 20px; border: none; border-radius: 5px; font-size: 16px; cursor: pointer; margin-left: 10px;">
          ❌ Cancelar
        </button>
      </div>
      
      <div id="otp-timer" style="color: #666; font-size: 14px;">
        ⏰ Código válido por: <span id="otp-countdown">10:00</span>
      </div>
      
      <div id="otp-error" style="color: #f44336; margin-top: 10px; min-height: 20px;"></div>
    `;
    
    const loginSection = document.getElementById('admin-login');
    loginSection.appendChild(otpContainer);
  } else {
    otpContainer.style.display = 'block';
    document.getElementById('otp-email-display').textContent = email;
  }
  
  // Mostrar el tiempo antes de solicitar otro código.
  iniciarTimerOTP();
  actualizarReenvioAdminOTP();
  
  // Enfocar campo OTP
  setTimeout(() => {
    const otpInput = document.getElementById('otp-code');
    if (otpInput) otpInput.focus();
  }, 100);
}

async function verificarOTP() {
  const otpCode = document.getElementById('otp-code').value.trim();
  const errorDiv = document.getElementById('otp-error') || document.getElementById('admin-error');
  const email = sessionStorage.getItem('pending_email');
  const deviceId = sessionStorage.getItem('pending_deviceId');
  
  console.log('🔍 Verificando código del correo...');
  
  if (!otpCode || otpCode.length !== 6) {
    mostrarErrorOTP('❌ Ingresa un código de 6 dígitos');
    return;
  }
  
  if (!email || !deviceId) {
    mostrarErrorOTP('❌ Sesión expirada. Vuelve a intentar.');
    cancelarOTP();
    return;
  }
  
  try {
    mostrarErrorOTP('🔐 Verificando código...');
    document.getElementById('otp-code').disabled = true;
    
    // 1. VERIFICAR OTP CON SUPABASE AUTH
    const { data, error } = await supabase.auth.verifyOtp({
      email: email,
      token: otpCode,
      type: 'email'
    });
    
    if (error) {
      if (error.message.includes('token has expired')) {
        mostrarErrorOTP('❌ El código ha expirado. Solicita uno nuevo.');
      } else if (error.message.includes('invalid')) {
        mostrarErrorOTP('❌ Código incorrecto. Intenta de nuevo.');
      } else {
        mostrarErrorOTP('❌ Error: ' + error.message);
      }
      document.getElementById('otp-code').disabled = false;
      document.getElementById('otp-code').focus();
      return;
    }
    
    console.log('✅ OTP verificado correctamente');
    mostrarErrorOTP('✅ Código correcto. Creando sesión...');
    
    // 2. CREAR SESIÓN ÚNICA CON EDGE FUNCTION (¡ESTO FALTA!)
    console.log('🔄 Creando sesión única después de OTP...');
    
    const response = await fetch(
      'https://dbkixcpwirjwjvjintkr.supabase.co/functions/v1/admin-auth',
      {
        method: 'POST',
        headers: await cabecerasAdminAutenticadas(),
        body: JSON.stringify({ 
          email: email.toLowerCase().trim(), 
          deviceId: deviceId,
          loginProof: sessionStorage.getItem('pending_admin_login_proof'),
          action: 'create_session_otp' // ¡IMPORTANTE!
        })
      }
    );
    
    console.log('📡 Respuesta Edge Function:', response.status);
    
    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.message || errorData.error || 'Error creando sesión');
    }
    
    const result = await response.json();
    
    // 3. GUARDAR DATOS DE SESIÓN
    sessionStorage.setItem('admin_session_token', result.sessionToken);
sessionStorage.setItem('admin_email', result.email);
sessionStorage.setItem('session_expires', result.expiresAt);
sessionStorage.setItem('device_id', result.deviceId);

// El deviceId sí puede quedar en localStorage
localStorage.setItem('admin_device_id', result.deviceId);

// Limpia tokens viejos que hayan quedado guardados
localStorage.removeItem('admin_session_token');
localStorage.removeItem('admin_email');
localStorage.removeItem('session_expires');
    
    // Actualizar deviceId si es necesario
    if (result.deviceId && result.deviceId !== deviceId) {
      localStorage.setItem('admin_device_id', result.deviceId);
    }
    
    // Variables globales
    adminSession = { email: result.email, token: result.sessionToken };
    sesionActiva = true;
    sessionStorage.setItem('admin_vista_panel_v1','panel');
    
    // Limpiar datos temporales
    sessionStorage.removeItem('pending_email');
    sessionStorage.removeItem('pending_deviceId');
    sessionStorage.removeItem('pending_password');
    sessionStorage.removeItem('pending_admin_login_proof');
                             
    
    // 4. MOSTRAR ÉXITO Y REDIRIGIR
    mostrarErrorOTP('✅ ¡Autenticación completada! Redirigiendo...');
    
    // Redirigir al panel
    setTimeout(() => {
      document.getElementById('admin-login').classList.add('oculto');
      document.getElementById('admin-panel').classList.remove('oculto');
      document.getElementById('admin-email-display').textContent = result.email;
      restaurarTabAdmin();
      
      // Iniciar controles
      iniciarDetectorActividad();
      resetInactivityTimer();
    
      
      // Cargar panel
      cargarPanelAdmin();
      activarRefrescoAutomaticoAdmin();
      
    }, 1000);
    
  } catch (error) {
    console.error('❌ Error en verificarOTP:', error);
    mostrarErrorOTP('❌ Error: ' + error.message);
    document.getElementById('otp-code').disabled = false;
  }
}
async function crearSesionUnicaOTP(email, deviceId) {
  try {
    const response = await fetch(
      'https://dbkixcpwirjwjvjintkr.supabase.co/functions/v1/admin-auth',
      {
        method: 'POST',
        headers: await cabecerasAdminAutenticadas(),
        body: JSON.stringify({ 
          email: email.toLowerCase().trim(), 
          deviceId: deviceId,
          loginProof: sessionStorage.getItem('pending_admin_login_proof'),
          action: 'create_session_otp' // Nueva acción para crear sesión después de OTP
        })
      }
    );
    
    const result = await response.json();
    
    if (!response.ok) {
      throw new Error(result.error || 'Error creando sesión');
    }
    
    // Guardar datos de sesión
    sessionStorage.setItem('admin_session_token', result.sessionToken);
    sessionStorage.setItem('admin_email', result.email);
    sessionStorage.setItem('session_expires', result.expiresAt);
    sessionStorage.setItem('device_id', result.deviceId);
    
    // Actualizar deviceId si es necesario
    if (result.deviceId && result.deviceId !== deviceId) {
      localStorage.setItem('admin_device_id', result.deviceId);
    }
    
    // Variables globales
    adminSession = { email: result.email, token: result.sessionToken };
    sesionActiva = true;
    sessionStorage.setItem('admin_vista_panel_v1','panel');
    
    // Limpiar datos temporales
    sessionStorage.removeItem('pending_email');
    sessionStorage.removeItem('pending_deviceId');
    sessionStorage.removeItem('pending_password');
    sessionStorage.removeItem('pending_admin_login_proof');
    
    // Mostrar éxito y redirigir
    const errorDiv = document.getElementById('admin-error');
    errorDiv.innerHTML = '✅ <strong>¡Acceso concedido!</strong><br>Verificación en dos pasos completada';
    errorDiv.className = 'success';
    
    // Redirigir al panel
    setTimeout(() => {
      document.getElementById('admin-login').classList.add('oculto');
      document.getElementById('admin-panel').classList.remove('oculto');
      document.getElementById('admin-email-display').textContent = result.email;
      restaurarTabAdmin();
      
      // Iniciar controles
      iniciarDetectorActividad();
      resetInactivityTimer();
      
      // Cargar panel
      cargarPanelAdmin();
      
    }, 1000);
    
  } catch (error) {
    console.error('❌ Error creando sesión:', error);
    mostrarErrorOTP('❌ Error creando sesión: ' + error.message);
    
    // Rehabilitar campo OTP
    document.getElementById('otp-code').disabled = false;
  }
}

async function reenviarOTP() {
  const email = sessionStorage.getItem('pending_email');
  if(!email){mostrarErrorOTP('❌ No hay un acceso pendiente. Vuelve a ingresar con tu contraseña.');return;}
  const segundos=segundosEsperaAdminOTP();
  if(segundos>0){mostrarErrorOTP('⏳ Espera '+segundos+' segundos antes de solicitar otro código. Revisa Recibidos y Spam.');return;}
  if(adminOtpEnviando)return;
  adminOtpEnviando=true;actualizarReenvioAdminOTP();
  try{
    mostrarErrorOTP('🔄 Solicitando un nuevo código…');
    const {error}=await supabase.auth.signInWithOtp({
      email:email,
      options:{shouldCreateUser:false,emailRedirectTo:window.location.origin}
    });
    if(error)throw error;
    iniciarEsperaAdminOTP();
    mostrarErrorOTP('✅ Supabase aceptó la solicitud. Comprueba Recibidos, Spam y Promociones en el correo autorizado.');
    iniciarTimerOTP();
  }catch(error){
    console.error('Error al solicitar OTP:',error);
    if(error.status===429)iniciarEsperaAdminOTP();
    mostrarErrorOTP(mensajeErrorAdminOTP(error));
  }finally{
    adminOtpEnviando=false;actualizarReenvioAdminOTP();
  }
}

function cancelarOTP() {
  // Limpir timer
  clearInterval(window.otpTimerInterval);
  
  // Limpiar datos temporales
  sessionStorage.removeItem('pending_email');
  sessionStorage.removeItem('pending_deviceId');
  sessionStorage.removeItem('pending_password');
    sessionStorage.removeItem('pending_admin_login_proof');
  
  // Ocultar OTP
  const otpContainer = document.getElementById('otp-container');
  if (otpContainer) {
    otpContainer.style.display = 'none';
  }
  
  // Mostrar campos de login
  const emailField = document.getElementById('admin-email').parentElement;
  const passwordField = document.getElementById('admin-password').parentElement;
  const loginButton = document.querySelector('button[onclick="loginAdmin()"]');
  
  if (emailField) emailField.style.display = 'block';
  if (passwordField) passwordField.style.display = 'block';
  if (loginButton) loginButton.style.display = 'block';
  
  // Limpiar campos
  document.getElementById('admin-password').value = '';
  if (document.getElementById('otp-code')) {
    document.getElementById('otp-code').value = '';
  }
  
  // Limpiar mensajes
  const errorDiv = document.getElementById('admin-error');
  if (errorDiv) {
    errorDiv.textContent = '';
    errorDiv.className = '';
  }
  
  // Enfocar email
  document.getElementById('admin-email').focus();
}

function iniciarTimerOTP() {
  clearInterval(window.otpTimerInterval);
  
  let tiempoRestante = 10 * 60; // 10 minutos en segundos
  
  window.otpTimerInterval = setInterval(() => {
    tiempoRestante--;
    
    if (tiempoRestante <= 0) {
      clearInterval(window.otpTimerInterval);
      mostrarErrorOTP('⏰ El código ha expirado');
      return;
    }
    
    const minutos = Math.floor(tiempoRestante / 60);
    const segundos = tiempoRestante % 60;
    
    const countdownElement = document.getElementById('otp-countdown');
    if (countdownElement) {
      countdownElement.textContent = `${minutos}:${segundos.toString().padStart(2, '0')}`;
      
      // Cambiar color cuando queden 2 minutos
      if (tiempoRestante <= 120) {
        countdownElement.style.color = '#f44336';
        countdownElement.style.fontWeight = 'bold';
      }
    }
  }, 1000);
}

function mostrarErrorOTP(mensaje) {
  const errorDiv = document.getElementById('otp-error');
  if (errorDiv) {
    errorDiv.textContent = mensaje;
    errorDiv.style.color = mensaje.startsWith('✅') ? '#4CAF50' : '#f44336';
  }
}

// Función fallback si OTP falla


// Función para forzar cierre remoto
async function forzarCerrarSesionRemota() {
  const errorDiv = document.getElementById('admin-error');
  
  try {
    errorDiv.textContent = '🔄 Forzando cierre de sesión remota...';
    errorDiv.className = 'info';
    
    // Aquí necesitarías crear otra   Edge Function o modificar la existente
    // para forzar el cierre de todas las sesiones
    
    // Por ahora, usamos un enfoque simple: limpiar la tabla
    const response = await fetch(
      'https://dbkixcpwirjwjvjintkr.supabase.co/functions/v1/update-session',
      {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRia2l4Y3B3aXJqd2p2amludGtyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDYwNjYxNDksImV4cCI6MjA2MTY0MjE0OX0.QJmWLWSe-pRYwxWeel8df7JLhNUvMKaTpL0MCDorgho'
        },
        body: JSON.stringify({ 
          action: "force_logout_all"
        })
      }
    );
    if (response.ok) {
      errorDiv.innerHTML = '✅ Sesiones remotas cerradas.<br>Ahora puedes iniciar sesión.';
      errorDiv.className = 'success';
      
      // recargar la página después de 2 segundos
      setTimeout(() => {
        location.reload();
      }, 2000);
    } else {
      throw new Error('Error forzando cierre');
    }
    
  } catch (error) {
    console.error('❌ Error forzando cierre:', error);
    errorDiv.textContent = 'Error al forzar cierre remoto';
    errorDiv.className = 'error';
  }
}

// Función para cancelar login
function cancelarLogin() {
  const errorDiv = document.getElementById('admin-error');
  errorDiv.textContent = '';
  errorDiv.className = '';
  document.getElementById('admin-password').value = '';
}
// Función auxiliar para generar ID de dispositivo
function generateDeviceId() {
  let deviceId = localStorage.getItem('admin_device_id');

  if (!deviceId) {
    deviceId =
      'device_' +
      btoa(navigator.userAgent).substring(0, 20) + '_' +
      Date.now() + '_' +
      Math.random().toString(36).substr(2, 9);

    localStorage.setItem('admin_device_id', deviceId);
  }

  return deviceId;
}


// Función pa obtener IP del cliente (simplificada)
async function getClientIP() {
  try {
    const response = await fetch('https://api.ipify.org?format=json');
    const data = await response.json();
    return data.ip;
  } catch {
    return 'unknown';
  }
}

// Función para continuar con sesión exitosa
function proceedWithSession(sessionToken, email, expiresAt) {
  console.log('✅ Sesión única creada exitosamente');
  
  // Guardar sesión localmente
  sessionStorage.setItem('admin_session_token', sessionToken);
  sessionStorage.setItem('admin_email', email);
  sessionStorage.setItem('session_expires', expiresAt);
  sessionStorage.setItem('device_id', generateDeviceId());
  
  // Actualizar variables globales
  adminSession = { email: email, token: sessionToken };
  sesionActiva = true;
  
  // Mostrar mensaje de éxito
  const errorDiv = document.getElementById('admin-error');
  errorDiv.innerHTML = '✅ <strong>Autenticación exitosa!</strong><br><small>Sesión única activa</small>';
  errorDiv.className = 'success';
  
  setTimeout(() => {
    document.getElementById('admin-email-display').textContent = email;
    mostrarPanelAdminSeguro(sessionToken);
    
    // Iniciar controles de sesión
    iniciarDetectorActividad();
    resetInactivityTimer();
  }, 1000);
}
// Nueva función para mostrar panel seguro
async function mostrarPanelAdminSeguro(sessionToken) {
  console.log('🎉 Mostrando panel admin seguro');

  // Ocultar todas las secciones visibles
  document.querySelectorAll('section').forEach(sec => sec.classList.add('oculto'));

  // Ocultar login si estaba abierto
  document.getElementById('admin-login').classList.add('oculto');

  // Mostrar panel admin
  const panel = document.getElementById('admin-panel');
  panel.classList.remove('oculto');
  // UI preference only; backend verification is still mandatory on every refresh.
  if (sessionStorage.getItem('admin_session_token')) {
    sessionStorage.setItem('admin_vista_panel_v1','panel');
  }
  restaurarTabAdmin();

  // Insertar info de sesión
  const sessionInfo = document.createElement('div');
  sessionInfo.id = 'session-info';
  sessionInfo.style.cssText = `
    margin: 10px 0;
    padding: 10px;
    border-radius: 5px;
    font-size: 14px;
    background: #d4edda;
    color: #155724;
    border: 1px solid #c3e6cb;
  `;
  sessionInfo.innerHTML = `
    🔒 <strong>SESIÓN SEGURA ACTIVA</strong><br>
    <small>Autenticación vía Edge Function</small><br>
  `;
  const firstElement = panel.querySelector('h2').nextElementSibling;
  if (firstElement) panel.insertBefore(sessionInfo, firstElement.nextSibling);

  // Cargar datos del panel y refresco automático
  await cargarPanelAdmin();
  activarRefrescoAutomaticoAdmin();

  // Llevar la ventana al top
  
}
// Función para verificar OTP

// Función para verificación periódica de sesión
let verificacionInterval = null;

function mostrarCampoOTP() {
  const loginForm = document.getElementById('login-fields');
  const email = sessionStorage.getItem('admin_email_temp') || '';
  
  // Crear contenedor OTP
  const otpContainer = document.getElementById('otp-container');
  if (otpContainer) {
    otpContainer.style.display = 'block';
    document.getElementById('otp-email-display').textContent = email;
  }
  
  // Ocultar campos de contraseña
  document.getElementById('admin-password').parentElement.style.display = 'none';
  document.querySelector('button[onclick="loginAdmin()"]').style.display = 'none';
  
  // Configurar timeout automático para OTP
  clearTimeout(otpTimeout);
  otpTimeout = setTimeout(() => {
    if (!sesionActiva) {
      const errorDiv = document.getElementById('admin-error');
      errorDiv.innerHTML = '⏰ <strong>Código expirado</strong><br>El código OTP ha expirado. Vuelve a intentar.';
      errorDiv.className = 'error';
      cancelarOTP();
    }
  }, OTP_TIMEOUT);
  
  document.getElementById('otp-code').focus();
}



// Generar token único para sesión
function generateSessionToken() {
  return 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// Mostrar panel admin con OTP
async function mostrarPanelAdminOTP(sessionToken) {
  
  document.getElementById('admin-login').classList.add('oculto');
  document.getElementById('admin-panel').classList.remove('oculto');
  
  // Mostrar estado de sesión única
  const sessionInfo = document.createElement('div');
  sessionInfo.id = 'session-info';
  sessionInfo.style.margin = '10px 0';
  sessionInfo.style.padding = '10px';
  sessionInfo.style.borderRadius = '5px';
  sessionInfo.style.fontSize = '14px';
  sessionInfo.style.background = '#d4edda';
  sessionInfo.style.color = '#155724';
  sessionInfo.style.border = '1px solid #c3e6cb';
  sessionInfo.innerHTML = `
    ✅ <strong>SESIÓN ACTIVA · MÁXIMO 2</strong><br>
    <small>Para abrir una tercera sesión, primero cierra una de las otras dos.</small><br>
  `;
  
  const panel = document.getElementById('admin-panel');
  const firstElement = panel.querySelector('h2').nextElementSibling;
  if (firstElement) {
    panel.insertBefore(sessionInfo, firstElement.nextSibling);
  }
  
  // Agregar botón de cerrar sesión prominente
  const cerrarBtn = document.createElement('button');
  cerrarBtn.textContent = '🔒 Cerrar Sesión (Liberar Panel)';
  cerrarBtn.className = 'btn-danger';
  cerrarBtn.style.margin = '10px 0';
  cerrarBtn.style.padding = '10px 20px';
  cerrarBtn.style.fontSize = '16px';
  cerrarBtn.onclick = logoutAdmin;
  
  // Agregar botón de forzar cierre remoto
  const forzarBtn = document.createElement('button');
  forzarBtn.textContent = '🔓 Forzar Cierre Remoto';
  forzarBtn.style.margin = '10px 10px';
  forzarBtn.style.padding = '10px 20px';
  forzarBtn.style.fontSize = '16px';
  forzarBtn.style.background = '#ff6b6b';
  forzarBtn.style.color = 'white';
  forzarBtn.style.border = 'none';
  forzarBtn.style.borderRadius = '5px';
  forzarBtn.onclick = forzarCerrarSesionRemota;
  
  if (firstElement) {
    panel.insertBefore(cerrarBtn, firstElement.nextSibling.nextSibling);
    panel.insertBefore(forzarBtn, cerrarBtn.nextSibling);
  }
  
  // Cargar datos del panel
  await cargarPanelAdmin();
  activarRefrescoAutomaticoAdmin();
}


// El reloj del dispositivo sólo decide cuándo consultar. El servidor decide si venció.
function horaEstimadaServidorAdmin(){
  if(adminServerAnchor&&typeof performance!=='undefined')
    return adminServerAnchor.serverNow+Math.max(0,performance.now()-adminServerAnchor.monotonic);
  return Date.now()+adminServerOffsetMs;
}
async function confirmarVencimientoAdmin(){
  const token=sessionStorage.getItem('admin_session_token');
  if(!sesionActiva||!token)return;
  if(adminExpiryCheck&&adminExpiryCheck.token===token)return adminExpiryCheck.promise;
  const check={token,promise:null};
  adminExpiryCheck=check;
  check.promise=(async()=>{
    try{
      const valid=await verificarSesionAdmin();
      if(!sesionActiva||sessionStorage.getItem('admin_session_token')!==token)return;
      if(valid===false){
        const panel=document.getElementById('admin-panel');
        const wasVisible=panel&&!panel.classList.contains('oculto');
        await cerrarSesionAdmin(wasVisible);return;
      }
      clearTimeout(adminExpiryTimer);
      if(valid===true){
        const remaining=Date.parse(sessionStorage.getItem('session_expires')||'')-horaEstimadaServidorAdmin();
        adminExpiryTimer=setTimeout(()=>void confirmarVencimientoAdmin(),Math.max(1000,Number.isFinite(remaining)?remaining:15000));
      }else{
        // Conserva la sesión durante una interrupción de conexión y reintenta.
        adminExpiryTimer=setTimeout(()=>void confirmarVencimientoAdmin(),15000);
      }
    }finally{if(adminExpiryCheck===check)adminExpiryCheck=null;}
  })();
  return check.promise;
}
function programarVencimientoAdmin(){
  clearTimeout(adminExpiryTimer);adminExpiryTimer=null;
  if(!sesionActiva)return;
  const remaining=Date.parse(sessionStorage.getItem('session_expires')||'')-horaEstimadaServidorAdmin();
  if(!Number.isFinite(remaining)||remaining<=0){void confirmarVencimientoAdmin();return;}
  adminExpiryTimer=setTimeout(()=>void confirmarVencimientoAdmin(),remaining);
}
// Nombre anterior conservado para los puntos de entrada existentes.
function resetInactivityTimer(){programarVencimientoAdmin();}
function iniciarDetectorActividad(){
  if(detectorIniciado)return;
  detectorIniciado=true;
  // Revalidar y sincronizar con la hora del servidor al regresar de una suspensión.
  const revisar=()=>{if(sesionActiva)void confirmarVencimientoAdmin();};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)revisar();});
  window.addEventListener('pageshow',revisar);
  window.addEventListener('focus',revisar);
}

// Limpiar storage temporal
function limpiarStorageTemporal() {
  sessionStorage.removeItem('admin_email_temp');
  clearTimeout(otpTimeout);
  
  // Limpiar tokens temporales de Supabase
  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.includes('sb-')) {
      keysToRemove.push(key);
    }
  }
  
  keysToRemove.forEach(key => localStorage.removeItem(key));
}

// ==================== VERIFICACIÓN INICIAL ====================
async function verificarSesionInicial() {
  console.log('🔍 Verificando sesión inicial al cargar...');

  // Ocultar panel y login mientras se verifica
  document.getElementById('admin-panel')?.classList.add('oculto');
  document.getElementById('admin-login')?.classList.add('oculto');
  if ((document.getElementById('ganadores')?.classList.contains('oculto') !== false && document.getElementById('premios-pagados')?.classList.contains('oculto') !== false)) document.getElementById('bienvenida')?.classList.remove('oculto');

  const sessionToken = sessionStorage.getItem('admin_session_token');

  if (!sessionToken) {
    console.log('ℹ️ No hay token guardado');
    return;
  }

  try {
    const esValida = await verificarSesionAdmin();

    if (esValida) {
     const email = sessionStorage.getItem('admin_email');

      console.log('✅ Sesión válida guardada para:', email);

      adminSession = { email, token: sessionToken };
      sesionActiva = true;

      if (document.getElementById('admin-email-display')) {
        document.getElementById('admin-email-display').textContent = email;
      }

      // Verificación exitosa: restaurar la vista ANTES de pedir datos.
      // Una falla de red al cargar inscripciones no debe cerrar una sesión válida.
      if (sessionStorage.getItem('admin_vista_panel_v1') !== 'publica') {
        document.querySelectorAll('section').forEach(sec => sec.classList.add('oculto'));
        document.getElementById('admin-panel')?.classList.remove('oculto');
        document.getElementById('modal-terminos')?.classList.add('oculto');
        if (typeof restaurarTabAdmin === 'function') restaurarTabAdmin();
      }
      iniciarDetectorActividad();
      resetInactivityTimer();
      try {
        await cargarPanelAdmin();
      } catch (errorDatos) {
        console.warn('No se pudieron cargar los datos del admin; sesión conservada:', errorDatos);
      }
      activarRefrescoAutomaticoAdmin();
      return;

    } else if(esValida===null){
      console.warn('No se pudo verificar la sesión por el momento; se conserva para reintentar.');
      return;
    } else {
  console.log('⚠️ Sesión inválida, limpiando...');

  sessionStorage.removeItem('admin_session_token');
  sessionStorage.removeItem('admin_vista_panel_v1');
  sessionStorage.removeItem('admin_email');
  sessionStorage.removeItem('session_expires');
  sessionStorage.removeItem('device_id');

  localStorage.removeItem('admin_session_token');
  localStorage.removeItem('admin_email');
  localStorage.removeItem('session_expires');

  sesionActiva = false;
  adminSession = null;

  document.getElementById('admin-login')?.classList.add('oculto');
  document.getElementById('admin-panel')?.classList.add('oculto');
  if ((document.getElementById('ganadores')?.classList.contains('oculto') !== false && document.getElementById('premios-pagados')?.classList.contains('oculto') !== false)) document.getElementById('bienvenida')?.classList.remove('oculto');
}
 } catch (error) {
  console.error('❌ Error verificando sesión inicial:', error);

  sessionStorage.removeItem('admin_session_token');
  sessionStorage.removeItem('admin_vista_panel_v1');
  sessionStorage.removeItem('admin_email');
  sessionStorage.removeItem('session_expires');
  sessionStorage.removeItem('device_id');

  localStorage.removeItem('admin_session_token');
  localStorage.removeItem('admin_email');
  localStorage.removeItem('session_expires');

  sesionActiva = false;
  adminSession = null;

  document.getElementById('admin-login')?.classList.add('oculto');
  document.getElementById('admin-panel')?.classList.add('oculto');
  if ((document.getElementById('ganadores')?.classList.contains('oculto') !== false && document.getElementById('premios-pagados')?.classList.contains('oculto') !== false)) document.getElementById('bienvenida')?.classList.remove('oculto');
}
}
// ==================== FUNCIONES FALTANTES QUE NECESITA EL HTML ====================

// Función para ver lista de aprobados
async function verListaAprobados() {
  const { data, error } = await supabase
    .from('inscripciones')
    .select('*')
    .eq('estado', 'aprobado');

  const listaDiv = document.getElementById('listaAprobados');
  if (!listaDiv) {
    console.error('Elemento listaAprobados no encontrado');
    return;
  }

  listaDiv.innerHTML = '';

  if (error) {
    console.error('Error al obtener aprobados:', error);
    listaDiv.innerHTML = '<p>Error al obtener la lista.</p>';
    return;
  }

  if (data.length === 0) {
    listaDiv.innerHTML = '<p>No hay personas aprobadas.</p>';
    return;
  }

  const tabla = document.createElement('table');
  tabla.style.width = '100%';
  tabla.style.borderCollapse = 'collapse';

  tabla.innerHTML = `
    <thead>
      <tr>
        <th style="border: 1px solid #ccc; padding: 8px;">Nombre</th>
        <th style="border: 1px solid #ccc; padding: 8px;">Cédula</th>
        <th style="border: 1px solid #ccc; padding: 8px;">Cartones</th>
        <th style="border: 1px solid #ccc; padding: 8px;">Pago Móvil</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;

  const tbody = tabla.querySelector('tbody');

  data.forEach(item => {
    const tr = document.createElement('tr');

    tr.innerHTML = `
      <td style="border: 1px solid #ccc; padding: 8px;">${escaparHTML(item.nombre || '')}${item.origen_registro==='premio_dinamica'?'<br><small>🎁 Premio de dinámica</small>':item.origen_registro==='premio_slot'?'<br><small>🎁 Premio del slot</small>':item.origen_registro==='bot'?'<br><small>🤖 Compra del bot</small>':item.origen_registro==='soporte'?'<br><small>🧑‍💻 Compra de soporte</small>':''}</td>
      <td style="border: 1px solid #ccc; padding: 8px;">${escaparHTML(item.cedula || '')}</td>
      <td style="border: 1px solid #ccc; padding: 8px;">
        ${escaparHTML(Array.isArray(item.cartones) ? item.cartones.join(', ') : '')}
      </td>
      <td style="border: 1px solid #ccc; padding: 8px;">
  ${escaparHTML(item.pago_banco || '')}<br>
  ${escaparHTML(item.pago_telefono || '')}<br>
  ${escaparHTML(item.pago_cedula || '')}
</td>
    `;

    tbody.appendChild(tr);
  });

  listaDiv.appendChild(tabla);
}

// Función para detectar cartones duplicados
async function detectarCartonesDuplicados() {
  const boton = document.getElementById('btnDuplicados');
  if (!boton) return;
  
  const prev = boton.textContent;
  boton.disabled = true;
  boton.textContent = 'Buscando duplicados...';

  try {
    const { data, error } = await supabase
      .from('inscripciones')
      .select('id,nombre,cedula,estado,cartones')
      .in('estado', ['pendiente', 'aprobado']);

    if (error) throw error;

    const indice = new Map();

    (data || []).forEach(ins => {
      if (!Array.isArray(ins.cartones)) return;

      const únicos = new Set(
        ins.cartones
          .map(x => {
            if (typeof x === 'number') return x;
            if (typeof x === 'string') return parseInt(x, 10);
            try {
              const s = (x && typeof x === 'object') ? JSON.stringify(x) : String(x);
              return parseInt(s.replace(/[^0-9\-]/g,''), 10);
            } catch { return NaN; }
          })
          .filter(n => Number.isFinite(n))
      );

      únicos.forEach(n => {
        if (!indice.has(n)) indice.set(n, []);
        indice.get(n).push({ id: ins.id, nombre: ins.nombre || '', cedula: ins.cedula || '' });
      });
    });

    const duplicados = [];
    const duplicadosSet = new Set();
    
    for (const [numero, dueños] of indice.entries()) {
      if (dueños.length > 1) {
        duplicados.push({
          numero,
          personas: dueños,
          veces: dueños.length
        });
        duplicadosSet.add(numero);
      }
    }

    duplicados.sort((a, b) => (b.veces - a.veces) || (a.numero - b.numero));

    renderDuplicados(duplicados);
    resaltarCeldasDuplicadas(duplicadosSet);

  } catch (e) {
    console.error(e);
    const cont = document.getElementById('duplicadosResultado');
    if (cont) {
      cont.innerHTML = '<p style="color:#f44336;">Error buscando duplicados. Revisa la consola.</p>';
    }
  } finally {
    boton.disabled = false;
    boton.textContent = prev;
  }
}

// Función auxiliar para renderizar duplicados
function renderDuplicados(lista) {
  const cont = document.getElementById('duplicadosResultado');
  if (!cont) return;
  
  cont.innerHTML = '';

  if (!lista.length) {
    cont.innerHTML = '<p style="color:#4caf50;font-weight:bold;">No se encontraron cartones duplicados en inscripciones activas.</p>';
    return;
  }

  const tabla = document.createElement('table');
  tabla.style.width = '100%';
  tabla.style.borderCollapse = 'collapse';
  tabla.innerHTML = `
    <thead>
      <tr>
        <th style="border:1px solid #ccc;padding:6px;">Cartón</th>
        <th style="border:1px solid #ccc;padding:6px;">Personas</th>
        <th style="border:1px solid #ccc;padding:6px;">Veces</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  
  const tbody = tabla.querySelector('tbody');

  lista.forEach(row => {
    const tr = document.createElement('tr');
    
    const tdNumero = document.createElement('td');
    tdNumero.style.border = '1px solid #ccc';
    tdNumero.style.padding = '6px';
    tdNumero.textContent = String(row.numero);
    
    const tdPersonas = document.createElement('td');
    tdPersonas.style.border = '1px solid #ccc';
    tdPersonas.style.padding = '6px';
    tdPersonas.textContent = row.personas.map(p => `${p.nombre} (${p.cedula})`).join(', ');
    
    const tdVeces = document.createElement('td');
    tdVeces.style.border = '1px solid #ccc';
    tdVeces.style.padding = '6px';
    tdVeces.textContent = String(row.veces);
    
    tr.appendChild(tdNumero);
    tr.appendChild(tdPersonas);
    tr.appendChild(tdVeces);
    tbody.appendChild(tr);
  });

  cont.appendChild(tabla);
}

// Función auxiliar para resaltar celdas duplicadas
function resaltarCeldasDuplicadas(duplicadosSet) {
  const cartonesCells = document.querySelectorAll('#tabla-comprobantes tbody tr td:nth-child(5)');
  cartonesCells.forEach(td => {
    const nums = td.textContent
      .split(',')
      .map(s => parseInt(s.trim(), 10))
      .filter(n => Number.isFinite(n));

    const tieneDuplicado = nums.some(n => duplicadosSet.has(n));
    td.style.backgroundColor = tieneDuplicado ? 'rgba(255,0,0,0.18)' : '';
  });
}

// Función para r huérfanos
async function verHuerfanos() {
  const btn = document.getElementById('btnVerHuerfanos');
  if (!btn) return;
  
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Buscando...';
  
  try {
    const { data, error } = await supabase.rpc('rpc_listar_cartones_huerfanos', {
      _min_age: '5 minutes'
    });
    
    if (error) throw error;
    
    renderTablaHuerfanos(data || []);
    
  } catch (e) {
    console.error(e);
    const resultado = document.getElementById('huerfanosResultado');
    if (resultado) {
      resultado.innerHTML = '<p style="color:#f44336;">Error buscando huérfanos. Revisa consola.</p>';
    }
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
}

// Función para renderizar tabla de huérfanos
function renderTablaHuerfanos(rows) {
  const cont = document.getElementById('huerfanosResultado');
  if (!cont) return;
  
  cont.innerHTML = '';

  if (!rows || rows.length === 0) {
    cont.innerHTML = '<p style="color:#4caf50;font-weight:bold;">No hay cartones huérfanos.</p>';
    return;
  }

  const tabla = document.createElement('table');
  tabla.style.width = '100%';
  tabla.style.borderCollapse = 'collapse';
  tabla.innerHTML = `
    <thead>
      <tr>
        <th style="border:1px solid #ccc;padding:6px;">Cartón</th>
        <th style="border:1px solid #ccc;padding:6px;">Reservado desde</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  
  const tbody = tabla.querySelector('tbody');

  rows.forEach(r => {
    const tr = document.createElement('tr');
    
    const tdNumero = document.createElement('td');
    tdNumero.style.border = '1px solid #ccc';
    tdNumero.style.padding = '6px';
    tdNumero.textContent = r.numero;
    
    const tdFecha = document.createElement('td');
    tdFecha.style.border = '1px solid #ccc';
    tdFecha.style.padding = '6px';
    tdFecha.textContent = r.created_at ? new Date(r.created_at).toLocaleString() : '';
    
    tr.appendChild(tdNumero);
    tr.appendChild(tdFecha);
    tbody.appendChild(tr);
  });

  cont.appendChild(tabla);
}

// Función para liberar huérfanos
async function liberarHuerfanos() {
  if (!confirm('¿Liberar todos los cartones huérfanos?')) return;
  
  const btn = document.getElementById('btnLiberarHuerfanos');
  if (!btn) return;
  
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Limpiando...';
  
  try {
    const { data, error } = await supabase.rpc('rpc_liberar_cartones_huerfanos', {
      _min_age: '5 minutes'
    });
    
    if (error) throw error;

    alert(`Listo. Cartones liberados: ${data ?? 0}`);
    
    await verHuerfanos();
    await cargarCartones();
    await contarCartonesVendidos();
    
  } catch (e) {
    console.error(e);
    alert('Error al liberar huérfanos.');
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
}

// Función para guardar precio por cartón
async function guardarPrecioPorCarton() {
  const nuevoPrecio = parseFloat(document.getElementById('precioCarton').value);
  if (isNaN(nuevoPrecio) || nuevoPrecio < 0) {
    alert('Ingrese un precio válido');
    return;
  }

  const { error } = await supabase
    .from('configuracion')
    .upsert({ clave: 'precio_carton', valore: nuevoPrecio.toString() }, { onConflict: 'clave' });

  if (error) {
    alert('Error guardando el precio');
    console.error(error);
  } else {
    alert('Precio actualizado correctamente');
    precioPorCarton = nuevoPrecio;
    window.invalidarConfiguracionInicio?.();
  }
}

// ==================== FUNCIONES EXISTENTES ====================

async function obtenerMontoTotalRecaudado() {
   const { data, error } = await supabase
    .from('inscripciones')
    .select('monto_bs, cartones')
    .eq('estado', 'aprobado'); 

  if (error) {
    console.error('Error al obtener inscripciones:', error.message);
    return;
  }

  let total = 0;
  
  for (const ins of (data || [])) {
    let m = Number(ins.monto_bs);
    if (!(m > 0)) {
      const unidades = Array.isArray(ins.cartones) ? ins.cartones.length : 0;
      m = unidades * (precioPorCarton || 0);
    }
    total += m;
  }

  const totalElement = document.getElementById('totalMonto');
  if (totalElement) {
    totalElement.textContent = new Intl.NumberFormat('es-VE', { 
      style: 'currency', 
      currency: 'VES' 
    }).format(total);
  }
}

async function contarCartonesVendidos() {
  await obtenerTotalCartones();

  const { count, error } = await supabase
    .from('cartones_disponibilidad')
    .select('numero', { count: 'exact', head: true })
    .gte('numero', 1)
    .lte('numero', totalCartones);

  if (error) {
    console.error('Error al contar cartones:', error);
    return 0;
  }
  
  const totalVendidosElement = document.getElementById('total-vendidos');
  if (totalVendidosElement) {
    totalVendidosElement.textContent = count || 0;
  }
  
  return count || 0;
}

function renderizarBotonesPromociones() {
  const promoBox = document.getElementById('promoBox');
  if (!promoBox) return;

  let algunaActiva = false;
  
  promociones.forEach((promo, index) => {
    const boton = document.querySelector(`[data-promo="${index + 1}"]`);
    const descElement = document.getElementById(`promo-desc-${index + 1}`);
    const precioElement = document.getElementById(`promo-precio-${index + 1}`);
    
    if (boton && descElement && precioElement) {
      if (promo.activa && promo.cantidad > 0 && promo.precio > 0) {
        descElement.textContent = promo.descripcion;
        precioElement.textContent = `${promo.precio.toFixed(2)} Bs`;
        boton.classList.remove('desactivado');
        algunaActiva = true;
        boton.title = `${promo.cantidad} cartones por ${promo.precio.toFixed(2)} Bs`;
        
        boton.onclick = () => seleccionarPromocion(index + 1);
      } else {
        descElement.textContent = `Promo ${index + 1} (No disponible)`;
        precioElement.textContent = 'No disponible';
        boton.classList.add('desactivado');
        boton.onclick = null;
      }
      
      boton.classList.remove('seleccionado');
    }
  });
  
  promoBox.classList.toggle('oculto', !algunaActiva);
}

// ==================== FUNC PINCILES ====================
window.addEventListener('DOMContentLoaded', async () => {
  console.log('🚀 Inicializando sistema...');
    sistemaListo = false;
  // Mantener la pantalla de carga hasta confirmar si debe volver al administrador.
  // Así no se muestra Inicio por un instante al refrescar una sesión válida.
  const overlayInicio = document.getElementById('overlay-carga');
  const restaurarPanel = !!sessionStorage.getItem('admin_session_token') &&
    sessionStorage.getItem('admin_vista_panel_v1') !== 'publica';
  try {
    document.getElementById('modal-terminos').classList.remove('oculto');
    await obtenerTotalCartones();
    await cargarLinkWhatsapp();
    await cargarVersionCartones();
    // Los visitantes conservan la rapidez de carga habitual.
    // Solo se protege visualmente el regreso a un administrador abierto.
    if (!restaurarPanel && overlayInicio) overlayInicio.style.display = 'none';

    await Promise.all([
    cargarDatosClienteLocal(),
  activarProgresoCartonesRealtime(),
  generarCartones(),
    cargarBarraProgresoInicio(),
    cargarConfigBarraProgresoAdmin(),
    cargarImagenPremiosInicio(),
    cargarPrecioPorCarton(),
    cargarConfiguracionModoCartones(),
    cargarPromocionesConfig()
  ]);

    await verificarSesionInicial();
  } finally {
    // Incluso si falla una petición de red, no dejar la página tapada.
    if (overlayInicio) overlayInicio.style.display = 'none';
  }

  // Event listes pefos
  document.getElementById('guardarPromocionesBtn')?.addEventListener('click', guardarPromociones);
  document.getElementById('btnDupNombreAprobados')?.addEventListener('click', detectarDuplicadosAprobadosPorNombre);
  document.getElementById('btnDupReferenciaAprobados')?.addEventListener('click', detectarDuplicadosAprobadosPorReferencia);
  document.getElementById('btnDuplicados')?.addEventListener('click', detectarCartonesDuplicados);
  document.getElementById('btnVerHuerfanos')?.addEventListener('click', verHuerfanos);
  document.getElementById('btnLiberarHuerfanos')?.addEventListener('click', liberarHuerfanos);
  document.getElementById('guardarPrecioBtn')?.addEventListener('click', guardarPrecioPorCarton);
  document.getElementById('cerrarVentasBtn')?.addEventListener('click', cerrarVentas);
  document.getElementById('abrirVentasBtn')?.addEventListener('click', abrirVentas);
  document.getElementById('imprimirListaBtn')?.addEventListener('click', imprimirLista);
  document.getElementById('imprimirListaRefBtn')?.addEventListener('click', imprimirListaConReferencia);
  document.getElementById('verListaBtn')?.addEventListener('click', verListaAprobados);
  document.getElementById('guardarModoCartonesBtn')?.addEventListener('click', guardarModoCartones);
  document.getElementById('modoCartonesSelect')?.addEventListener('change', cambiarModoCartones);
  
  // Cargar likde WhatsApp
    sistemaListo = true;
    await abrirEnlaceListaAprobados();
  // Mostrar términos

  document.getElementById('overlay-carga').style.display = 'none';
  console.log('✅ Sistema inicializado correctamente');
});

async function obtenerTotalCartones() {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valore')
    .eq('clave', 'total_cartones')
    .single();

  totalCartones = (!error && data) ? parseInt(data.valore, 10) || 0 : 0;
}

async function cargarPrecioPorCarton() {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valore')
    .eq('clave', 'precio_carton')
    .single();

  if (!error && data) {
    precioPorCarton = parseFloat(data.valore);
  } else {
    console.error('Error cargando el precio del cartón', error);
    precioPorCarton = 0;
  }
}

function generarCartones() {
  console.log(`Sistema de bingo inicializado con ${totalCartones} cartones disponibles`);
}

function actualizarPreseleccion() {
  const input = document.getElementById('cantidadCartones');
  const monto = document.getElementById('monto-preseleccion');

  if (!input || !monto) return;

  let cant = parseInt(input.value, 10);
  if (isNaN(cant)) cant = 1;

  // Solo contar cartones válidos dentro del rango configurado
  const ocupadosValidos = cartonesOcupados
    .map(Number)
    .filter(n => n >= 1 && n <= totalCartones).length;

  const maxDisponibles = Math.max(0, totalCartones - ocupadosValidos);

  // Si ya no quedan cartones
  if (maxDisponibles <= 0) {
    input.value = 0;
    monto.textContent = '0.00';
    return;
  }

  if (modoCartones === 'fijo') {
    cant = Math.min(cantidadFijaCartones, maxDisponibles);
  } else {
    cant = Math.max(1, Math.min(cant, maxDisponibles));
  }

  input.value = cant;
  monto.textContent = precioVerificado ? (cant * precioPorCarton).toFixed(2) : '—';
}

document.addEventListener('DOMContentLoaded', () => {

  const btnMas = document.getElementById('btnMas');
  const btnMenos = document.getElementById('btnMenos');
  const inputCantidad = document.getElementById('cantidadCartones');

  if (inputCantidad) {
    inputCantidad.min = '1';
  }

  if (btnMas && inputCantidad) {
    btnMas.onclick = () => {
      if (modoCartones === 'fijo') return;

      let actual = parseInt(inputCantidad.value, 10);
      if (isNaN(actual)) actual = 1;

      const ocupadosValidos = cartonesOcupados
        .map(Number)
        .filter(n => n >= 1 && n <= totalCartones).length;

      const maxDisponibles = Math.max(0, totalCartones - ocupadosValidos);

      inputCantidad.value = Math.min(actual + 1, maxDisponibles);
      limpiarPromoPorCambioCantidad();
    };
  }

  if (btnMenos && inputCantidad) {
    btnMenos.onclick = () => {
      if (modoCartones === 'fijo') return;

      let actual = parseInt(inputCantidad.value, 10);
      if (isNaN(actual)) actual = 1;

      inputCantidad.value = Math.max(1, actual - 1);
      limpiarPromoPorCambioCantidad();
    };
  }

  if (inputCantidad) {
    inputCantidad.addEventListener('input', function () {
      let valor = parseInt(this.value, 10);

      if (isNaN(valor)) valor = 1;

      if (modoCartones === 'fijo') {
        this.value = cantidadFijaCartones;
      } else {
        this.value = Math.max(1, valor);
      }

      limpiarPromoPorCambioCantidad();
    });
  }

  // ⏰ Hora Venezuela
  actualizarHoraVenezuela();
  setInterval(actualizarHoraVenezuela, 1000);

  // 🛡️ Detector de actividad
  iniciarDetectorActividad();

});

function limpiarPromoPorCambioCantidad() {
  if (promocionSeleccionada) {
    deseleccionarPromocion();
  }
  actualizarPreseleccion();
}

function isTrue(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}

// El precio de inicio puede pertenecer a otro sorteo si la pestaña quedó abierta.
const pasosConMonto = ['cantidad', 'cartones', 'pago'];
let precioVerificado = false;
let consultaPrecio = null;
let cambioEnPago = false;
let navegacionCompra = 0;
const avisoPrecio = 'No pudimos verificar el monto. Revisa tu conexión e inténtalo de nuevo. Si ya pagaste, no repitas el pago.';

function pasoConMontoVisible() {
  return pasosConMonto.find(id => document.getElementById(id)?.matches('section:not(.oculto)'));
}

function pintarMontoPago() {
  const completo = usuario.cartones.length > 0 && usuario.cartones.length === cantidadPermitida;
  const disponible = precioVerificado && completo;
  const promo = getPromocionSeleccionada();
  const total = promo ? promo.precio : usuario.cartones.length * precioPorCarton;
  document.getElementById('monto-pago').textContent = disponible ? total.toFixed(2) : '—';
  document.getElementById('btnCopiarTodoPago').disabled = !disponible;
  document.getElementById('aviso-cambio-precio').hidden = !disponible || !cambioEnPago;
}

function pintarPrecioVisible(estado) {
  const paso = pasoConMontoVisible();
  if (!paso) return;
  if (paso === 'cantidad') actualizarPreseleccion();
  if (paso === 'cartones') actualizarMonto();
  if (paso === 'pago') pintarMontoPago();
  const aviso = document.getElementById('estado-precio');
  const monto = document.getElementById({cantidad:'monto-preseleccion',cartones:'monto-total',pago:'monto-pago'}[paso]);
  monto.closest('p').after(aviso);
  aviso.hidden = estado === 'listo';
  aviso.querySelector('span').textContent = estado === 'error' ? avisoPrecio : 'Verificando monto…';
  aviso.querySelector('button').hidden = estado !== 'error';
}

// Consulta independiente de la caché de inicio. Una respuesta atrasada nunca
// puede sustituir el resultado de una comprobación más reciente.
function verificarPrecioCompra() {
  precioVerificado = false;
  pintarPrecioVisible('consultando');
  const actual = esperarEtapaCompra(() => supabase.from('configuracion')
    .select('clave,valore,valor').in('clave', ['precio_carton','ventas_abierta']),
    12000, avisoPrecio).then(({data, error}) => {
    if (error || !Array.isArray(data)) throw new Error(avisoPrecio);
    const precio = Number(data.find(f => f.clave === 'precio_carton')?.valore);
    if (!Number.isFinite(precio) || precio <= 0) throw new Error(avisoPrecio);
    const ventas = data.find(f => f.clave === 'ventas_abierta');
    return {precio, abierta:isTrue(ventas?.valore ?? ventas?.valor)};
  }).catch(() => null).then(resultado => {
    if (actual !== consultaPrecio) return consultaPrecio;
    if (resultado) {
      if (pasoConMontoVisible() === 'pago' && resultado.precio !== precioPorCarton) cambioEnPago = true;
      precioPorCarton = resultado.precio;
      precioVerificado = true;
    }
    pintarPrecioVisible(resultado ? 'listo' : 'error');
    return resultado;
  });
  consultaPrecio = actual;
  return actual;
}

function refrescarPrecioVisible() {
  if (sistemaListo && !document.hidden && pasoConMontoVisible()) verificarPrecioCompra();
}
document.addEventListener('visibilitychange', refrescarPrecioVisible);
window.addEventListener('pageshow', evento => { if (evento.persisted) refrescarPrecioVisible(); });
window.addEventListener('online', refrescarPrecioVisible);
window.addEventListener('offline', () => {
  consultaPrecio = null;
  precioVerificado = false;
  pintarPrecioVisible('error');
});

async function mostrarVentana(id) {
  if (!sistemaListo) return;
  const turno = ++navegacionCompra;
  if (id === 'top-compradores') {
  await cargarTopCompradores();
     activarTopCompradoresRealtime()
}
  if (id === 'admin') {
    await entrarAdmin();
    return;
  }
  
  if (pasosConMonto.includes(id)) {
    const anterior = precioPorCarton;
    const origen = document.querySelector('section:not(.oculto)');
    const resultado = await verificarPrecioCompra();
    if (turno !== navegacionCompra || origen?.classList.contains('oculto')) return;
    if (!resultado) {
      if (!pasoConMontoVisible()) alert(avisoPrecio);
      return false;
    }
    if (id === 'pago') cambioEnPago = anterior !== resultado.precio || (origen?.id === 'pago' && cambioEnPago);
    if (id === 'cartones' && !resultado.abierta) {
      alert('Las ventas están cerradas');
      document.querySelectorAll('section').forEach(s => s.classList.add('oculto'));
      document.getElementById('bienvenida').classList.remove('oculto');
      return;
    }
  }

  // 2) Si va a PAGO, valida cantidad exacta
  if (id === 'pago') {
    const requerido = (modoCartones === 'fijo') ? cantidadFijaCartones : cantidadPermitida;
    if (usuario.cartones.length !== requerido) {
      alert(`Debes elegir exactamente ${requerido} cartones antes de continuar.`);
      return;
      
    }
  }

  // 3) Mostrar la ventana solicitada
  document.querySelectorAll('section').forEach(s => s.classList.add('oculto'));
  const target = document.getElementById(id);
  if (target) {
    target.classList.remove('oculto');
    if (sessionStorage.getItem('admin_session_token')) sessionStorage.setItem('admin_vista_panel_v1',id==='admin-panel'?'panel':'publica');
  }
requestAnimationFrame(() => {
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
});

  if (id === 'cantidad') {
    promocionSeleccionada = null;
    await cargarPromocionesConfig();
    actualizarPreseleccion();
  }
  
  if (id === 'pago') {
    pintarMontoPago();
    iniciarContadorReserva(5);
  }
  
  if (id === 'cartones') {
    actualizarMonto();
    await cargarCartones();
  }

  if (id === 'lista-aprobados') {
    await cargarListaAprobadosSeccion();
  }
}

// Conserva letras y emojis; elimina números también al pegar y al usar teclado móvil.
function filtrarNumerosNombre(evento) {
  const campo = evento.target;
  if (campo?.id !== 'nombre' || evento.isComposing) return;
  const valor = campo.value;
  const sinNumeros = texto => texto.replace(/\p{N}\uFE0F?\u20E3?/gu, '');
  const limpio = sinNumeros(valor);
  if (limpio === valor) return;
  const inicio = campo.selectionStart;
  const fin = campo.selectionEnd;
  campo.value = limpio;
  if (inicio !== null && fin !== null) {
    campo.setSelectionRange(sinNumeros(valor.slice(0, inicio)).length, sinNumeros(valor.slice(0, fin)).length);
  }
}
document.addEventListener('input', filtrarNumerosNombre, true);
document.addEventListener('compositionend', filtrarNumerosNombre, true);

// Guardar datos del formulario
function guardarDatosInscripcion() {
  const campoNombre = document.getElementById('nombre');
  const nombreCompleto = campoNombre.value.trim().replace(/\s+/g, ' ');
  if (/\p{N}/u.test(nombreCompleto)) {
    alert('El nombre y apellido no pueden contener números. Puedes usar letras y emojis.');
    campoNombre.focus();
    return;
  }
  if (nombreCompleto.split(' ').filter(palabra => /\p{L}/u.test(palabra)).length < 2) {
    alert('Escribe tu nombre y apellido');
    campoNombre.focus();
    return;
  }
  const campoTelefono = document.getElementById('telefono');
  const telefonoNormalizado = campoTelefono.value.replace(/[\s().+\-\u200B-\u200F\u2066-\u2069\uFEFF]/gu, '');
  if (!/^\d{10,15}$/.test(telefonoNormalizado)) {
    alert('Revisa tu teléfono de registro: escribe entre 10 y 15 dígitos, sin letras. Ejemplo: 04241234567.');
    campoTelefono.focus();
    return;
  }
  campoTelefono.value = telefonoNormalizado;
  campoNombre.value = nombreCompleto;
  usuario.nombre = nombreCompleto;
  usuario.telefono = telefonoNormalizado;
  const cedulaNormalizada = document.getElementById('cedula').value.replace(/[.\s]/g, '').trim();
  if (!/^\d{5,12}$/.test(cedulaNormalizada)) { alert('Ingresa una cédula válida, solo números (puedes usar puntos).'); return; }
  document.getElementById('cedula').value = cedulaNormalizada;
  usuario.cedula = cedulaNormalizada;
  usuario.referido = document.getElementById('referido').value;
  usuario.cartones = [];
  mostrarVentana('cantidad')
  actualizarPreseleccion(); 
  guardarDatosClienteLocal();
}

function confirmarCantidad() {
  const promo = getPromocionSeleccionada();
  let cant;
  
  if (promo) {
    cant = promo.cantidad;
  } else {
    cant = parseInt(document.getElementById('cantidadCartones').value);
    const ocupadosValidos = cartonesOcupados
  .map(Number)
  .filter(n => n >= 1 && n <= totalCartones).length;

const maxDisponibles = Math.max(0, totalCartones - ocupadosValidos);

if (maxDisponibles <= 0) {
  return alert('No quedan cartones disponibles.');
}
    
    if (modoCartones === 'fijo') {
      if (cant !== cantidadFijaCartones) {
        document.getElementById('cantidadCartones').value = cantidadFijaCartones;
        cant = cantidadFijaCartones;
      }
    } else {
      if (isNaN(cant) || cant < 1) {
        return alert('Ingresa un número válido');
      }
      if (cant > maxDisponibles) {
        return alert(`Solo quedan ${maxDisponibles} cartones disponibles`);
      }
    }
  }
  
  cantidadPermitida = cant;
  usuario.cartones = [];
  mostrarVentana('cartones');
}

// ==================== FUNCIONES DE CARTONES ====================
async function cargarCartones() {
  const { error: errorHuerfanos } = await supabase.rpc('rpc_liberar_cartones_huerfanos', {
    _min_age: '5 minutes'
  });

  if (errorHuerfanos) {
    console.error('Error liberando huérfanos:', errorHuerfanos);
  }

  cartonesOcupados = await fetchTodosLosOcupados();
  const ocupadosSet = new Set(cartonesOcupados);
  const elegidosSet = new Set(usuario.cartones.map(Number));
  const completa = cantidadPermitida > 0 && elegidosSet.size >= cantidadPermitida;

  const contenedor = document.getElementById('contenedor-cartones');
  contenedor.innerHTML = '';

  for (let i = 1; i <= totalCartones; i++) {
    const carton = document.createElement('div');
    carton.textContent = i;
    carton.classList.add('carton');

    if (elegidosSet.has(i)) {
      carton.classList.add('seleccionado');
      carton.onclick = () => toggleCarton(i, carton);
    } else if (ocupadosSet.has(i)) {
      carton.classList.add('ocupado');
    } else if (completa) {
      carton.classList.add('bloqueado');
    } else {
      carton.onclick = () => abrirModalCarton(i, carton);
    }

    contenedor.appendChild(carton);
  }

  const ocupadosValidos = cartonesOcupados.filter(n => n >= 1 && n <= totalCartones).length;
  const vendidos = document.getElementById('total-vendidos');
  if (vendidos) vendidos.textContent = String(ocupadosValidos);
  actualizarContadorCartones(totalCartones, ocupadosValidos, usuario.cartones.length);

  actualizarMonto();
}

async function toggleCarton(num, elem) {
  num = Number(num);
  const cedulaLimpia = String(usuario.cedula || '').trim();

  const index = usuario.cartones.map(Number).indexOf(num);

  // Deseleccionar
  if (index >= 0) {
    usuario.cartones.splice(index, 1);
    elem.classList.remove('seleccionado');

  

const { data: liberado, error: errorLiberar } = await supabase.rpc('rpc_liberar_reserva', {
  _numero: num,
  _cedula: cedulaLimpia,
  _partida_id: null
});
    
    console.log('Liberar cartón:', {
      numero: num,
      cedula: cedulaLimpia,
      liberado,
      errorLiberar
    });

    if (errorLiberar) {
      console.error('Error liberando reserva:', errorLiberar);
      alert('No se pudo liberar el cartón. Intenta otra vez.');
      return;
    }

    if (liberado !== true) {
      console.warn('El cartón no se liberó. Puede que no coincidía la cédula o ya estaba en inscripción.');
    }

    cartonesOcupados = cartonesOcupados.filter(n => Number(n) !== num);

    document.querySelectorAll('.carton.bloqueado').forEach(c => {
      const n = Number(c.textContent);
      if (!cartonesOcupados.map(Number).includes(n) && !usuario.cartones.map(Number).includes(n)) {
        c.classList.remove('bloqueado');
        c.onclick = () => abrirModalCarton(n, c);
      }
    });

    actualizarContadorCartones(totalCartones, cartonesOcupados.length, usuario.cartones.length);
    actualizarMonto();
    return;
  }

  // No permitir más de la cantidad elegida
  if (usuario.cartones.length >= cantidadPermitida) return;

  const { data, error } = await supabase.rpc('rpc_reservar_carton', {
    _numero: num,
    _cedula: cedulaLimpia,
    _partida_id: null
  });

  if (error || data !== true) {
    alert(error?.message || 'Ese cartón ya fue tomado por otra persona. Elige otro.');
    await cargarCartones();
    return;
  }

  usuario.cartones.push(num);
  elem.classList.add('seleccionado');

  if (usuario.cartones.length === cantidadPermitida) {
    document.querySelectorAll('.carton').forEach(c => {
      const n = Number(c.textContent);
      const yaSeleccionado = usuario.cartones.map(Number).includes(n);
      const yaOcupado = cartonesOcupados.map(Number).includes(n);

      if (!yaSeleccionado && !yaOcupado) {
        c.classList.add('bloqueado');
        c.onclick = null;
      }
    });
  }

  actualizarContadorCartones(totalCartones, cartonesOcupados.length, usuario.cartones.length);
  actualizarMonto();
}
function actualizarMonto() {
  let total;
  const promo = getPromocionSeleccionada();
  
  if (promo && usuario.cartones.length === promo.cantidad) {
    total = promo.precio;
  } else {
    total = (usuario.cartones.length || 0) * (precioPorCarton || 0);
  }
  
  const nodo = document.getElementById('monto-total');
  if (nodo) nodo.textContent = precioVerificado ? total.toFixed(2) : '—';
  if (pasoConMontoVisible() === 'pago') pintarMontoPago();
}

// ==================== FUNCIONES DE PAGO ====================
function limpiarNombreArchivo(nombre) {
  return String(nombre || 'archivo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase();
}

async function crearFuenteImagen(archivo) {
  if (!archivo) throw new Error('No se recibió ninguna imagen');

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          imagen: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          liberar() { bitmap.close?.(); }
        };
      }
      bitmap.close?.();
    } catch (errorBitmap) {
      console.warn('createImageBitmap no pudo leer la imagen; se intentará otra lectura:', errorBitmap);
    }
  }

  async function abrirImagen(src, liberar) {
    const img = new Image();
    img.decoding = 'async';
    try {
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada'));
        img.src = src;
      });
      if (!img.naturalWidth || !img.naturalHeight) {
        throw new Error('La imagen no tiene dimensiones válidas');
      }
      return { imagen: img, width: img.naturalWidth, height: img.naturalHeight, liberar };
    } catch (error) {
      liberar();
      throw error;
    }
  }

  // Algunos navegadores Android fallan al abrir blob: aunque puedan leer datos:.
  let urlObjeto = null;
  try {
    urlObjeto = URL.createObjectURL(archivo);
    return await abrirImagen(urlObjeto, () => URL.revokeObjectURL(urlObjeto));
  } catch (errorBlob) {
    console.warn('El teléfono no abrió la URL temporal de la imagen:', errorBlob);
  }

  // No cargar imágenes enormes como base64 en teléfonos con poca memoria.
  if (archivo.size > 8 * 1024 * 1024 || typeof FileReader !== 'function') {
    throw new Error('No se pudo leer la imagen seleccionada');
  }
  try {
    const dataURL = await new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onload = () => typeof lector.result === 'string'
        ? resolve(lector.result) : reject(new Error('Archivo no legible'));
      lector.onerror = () => reject(new Error('Archivo no legible'));
      lector.readAsDataURL(archivo);
    });
    return await abrirImagen(dataURL, () => {});
  } catch (errorDatos) {
    throw new Error('No se pudo leer la imagen seleccionada');
  }
}
async function verificarImagenGenerada(archivo) {
  let fuente = null;

  try {
    fuente = await crearFuenteImagen(archivo);

    // La revisión se hace en un canvas pequeño para evitar problemas de memoria.
    const maxAnchoPrueba = 240;
    const maxAltoPrueba = 480;
    const escala = Math.min(
      1,
      maxAnchoPrueba / fuente.width,
      maxAltoPrueba / fuente.height
    );

    const width = Math.max(1, Math.round(fuente.width * escala));
    const height = Math.max(1, Math.round(fuente.height * escala));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', {
      alpha: false,
      willReadFrequently: true
    });

    if (!ctx) {
      throw new Error('No se pudo crear el verificador de imagen');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(fuente.imagen, 0, 0, width, height);

    const pixeles = ctx.getImageData(0, 0, width, height).data;

    let sumaBrillo = 0;
    let sumaBrilloCuadrado = 0;
    let pixelesNoBlancos = 0;
    let pixelesMuyOscuros = 0;
    let total = 0;

    for (let i = 0; i < pixeles.length; i += 4) {
      const r = pixeles[i];
      const g = pixeles[i + 1];
      const b = pixeles[i + 2];

      // Brillo perceptual aproximado.
      const brillo = (r * 0.2126) + (g * 0.7152) + (b * 0.0722);

      sumaBrillo += brillo;
      sumaBrilloCuadrado += brillo * brillo;
      total++;

      if (r < 245 || g < 245 || b < 245) {
        pixelesNoBlancos++;
      }

      if (r < 12 && g < 12 && b < 12) {
        pixelesMuyOscuros++;
      }
    }

    if (!total) {
      return {
        valida: false,
        pareceBlanca: true,
        motivo: 'La imagen no contiene píxeles visibles'
      };
    }

    const brilloPromedio = sumaBrillo / total;
    const varianza = Math.max(
      0,
      (sumaBrilloCuadrado / total) - (brilloPromedio * brilloPromedio)
    );
    const desviacion = Math.sqrt(varianza);
    const porcentajeNoBlanco = pixelesNoBlancos / total;
    const porcentajeMuyOscuro = pixelesMuyOscuros / total;

    // No se marca como blanca solo por tener fondo blanco.
    // También debe tener casi cero variación y casi ningún píxel con contenido.
    const pareceBlanca =
      brilloPromedio > 251.5 &&
      desviacion < 4 &&
      porcentajeNoBlanco < 0.005;

    const pareceNegra =
      brilloPromedio < 3 &&
      desviacion < 3 &&
      porcentajeMuyOscuro > 0.995;

    return {
      valida: !pareceBlanca && !pareceNegra,
      pareceBlanca,
      pareceNegra,
      motivo: pareceBlanca
        ? 'La imagen quedó prácticamente blanca'
        : pareceNegra
          ? 'La imagen quedó prácticamente negra'
          : '',
      brilloPromedio: Number(brilloPromedio.toFixed(2)),
      desviacion: Number(desviacion.toFixed(2)),
      porcentajeNoBlanco: Number((porcentajeNoBlanco * 100).toFixed(3)),
      pesoKB: Number((archivo.size / 1024).toFixed(2)),
      dimensiones: `${fuente.width}x${fuente.height}`
    };
  } finally {
    if (fuente) fuente.liberar();
  }
}

async function convertirImagenAWebP(
  file,
  calidad = 0.85,
  maxWidth = 1600,
  maxHeight = 5000,
  maxPixels = 8000000
) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('El archivo debe ser una imagen');
  }

  let fuente = null;
  let canvas = null;

  try {
    fuente = await crearFuenteImagen(file);

    const anchoOriginal = fuente.width;
    const altoOriginal = fuente.height;

    let escala = Math.min(
      1,
      maxWidth / anchoOriginal,
      maxHeight / altoOriginal
    );

    const pixelesEscalados = anchoOriginal * altoOriginal * escala * escala;

    if (pixelesEscalados > maxPixels) {
      escala *= Math.sqrt(maxPixels / pixelesEscalados);
    }

    const width = Math.max(1, Math.round(anchoOriginal * escala));
    const height = Math.max(1, Math.round(altoOriginal * escala));

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d', {
      alpha: false
    });

    if (!ctx) {
      throw new Error('El navegador no pudo preparar la conversión');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(fuente.imagen, 0, 0, width, height);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        resultado => {
          if (!resultado) {
            reject(new Error('No se pudo generar el archivo WebP'));
            return;
          }
          resolve(resultado);
        },
        'image/webp',
        calidad
      );
    });

    if (blob.type && blob.type !== 'image/webp') {
      throw new Error('El navegador no pudo generar un WebP válido');
    }

    const nombreWebP =
      limpiarNombreArchivo(file.name).replace(/\.[^.]+$/, '') + '.webp';

    const archivoWebP = new File([blob], nombreWebP, {
      type: 'image/webp',
      lastModified: Date.now()
    });

    // Se vuelve a abrir el WebP antes de devolverlo.
    const verificacion = await verificarImagenGenerada(archivoWebP);

    console.log('🔍 Verificación WebP:', {
      archivo: file.name,
      original: `${anchoOriginal}x${altoOriginal}`,
      convertido: `${width}x${height}`,
      calidad,
      maxWidth,
      ...verificacion
    });

    if (!verificacion.valida) {
      throw new Error(
        verificacion.motivo || 'La conversión generó una imagen inválida'
      );
    }

    return archivoWebP;
  } finally {
    if (fuente) fuente.liberar();

    // Libera la memoria del canvas en teléfonos con poca RAM.
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  }
}

function obtenerExtensionImagenOriginal(archivo) {
  const tipos = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
  };

  if (tipos[archivo.type]) return tipos[archivo.type];

  const extension = String(archivo.name || '')
    .split('.')
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  return extension || 'jpg';
}

async function identificarFormatoComprobante(archivo) {
  if (!archivo || !Number.isFinite(archivo.size) || archivo.size < 1) {
    throw new Error('La captura está vacía. Selecciona otra imagen. No vuelvas a pagar.');
  }
  if (archivo.size > 10 * 1024 * 1024) {
    throw new Error('La captura supera 10 MB. Toma una nueva captura y vuelve a seleccionarla. No vuelvas a pagar.');
  }
  const parte = archivo.slice(0, 16);
  // El selector de Android puede revocar el permiso después de elegir el archivo.
  let buffer;
  try {
    buffer = await leerBytesComprobante(parte);
  } catch {
    throw new Error(MENSAJE_ARCHIVO_INACCESIBLE);
  }
  const b = new Uint8Array(buffer);
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) {
    return { extension: 'jpg', contentType: 'image/jpeg' };
  }
  if (b.length >= 8 && [137,80,78,71,13,10,26,10].every((v,i) => b[i] === v)) {
    return { extension: 'png', contentType: 'image/png' };
  }
  if (b.length >= 12 && String.fromCharCode(...b.slice(0,4)) === 'RIFF'
      && String.fromCharCode(...b.slice(8,12)) === 'WEBP') {
    return { extension: 'webp', contentType: 'image/webp' };
  }
  throw new Error('Este comprobante no es un JPG, PNG o WebP compatible. Abre el pago en tu galería y toma una nueva captura de pantalla. Si ya pagaste, no vuelvas a pagar; contacta a soporte.');
}

// Android puede revocar el permiso del archivo del selector antes de pulsar "Enviar".
// Conservamos una copia acotada en memoria en cuanto el cliente selecciona la captura.
const MENSAJE_ARCHIVO_INACCESIBLE = 'Tu teléfono no permitió leer esa captura. Toca «Elegir otra captura» y selecciónala desde Galería o Archivos. Si vuelve a fallar, toma una captura nueva del pago. No vuelvas a pagar.';
let comprobanteSeleccionActual = null;
let comprobanteSeleccionVersion = 0;

function esArchivoInaccesible(error) {
  const nombre = String(error?.name || '');
  const detalle = String(error?.message || '').toLowerCase();
  return nombre === 'NotReadableError' ||
    /the requested file could not be read|permission problems|could not be read|file is not readable|no se pudo leer el archivo/.test(detalle);
}
function estadoSeleccionComprobante(mensaje, requiereOtro = false) {
  const estado = document.getElementById('comprobante-estado');
  if (estado) estado.textContent = mensaje;
  const cambiar = document.getElementById('btnCambiarComprobante');
  if (cambiar) cambiar.hidden = !requiereOtro;
}
async function leerBytesComprobante(archivo) {
  if (typeof archivo.arrayBuffer === 'function') {
    try {
      return await archivo.arrayBuffer();
    } catch (error) {
      // FileReader puede funcionar en navegadores que fallan en Blob.arrayBuffer.
      console.warn('Lectura inicial de comprobante falló:', error?.name || 'error');
    }
  }
  if (typeof FileReader !== 'function') throw new Error(MENSAJE_ARCHIVO_INACCESIBLE);
  try {
    return await new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onload = () => resolve(lector.result);
      lector.onerror = () => reject(lector.error || new Error('Archivo inaccesible'));
      lector.onabort = () => reject(new Error('Lectura interrumpida'));
      lector.readAsArrayBuffer(archivo);
    });
  } catch {
    throw new Error(MENSAJE_ARCHIVO_INACCESIBLE);
  }
}
async function copiarComprobanteLegible(archivo) {
  if (!archivo || !Number.isFinite(archivo.size) || archivo.size < 1) {
    throw new Error('La captura está vacía. Selecciona otra imagen. No vuelvas a pagar.');
  }
  if (archivo.size > 10 * 1024 * 1024) {
    throw new Error('La captura supera 10 MB. Toma una nueva captura y vuelve a seleccionarla. No vuelvas a pagar.');
  }
  const buffer = await leerBytesComprobante(archivo);
  if (!buffer || buffer.byteLength !== archivo.size) {
    throw new Error(MENSAJE_ARCHIVO_INACCESIBLE);
  }
  const copia = new File([buffer], archivo.name || 'comprobante.jpg', {
    type: archivo.type || 'application/octet-stream',
    lastModified: archivo.lastModified || Date.now()
  });
  const formato = await identificarFormatoComprobante(copia);
  return copia.type === formato.contentType
    ? copia
    : new File([buffer], copia.name, { type: formato.contentType, lastModified: copia.lastModified });
}
function seleccionarComprobanteLocal(archivo) {
  const version = ++comprobanteSeleccionVersion;
  comprobanteSeleccionActual = null;
  if (!archivo) {
    estadoSeleccionComprobante('Selecciona una captura JPG, PNG o WebP de hasta 10 MB.');
    return null;
  }
  estadoSeleccionComprobante('Preparando captura en este teléfono…');
  const promesa = copiarComprobanteLegible(archivo);
  const seleccion = { archivo, version, promesa };
  comprobanteSeleccionActual = seleccion;
  promesa.then(
    () => {
      if (comprobanteSeleccionActual === seleccion) {
        estadoSeleccionComprobante('✅ Captura lista para enviar.');
      }
    },
    error => {
      if (comprobanteSeleccionActual !== seleccion) return;
      estadoSeleccionComprobante(error?.message || MENSAJE_ARCHIVO_INACCESIBLE, true);
      const entrada = document.getElementById('comprobante');
      if (entrada) entrada.value = '';
      comprobanteSeleccionActual = null;
    }
  );
  return seleccion;
}
async function obtenerComprobanteSeguro() {
  const entrada = document.getElementById('comprobante');
  const archivo = entrada?.files?.[0];
  if (!archivo) throw new Error('Selecciona nuevamente la captura del pago. No vuelvas a pagar.');
  const seleccion = comprobanteSeleccionActual?.archivo === archivo
    ? comprobanteSeleccionActual
    : seleccionarComprobanteLocal(archivo);
  try {
    return await seleccion.promesa;
  } catch (error) {
    if (esArchivoInaccesible(error)) throw new Error(MENSAJE_ARCHIVO_INACCESIBLE);
    throw error;
  }
}
document.getElementById('comprobante')?.addEventListener('change', event => {
  seleccionarComprobanteLocal(event.target.files?.[0] || null);
});

async function prepararComprobanteSeguro(archivoOriginal, actualizarEstado) {
  const intentos = [
    { calidad: 0.85, maxWidth: 1600, maxHeight: 5000, maxPixels: 8000000 },
    { calidad: 0.82, maxWidth: 1200, maxHeight: 4000, maxPixels: 6000000 },
    { calidad: 0.80, maxWidth: 1000, maxHeight: 3200, maxPixels: 4000000 }
  ];

  for (let i = 0; i < intentos.length; i++) {
    const intento = intentos[i];

    if (typeof actualizarEstado === 'function') {
      actualizarEstado(`Verificando comprobante (${i + 1}/${intentos.length})...`);
    }

    try {
      const archivoWebP = await convertirImagenAWebP(
        archivoOriginal,
        intento.calidad,
        intento.maxWidth,
        intento.maxHeight,
        intento.maxPixels
      );

      return {
        archivo: archivoWebP,
        extension: 'webp',
        contentType: 'image/webp',
        convertidoAWebP: true,
        intento: i + 1
      };
    } catch (error) {
      console.warn(`⚠️ Conversión WebP intento ${i + 1} falló:`, error);

      // Da tiempo al navegador para liberar memoria antes del próximo intento.
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  if (typeof actualizarEstado === 'function') {
    actualizarEstado('Verificando imagen original...');
  }

  // Verificar firma y tamaño antes de enviar el original: nunca aceptar un archivo arbitrario.
  const formato = await identificarFormatoComprobante(archivoOriginal);
  let verificacionOriginal = null;
  try {
    verificacionOriginal = await verificarImagenGenerada(archivoOriginal);
  } catch (errorLectura) {
    // En ciertos Android el decodificador local falla, aunque el archivo JPG/PNG/WebP sea real.
    console.warn('No fue posible previsualizar el original en este teléfono:', errorLectura);
  }

  if (verificacionOriginal && !verificacionOriginal.valida) {
    throw new Error('El comprobante quedó en blanco o no tiene información visible. Selecciona una nueva captura. No vuelvas a pagar.');
  }

  const archivoFinal = archivoOriginal.type === formato.contentType
    ? archivoOriginal
    : new File([archivoOriginal], 'comprobante.' + formato.extension, {
      type: formato.contentType,
      lastModified: Date.now()
    });

  if (!verificacionOriginal) {
    alert('⚠️ Tu teléfono no pudo mostrar la vista previa, pero identificamos un archivo de imagen compatible. Enviaremos el original para revisión manual. Tu pago queda pendiente de verificación.');
  }

  return {
    archivo: archivoFinal,
    extension: formato.extension,
    contentType: formato.contentType,
    convertidoAWebP: false,
    requiereRevisionVisual: !verificacionOriginal,
    intento: 0
  };
}

function nombreCartonWebP(numero) {
  return `SERIAL_BINGOANDINO75_CARTON_${String(numero).padStart(5, '0')}.webp`;
}

function urlCartonWebP(numero) {
  const urlBase = `${supabaseUrl}/storage/v1/object/public/cartones/${nombreCartonWebP(numero)}`;
  return agregarVersionCacheUrl(urlBase);
}
// Una respuesta perdida no convierte una compra recibida en una compra fallida.
function esperarEtapaCompra(crearOperacion, milisegundos, mensaje) {
  let temporizador;
  const limite = new Promise((_, reject) => {
    temporizador = setTimeout(() => reject(new Error(mensaje)), milisegundos);
  });
  // No se reintenta una escritura: puede haberse guardado aunque no llegue su respuesta.
  return Promise.race([Promise.resolve().then(crearOperacion), limite])
    .finally(() => clearTimeout(temporizador));
}
window.estadoEnvioCompra = { fase: 'listo', compra: null, id: null };
function actualizarBotonEnvioCompra() {
  const boton = document.getElementById('btnEnviarComprobante');
  if (!boton) return;
  const fase = window.estadoEnvioCompra?.fase;
  if (fase === 'confirmada') { boton.hidden = true; boton.disabled = true; }
  if (fase === 'incierta') { boton.disabled = false; boton.textContent = 'Comprobar mi compra'; }
}
function mostrarEstadoEnvioCompra(confirmada) {
  const estado = window.estadoEnvioCompra;
  let caja = document.getElementById('confirmacion-compra');
  if (!caja) {
    caja = document.createElement('div'); caja.id = 'confirmacion-compra';
    caja.setAttribute('role', 'status'); caja.setAttribute('aria-live', 'polite');
    caja.style.cssText = 'padding:18px;margin:12px 0;border:2px solid #d4af37;border-radius:12px;background:#fff8e7;color:#36144f';
    document.getElementById('pago').prepend(caja);
  }
  caja.replaceChildren();
  const mensaje = document.createElement('p');
  const detalleEstado = ({aprobado:'Tu pago ya está verificado.',rechazado:'Esta compra está rechazada. Contacta a soporte para revisarla.'})[estado.compra?.estado] || 'Tu pago está pendiente de verificación.';
  mensaje.textContent = confirmada
    ? `✅ ${estado.compra.reenvio ? 'Esta compra ya fue recibida' : 'Compra recibida'}. Compra #${estado.id}: ${estado.compra.cartones.length} cartones. ${detalleEstado} No necesitas enviarlo otra vez.`
    : '⏳ Estamos comprobando si tu compra quedó registrada. No vuelvas a pagar ni selecciones otros cartones. Toca «Comprobar mi compra» o consulta con soporte.';
  const enlace = document.createElement('a'); enlace.href = '/?verificar=1'; enlace.textContent = 'Verificar mi compra';
  caja.append(mensaje, enlace);
  if (confirmada) {
    const formulario = document.querySelector('#pago .pago-box');
    if (formulario) formulario.hidden = true;
    const inicio = document.createElement('button'); inicio.type = 'button';
    inicio.textContent = 'Volver al inicio'; inicio.onclick = () => mostrarVentana('bienvenida');
    caja.appendChild(inicio);
  }
  caja.tabIndex = -1;
  caja.focus({preventScroll: true});
  caja.scrollIntoView?.({block: 'start', behavior: 'auto'});
  actualizarBotonEnvioCompra();
}
function confirmarEnvioCompra(resultado) {
  const estado = window.estadoEnvioCompra;
  const recibo = resultado && typeof resultado === 'object' ? resultado : {id: resultado};
  if (Array.isArray(recibo.cartones)) estado.compra.cartones = recibo.cartones.map(Number);
  estado.compra.estado = recibo.estado || 'pendiente';
  estado.compra.reenvio = recibo.reenvio === true;
  estado.fase = 'confirmada'; estado.id = Number(recibo.id);
  clearInterval(timerReserva);
  window.dispatchEvent(new CustomEvent('bingo:compra-confirmada'));
  mostrarEstadoEnvioCompra(true);
}
async function comprobarEnvioCompra() {
  const estado = window.estadoEnvioCompra;
  if (estado.fase === 'confirmada') { mostrarEstadoEnvioCompra(true); return true; }
  const compra = estado.compra;
  if (!compra) return false;
  try {
    const { data, error } = await esperarEtapaCompra(() => supabase.from('inscripciones')
      .select('id,cartones,referencia4dig,estado').eq('cedula', compra.cedula)
      .in('estado', ['pendiente', 'aprobado']), 15000, 'No se pudo consultar la compra a tiempo');
    if (error || !Array.isArray(data)) throw new Error('Consulta no disponible');
    const recibida = data.find(fila => String(fila.referencia4dig) === compra.referencia4dig
      && Array.isArray(fila.cartones) && fila.cartones.length === compra.cartones.length
      && compra.cartones.every(n => fila.cartones.map(Number).includes(Number(n))));
    if (recibida) { confirmarEnvioCompra(recibida); return true; }
  } catch { /* Una consulta fallida nunca autoriza un nuevo envío. */ }
  estado.fase = 'incierta'; mostrarEstadoEnvioCompra(false); return false;
}
function validarCampoPagoMovil(campo) {
  const valor = campo.value.trim();
  const digitos = valor.replace(/\D/g, '');
  let mensaje = '';
  if (campo.id === 'pago_banco') {
    if (!valor) mensaje = 'Falta tu banco. Selecciona o escribe el banco de tu Pago Móvil.';
    else if (valor.length > 160) mensaje = 'Escribe solamente el nombre o código de tu banco.';
  } else if (campo.id === 'pago_telefono') {
    if (!digitos) mensaje = 'Falta tu teléfono de Pago Móvil. Ejemplo: 04141234567.';
    else if (!/^[0-9]{10,15}$/.test(digitos)) mensaje = 'Revisa tu teléfono de Pago Móvil: está incompleto o tiene números de más. Ejemplo: 04141234567.';
  } else if (campo.id === 'pago_cedula') {
    if (!digitos) mensaje = 'Falta la cédula del titular de tu Pago Móvil.';
    else if (!/^[0-9]{4,12}$/.test(digitos)) mensaje = 'Revisa la cédula del titular de tu Pago Móvil: debe tener entre 4 y 12 números.';
  }
  let aviso = document.getElementById(campo.id + '-error');
  if (!aviso) {
    aviso = document.createElement('p');
    aviso.id = campo.id + '-error';
    aviso.className = 'error-dato-pago';
    aviso.setAttribute('aria-live', 'polite');
    campo.insertAdjacentElement('afterend', aviso);
    const descripciones = new Set((campo.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    descripciones.add(aviso.id);
    campo.setAttribute('aria-describedby', [...descripciones].join(' '));
  }
  campo.classList.toggle('dato-pago-invalido', !!mensaje);
  campo.setAttribute('aria-invalid', String(!!mensaje));
  aviso.textContent = mensaje;
  aviso.hidden = !mensaje;
  return !mensaje;
}
function validarDatosPagoMovil() {
  let primero = null;
  for (const id of ['pago_banco', 'pago_telefono', 'pago_cedula']) {
    const campo = document.getElementById(id);
    if (campo && !validarCampoPagoMovil(campo) && !primero) primero = campo;
  }
  if (primero) {
    primero.focus({ preventScroll: true });
    primero.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }
  return !primero;
}
async function enviarComprobante() {
  if (['confirmada', 'incierta'].includes(window.estadoEnvioCompra?.fase)) return comprobarEnvioCompra();
  if (window.estadoEnvioCompra?.fase === 'enviando') return;
  const boton = document.getElementById('btnEnviarComprobante');
  const textoOriginal = boton.textContent;
  boton.disabled = true;
  boton.textContent = 'Cargando comprobante...';
  let envioActivo = true;

  try {
    if (!usuario.nombre || !usuario.telefono || !usuario.cedula) {
      throw new Error('Debes completar primero los datos de inscripción');
    }

    // Comprueba también datos recordados por versiones anteriores, antes de subir la imagen.
    const telefonoNormalizado = String(usuario.telefono).replace(/[\s().+\-\u200B-\u200F\u2066-\u2069\uFEFF]/gu, '');
    if (!/^\d{10,15}$/.test(telefonoNormalizado)) {
      await mostrarVentana('inscripcion');
      document.getElementById('telefono')?.focus();
      throw new Error('Revisa tu teléfono de registro: escribe entre 10 y 15 dígitos, sin letras. Ejemplo: 04241234567. No vuelvas a pagar.');
    }
    usuario.telefono = telefonoNormalizado;
    const campoTelefono = document.getElementById('telefono');
    if (campoTelefono) campoTelefono.value = telefonoNormalizado;

    if (!validarDatosPagoMovil()) return;

    const referencia4dig = ReferenciaBancaria.ultimos4(document.getElementById('referencia4dig').value);
const PagoBanco = document.getElementById('pago_banco').value.trim();
const PagoTelefono = document.getElementById('pago_telefono').value.replace(/\D/g, '');
const PagoCedula = document.getElementById('pago_cedula').value.replace(/\D/g, '');

if (!PagoBanco || !PagoTelefono || !PagoCedula) {
  throw new Error('Debes registrar tu Pago Móvil para el pago ganador.');
}

    const precioAlEnviar = precioPorCarton;
    const vigente = await verificarPrecioCompra();
    if (!vigente) throw new Error(avisoPrecio);
    if (vigente.precio !== precioAlEnviar) {
      throw new Error('El precio cambió. Revisa el monto antes de enviar. Si ya pagaste otro monto, no vuelvas a pagar y contacta a soporte.');
    }
    guardarDatosPagoClienteAutomatico();
    const archivoOriginal = await obtenerComprobanteSeguro();

// Convierte, verifica y reintenta antes de subir a Supabase.
const resultadoComprobante = await esperarEtapaCompra(() => prepararComprobanteSeguro(
  archivoOriginal,
  mensaje => {
    if (envioActivo) boton.textContent = mensaje;
  }
), 30000, 'El comprobante tardó demasiado en prepararse. Selecciona una captura más pequeña e intenta de nuevo. No vuelvas a pagar.');

const archivoFinal = resultadoComprobante.archivo;
const extensionFinal = resultadoComprobante.extension;
const tipoFinal = resultadoComprobante.contentType;

const cedulaArchivo = String(usuario.cedula || '')
  .replace(/\D/g, '') || 'sin-cedula';

const idArchivo = crypto.randomUUID
  ? crypto.randomUUID()
  : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const nombreArchivo =
  `${Date.now()}-${idArchivo}.${extensionFinal}`;

boton.textContent = 'Subiendo comprobante...';

const { error: errorUpload } = await esperarEtapaCompra(() => supabase.storage
  .from('comprobantes')
  .upload(nombreArchivo, archivoFinal, {
    contentType: tipoFinal,
    upsert: false,
    cacheControl: '31536000'
  }), 45000, 'No se pudo terminar de subir el comprobante. Revisa tu conexión e intenta enviarlo de nuevo. No vuelvas a pagar.');

if (errorUpload) {
  throw new Error('Error subiendo comprobante: ' + errorUpload.message);
}

// URL pública del archivo final, ya verificado.
const { data: publicData } = supabase.storage
  .from('comprobantes')
  .getPublicUrl(nombreArchivo);

const urlPublica = publicData.publicUrl;

    const promo = getPromocionSeleccionada();
    const monto = promo ? promo.precio : (usuario.cartones.length * (precioPorCarton || 0));
    const cartonesEnviar = (usuario.cartones || []).map(n => Number(n));

if (cartonesEnviar.length === 0) {
  throw new Error('Debes seleccionar al menos un cartón.');
}

if (cartonesEnviar.length !== cantidadPermitida) {
  throw new Error('La cantidad de cartones seleccionados no coincide con la cantidad elegida.');
}

// 1. Validar que esos cartones estén reservados por esta misma cédula
const { data: reservas, error: errorReservas } = await esperarEtapaCompra(() => supabase
  .from('cartones')
  .select('numero, cedula')
  .in('numero', cartonesEnviar), 15000, 'No se pudieron comprobar tus cartones a tiempo. Revisa tu conexión. No vuelvas a pagar.');

if (errorReservas) {
  throw new Error('No se pudieron validar tus cartones.');
}

const cedulaLimpia = String(usuario.cedula || '').trim();

const reservasValidas = (reservas || [])
  .filter(r => String(r.cedula || '').trim() === cedulaLimpia)
  .map(r => Number(r.numero));

const faltantes = cartonesEnviar.filter(n => !reservasValidas.includes(n));

if (faltantes.length > 0) {
  await supabase.rpc('rpc_liberar_reserva', {
    _cedula: cedulaLimpia,
    _partida_id: null
  });

  alert('⚠️ Estos cartones ya no están reservados para ti: ' + faltantes.join(', ') + '\n\nElige otros cartones.');
  await cargarCartones();
  mostrarVentana('cartones');
  return;
}

// 2. Validar que no existan en otra inscripción pendiente/aprobada
const { data: inscripcionesActivas, error: errorInscripciones } = await esperarEtapaCompra(() => supabase
  .from('inscripciones')
  .select('id, nombre, cedula, cartones')
  .in('estado', ['pendiente', 'aprobado']), 15000, 'No se pudo comprobar la disponibilidad a tiempo. Revisa tu conexión. No vuelvas a pagar.');

if (errorInscripciones) {
  throw new Error('No se pudieron verificar cartones duplicados.');
}

const duplicados = [];

(inscripcionesActivas || []).forEach(ins => {
  const otrosCartones = (ins.cartones || []).map(n => Number(n));

  cartonesEnviar.forEach(n => {
    if (otrosCartones.includes(n)) {
      duplicados.push({
        carton: n,
        nombre: ins.nombre,
        cedula: ins.cedula
      });
    }
  });
});

if (duplicados.length > 0) {
  const numeros = [...new Set(duplicados.map(d => d.carton))];

  await supabase.rpc('rpc_liberar_reserva', {
    _cedula: cedulaLimpia,
    _partida_id: null
  });

  alert('⚠️ Estos cartones ya fueron tomados: ' + numeros.join(', ') + '\n\nElige otros cartones.');
  await cargarCartones();
  mostrarVentana('cartones');
  return;
}
    if (!precioVerificado || precioPorCarton !== precioAlEnviar) throw new Error(avisoPrecio);
    window.estadoEnvioCompra.compra = { cedula: cedulaLimpia, referencia4dig, cartones: [...cartonesEnviar] };
    window.estadoEnvioCompra.fase = 'enviando';
    boton.textContent = 'Confirmando tu compra…';
    const { data: compraId, error: errorInsert } = await esperarEtapaCompra(() => supabase.from('inscripciones').insert([{
      nombre: usuario.nombre,
      telefono: usuario.telefono,
      cedula: cedulaLimpia,
      referido: usuario.referido,
      cartones: cartonesEnviar.map(String),
      referencia4dig: referencia4dig,
      comprobante: urlPublica,
      estado: 'pendiente',
      monto_bs: monto,
      pago_banco: PagoBanco,
      pago_telefono: PagoTelefono,
      pago_cedula: PagoCedula,
      usa_promo: !!promo,
      promo_desc: promo ? promo.descripcion : null,
      precio_unitario_bs: promo ? null : (precioPorCarton || 0) 
    }]), 25000, 'La confirmación está tardando. Vamos a comprobar si recibimos tu compra.');

    if (errorInsert) {
      // Los rechazos explícitos de Postgres revierten toda la operación.
      // Los errores de red se comprueban contra la compra antes de permitir continuar.
      if (/^[0-9A-Z]{5}$/.test(errorInsert.code || '')) window.estadoEnvioCompra.fase = 'listo';
      // Mantén la reserva hasta su vencimiento para poder corregir o reintentar.
      // Solo muestra mensajes de validación conocidos, nunca detalles internos de SQL.
      const mensajes = {
        'Revisa el teléfono': 'Revisa tu teléfono de registro: escribe entre 10 y 15 dígitos, sin letras.',
        'Revisa nombre y cédula': 'Revisa tu nombre y cédula en el registro.',
        'Revisa los datos de Pago Móvil': 'Revisa el banco, teléfono y cédula de tu Pago Móvil.',
        'Referencia inválida': 'Revisa la referencia bancaria. Debe contener al menos 4 dígitos.',
        'Un cartón no tiene una reserva vigente de esta pestaña': 'Tu reserva venció o pertenece a otra pestaña. Vuelve a seleccionar tus cartones.',
        'Reserva de compra no válida': 'No se pudo confirmar tu reserva. Vuelve a seleccionar tus cartones.',
        'Un cartón ya está registrado': 'Uno de tus cartones ya tiene una compra registrada. Consulta tu compra antes de reenviar.',
        'Comprobante inválido': 'Selecciona un comprobante en formato JPG, PNG o WebP.',
        'El comprobante no está disponible o no es válido': 'Revisa el comprobante: usa una imagen JPG, PNG o WebP de hasta 10 MB.'
      };
      throw new Error((mensajes[errorInsert.message] || 'No se pudo confirmar tu inscripción. Consulta tu compra antes de reenviar; si no aparece, contacta a soporte.') + ' No vuelvas a pagar.');
    }
    const idConfirmado = compraId && typeof compraId === 'object' ? compraId.id : compraId;
    if (!Number.isSafeInteger(Number(idConfirmado)) || Number(idConfirmado) < 1) {
      throw new Error('No se recibió la confirmación de compra');
    }
    confirmarEnvioCompra(compraId);
  } catch (err) {
    console.error(err);
    if (window.estadoEnvioCompra?.fase === 'confirmada') return;
    if (window.estadoEnvioCompra?.fase === 'enviando') {
      window.estadoEnvioCompra.fase = 'incierta';
      await comprobarEnvioCompra();
      return;
    }
    if (esArchivoInaccesible(err)) {
      estadoSeleccionComprobante(MENSAJE_ARCHIVO_INACCESIBLE, true);
      const entrada = document.getElementById('comprobante');
      if (entrada) entrada.value = '';
      comprobanteSeleccionActual = null;
    }
    alert(esArchivoInaccesible(err) ? MENSAJE_ARCHIVO_INACCESIBLE : (err.message || 'Ocurrió un error inesperado'));
  } finally {
    envioActivo = false;
    boton.disabled = false;
    boton.textContent = textoOriginal;
    window.actualizarBotonEnvioCompra?.();
  }
}

// ==================== fUNCIONES DE USUARIO ====================
async function consultarCartones() {
  const cedula = document.getElementById('consulta-cedula').value.trim();

  const cont = document.getElementById('cartones-usuario');
  cont.innerHTML = '';

  const { data: todas } = await supabase
    .from('inscripciones')
    .select('*')
    .eq('cedula', cedula);

  if (!todas || todas.length === 0) {
    cont.innerHTML = `
      <p style="text-align:center;color:#ff4444;">
        No se encontró ninguna compra registrada con esta cédula.
      </p>
    `;
    return;
  }

  const tieneAprobada = todas.some(i => i.estado === 'aprobado');
  const tienePendiente = todas.some(i => i.estado === 'pendiente');
  const tieneRechazada = todas.some(i => i.estado === 'rechazado');
  
  const mensaje = document.createElement('div');
  mensaje.style.textAlign = 'center';
  mensaje.style.marginBottom = '15px';
  mensaje.style.fontWeight = 'bold';

  if (tieneAprobada && tienePendiente && tieneRechazada) {
  mensaje.innerHTML =
    '✅ Tienes compras aprobadas.<br>⏳ También tienes compras pendientes de aprobación.<br>❌ También tienes compras rechazadas(consulta con soporte).';
}
 else if (tieneAprobada && tieneRechazada) {
  mensaje.innerHTML =
    '✅ Tienes compras aprobadas.<br>❌ También tienes compras rechazadas, consulta a soporte.';
}
else if (tieneAprobada && tienePendiente) {
  mensaje.innerHTML =
    '✅ Tienes compras aprobadas.<br>⏳ También tienes compras pendientes de aprobación.';
}
else if (tieneRechazada && tienePendiente) {
  mensaje.innerHTML =
    '❌ Tienes compras rechazadas.<br>⏳ También tienes compras pendientes de aprobación.';
}
else if (tieneAprobada) {
  mensaje.innerHTML =
    '✅ Tu compra ha sido aprobada.';
}
else if (tieneRechazada) {
  mensaje.innerHTML =
    '❌ Tu compra fue rechazada.';
}
else {
  mensaje.innerHTML =
    '⏳ Tu compra está pendiente de aprobación.';
}

  cont.appendChild(mensaje);
  mensaje.classList.add('estado-consulta');

  // Mostrar cartones aunque esté pendiente
  todas.forEach(item => {
    (item.cartones || []).forEach(num => {
      const img = document.createElement('img');
    img.src = urlCartonWebP(num);
img.loading = 'lazy';
img.alt = `Cartón ${num}`;
      img.classList.add('carton-consulta-img');
      img.style.margin = '5px';
      cont.appendChild(img);
    });
  });
}

async function elegirMasCartones() {
  const cedula = document.getElementById('consulta-cedula').value.replace(/[.\s]/g,'');
  const coincide = String(usuario.cedula || '') === cedula;
  if (!coincide || !usuario.nombre || !usuario.telefono) {
    document.getElementById('cedula').value=cedula;
    await mostrarVentana('inscripcion');
    return;
  }
  usuario.cartones=[];
  await mostrarVentana('cantidad');
  actualizarPreseleccion();
}

// ==================== FUNCIOS DEL PANEL ADMIN ====================
async function cargarPanelAdmin() {
  if (cargarPanelAdmin.enCurso) return;
  cargarPanelAdmin.enCurso = true;
  const botonRecargar = document.getElementById("btn-recargar-panel");
  const panel = document.getElementById('admin-panel');
  let aviso = document.getElementById('admin-estado-carga');
  if (!aviso && panel) {
    aviso = document.createElement('p');
    aviso.id = 'admin-estado-carga';
    aviso.setAttribute('role', 'status');
    panel.prepend(aviso);
  }
  if (aviso) aviso.textContent = 'Actualizando compras…';
  if (botonRecargar) botonRecargar.disabled = true;
  async function conLimite(operacion) {
    let timer;
    try {
      return await Promise.race([Promise.resolve(operacion), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('La conexión está tardando. Pulsa Recargar para volver a consultar.')), 15000);
      })]);
    } finally { clearTimeout(timer); }
  }
  try {
  // Las estadísticas no deben impedir que se muestren las compras.
  const resumen = Promise.allSettled([

  obtenerTotalCartones(),
  obtenerMontoTotalRecaudado(),
  contarCartonesVendidos(),
  cargarModoCartonesAdmin(),
  cargarPromocionesAdmin()
].map(conLimite));

const ocupados = conLimite(fetchTodosLosOcupados()).then(datos => { cartonesOcupados = datos; }).catch(error => console.warn('Disponibilidad del panel:', error));
  
 
  const { data, error } = await conLimite(supabase
    .from('inscripciones')
    .select(`
      id,
      nombre,
      telefono,
      cedula,
      referido,
      cartones,
      referencia4dig,
      comprobante,
      origen_registro,
      pago_banco,
      pago_telefono,
      pago_cedula,
      estado
    `)
    .order('id', { ascending: false }));

  if (error) {
    console.error(error);
    throw new Error('No se pudieron cargar las compras. Pulsa Recargar para volver a consultar.');
  }

  // Avisos del bot: tabla privada, accesible solo para el administrador autenticado.
  // Un fallo leyendo avisos NO interrumpe las compras ni los controles existentes.
  const revisionesBot = new Map();
  try {
    const { data: avisos, error: errorAvisos } = await conLimite(supabase
      .from('bingo_revision_bot')
      .select('inscripcion_id,codigo,motivo,revisado_at')
      .limit(1000));
    if (errorAvisos) throw errorAvisos;
    (avisos || []).forEach(a => revisionesBot.set(String(a.inscripcion_id), a));
  } catch (e) {
    console.warn('No fue posible consultar las alertas privadas del verificador', e);
  }

  await Promise.all([resumen, ocupados]);
  const tbody = document.querySelector('#tabla-comprobantes tbody');
  tbody.innerHTML = '';

  data.forEach(item => {
    const tr = document.createElement('tr');
    tr.dataset.estadoActual = item.estado || 'pendiente';
    tr.dataset.origenRegistro = item.origen_registro || 'compra';
    // Índice local para buscar sin descargar nuevos datos ni modificar compras.
    tr.dataset.busquedaNombre = normalizarBusquedaInscripciones(item.nombre);
    tr.dataset.busquedaCedula = normalizarBusquedaInscripciones(item.cedula).replace(/\D/g, '');
    tr.dataset.busquedaTelefono = normalizarBusquedaInscripciones(item.telefono).replace(/\D/g, '');
    tr.dataset.busquedaReferido = normalizarBusquedaInscripciones(item.referido);
    tr.dataset.busquedaReferencia = normalizarBusquedaInscripciones(item.referencia4dig).replace(/\D/g, '');
    tr.dataset.busquedaCartones = (Array.isArray(item.cartones) ? item.cartones : []).map(String).join(' ');
    tr.dataset.busquedaPago = normalizarBusquedaInscripciones(
      [item.pago_banco, item.pago_telefono, item.pago_cedula].filter(Boolean).join(' ')
    );
    tr.innerHTML = `
      <td>${escaparHTML(item.nombre)}${item.origen_registro==='premio_dinamica'?'<br><small style="color:#8b640e;font-weight:bold">🎁 Premio de dinámica</small>':item.origen_registro==='premio_slot'?'<br><small style="color:#8b640e;font-weight:bold">🎁 Premio del slot</small>':item.origen_registro==='bot'?'<br><small style="color:#64277f;font-weight:bold">🤖 Compra del bot</small>':item.origen_registro==='soporte'?'<br><small style="color:#64277f;font-weight:bold">🧑‍💻 Compra de soporte</small>':''}</td>
      <td>
        <a class="admin-whatsapp-contacto" href="${buildWhatsAppLink(item.telefono, `Hola ${escaparHTML(item.nombre)}, te escribo de parte del equipo de bingoandino75.`)}"
           target="_blank" rel="noopener">
          ${escaparHTML(item.telefono)}
        </a>
      </td>
      <td>${escaparHTML(item.cedula)}</td>
      <td>${escaparHTML(item.referido)}</td>
      <td>${escaparHTML(Array.isArray(item.cartones) ? item.cartones.join(', ') : '')}</td>
      <td class="celda-ref" data-id="${escaparHTML(item.id)}">
        <span class="ref-text">${escaparHTML(item.referencia4dig || '')}</span>
        <button class="btn-accion btn-edit-ref" title="Editar">&#9998;</button>
      </td>
      <td>${['premio_slot','premio_dinamica'].includes(item.origen_registro)?'🎁 Cartón gratis · Sin comprobante':`<a href="${escaparHTML(comprobanteURLSegura(item.comprobante))}" target="_blank"><img src="${escaparHTML(comprobanteURLSegura(item.comprobante))}" alt="Comp." loading="lazy"></a>`}</td>
          <td class="pago-ganador-admin">
  <strong>${escaparHTML(item.pago_banco || 'Sin banco')}</strong><br>
  📱 ${escaparHTML(item.pago_telefono || 'Sin número')}<br>
  🪪 ${escaparHTML(item.pago_cedula || 'Sin cédula')}
   <button
    class="btn-copiar-pago"
    >
    📋 Copiar
  </button>
</td>
      <td>
        <span class="estado-circulo ${
  escaparHTML(item.estado === 'aprobado'
    ? 'verde'
    : item.estado === 'rechazado'
      ? 'naranja'
      : 'rojo')
}"></span>
        <button class="btn-accion btn-aprobar" title="Aprobar">&#x2705;</button>
        <button class="btn-accion btn-rechazar" title="Rechazar">&#x274C;</button>
        <button class="btn-accion btn-eliminar" title="Eliminar">&#x1F5D1;</button>
      </td>
    `;

    tr.querySelector('.btn-copiar-pago')?.addEventListener('click',()=>copiarPagoMovil(item.pago_banco,item.pago_telefono,item.pago_cedula));
    const contactoWhatsApp=tr.querySelector('.admin-whatsapp-contacto');
    if(contactoWhatsApp && item.telefono) conectarAperturaWhatsApp(contactoWhatsApp,item,estado=>{
      if(estado?.aperturas>0)contactoWhatsApp.title='Apertura registrada: '+formatearAperturaWhatsApp(estado.ultima_apertura);
    });
    const btnAprobar = tr.querySelector('.btn-aprobar');
    const btnRechazar = tr.querySelector('.btn-rechazar');
    const btnEliminar = tr.querySelector('.btn-eliminar');
    const btnEditRef = tr.querySelector('.btn-edit-ref');

   btnAprobar.onclick = () => procesarEstadoUnaVez(
  item.id,
  tr,
  'aprobado',
  () => aprobarInscripcion(item.id, tr)
);

btnRechazar.onclick = () => procesarEstadoUnaVez(
  item.id,
  tr,
  'rechazado',
  () => rechazarInscripcion(item, tr)
);
    btnEliminar.onclick = () => eliminarInscripcion(item, tr);
    btnEditRef.onclick = () => editarReferencia(tr.querySelector('.celda-ref'));
    
  

    // Mostrar el motivo sin cambiar el estado ni habilitar aprobaciones automáticas.
    const revision = item.estado === 'pendiente' ? revisionesBot.get(String(item.id)) : null;
    if (revision && item.origen_registro !== 'premio_slot' && item.origen_registro !== 'premio_dinamica') {
      const nombres = {
        REFERENCIA_UTILIZADA: 'Referencia usada',
        REFERENCIA_USADA: 'Referencia usada',
        FUERA_36_HORAS: 'Fuera de 36 horas',
        HORA_NO_COMPROBABLE: 'Hora no comprobable',
        MONTO_DISTINTO: 'Monto distinto',
        VARIAS_COINCIDENCIAS: 'Varios pagos coincidentes',
        NO_ENCONTRADA: 'Pago no localizado',
        REFERENCIA_INVALIDA: 'Referencia inválida',
        DATOS_INCOMPLETOS: 'Datos incompletos',
        CARTON_DUPLICADO: 'Cartón duplicado',
        CAMBIO_DE_ESTADO: 'Cambio de estado',
        ERROR_AL_APROBAR: 'Error de verificación'
      };
      const detalle = document.createElement('details');
      detalle.className = 'bot-revision';
      detalle.style.cssText = 'margin-top:6px;padding:5px 7px;border:1px solid #b08b45;border-radius:7px;background:#fff8e9;color:#57336e;font-size:12px;max-width:230px;';
      const resumen = document.createElement('summary');
      resumen.style.cssText = 'font-weight:700;cursor:pointer;line-height:1.35;';
      resumen.textContent = '⚠️ ' + (nombres[revision.codigo] || 'Revisión pendiente');
      const descripcion = document.createElement('div');
      descripcion.style.cssText = 'margin-top:5px;line-height:1.4;overflow-wrap:anywhere;';
      const cuando = revision.revisado_at ? new Date(revision.revisado_at).toLocaleString('es-VE') : '';
      descripcion.textContent = revision.motivo + (cuando ? ' · Revisado: ' + cuando : '');
      detalle.append(resumen, descripcion);
      tr.lastElementChild.appendChild(detalle);
    }

    tbody.appendChild(tr);
  });

  aplicarOrdenInscripciones();
  aplicarFiltrosInscripcionesAdmin();
  document.getElementById('contador-clientes').textContent = data.length;
  document.getElementById('contadorCartones').innerText = 
    `Cartones disponibles: ${totalCartones - cartonesOcupados.length} de ${totalCartones}`;
  const pendientes = data.filter(item => item.estado === 'pendiente').length;
document.getElementById('pendientes-count').textContent = pendientes;
  if (aviso) aviso.textContent = 'Compras actualizadas';
  } catch (error) {
    console.error('No se pudo actualizar el administrador:', error);
    if (aviso) aviso.textContent = error.message || 'No se pudieron cargar las compras. Pulsa Recargar.';
  } finally {
    cargarPanelAdmin.enCurso = false;
    if (botonRecargar) botonRecargar.disabled = false;
  }

}
document.getElementById('btn-recargar-panel').addEventListener('click', () => {
  cargarPanelAdmin();  // Llama directamente a la función que refresca el contenido
});
function ordenarPendientesArriba() {
  const tbody=document.querySelector('#tabla-comprobantes tbody');if(!tbody)return;
  tbody.dataset.adminOrden='pendientes';
  aplicarOrdenInscripciones();
}

// The tbody survives row refreshes; its selected order and direction survive too.
function aplicarOrdenInscripciones() {
  const tbody=document.querySelector('#tabla-comprobantes tbody'),modo=tbody?.dataset.adminOrden;
  if(!modo)return;
  const asc=tbody.dataset.adminOrdenAsc==='true',prioridad={pendiente:0,rechazado:1,aprobado:2};
  const filas=Array.from(tbody.rows).map((fila,index)=>({fila,index}));
  const numero=(fila,columna)=>parseInt((columna===5?fila.cells[columna].querySelector('.ref-text')?.textContent:null)||fila.cells[columna].textContent.trim())||0;
  filas.sort((a,b)=>{
    let diferencia=0;
    if(modo==='pendientes')diferencia=(prioridad[obtenerEstadoFila(a.fila)]??99)-(prioridad[obtenerEstadoFila(b.fila)]??99);
    else if(modo==='nombre')diferencia=a.fila.cells[0].textContent.trim().toLowerCase().localeCompare(b.fila.cells[0].textContent.trim().toLowerCase());
    else if(modo==='cedula'||modo==='referencia'){const columna=modo==='cedula'?2:5;diferencia=(numero(a.fila,columna)-numero(b.fila,columna))*(asc?1:-1);}
    return diferencia||a.index-b.index;
  });
  filas.forEach(({fila})=>tbody.appendChild(fila));
}

function obtenerEstadoFila(fila) {
  const estadoDataset = fila.dataset.estadoActual;

  if (estadoDataset) {
    return estadoDataset.toLowerCase();
  }

  const circulo = fila.querySelector('.estado-circulo');

  if (circulo?.classList.contains('verde')) return 'aprobado';
  if (circulo?.classList.contains('naranja')) return 'rechazado';

  return 'pendiente';
}
async function aprobarInscripcion(id, fila) {
  const puedeCambiar = await confirmarCambioEstado(id, 'aprobado');
  if (!puedeCambiar) return false;

  // Buscar inscripción actual
  const { data: actual, error: errorActual } = await solicitudEstadoAdmin(supabase
    .from('inscripciones')
    .select('cartones,nombre')
    .eq('id', id)
    .single());

  if (errorActual || !actual) {
    alert('No se pudo verificar la inscripción');
    return false;
  }

  const misCartones = (actual.cartones || []).map(String);

  // Buscar aprobados
  const { data: aprobados, error: errorAprobados } = await solicitudEstadoAdmin(supabase
    .from('inscripciones')
    .select('id,nombre,cartones')
    .eq('estado', 'aprobado')
    .neq('id', id));

  if (errorAprobados) {
    alert('No se pudieron verificar duplicados');
    return false;
  }

  const duplicados = [];

  (aprobados || []).forEach(ins => {
    const otros = (ins.cartones || []).map(String);

    misCartones.forEach(c => {
      if (otros.includes(c)) {
        duplicados.push({
          carton: c,
          nombre: ins.nombre
        });
      }
    });
  });

  if (duplicados.length > 0) {
    const mensaje = duplicados
      .map(d => `Cartón ${d.carton} ya aprobado para ${d.nombre}`)
      .join('\n');

    alert(
      '⚠️ No se puede aprobar.\n\n' +
      mensaje
    );

    return false;
  }

  // Aprobar
  const { data: guardada, error } = await solicitudEstadoAdmin(supabase
    .from('inscripciones')
    .update({ estado: 'aprobado' })
    .eq('id', id).select('id,estado').single());

  if (error || !guardada || guardada.estado !== 'aprobado') {
    console.error(error);
    alert('No se pudo confirmar la aprobación. Pulsa Recargar; si sigue pendiente, vuelve a entrar al administrador.');
    return false;
  }

  const circulo = fila.querySelector('.estado-circulo');
  if (circulo) {
    circulo.classList.remove('rojo', 'naranja');
    circulo.classList.add('verde');
  }

  fila.dataset.estadoActual = 'aprobado';

  alert('¡Inscripción aprobada!');
  return true;
}
async function confirmarCambioEstado(id, nuevoEstado) {
  const { data, error } = await solicitudEstadoAdmin(supabase
    .from('inscripciones')
    .select('estado')
    .eq('id', id)
    .single());

  if (error || !data) {
    alert('No se pudo consultar esta compra. Pulsa Recargar; si continúa el problema, vuelve a entrar al administrador.');
    return false;
  }

  if (data.estado !== 'pendiente' && data.estado !== nuevoEstado) {
    return confirm(`Esta inscripción está ${data.estado}. ¿Seguro quieres cambiarla a ${nuevoEstado}?`);
  }

  return true;
}
async function rechazarInscripcion(item, fila) {
  const puedeCambiar = await confirmarCambioEstado(item.id, 'rechazado');
  if (!puedeCambiar) return false;

  const confirma = confirm('¿Seguro que deseas rechazar, seguirá estando ocupado hasta que lo elimines?');
  if (!confirma) return false;

  const { error: errUpd } = await supabase
    .from('inscripciones')
    .update({ estado: 'rechazado' })
    .eq('id', item.id);

  if (errUpd) {
    console.error(errUpd);
    alert('Error actualizando inscripción');
    return false;
  }

  const circulo = fila.querySelector('.estado-circulo');
  if (circulo) {
    circulo.classList.remove('rojo', 'verde');
    circulo.classList.add('naranja');
  }

  fila.dataset.estadoActual = 'rechazado';

  alert('Inscripción rechazada');
  return true;
}

// WhatsApp: conserva el clic del administrador, sin afirmar que se envió un mensaje.
const aperturasWhatsAppPendientes = new Map();
function sesionAperturaWhatsApp() {
  return {
    _session_token: sessionStorage.getItem('admin_session_token'),
    _device_id: sessionStorage.getItem('device_id') || localStorage.getItem('admin_device_id') || localStorage.getItem('device_id')
  };
}
function formatearAperturaWhatsApp(value) {
  if(!value)return '';
  return new Date(value).toLocaleString('es-VE',{timeZone:'America/Caracas'});
}
function idAperturaWhatsApp(){
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(n=>n.toString(16).padStart(2,'0')).join('');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}
function enviarAperturaWhatsApp(registro) {
  if(registro.promise)return registro.promise;
  const ses=sesionAperturaWhatsApp();
  if(!ses._session_token||!ses._device_id||ses._session_token!==registro.sesion._session_token||ses._device_id!==registro.sesion._device_id){
    aperturasWhatsAppPendientes.delete(registro.evento);return Promise.resolve(null);
  }
  registro.promise=(async()=>{
    try{
      const {data,error}=await supabase.rpc('rpc_registrar_apertura_whatsapp',{
        _id:registro.id,_evento:registro.evento,...ses
      });
      if(error)throw error;
      aperturasWhatsAppPendientes.delete(registro.evento);
      if(registro.onResult)registro.onResult(data);
      return data;
    }catch(error){
      if(error?.code==='42501'||error?.code==='P0002')aperturasWhatsAppPendientes.delete(registro.evento);
      console.warn('No se pudo confirmar la apertura de WhatsApp.', error?.message||error);
      if(registro.onResult)registro.onResult(null);
      return null;
    }finally{registro.promise=null;}
  })();
  return registro.promise;
}
function registrarAperturaWhatsApp(item,onResult) {
  const sesion=sesionAperturaWhatsApp();
  if(!sesion._session_token||!sesion._device_id||!item?.id||!item.telefono)return Promise.resolve(null);
  const evento=idAperturaWhatsApp();
  const registro={evento,id:item.id,sesion,promise:null,onResult};
  aperturasWhatsAppPendientes.set(evento,registro);
  // El enlace sigue abriendo WhatsApp directamente. El POST comienza en el mismo clic.
  return enviarAperturaWhatsApp(registro);
}
function conectarAperturaWhatsApp(link,item,onResult) {
  const registrar=event=>{
    if(event.type==='auxclick'&&event.button!==1)return;
    registrarAperturaWhatsApp(item,onResult).catch(()=>{});
  };
  link.addEventListener('click',registrar);
  link.addEventListener('auxclick',registrar);
}
function reintentarAperturasWhatsApp() {
  for(const registro of aperturasWhatsAppPendientes.values())enviarAperturaWhatsApp(registro);
}
window.addEventListener('pageshow',reintentarAperturasWhatsApp);
window.addEventListener('focus',reintentarAperturasWhatsApp);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)reintentarAperturasWhatsApp();});
async function limiteAperturaWhatsApp(promise,ms=4500) {
  let timer;
  try{return await Promise.race([promise,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),ms);})]);}
  finally{clearTimeout(timer);}
}
async function consultarAperturaWhatsApp(item) {
  const pendientes=[...aperturasWhatsAppPendientes.values()].filter(e=>String(e.id)===String(item.id));
  if(pendientes.length)await limiteAperturaWhatsApp(Promise.allSettled(pendientes.map(enviarAperturaWhatsApp)),2500);
  const ses=sesionAperturaWhatsApp();
  try{
    const resultado=await limiteAperturaWhatsApp(supabase.rpc('rpc_estado_apertura_whatsapp',{_id:item.id,...ses}));
    if(!resultado||resultado.error)return null;
    return resultado.data||null;
  }catch{return null;}
}
function avisoEliminacionWhatsApp(estado,contactado) {
  if(contactado===false)return 'Indicaste que aún no le has escrito al cliente. ¿Vas a borrar la compra sin contactar primero al cliente?';
  if(Number(estado?.aperturas||0)>0)return '';
  if(contactado===true)return 'No hay una apertura de WhatsApp registrada para esta compra. ¿Confirmas que ya le escribiste fuera del administrador y deseas eliminarla?';
  if(!estado)return 'No se pudo comprobar si se abrió WhatsApp. ¿Vas a borrar la compra sin contactar primero al cliente?';
  return 'Aún no has abierto el WhatsApp de este cliente desde esta compra. ¿Vas a borrar la compra sin contactar primero al cliente?';
}

function solicitarDetallesEliminacion(item, aperturaInicial) {
  return new Promise(resolve => {
    let estadoWhatsApp=aperturaInicial;
    const dialog=document.createElement('dialog');
    if(typeof dialog.showModal!=='function'){
      const previo=avisoEliminacionWhatsApp(estadoWhatsApp,null);
      if(previo && !confirm(previo))return resolve(null);
      const entrada=window.prompt('Motivo obligatorio de eliminación:', '');
      if(entrada===null)return resolve(null);
      const motivo=entrada.trim();
      if(motivo.length<3||motivo.length>300){alert('Escribe un motivo de 3 a 300 caracteres.');return resolve(null);}
      const contacto=window.prompt('¿Se le escribió al cliente? Escribe Sí o No.', '');
      if(contacto===null)return resolve(null);
      const respuesta=contacto.trim().toLowerCase();
      if(!['sí','si','no'].includes(respuesta)){alert('Debes responder Sí o No.');return resolve(null);}
      const contactado=respuesta!=='no',aviso=avisoEliminacionWhatsApp(estadoWhatsApp,contactado);
      return resolve(confirm(aviso||'¿Eliminar la compra y liberar sus cartones?')?{motivo,contactado,confirmarAviso:!!aviso}:null);
    }
    dialog.className='eliminar-compra-modal';
    const form=document.createElement('form');
    const title=document.createElement('h3');title.textContent='Eliminar compra';
    const cliente=document.createElement('p');cliente.className='eliminar-cliente';
    cliente.textContent=(item.nombre||'Cliente')+' · Cartones '+(Array.isArray(item.cartones)?item.cartones.join(', '):item.cartones||'');
    const advertencia=document.createElement('div');advertencia.className='eliminar-aviso-contacto';advertencia.setAttribute('role','status');
    const resumenWhatsApp=document.createElement('p');resumenWhatsApp.className='eliminar-whatsapp-resumen';
    advertencia.append(resumenWhatsApp);
    const contactar=document.createElement('a');contactar.className='eliminar-contactar-whatsapp';contactar.textContent='Abrir WhatsApp del cliente';contactar.target='_blank';contactar.rel='noopener';
    const hrefWhatsApp=buildWhatsAppLink(item.telefono,`Hola ${item.nombre||''}, te escribo de parte del equipo de bingoandino75.`);
    if(hrefWhatsApp){
      contactar.href=hrefWhatsApp;advertencia.append(contactar);
      conectarAperturaWhatsApp(contactar,item,estado=>{
        if(!dialog.open)return;
        if(estado)estadoWhatsApp=estado;
        else estadoWhatsApp=null;
        const valor=form.elements.contacto?.value;
        pintarAviso(valor==='si'?true:valor==='no'?false:null);
      });
    }
    function pintarAviso(contactado=null){
      const aviso=avisoEliminacionWhatsApp(estadoWhatsApp,contactado);
      resumenWhatsApp.textContent=aviso||('WhatsApp abierto desde esta compra: '+formatearAperturaWhatsApp(estadoWhatsApp?.ultima_apertura)+'. Confirma si enviaste el mensaje.');
      advertencia.classList.toggle('eliminar-aviso-ok',!aviso);
    }
    pintarAviso();
    const motivoLabel=document.createElement('label');motivoLabel.textContent='Motivo de eliminación';
    const textarea=document.createElement('textarea');textarea.name='motivo';textarea.required=true;textarea.minLength=3;textarea.maxLength=300;textarea.rows=3;textarea.placeholder='Ej. referencia duplicada, monto incompleto…';
    motivoLabel.append(textarea);
    const fieldset=document.createElement('fieldset');
    const legend=document.createElement('legend');legend.textContent='¿Se le escribió al cliente?';fieldset.append(legend);
    const choices=document.createElement('div');choices.className='eliminar-opciones';
    for(const [value,text] of [['si','Sí'],['no','No']]){
      const label=document.createElement('label'),radio=document.createElement('input');
      radio.type='radio';radio.name='contacto';radio.value=value;radio.required=true;
      radio.addEventListener('change',()=>pintarAviso(radio.value==='si'));
      label.append(radio,document.createTextNode(text));choices.append(label);
    }
    fieldset.append(choices);
    const info=document.createElement('p');info.className='eliminar-info';info.textContent='El registro y el comprobante se conservarán durante dos sorteos. Se liberarán los cartones correspondientes.';
    const status=document.createElement('p');status.className='eliminar-error';status.setAttribute('role','status');
    const actions=document.createElement('div');actions.className='eliminar-acciones';
    const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancelar';
    const submit=document.createElement('button');submit.type='submit';submit.textContent='Eliminar compra';
    actions.append(cancel,submit);
    form.append(title,cliente,advertencia,motivoLabel,fieldset,info,status,actions);dialog.append(form);
    let done=false;
    const close=value=>{if(done)return;done=true;dialog.close();dialog.remove();resolve(value);};
    cancel.onclick=()=>close(null);
    dialog.addEventListener('cancel',e=>{e.preventDefault();close(null);});
    dialog.addEventListener('close',()=>{if(!done){done=true;dialog.remove();resolve(null);}});
    form.onsubmit=e=>{
      e.preventDefault();const motivo=textarea.value.trim(),contacto=form.elements.contacto.value;
      if(motivo.length<3||motivo.length>300){status.textContent='Escribe un motivo de 3 a 300 caracteres.';textarea.focus();return;}
      if(contacto!=='si'&&contacto!=='no'){status.textContent='Debes seleccionar Sí o No.';return;}
      const contactado=contacto==='si',aviso=avisoEliminacionWhatsApp(estadoWhatsApp,contactado);
      if(aviso&&!confirm(aviso))return;
      close({motivo,contactado,confirmarAviso:!!aviso});
    };
    document.body.append(dialog);dialog.showModal();textarea.focus();
  });
}

async function eliminarInscripcion(item, fila) {
  const token = sessionStorage.getItem('admin_session_token');
  const device = sessionStorage.getItem('device_id') || localStorage.getItem('admin_device_id') || localStorage.getItem('device_id');
  if (!token || !device) { alert('Vuelve a entrar al administrador.'); return; }
  if (fila.dataset.eliminando === 'true') return;
  fila.dataset.eliminando = 'true';
  try {
    const apertura = await consultarAperturaWhatsApp(item);
    const detalles = await solicitarDetallesEliminacion(item, apertura);
    if (!detalles) return;
    if (token !== sessionStorage.getItem('admin_session_token')) { alert('Vuelve a entrar al administrador.'); return; }
    const { data, error } = await supabase.rpc('rpc_eliminar_compra_auditada', {
      _id: item.id, _motivo: detalles.motivo, _session_token: token, _device_id: device,
      _cliente_contactado: detalles.contactado, _confirmar_aviso: detalles.confirmarAviso
    });
    if (error) throw error;
    // El comprobante queda protegido por el servidor hasta que expire su historial.
    fila.remove();
    await contarCartonesVendidos();
    await obtenerMontoTotalRecaudado();
    await cargarCartones();
    window.actualizarComprasEliminadas?.();
    alert(`Inscripción eliminada. Cartones liberados: ${data ?? 0}`);
  } catch (e) {
    console.error(e);
    alert('Error al eliminar inscripción. ' + (e?.message || 'Intenta nuevamente.'));
  } finally {
    delete fila.dataset.eliminando;
  }
}

async function cerrarVentas() {
  const confirmacion = confirm("¿Estás seguro que quieres cerrar las ventas?");
  if (!confirmacion) return;

  const { error } = await supabase
    .from('configuracion')
    .update({ valor: false })
    .eq('clave', 'ventas_abierta');

  if (error) {
    alert("Error al cerrar las ventas");
    console.error(error);
  } else {
    alert("Ventas cerradas correctamente");
    location.reload();
  }
}

// El aviso usa la misma campaña protegida que la pestaña Notificaciones.
async function notificarNuevoSorteo(sesion) {
  const admin = async (action, extra = {}) => {
    if (!sesion.sessionToken || !sesion.deviceId ||
        sessionStorage.getItem('admin_session_token') !== sesion.sessionToken) {
      throw new Error('Vuelve a iniciar sesión en el administrador.');
    }
    const { data, error } = await supabase.functions.invoke('bingo-cliente-push', {
      body: { action, ...extra, ...sesion }
    });
    if (error || data?.error || !data) throw new Error(data?.error || 'No se pudo confirmar el envío.');
    return data;
  };

  const info = await admin('admin_info');
  if (info.last && (info.last.pending || info.last.sending)) {
    throw new Error('Hay un envío pendiente. Revísalo en la pestaña Notificaciones.');
  }
  if (!info.subscribers) return 'No hay dispositivos suscritos. No se envió ningún aviso.';

  const id = crypto.randomUUID();
  let { campaign } = await admin('admin_create', {
    id,
    title: '🔔 Nuevo sorteo de Bingo Andino 75',
    body: 'Las ventas del nuevo sorteo están abiertas. Consulta la información en nuestra app.'
  });
  if (!campaign) throw new Error('No se pudo confirmar la campaña.');
  while (campaign.pending > 0) {
    const pendientes = campaign.pending;
    ({ campaign } = await admin('admin_batch', { id }));
    if (!campaign) throw new Error('No se pudo confirmar el envío.');
    if (campaign.pending >= pendientes) break;
  }
  const restantes = Number(campaign.pending) + Number(campaign.sending);
  return 'Aviso de nuevo sorteo: ' + campaign.accepted + ' aceptadas por el servicio de notificaciones de ' +
    campaign.total + ' destinatarios.' +
    (restantes ? ' Quedan ' + restantes + ' pendientes; revísalas en Notificaciones.' : '') +
    (campaign.failed ? ' Fallidas: ' + campaign.failed + '.' : '') +
    (campaign.expired ? ' Caducadas: ' + campaign.expired + '.' : '') +
    (campaign.skipped ? ' Omitidas: ' + campaign.skipped + '.' : '');
}

let aperturaVentasEnProceso = false;
async function abrirVentas() {
  if (aperturaVentasEnProceso) return;
  if (!confirm("¿Estás seguro que quieres abrir las ventas?")) return;
  const enviarAviso = confirm("¿Enviar una notificación de nuevo sorteo a todos los dispositivos suscritos?\n\nAceptar: abrir ventas y enviar aviso.\nCancelar: abrir ventas sin enviar aviso.");
  const sesion = {
    sessionToken: sessionStorage.getItem('admin_session_token'),
    deviceId: sessionStorage.getItem('device_id') || localStorage.getItem('admin_device_id') || localStorage.getItem('device_id')
  };
  aperturaVentasEnProceso = true;
  const botones = [document.getElementById('abrirVentasBtn'), document.getElementById('cerrarVentasBtn')].filter(Boolean);
  const estados = botones.map(btn => btn.disabled);
  botones.forEach(btn => { btn.disabled = true; });
  try {
    const { data, error } = await supabase
      .from('configuracion')
      .update({ valor: true })
      .eq('clave', 'ventas_abierta')
      .select('clave');

    if (error || !data?.length) {
      alert("No se pudo confirmar la apertura de las ventas. No se envió ninguna notificación.");
      console.error(error);
      return;
    }

    let mensaje = "Ventas abiertas correctamente.";
    if (enviarAviso) {
      try { mensaje += "\n\n" + await notificarNuevoSorteo(sesion); }
      catch (error) {
        console.error(error);
        mensaje += "\n\nNo se pudo confirmar el aviso. Revisa la pestaña Notificaciones antes de volver a enviarlo.";
      }
    } else {
      mensaje += "\n\nNo se envió ninguna notificación.";
    }
    alert(mensaje);
    location.reload();
  } catch (error) {
    console.error(error);
    alert("No se pudo confirmar la apertura de las ventas. Revisa el estado antes de reintentar.");
  } finally {
    aperturaVentasEnProceso = false;
    botones.forEach((btn, i) => { btn.disabled = estados[i]; });
  }
}

async function reiniciarTodo() {
  if (!confirm('¿Reiniciar el sorteo? Se guardará un respaldo privado antes de vaciar compras y reservas. Los resultados publicados se conservarán.')) return;
  if (prompt('Escribe REINICIAR para confirmar') !== 'REINICIAR') return;
  try {
    const {error} = await supabase.rpc('rpc_reiniciar_sorteo_seguro');
    if (error) throw error;
    alert('Sorteo reiniciado. El respaldo y sus comprobantes se conservaron.');
    location.reload();
  } catch { alert('No se pudo reiniciar. Verifica tu sesión de administrador.'); }
}

// ==================== FUNCIONES DE MODAL ====================
let cartonSeleccionadoTemporal = null;
let cartonElementoTemporal = null;

function abrirModalCarton(numero, elemento) {
  cartonSeleccionadoTemporal = numero;
  cartonElementoTemporal = elemento;
  const img = document.getElementById('imagen-carton-modal');
  img.loading = 'eager';
  img.fetchPriority = 'high';
  img.decoding = 'async';
  img.alt = `Cartón ${numero}`;
  img.src = urlCartonWebP(numero);

  document.getElementById('modal-carton').classList.remove('oculto');

  const btn = document.getElementById('btnSeleccionarCarton');
  btn.disabled = false;
  btn.onclick = async () => {
    if (btn.disabled) return;
    const numero = cartonSeleccionadoTemporal, elemento = cartonElementoTemporal;
    const texto = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Confirmando selección…';
    btn.setAttribute('aria-busy', 'true');
    try {
      await toggleCarton(numero, elemento);
      if (cartonSeleccionadoTemporal === numero) cerrarModalCarton();
    } finally {
      btn.disabled = false;
      btn.textContent = texto;
      btn.removeAttribute('aria-busy');
    }
  };
}

function cerrarModalCarton() {
  document.getElementById('modal-carton').classList.add('oculto');
  cartonSeleccionadoTemporal = null;
  cartonElementoTemporal = null;
}

function actualizarContadorCartones(total, ocupados, seleccionados) {
  const disponibles = Math.max(0, total - ocupados - seleccionados);
  const contador = document.getElementById('contadorCartones');

  if (contador) {
    contador.textContent = `Cartones disponibles: ${disponibles} de ${total}`;
  }
}

// ==================== FUNCIONES AUXILIARES ====================
async function guardarNuevoTotal() {
  const nuevoTotal = parseInt(document.getElementById("nuevoTotalCartones").value, 10);
  const estado = document.getElementById("estadoTotalCartones");

  if (isNaN(nuevoTotal) || nuevoTotal < 1) {
    estado.textContent = "Número inválido.";
    return;
  }

  const { error } = await supabase
    .from('configuracion')
    .upsert(
      [{ clave: 'total_cartones', valore: String(nuevoTotal) }],
      { onConflict: 'clave' }
    );

  if (error) {
    console.error('guardarNuevoTotal error:', error);
    estado.textContent = "Error al actualizar.";
  } else {
    estado.textContent = "¡Total actualizado!";
    totalCartones = nuevoTotal;
  }
}

async function cargarPromocionesConfig() {
  try {
    for (let i = 0; i < promociones.length; i++) {
      const promo = promociones[i];
      const prefix = `promo${i + 1}`;
      
      promo.activa = (await getConfigValue(`${prefix}_activa`, 'false')) === 'true';
      promo.descripcion = await getConfigValue(`${prefix}_descripcion`, `Promo ${i + 1}`);
      promo.cantidad = parseInt(await getConfigValue(`${prefix}_cantidad`, '0')) || 0;
      promo.precio = parseFloat(await getConfigValue(`${prefix}_precio`, '0')) || 0;
    }
    
    console.log('Promociones cargadas:', promociones);
    renderizarBotonesPromociones();
  } catch (error) {
    console.error('Error cargando promociones:', error);
  }
}

async function cargarPromocionesAdmin() {
  try {
    for (let i = 1; i <= 4; i++) {
      document.getElementById(`promo${i}_activa`).checked = 
        (await getConfigValue(`promo${i}_activa`, 'false')) === 'true';
      document.getElementById(`promo${i}_descripcion`).value = 
        await getConfigValue(`promo${i}_descripcion`, '');
      document.getElementById(`promo${i}_cantidad`).value = 
        parseInt(await getConfigValue(`promo${i}_cantidad`, '0')) || '';
      document.getElementById(`promo${i}_precio`).value = 
        parseFloat(await getConfigValue(`promo${i}_precio`, '0')) || '';
    }
  } catch (error) {
    console.error('Error cargando promociones en admin:', error);
  }
}

async function guardarPromociones() {
  const estado = document.getElementById('estadoPromociones');
  
  try {
    const updates = [];
    
    for (let i = 1; i <= 4; i++) {
      const activa = document.getElementById(`promo${i}_activa`).checked;
      const desc = document.getElementById(`promo${i}_descripcion`).value.trim();
      const cant = parseInt(document.getElementById(`promo${i}_cantidad`).value) || 0;
      const precio = parseFloat(document.getElementById(`promo${i}_precio`).value) || 0;
      
      updates.push(
        { clave: `promo${i}_activa`, valore: String(activa) },
        { clave: `promo${i}_descripcion`, valore: desc },
        { clave: `promo${i}_cantidad`, valore: String(cant) },
        { clave: `promo${i}_precio`, valore: String(precio) }
      );
    }
    
    const { error } = await supabase.from('configuracion').upsert(updates, { onConflict: 'clave' });
    
    if (error) {
      estado.textContent = 'Error guardando promociones';
      estado.style.color = 'red';
    } else {
      estado.textContent = '✅ Todas las promociones guardadas correctamente';
      estado.style.color = 'green';
      await cargarPromocionesConfig();
      setTimeout(() => { estado.textContent = ''; }, 3000);
    }
  } catch (error) {
    console.error('Error:', error);
    estado.textContent = 'Error inesperado al guardar';
    estado.style.color = 'red';
  }
}

function seleccionarPromocion(numero) {
  const promo = promociones[numero - 1];
  
  if (!promo.activa || promo.cantidad <= 0 || promo.precio <= 0) {
    alert('Esta promoción no está disponible en este momento.');
    return;
  }
  
  const ocupadosValidos = cartonesOcupados
  .map(Number)
  .filter(n => n >= 1 && n <= totalCartones).length;

const maxDisponibles = Math.max(0, totalCartones - ocupadosValidos);
  if (promo.cantidad > maxDisponibles) {
    alert(`No hay suficientes cartones disponibles para esta promoción. Disponibles: ${maxDisponibles}`);
    return;
  }
  
  if (promocionSeleccionada === numero) {
    deseleccionarPromocion();
    return;
  }
  
  promocionSeleccionada = numero;
  
  document.querySelectorAll('.btn-promo').forEach(btn => {
    btn.classList.remove('seleccionado');
  });
  
  const botonSeleccionado = document.querySelector(`[data-promo="${numero}"]`);
  if (botonSeleccionado) {
    botonSeleccionado.classList.add('seleccionado');
  }
  
  document.getElementById('cantidadCartones').value = promo.cantidad;
  actualizarPreseleccion();
}

function deseleccionarPromocion() {
  promocionSeleccionada = null;
  document.querySelectorAll('.btn-promo').forEach(btn => {
    btn.classList.remove('seleccionado');
  });
  document.getElementById('cantidadCartones').value = 1;
  actualizarPreseleccion();
}

function getPromocionSeleccionada() {
  return promocionSeleccionada ? promociones[promocionSeleccionada - 1] : null;
}

// ==================== FUNCIONES RESTANTES ====================
function mostrarSeccion(id) {
  const secciones = document.querySelectorAll('section');
  secciones.forEach(sec => sec.classList.add('oculto'));
  const target = document.getElementById(id);
  if (target) {
    target.classList.remove('oculto');
    if (sessionStorage.getItem('admin_session_token')) sessionStorage.setItem('admin_vista_panel_v1',id==='admin-panel'?'panel':'publica');
  }
  // El botón está al pie del inicio; cada sección se abre desde arriba.
  window.scrollTo({top:0,left:0,behavior:'instant'});
  requestAnimationFrame(()=>{document.documentElement.scrollTop=0;document.body.scrollTop=0;});
  
    if (id === 'ganadores') {
    cargarGanadores();
  }
  
  const redes = document.getElementById('redes-sociales');
  if (redes) {
    redes.style.display = (id === 'inicio' || id === 'bienvenida') ? 'flex' : 'none';
  }
}

async function cargarListaAprobadosSeccion() {
  const { data, error } = await supabase.rpc('rpc_aprobados_publicos');

  const contenedor = document.getElementById('contenedor-aprobados');
  contenedor.innerHTML = '';

  if (error || !data.length) {
    contenedor.innerHTML = '<p>No hay aprobados aún.</p>';
    return;
  }

  const tabla = document.createElement('table');
  tabla.style.width = '100%';
  tabla.style.borderCollapse = 'collapse';
  tabla.innerHTML = `
    <thead>
      <tr>
        <th>Cartón</th>
        <th>Nombre</th>
        <th>Cédula</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;

  const tbody = tabla.querySelector('tbody');
  let filas = [];

  data.forEach(item => {
    item.cartones.forEach(carton => {
      filas.push({
        carton,
        nombre: item.nombre,
        cedula: item.cedula
      });
    });
  });

  filas.sort((a, b) => a.carton - b.carton);

  filas.forEach(item => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escaparHTML(item.carton)}</td>
      <td>${escaparHTML(item.nombre)}</td>
      <td>${escaparHTML('*'.repeat(Math.max(0, String(item.cedula || '').length - 4)))}${escaparHTML(String(item.cedula || '').slice(-4))}</td>
    `;
    tbody.appendChild(tr);
  });

  contenedor.appendChild(tabla);
}

function actualizarHoraVenezuela() {
  const contenedor = document.getElementById('hora-venezuela');
  if (!contenedor) return;
  const ahora = new Date();
  const fecha = new Intl.DateTimeFormat('es-VE', {timeZone:'America/Caracas', weekday:'long', day:'numeric', month:'long', year:'numeric'}).format(ahora);
  const hora = new Intl.DateTimeFormat('es-VE', {timeZone:'America/Caracas', hour:'numeric', minute:'2-digit'}).format(ahora);
  const clave = fecha + hora;
  if (contenedor.dataset.minuto === clave) return;
  contenedor.dataset.minuto = clave;
  const etiqueta = document.createElement('span');
  etiqueta.className = 'fecha-etiqueta';
  etiqueta.textContent = 'Fecha actual · Venezuela';
  const dia = document.createElement('strong');
  dia.className = 'fecha-dia';
  dia.textContent = fecha.charAt(0).toUpperCase() + fecha.slice(1);
  const reloj = document.createElement('span');
  reloj.className = 'fecha-hora';
  reloj.textContent = hora;
  const icono = document.createElement('span');
  icono.className = 'fecha-icono';
  icono.setAttribute('aria-hidden', 'true');
  icono.innerHTML = '<svg viewBox="0 0 40 44" fill="none"><rect x="4" y="7" width="32" height="33" rx="4" stroke="#b79b58" stroke-width="2"/><path d="M4 17h32V11a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4Z" fill="#4b174f"/><path d="M12 3v8M28 3v8" stroke="#4b174f" stroke-width="4" stroke-linecap="round"/></svg>';
  const numero = document.createElement('span');
  numero.textContent = new Intl.DateTimeFormat('es-VE', {timeZone:'America/Caracas', day:'numeric'}).format(ahora);
  icono.append(numero);
  contenedor.replaceChildren(icono, etiqueta, dia, reloj);
}

async function guardarLinkWhatsapp() {
  const link = document.getElementById('inputWhatsapp').value.trim();
  if (!link) return alert('Ingresa un enlace válido');

  const { error } = await supabase
    .from('configuracion')
    .upsert([{ clave: 'link_whatsapp', valore: link }], { onConflict: 'clave' });

  if (error) {
    alert('Error guardando el enlace');
    console.error(error);
  } else {
    alert('Enlace guardado');
  }
}
async function cargarLinkWhatsapp() {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valore')
    .eq('clave', 'link_whatsapp')
    .single();

  if (error || !data) {
    console.error('Error al cargar link WhatsApp', error);
    return;
  }

  const btn = document.getElementById('btnWhatsapp');
  btn.href = data.valore;
  btn.style.display = 'inline-block';
}

function cerrarTerminos() {
  document.getElementById('modal-terminos').classList.add('oculto');
}

async function guardarLinkYoutube() {
  const link = document.getElementById("inputYoutube").value;
  const { error } = await supabase
    .from("configuracion")
    .update({ valore: link })
    .eq("clave", "youtube_live");

  if (error) {
    alert("Error al guardar el enlace: " + error.message);
  } else {
    alert("Enlace de YouTube guardado exitosamente.");
  }
}

async function cargarConfiguracionModoCartones() {
  const { data: modoData, error: modoError } = await supabase
    .from('configuracion')
    .select('valore')
    .eq('clave', 'modo_cartones')
    .single();

  if (!modoError && modoData) {
    modoCartones = modoData.valore;
  }

  if (modoCartones === "fijo") {
    const { data: cantData, error: cantError } = await supabase
      .from('configuracion')
      .select('valore')
      .eq('clave', 'cartones_obligatorios')
      .single();

    if (!cantError && cantData) {
      cantidadFijaCartones = parseInt(cantData.valore) || 1;
      document.getElementById('cantidadCartones').value = cantidadFijaCartones;
      document.getElementById('btnMas').disabled = true;
      document.getElementById('btnMenos').disabled = true;
      document.getElementById('cantidadCartones').readOnly = true;
    }
  } else {
    document.getElementById('btnMas').disabled = false;
    document.getElementById('btnMenos').disabled = false;
    document.getElementById('cantidadCartones').readOnly = false;
  }
}

async function cargarModoCartonesAdmin() {
  const { data: modoData } = await supabase
    .from('configuracion')
    .select('valore')
    .eq('clave', 'modo_cartones')
    .single();

  if (modoData) {
    document.getElementById('modoCartonesSelect').value = modoData.valore;
  }

  if (modoData && modoData.valore === 'fijo') {
    const { data: cantData } = await supabase
      .from('configuracion')
      .select('valore')
      .eq('clave', 'cartones_obligatorios')
      .single();

    if (cantData) {
      document.getElementById('cantidadCartonesFijos').value = cantData.valore;
    }
    document.getElementById('contenedorCartonesFijos').style.display = 'block';
  } else {
    document.getElementById('contenedorCartonesFijos').style.display = 'none';
  }
}

function cambiarModoCartones() {
  const modo = document.getElementById('modoCartonesSelect').value;
  const contenedor = document.getElementById('contenedorCartonesFijos');
  contenedor.style.display = (modo === 'fijo') ? 'block' : 'none';
  
  if (modo === 'fijo') {
    const cantidad = document.getElementById('cantidadCartonesFijos').value || 1;
    document.getElementById('btnMas').disabled = true;
    document.getElementById('btnMenos').disabled = true;
    document.getElementById('cantidadCartones').readOnly = true;
  } else {
    document.getElementById('btnMas').disabled = false;
    document.getElementById('btnMenos').disabled = false;
    document.getElementById('cantidadCartones').readOnly = false;
  }
}

async function guardarModoCartones() {
  const modo = document.getElementById('modoCartonesSelect').value;
  const cantidad = parseInt(document.getElementById('cantidadCartonesFijos').value);

  const updates = [
    { clave: 'modo_cartones', valore: modo }
  ];

  if (modo === 'fijo') {
    if (isNaN(cantidad) || cantidad < 1) {
      return alert('Cantidad fija inválida');
    }
    updates.push({ clave: 'cartones_obligatorios', valore: cantidad });
  }

  const { error } = await supabase
    .from('configuracion')
    .upsert(updates, { onConflict: 'clave' });

  if (error) {
    alert('Error guardando configuración');
    console.error(error);
  } else {
    alert('Modo actualizado correctamente');
    await cargarConfiguracionModoCartones();
  }
}

async function guardarGanador() {
  alert('Publica los resultados desde la app de auditoría, mediante Publicar ganadores.');
}

async function cargarGanadores() {
  const box=document.getElementById('listaGanadores');box.replaceChildren();
  const tools=document.createElement('details');tools.className='ganadores-historial';const summary=document.createElement('summary');summary.textContent='📅 Consultar sorteos anteriores';summary.style.cssText='box-sizing:border-box;width:100%;min-height:54px;padding:14px 12px;border:2px solid #d4af37;border-radius:12px;background:#fff5df;color:#4b174f;font-size:clamp(17px,4.5vw,22px);font-weight:700;text-align:center;line-height:1.35;cursor:pointer;list-style-position:inside;margin:0 auto 12px';tools.appendChild(summary);box.appendChild(tools);const status=document.createElement('div');status.className='ganadores-estado';status.textContent='Cargando historial…';tools.appendChild(status);
  const {data,error}=await supabase.from('resultados_publicos_con_nombres').select('fecha').order('fecha',{ascending:false}).limit(100);
  if(error){tools.open=true;status.textContent='No se pudo cargar el historial. Intenta nuevamente.';return}
  if(!data.length){tools.open=true;status.textContent='Aún no hay resultados publicados.';return}
  status.textContent='Selecciona la fecha del sorteo';
  const fecha=document.createElement('input');fecha.type='date';fecha.setAttribute('aria-label','Fecha del sorteo');fecha.value=data[0].fecha;fecha.style.cssText='box-sizing:border-box;width:100%;max-width:none;min-height:54px;padding:12px;border:1px solid #d4af37;border-radius:10px;background:#fffdf8;color:#4b174f;font-size:20px;margin:8px 0 12px';tools.appendChild(fecha);const results=document.createElement('div');box.appendChild(results);
  let request=0;
  async function cargar(){
    const current=++request;results.textContent='Cargando resultados…';
    const {data,error}=await supabase.from('resultados_publicos_con_nombres').select('resultado').eq('fecha',fecha.value).single();
    if(current!==request)return;
    if(error){tools.open=true;results.textContent=error.code==='PGRST116'?'No hay resultados publicados para esta fecha. Elige otra fecha.':'No se pudieron cargar los resultados. Intenta nuevamente.';return}
    ResultadosPublicos.mostrar(results,data.resultado);
  }
  fecha.onchange=()=>{if(!fecha.value)return;tools.open=false;return cargar()};await cargar();
}

function toggleFormularioGanador() {
  const contenedor = document.getElementById('formularioGanadorContenedor');
  contenedor.style.display = contenedor.style.display === 'none' ? 'block' : 'none';
}

async function activarCohetes() {
  const { error } = await supabase
    .from('configuracion')
    .update({ valore: true })
    .eq('clave', 'cohetes_activados');

  if (error) {
    alert("Error activando cohetes");
  } else {
    alert("¡Cohetes activados!");
  }
}

function ordenarInscripcionesPorNombre() {
  const tbody=document.querySelector('#tabla-comprobantes tbody');if(!tbody)return;
  tbody.dataset.adminOrden='nombre';aplicarOrdenInscripciones();
}

let ordenCedulaAscendente = true;
function ordenarPorCedula() {
  const tbody=document.querySelector('#tabla-comprobantes tbody');if(!tbody)return;
  tbody.dataset.adminOrden='cedula';tbody.dataset.adminOrdenAsc=String(ordenCedulaAscendente);
  aplicarOrdenInscripciones();ordenCedulaAscendente=!ordenCedulaAscendente;
}

let ordenReferenciaAscendente = false;
function ordenarPorReferencia() {
  const tbody=document.querySelector('#tabla-comprobantes tbody');if(!tbody)return;
  tbody.dataset.adminOrden='referencia';tbody.dataset.adminOrdenAsc=String(ordenReferenciaAscendente);
  aplicarOrdenInscripciones();ordenReferenciaAscendente=!ordenReferenciaAscendente;
}

function buildWhatsAppLink(rawPhone, presetMsg = '') {
  if (!rawPhone) return null;

  let s = String(rawPhone).trim().replace(/[\s\-\.\(\)]/g, '');

  if (s.startsWith('00')) s = '+' + s.slice(2);

  if (!s.startsWith('+')) {
    const digits = s.replace(/\D+/g, '');
    const m = /^(0?)(412|414|416|424|426)(\d{7})$/.exec(digits);
    if (m) {
      s = '+58' + m[2] + m[3];
    } else {
      s = '+' + digits;
    }
  }

  const waNumber = s.replace(/^\+/, '');
  const text = encodeURIComponent(presetMsg || 'Hola, te escribo de parte del equipo de bingoandino75.');
  return `https://wa.me/${waNumber}?text=${text}`;
}

async function fetchTodosLosOcupados() {
  const pageSize = 1000;
  const todos = [];
  for (let desde = 0; ; desde += pageSize) {
    const {data, error} = await supabase.from('cartones_disponibilidad').select('numero')
      .order('numero', {ascending: true}).range(desde, desde + pageSize - 1);
    if (error || !Array.isArray(data)) throw new Error('No se pudo comprobar la disponibilidad. Intenta nuevamente.');
    todos.push(...data.map(fila => Number(fila.numero)));
    if (data.length < pageSize) return todos;
  }
}

function restringirSolo4Digitos(input) {
  input.value = input.value.replace(/\D+/g, '').slice(0, 4);
}

function editarReferencia(td) {
  const id   = td.getAttribute('data-id');
  const prev = (td.querySelector('.ref-text')?.textContent || '').trim();

  td.innerHTML = `
    <input class="ref-input" type="text" maxlength="4" value="${escaparHTML(prev)}">
    <button class="btn-mini btn-guardar">Guardar</button>
    <button class="btn-mini btn-cancelar">Cancelar</button>
  `;

  const inp     = td.querySelector('.ref-input');
  const btnOk   = td.querySelector('.btn-guardar');
  const btnCancel = td.querySelector('.btn-cancelar');

  inp.addEventListener('input', () => restringirSolo4Digitos(inp));
  inp.focus();
  inp.select();

  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnOk.click();
    if (e.key === 'Escape') btnCancel.click();
  });

  btnOk.onclick = async () => {
    const val = (inp.value || '').trim();
    if (!/^\d{4}$/.test(val)) {
      alert('La referencia debe tener exactamente 4 dígitos (0000–9999).');
      inp.focus();
      return;
    }

    const { error } = await supabase
      .from('inscripciones')
      .update({ referencia4dig: val })
      .eq('id', id);

    if (error) {
      console.error(error);
      alert('No se pudo guardar la referencia.');
      return;
    }

    td.innerHTML = `
      <span class="ref-text">${escaparHTML(val)}</span>
      <button class="btn-accion btn-edit-ref" title="Editar">&#9998;</button>
    `;
    td.querySelector('.btn-edit-ref').onclick = () => editarReferencia(td);
  };

  btnCancel.onclick = () => {
    td.innerHTML = `
      <span class="ref-text">${escaparHTML(prev)}</span>
      <button class="btn-accion btn-edit-ref" title="Editar">&#9998;</button>
    `;
    td.querySelector('.btn-edit-ref').onclick = () => editarReferencia(td);
  };
}

function normalizarNombre(s='') {
  return String(s)
    .trim()
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function solo4Digitos(s='') {
  const t = String(s).replace(/\D+/g, '').slice(-4);
  return /^\d{4}$/.test(t) ? t : '';
}

async function fetchComprasParaDuplicados() {
  const filas = [];
  let ultimoId = 0;
  // Paginar evita perder compras cuando se supera el límite de una consulta.
  for (;;) {
    const { data, error } = await solicitudEstadoAdmin(supabase.from('inscripciones')
      .select('id,nombre,cedula,telefono,cartones,referencia4dig,estado')
      .gt('id', ultimoId).order('id', { ascending: true }).limit(500));
    if (error || !Array.isArray(data)) throw new Error('No se pudieron consultar todas las compras');
    if (!data.length) return filas;
    filas.push(...data);
    const siguiente = Number(data[data.length - 1].id);
    if (!Number.isSafeInteger(siguiente) || siguiente <= ultimoId) throw new Error('No se pudo completar la consulta');
    ultimoId = siguiente;
    if (data.length < 500) return filas;
  }
}

function renderDuplicadosAprobados(lista, tipoClave) {
  const cont = document.getElementById('duplicadosAprobadosResultado');
  if (!cont) return;

  cont.innerHTML = '';

  if (!lista.length) {
    cont.innerHTML = `<p style="color:#4caf50;font-weight:600;">
      No se encontraron duplicados por ${escaparHTML(tipoClave)} entre todas las compras.
    </p>`;
    return;
  }

  lista.forEach((g, index) => {
    const card = document.createElement('div');
    card.className = 'duplicado-card';

    const titulo = tipoClave === 'nombre'
      ? `👤 Nombre: ${g.clave}`
      : `#️⃣ Referencia: ${g.clave}`;

    const detalleId = `dup-detalle-${tipoClave}-${index}`;

    card.innerHTML = `
      <div class="duplicado-header" >
        <span>${escaparHTML(titulo)}</span>
        <span>${escaparHTML(g.items.length)} veces ▼</span>
      </div>

      <div id="${escaparHTML(detalleId)}" class="duplicado-detalle">
        ${g.items.map(x => {
          const carts = Array.isArray(x.cartones) ? x.cartones.join(', ') : '';

          return `
            <div class="persona-item">
              <strong>${escaparHTML(x.nombre || 'Sin nombre')}</strong><br>
              <strong>${escaparHTML(({aprobado:'✅ Verificada',pendiente:'⏳ Pendiente de verificación',rechazado:'❌ Rechazada'})[x.estado] || '⏳ Sin verificar')}</strong><br>
              CI: ${escaparHTML(x.cedula || 'N/A')}
              ${x.telefono ? `<br>Tel: ${escaparHTML(x.telefono)}` : ''}
              ${carts ? `<br>Cartones: ${escaparHTML(carts)}` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;

    card.querySelector('.duplicado-header')?.addEventListener('click',()=>toggleDuplicado(detalleId));
    cont.appendChild(card);
  });
}

function toggleDuplicado(id) {
  const detalle = document.getElementById(id);
  if (!detalle) return;

  detalle.style.display =
    detalle.style.display === 'block' ? 'none' : 'block';
}
function detectarDuplicadosAprobadosPorNombre() {
  return buscarDuplicadosAdmin('nombre');
}

function detectarDuplicadosAprobadosPorReferencia() {
  return buscarDuplicadosAdmin('referencia');
}

async function buscarDuplicadosAdmin(tipoClave) {
  const cont = document.getElementById('duplicadosAprobadosResultado');
  const botones = ['btnDupNombreAprobados', 'btnDupReferenciaAprobados'].map(id => document.getElementById(id)).filter(Boolean);
  if (botones.some(boton => boton.disabled)) return;
  botones.forEach(boton => { boton.disabled = true; });
  if (cont) cont.textContent = `Buscando duplicados por ${tipoClave} en todas las compras…`;
  try {
    const rows = await fetchComprasParaDuplicados();
    const mapa = new Map();
    rows.forEach(row => {
      const clave = tipoClave === 'nombre' ? normalizarNombre(row.nombre) : solo4Digitos(row.referencia4dig);
      if (!clave) return;
      if (!mapa.has(clave)) mapa.set(clave, []);
      mapa.get(clave).push(row);
    });
    const duplicados = [...mapa].filter(([, items]) => items.length > 1).map(([clave, items]) => ({clave, items}));
    duplicados.sort((a,b) => (b.items.length - a.items.length) || a.clave.localeCompare(b.clave));
    renderDuplicadosAprobados(duplicados, tipoClave);
  } catch (error) {
    console.error('Error consultando duplicados:', error);
    if (cont) cont.textContent = 'No se pudo completar la búsqueda. Vuelve a intentarlo; todavía no se han comprobado todas las compras.';
  } finally {
    botones.forEach(boton => { boton.disabled = false; });
  }
}

function imprimirLista() {
  const lista = document.getElementById('listaAprobados');

  if (!lista || !lista.innerHTML.trim()) {
    alert('Primero debes generar la lista de aprobados.');
    return;
  }

  const ventana = window.open('', '_blank');

  ventana.document.write(`
    <html>
      <head>
        <title>Lista de Aprobados</title>
        <style>
          body {
            font-family: Arial, sans-serif;
            color: #000;
            padding: 00px;
          }

          h1 {
            text-align: center;
            font-size: 16px;
            margin: 0 0 4px 0;
          }

          .fecha {
            text-align: center;
            font-size: 9px;
            margin-bottom: 8px;
          }

          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 18px;
          }

          th, td {
            border: 1px solid #999;
            padding: 2px 3px;
            text-align: center;
            vertical-align: middle;
          }

          th {
            background: #eee;
            font-weight: bold;
          }

          @page {
            size: letter portrait;
            margin: 6mm;
          }
        </style>
      </head>
      <body>
        <h1>Lista de Aprobados</h1>
        <div class="fecha">${new Date().toLocaleString()}</div>
        ${lista.innerHTML}
      </body>
    </html>
  `);

  ventana.document.close();

  ventana.onload = function () {
    ventana.focus();
    ventana.print();
  };
}

async function imprimirListaConReferencia() {
  const { data, error } = await supabase
    .from('inscripciones')
    .select('*')
    .eq('estado', 'aprobado');

  if (error) {
    alert('Error al obtener la lista de aprobados.');
    console.error(error);
    return;
  }

  if (!data || data.length === 0) {
    alert('No hay personas aprobadas para imprimir.');
    return;
  }

  let filas = '';
  data.forEach(item => {
    filas += `
      <tr>
        <td>${item.nombre || ''}</td>
        <td>${item.cedula || ''}</td>
        <td>${Array.isArray(item.cartones) ? item.cartones.join(', ') : ''}</td>
        <td>${item.pago_banco || ''}<br>${item.pago_telefono || ''}<br>${item.pago_cedula || ''}</td>
        <td>${item.referencia4dig || ''}</td>
      </tr>`;
  });

  const ventana = window.open('', '_blank');

  ventana.document.write(`
    <html>
      <head>
        <title>Lista de Aprobados (con Referencia)</title>
        <style>
          body {
            font-family: Arial, sans-serif;
            color: #000;
            padding: 0;
          }

          h1 {
            text-align: center;
            font-size: 16px;
            margin: 0 0 4px 0;
          }

          .fecha {
            text-align: center;
            font-size: 9px;
            margin-bottom: 8px;
          }

          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 18px;
          }

          th, td {
            border: 1px solid #999;
            padding: 2px 3px;
            text-align: center;
            vertical-align: middle;
          }

          th {
            background: #eee;
            font-weight: bold;
          }

          @page {
            size: letter portrait;
            margin: 6mm;
          }
        </style>
      </head>
      <body>
        <h1>Lista de Aprobados</h1>
        <div class="fecha">${new Date().toLocaleString()}</div>
        <table>
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Cédula</th>
              <th>Cartones</th>
              <th>Pago Móvil</th>
              <th>Referencia</th>
            </tr>
          </thead>
          <tbody>${filas}</tbody>
        </table>
      </body>
    </html>
  `);

  ventana.document.close();

  ventana.onload = function () {
    ventana.focus();
    ventana.print();
  };
}


// ==================== FUNCIONES FALTANTES ====================


function nombreCartonWebPDesdeArchivo(fileName) {
  const limpio = String(fileName || '')
    .trim()
    .replace(/\s+/g, '-');

  return limpio.replace(/\.[^.]+$/, '.webp');
}
async function subirCartones() {
  const input = document.getElementById('cartonImageInput');
  const files = Array.from(input.files || []);
  const status = document.getElementById('uploadStatus');
  status.innerHTML = '';

  if (!files.length) {
    alert('Selecciona al menos una imagen');
    return;
  }

  status.innerHTML = '<p style="color:blue;">Convirtiendo imágenes a WebP y subiendo...</p>';

  const errores = [];
  let subidas = 0;

  for (let i = 0; i < files.length; i++) {
    const archivoOriginal = files[i];

    try {
      const archivoWebP = await convertirImagenAWebP(archivoOriginal, 0.80, 1200);

      // Mantiene el mismo nombre, pero cambia la extensión a .webp
      // Ejemplo: SERIAL_BINGOANDINO75_CARTON_00001.jpg → SERIAL_BINGOANDINO75_CARTON_00001.webp
      const fileName = nombreCartonWebPDesdeArchivo(archivoOriginal.name);

      const { error } = await supabase.storage
        .from('cartones')
        .upload(fileName, archivoWebP, {
          cacheControl: '60',
          contentType: 'image/webp',
          upsert: true
        });

      if (error) {
        errores.push(`Error subiendo ${fileName}: ${error.message}`);
      } else {
        subidas++;
      }
    } catch (err) {
      errores.push(`Error inesperado en ${archivoOriginal.name}: ${err.message}`);
    }
  }

  input.value = '';

  if (subidas > 0) {
    await actualizarVersionCartones();
  }

  if (errores.length) {
    status.innerHTML = `
      <p style="color:red;">Se subieron ${escaparHTML(subidas)}, pero hubo errores:</p>
      <ul>${errores.map(e => `<li>${escaparHTML(e)}</li>`).join('')}</ul>
    `;
  } else {
    status.innerHTML = `<p style="color:green;">✅ ${escaparHTML(subidas)} imágenes fueron convertidas a WebP y subidas exitosamente.</p>`;
  }

  setTimeout(() => {
    status.innerHTML = '';
  }, 7000);
}

async function borrarCartones() {
  // La clave se verifica exclusivamente en el servidor; jamás consultar
  // el valor guardado en configuracion desde el navegador.
  const claveIngresada = prompt("Ingrese la clave de seguridad para borrar todos los cartones:");
  if (!claveIngresada) {
    alert("Operación cancelada.");
    return;
  }

  let claveValida = false;
  try {
    const { data, error } = await supabase.rpc('rpc_validar_clave_borrar_cartones', {
      _clave: claveIngresada
    });
    if (error) throw error;
    claveValida = data === true;
  } catch (error) {
    console.error('No se pudo validar la autorización de borrado:', error);
    alert("No se pudo validar la autorización. Vuelve a ingresar al administrador e intenta otra vez. No se borraron los cartones.");
    return;
  }

  if (!claveValida) {
    alert("Clave incorrecta. No se borraron los cartones.");
    return;
  }

  if (!confirm("⚠️ ¿ESTÁS ABSOLUTAMENTE SEGURO?\n\nEsta acción borrará TODAS las imágenes de cartones.\n\nEsto NO se puede deshacer.")) {
    alert("Operación cancelada.");
    return;
  }

  const status = document.getElementById('deleteStatus');
  status.innerHTML = '<p style="color:blue;">Cargando lista de imágenes...</p>';

  try {
    const { data: list, error: listError } = await supabase.storage
      .from('cartones')
      .list('', { limit: 1000 });

    if (listError) throw listError;

    if (!list || list.length === 0) {
      status.innerHTML = '<p style="color:orange;">No hay imágenes para borrar.</p>';
      setTimeout(() => { status.innerHTML = ''; }, 3000);
      return;
    }

    const fileNames = list.map(file => file.name);
    const { error: deleteError } = await supabase.storage
      .from('cartones')
      .remove(fileNames);

    if (deleteError) throw deleteError;

    status.innerHTML = `<p style="color:green;">✅ Se borraron ${escaparHTML(fileNames.length)} imágenes exitosamente.</p>`;
    
  } catch (error) {
    console.error('Error borrando cartones:', error);
    status.innerHTML = `<p style="color:red;">❌ Error al borrar imágenes: ${escaparHTML(error.message)}</p>`;
  }

  setTimeout(() => {
    status.innerHTML = '';
  }, 5000);
}

// ==================== FUNCIÓN entrarAdmin ====================
async function entrarAdmin() {
  // Verificar si ya tiene sesión válida
  const sessionToken = sessionStorage.getItem('admin_session_token');
  
  if (sessionToken && await verificarSesionAdmin()) {
    // Ya tiene sesión válida
    const email = sessionStorage.getItem('admin_email');
    adminSession = { email, token: sessionToken };
    sesionActiva = true;
    
    document.getElementById('admin-email-display').textContent = email;
    mostrarPanelAdminSeguro(sessionToken);
    iniciarDetectorActividad();
    resetInactivityTimer();
    
    return;
  }
  
  // No tiene sesión, mostrar login
  mostrarVentana('admin-login');
  
  // Limpiar campos
  document.getElementById('admin-email').value = '';
  document.getElementById('admin-password').value = '';
  document.getElementById('admin-error').textContent = '';
}
// ==================== FUNCIÓN PARA RECUPERAR PASSWORD ====================
async function recuperarPasswordAdmin() {
  const email = ADMIN_EMAIL;
  
  if (!confirm(`¿Enviar enlace de recuperación a ${email}?`)) {
    return;
  }
  
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password.html`,
    });
    
    if (error) throw error;
    
    alert('✅ Enlace de recuperación enviado a tu email');
    
  } catch (error) {
    console.error('Error recuperando password:', error);
    alert('❌ Error enviando enlace de recuperación');
  }
}

// ==================== AGREGAR BOTONES ADICIONALES ====================
function agregarBotonesAdicionalesAdmin() {
  const loginSection = document.getElementById('admin-login');
  if (!loginSection) return;
  
  if (!document.getElementById('botones-adicionales-admin')) {
    const botonesHTML = `
      <div id="botones-adicionales-admin" style="margin-top: 20px; padding-top: 15px; border-top: 1px solid #eee;">
        <button onclick="forzarCerrarSesionRemota()" style="background: #ff6b6b; color: white; padding: 8px 12px; border: none; border-radius: 4px; margin-right: 10px;">
          🔓 Forzar cierre remoto
        </button>
        <button onclick="recuperarPasswordAdmin()" style="background: #6c5ce7; color: white; padding: 8px 12px; border: none; border-radius: 4px;">
          🔑 Recuperar contraseña
        </button>
      </div>
    `;
    
    loginSection.insertAdjacentHTML('beforeend', botonesHTML);
  }
}

let canalInscripciones = null;
let timerRecargaAdmin = null;
let cargandoPanelAdmin = false;

function programarRecargaAdmin() {
  clearTimeout(timerRecargaAdmin);

  timerRecargaAdmin = setTimeout(async () => {
    if (cargandoPanelAdmin) return;
    if (!sesionActiva) return;

    const panel = document.getElementById('admin-panel');
    if (!panel || panel.classList.contains('oculto')) return;

    cargandoPanelAdmin = true;

    try {
      console.log('🔄 Recargando panel admin con pausa...');
      await cargarPanelAdmin();
    } catch (error) {
      console.error('❌ Error recargando panel admin:', error);
    } finally {
      cargandoPanelAdmin = false;
    }
  }, 800);
}

function activarRefrescoAutomaticoAdmin() {
  if (canalInscripciones) return;

  canalInscripciones = supabase
    .channel('admin-inscripciones-realtime')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'inscripciones'
      },
      (payload) => {
        console.log('🔄 Cambio detectado en inscripciones:', payload);
        programarRecargaAdmin();
      }
    )
    .subscribe();
}
function iniciarContadorReserva(minutos = 5) {
  const div = document.getElementById('contadorReserva');

  let restante = minutos * 60;

  clearInterval(timerReserva);

  timerReserva = setInterval(() => {

    const min = Math.floor(restante / 60);
    const seg = restante % 60;

    div.innerHTML =
      `⏳ Reserva activa: ${escaparHTML(min)}:${escaparHTML(seg.toString().padStart(2,'0'))}`;

    if (restante <= 60) {
      div.style.background = 'rgba(239,71,111,.2)';
      div.style.borderColor = '#ef476f';
    }

    if (restante <= 0) {
      clearInterval(timerReserva);

      div.innerHTML =
        '⛔ Tiempo agotado. Los cartones fueron liberados.';

      liberarReservaPorTiempo();
    }

    restante--;

  }, 1000);
}
async function liberarReservaPorTiempo() {

  try {

    await supabase.rpc('rpc_liberar_reserva', {
      _cedula: usuario.cedula,
      _partida_id: null
    });

    usuario.cartones = [];

    alert(
      'Tu tiempo para enviar el comprobante expiró. Debes seleccionar nuevamente tus cartones.'
    );

    mostrarSeccion('cartones');

    await cargarCartones();

  } catch (err) {
    console.error(err);
  }
}
async function cargarTopCompradores() {
  const { data, error } = await supabase.rpc('rpc_top_publico');

  const cont = document.getElementById('listaTopCompradores');
  cont.innerHTML = '';

  if (error) {
    console.error(error);
    cont.innerHTML = '<p>Error cargando top compradores.</p>';
    return;
  }

  const top = data || [];

  if (!top.length) {
    cont.innerHTML = '<p>No hay compradores todavía.</p>';
    return;
  }

  cont.innerHTML = `
    <ol class="top-compradores-lista">
      ${top.map((p, i) => `
        <li>
          <strong>#${escaparHTML(i + 1)} ${escaparHTML(p.nombre)}</strong><br>
          Cédula: ****${escaparHTML(String(p.cedula || '').slice(-4))}<br>
          Cartones comprados: <strong>${escaparHTML(p.total)}</strong>
        </li>
      `).join('')}
    </ol>
  `;
}

let canalTopCompradores = null;

function activarTopCompradoresRealtime() {
  if (canalTopCompradores) return;

  canalTopCompradores = supabase
    .channel('top-compradores-realtime')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'inscripciones'
      },
      async () => {
        const seccion = document.getElementById('top-compradores');

        if (seccion && !seccion.classList.contains('oculto')) {
          await cargarTopCompradores();
        }
      }
    )
    .subscribe();
}

async function subirImagenPremiosInicio() {
  const input = document.getElementById('inputPremiosInicio');
  const estado = document.getElementById('estadoPremiosInicio');
  const archivoOriginal = input.files[0];

  if (!archivoOriginal) {
    alert('Selecciona una imagen');
    return;
  }

  try {
    estado.textContent = 'Convirtiendo imagen a WebP...';

    // Convierte JPG / PNG / WEBP a WebP optimizado
    const archivoWebP = await convertirImagenAWebP(archivoOriginal, 0.85, 1400);

    const idArchivo = crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const nombreArchivo = `premios-inicio-${Date.now()}-${idArchivo}.webp`;

    estado.textContent = 'Subiendo imagen...';

    const { error: uploadError } = await supabase.storage
      .from('imagenes')
      .upload(nombreArchivo, archivoWebP, {
        contentType: 'image/webp',
        cacheControl: '31536000',
        upsert: false
      });

    if (uploadError) {
      estado.textContent = 'Error subiendo imagen';
      console.error(uploadError);
      return;
    }

    // URL pública en WebP
    const { data: publicData } = supabase.storage
      .from('imagenes')
      .getPublicUrl(nombreArchivo);

    const url = publicData.publicUrl;

    estado.textContent = 'Guardando configuración...';

    const { error } = await supabase
      .from('configuracion')
      .upsert(
        [{ clave: 'imagen_premios_inicio', valore: url }],
        { onConflict: 'clave' }
      );

    if (error) {
      estado.textContent = 'Error guardando imagen';
      console.error(error);
      return;
    }

    input.value = '';
    estado.textContent = '✅ Imagen guardada en WebP';

    await cargarImagenPremiosInicio();

  } catch (error) {
    console.error(error);
    estado.textContent = '❌ Error: ' + error.message;
  }
}

async function cargarImagenPremiosInicio() {
  const img = document.getElementById('imagenPremiosInicio');
  if (!img) return;

  const { data, error } = await supabase
    .from('configuracion')
    .select('valore')
    .eq('clave', 'imagen_premios_inicio')
    .single();

  if (error || !data?.valore) {
    img.classList.add('oculto');
    return;
  }

  img.src = data.valore;
  img.classList.remove('oculto');
}

window.subirImagenPremiosInicio = subirImagenPremiosInicio;

async function eliminarImagenPremiosInicio() {
  if (!confirm('¿Eliminar la imagen de premios?')) return;

  try {
    const { data } = await supabase
      .from('configuracion')
      .select('valore')
      .eq('clave', 'imagen_premios_inicio')
      .single();

    if (data?.valore) {
      const nombreArchivo = data.valore.split('/').pop();

      await supabase.storage
        .from('imagenes')
        .remove([nombreArchivo]);
    }

    await supabase
      .from('configuracion')
      .update({ valore: null })
      .eq('clave', 'imagen_premios_inicio');

    const img = document.getElementById('imagenPremiosInicio');

    if (img) {
      img.src = '';
      img.classList.add('oculto');
    }

    alert('Imagen eliminada correctamente');

  } catch (err) {
    console.error(err);
    alert('Error eliminando imagen');
  }
}

window.eliminarImagenPremiosInicio = eliminarImagenPremiosInicio;

async function cargarBarraProgresoInicio() {
  const contenedor = document.getElementById('barraProgresoInicio');
  const texto = document.getElementById('textoProgresoCartones');
  const relleno = document.getElementById('rellenoProgresoCartones');

  if (!contenedor || !texto || !relleno) return;

  const mostrar = await getConfigValue('mostrar_barra_progreso', 'false');

  if (mostrar !== 'true') {
    contenedor.classList.add('oculto');
    return;
  }

  await obtenerTotalCartones();

  const vendidos = await contarCartonesVendidos();
  const disponibles = Math.max(totalCartones - vendidos, 0);
  const porcentaje = totalCartones > 0
    ? Math.min(100, (disponibles / totalCartones) * 100)
    : 0;

  const cantidad = document.createElement('span');
  cantidad.className = 'disponibles-numero';
  cantidad.textContent = disponibles + ' cartones disponibles';
  const detalle = document.createElement('span');
  detalle.className = 'disponibles-detalle';
  detalle.textContent = `De ${totalCartones} cartones`;
  texto.replaceChildren(cantidad, document.createTextNode(' '), detalle);
  contenedor.dataset.porcentaje = new Intl.NumberFormat('es-VE', {maximumFractionDigits:1}).format(porcentaje) + '%';
  contenedor.dataset.nivel = porcentaje > 50 ? 'alto' : porcentaje > 20 ? 'medio' : porcentaje > 10 ? 'bajo' : 'critico';
  relleno.parentElement.setAttribute('role', 'progressbar');
  relleno.parentElement.setAttribute('aria-label', 'Cartones disponibles');
  relleno.parentElement.setAttribute('aria-valuemin', '0');
  relleno.parentElement.setAttribute('aria-valuemax', String(totalCartones));
  relleno.parentElement.setAttribute('aria-valuenow', String(disponibles));

  relleno.style.width = `${porcentaje}%`;
  contenedor.classList.remove('oculto');
}

async function guardarConfigBarraProgreso() {
  const check = document.getElementById('toggleBarraProgreso');
  if (!check) return;

  const valor = check.checked ? 'true' : 'false';

  const ok = await setConfigValue('mostrar_barra_progreso', valor);

  if (ok) {
    alert('Configuración guardada');
    await cargarBarraProgresoInicio();
  } else {
    alert('Error guardando configuración');
  }
}

async function cargarConfigBarraProgresoAdmin() {
  const check = document.getElementById('toggleBarraProgreso');
  if (!check) return;

  const valor = await getConfigValue('mostrar_barra_progreso', 'false');
  check.checked = valor === 'true';
}
let canalProgresoCartones = null;

function activarProgresoCartonesRealtime() {
  if (canalProgresoCartones) return;

  canalProgresoCartones = supabase
    .channel('progreso-cartones-inicio')
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'cartones'
      },
      async () => {
        await cargarBarraProgresoInicio();
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'configuracion'
      },
      async (payload) => {
        if (
          payload.new?.clave === 'mostrar_barra_progreso' ||
          payload.new?.clave === 'total_cartones'
        ) {
          await cargarBarraProgresoInicio();
        }
      }
    )
    .subscribe();
}
// Función para seleccionar cartones aleatorios
let seleccionAleatoriaEnProceso = false;
async function seleccionarAleatorioSeguro() {
if (seleccionAleatoriaEnProceso) return;

  seleccionAleatoriaEnProceso = true;

  try {

  const faltan = cantidadPermitida - usuario.cartones.length;

  if (faltan <= 0) {
    alert('Ya seleccionaste todos los cartones permitidos.');
    return;
  }

  const { data, error } = await supabase.rpc('rpc_reservar_cartones_aleatorios', {
    _cantidad: faltan,
    _cedula: String(usuario.cedula || '').trim(),
    _partida_id: null
  });

  if (error) {
    console.error(error);
    alert(error.message || 'Error eligiendo cartones aleatorios.');
    return;
  }

  const resultado = Array.isArray(data) ? data[0] : data;

  if (!resultado?.exito) {
    alert(resultado?.mensaje || 'No se pudieron reservar cartones.');
    await cargarCartones();
    return;
  }

  usuario.cartones = [...new Set([...usuario.cartones.map(Number), ...resultado.cartones.map(Number)])];

  await cargarCartones();

  usuario.cartones.forEach(num => {
    const carton = [...document.querySelectorAll('.carton')]
      .find(c => parseInt(c.textContent) === num);

    if (carton) {
      carton.classList.remove('ocupado');
      carton.classList.add('seleccionado');
      carton.onclick = () => toggleCarton(num, carton);
    }
  });
  if (usuario.cartones.length >= cantidadPermitida) {
  document.querySelectorAll('.carton').forEach(c => {
    const n = parseInt(c.textContent);
    const yaSeleccionado = usuario.cartones.includes(n);
    const yaOcupado = cartonesOcupados.includes(n);

    if (!yaSeleccionado && !yaOcupado) {
      c.classList.add('bloqueado');

    } else if (yaSeleccionado) {
      // Si está seleccionado, asegurarse que el onclick siga llamando toggleCarton
      c.onclick = () => toggleCarton(n, c);
    }
  });
}

  actualizarContadorCartones(totalCartones, cartonesOcupados.length, usuario.cartones.length);
  actualizarMonto();

  alert(`Cartones seleccionados: ${resultado.cartones.join(', ')}`);

 } finally {
    seleccionAleatoriaEnProceso = false;
  }
}

window.seleccionarAleatorioSeguro = seleccionarAleatorioSeguro;



function guardarDatosClienteLocal() {
  localStorage.setItem('cliente_nombre', usuario.nombre || '');
  localStorage.setItem('cliente_telefono', usuario.telefono || '');
  localStorage.setItem('cliente_cedula', usuario.cedula || '');
  localStorage.setItem('cliente_referido', usuario.referido || '');
}

function cargarDatosClienteLocal() {
  const nombre = localStorage.getItem('cliente_nombre') || '';
  const telefono = localStorage.getItem('cliente_telefono') || '';
  const cedula = localStorage.getItem('cliente_cedula') || '';
  const referido = localStorage.getItem('cliente_referido') || '';

  if (document.getElementById('nombre')) document.getElementById('nombre').value = nombre;
  if (document.getElementById('telefono')) document.getElementById('telefono').value = telefono;
  if (document.getElementById('cedula')) document.getElementById('cedula').value = cedula;
  if (document.getElementById('referido')) document.getElementById('referido').value = referido;
}

function copiarDatoPago(id) {
  const texto = document.getElementById(id).textContent.trim();

  navigator.clipboard.writeText(texto)
    .then(() => mostrarToastPago('✅ Copiado'))
    .catch(() => alert('No se pudo copiar'));
}

function mostrarToastPago(mensaje) {
  const toast = document.createElement('div');
  toast.className = 'toast-pago';
  toast.textContent = mensaje;
  document.body.appendChild(toast);

  setTimeout(() => toast.remove(), 1800);
}

function cargarDatosPagoCliente() {
  const datos = JSON.parse(localStorage.getItem('pago_movil_cliente') || '{}');

  const banco = document.getElementById('pago_banco');
  const telefono = document.getElementById('pago_telefono');
  const cedula = document.getElementById('pago_cedula');

  if (!banco || !telefono || !cedula) return;

  banco.value = datos.banco || '';
  telefono.value = String(datos.telefono || '').replace(/\D/g, '');
  cedula.value = String(datos.cedula || '').replace(/\D/g, '');

  [banco, telefono, cedula].forEach(input => {
    input.addEventListener('input', () => {
      guardarDatosPagoClienteAutomatico();
      if (input.getAttribute('aria-invalid') === 'true') validarCampoPagoMovil(input);
    });
    input.addEventListener('change', () => {
      if (input.getAttribute('aria-invalid') === 'true') validarCampoPagoMovil(input);
    });
    input.addEventListener('blur', () => validarCampoPagoMovil(input));
  });
}

function guardarDatosPagoClienteAutomatico() {
  for (const id of ['pago_telefono', 'pago_cedula']) {
    const campo = document.getElementById(id);
    campo.value = campo.value.replace(/\D/g, '');
  }
  const datos = {
    banco: document.getElementById('pago_banco').value.trim(),
    telefono: document.getElementById('pago_telefono').value.trim(),
    cedula: document.getElementById('pago_cedula').value.trim()
  };

  localStorage.setItem('pago_movil_cliente', JSON.stringify(datos));
}

document.addEventListener('DOMContentLoaded', cargarDatosPagoCliente);


function copiarPagoMovil(banco, telefono, cedula) {
  const texto =
`Banco: ${banco}
Teléfono: ${telefono}
Cédula: ${cedula}`;

  navigator.clipboard.writeText(texto)
    .then(() => alert('✅ Datos copiados'))
    .catch(() => alert('❌ Error al copiar'));
}

function copiarTodoPagoMovil() {
  if (!precioVerificado || document.getElementById('btnCopiarTodoPago').disabled) return;
    const banco = document.getElementById('adminPagoBanco')?.textContent || '';
  const telefono = document.getElementById('adminPagoTelefono')?.textContent || '';
  const cedula = document.getElementById('adminPagoCedula')?.textContent || '';
  const monto = document.getElementById('monto-pago')?.textContent || '';

  const texto = ` ${banco}
 ${telefono}
 ${cedula}
 ${monto} `;

  navigator.clipboard.writeText(texto)
    .then(() => alert('✅ Todos los datos de pago copiados al portapapeles'))
    .catch(() => alert('❌ Error al copiar'));
}


function textoListaAprobados() {
  return '📋 Lista de aprobados · BingoAndino75\n\nConsulta aquí todos los cartones aprobados y sus participantes:\nhttps://bingoandino75.com/?aprobados=1\n\nLa lista se actualiza en la página.';
}

function esEnlaceAprobados() {
  return new URLSearchParams(window.location.search).get('aprobados') === '1';
}

async function abrirEnlaceListaAprobados() {
  if (!esEnlaceAprobados()) return;
  document.getElementById('modal-terminos')?.classList.add('oculto');
  await mostrarVentana('lista-aprobados');
}

function prepararEnlaceAprobados() {
  const boton = document.getElementById('btnWhatsAppAprobados');
  const estado = document.getElementById('estadoCompartirAprobados');
  const texto = textoListaAprobados();
  if (!texto) {estado.textContent = 'No hay aprobados para compartir.';return false;}
  boton.href = 'https://wa.me/?text=' + encodeURIComponent(texto);
  estado.textContent = 'Abriendo WhatsApp con el enlace de la lista de aprobados.';
  return true;
}

async function compartirListaAprobados() {
  const texto = textoListaAprobados();
  const estado = document.getElementById('estadoCompartirAprobados');
  const manual = document.getElementById('textoCompartirAprobados');
  const boton = document.getElementById('btnCompartirAprobados');
  estado.textContent = '';manual.hidden = true;
  if (!texto) {estado.textContent = 'No hay aprobados para compartir.';return;}
  boton.disabled = true;
  try {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({text:texto});
        estado.textContent = 'Enlace preparado para compartir. Al abrirlo se muestra la lista actualizada de aprobados.';
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(texto);
      estado.textContent = 'Enlace copiado. Abre WhatsApp y pégalo donde quieras compartirlo.';
    } catch {
      manual.value = texto;manual.hidden = false;manual.focus();manual.select();
      estado.textContent = 'Mantén pulsado el mensaje y elige Copiar; luego pégalo en WhatsApp.';
    }
  } finally {boton.disabled = false;}
}

async function copiarListaAprobados() {
  const filas = document.querySelectorAll('#contenedor-aprobados tbody tr');

  let texto = 'LISTA DE APROBADOS\n\n';

  filas.forEach(fila => {
    const celdas = fila.querySelectorAll('td');

    if (celdas.length >= 3) {
      texto += `${celdas[0].innerText} | ${celdas[1].innerText} | ${celdas[2].innerText}\n`;
    }
  });

  try {
    await navigator.clipboard.writeText(texto);
    alert('✅ Lista copiada');
  } catch {
    const area = document.createElement('textarea');
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
    alert('✅ Lista copiada');
  }
}
// ─── NAVEGACIÓN POR PESTAÑAS DEL ADMIN ───
// La pestaña es solo una preferencia de esta sesión; nunca concede acceso.
function cambiarTab(tabId) {
  const panel = document.getElementById('admin-panel');
  const destino = document.getElementById(tabId);
  if (!panel || !destino || !panel.contains(destino) ||
      !destino.classList.contains('tab-content')) return;

  panel.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
  panel.querySelectorAll('.admin-tabs .tab-btn').forEach(btn => btn.classList.remove('active'));
  destino.classList.add('active');
  const boton = Array.from(panel.querySelectorAll('.admin-tabs .tab-btn'))
    .find(btn => btn.getAttribute('onclick') === "cambiarTab('" + tabId + "')");
  if (boton) boton.classList.add('active');
  if (sesionActiva && !panel.classList.contains('oculto'))
    sessionStorage.setItem('admin_tab_activa_v1',tabId);
}
function restaurarTabAdmin() {
  const tabId = sessionStorage.getItem('admin_tab_activa_v1');
  if (tabId) cambiarTab(tabId);
}

// ================== EXPORTAR FUNCIONES ====================
window.mostrarVentana = mostrarVentana;
window.guardarDatosInscripcion = guardarDatosInscripcion;
window.confirmarCantidad = confirmarCantidad;
window.enviarComprobante = enviarComprobante;
window.consultarCartones = consultarCartones;
window.elegirMasCartones = elegirMasCartones;
window.entrarAdmin = entrarAdmin;
window.loginAdmin = loginAdmin;
window.toggleCarton = toggleCarton;
window.abrirModalCarton = abrirModalCarton;
window.cerrarModalCarton = cerrarModalCarton;
window.seleccionarPromocion = seleccionarPromocion;
window.deseleccionarPromocion = deseleccionarPromocion;
window.cerrarTerminos = cerrarTerminos;
window.toggleFormularioGanador = toggleFormularioGanador;
window.guardarGanador = guardarGanador;
window.ordenarInscripcionesPorNombre = ordenarInscripcionesPorNombre;
window.ordenarPorCedula = ordenarPorCedula;
window.ordenarPorReferencia = ordenarPorReferencia;
window.activarCohetes = activarCohetes;
window.mostrarSeccion = mostrarSeccion;
window.verificarOTP = verificarOTP;
window.cancelarOTP = cancelarOTP;
window.reenviarOTP = reenviarOTP;
window.forzarCerrarSesionRemota = forzarCerrarSesionRemota;
window.recuperarPasswordAdmin = recuperarPasswordAdmin;

console.log('✅ Sistema de sesión única configurado correctamente');




// La búsqueda filtra únicamente inscripciones ya cargadas en el administrador.
let busquedaInscripcionesTextoActivo = '';
let busquedaInscripcionesTipoActivo = 'todos';
function normalizarBusquedaInscripciones(valor) {
  return String(valor ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
function coincideBusquedaInscripciones(tr, texto, tipo) {
  if (!texto) return true;
  const campos = tr.dataset || {};
  const coincide = campo => (campos[campo] || '').includes(texto);
  if (tipo === 'carton') {
    const numero = texto.replace(/\s+/g, '');
    return /^\d+$/.test(numero) &&
      (campos.busquedaCartones || '').split(/\s+/).some(c => c === numero);
  }
  if (tipo === 'nombre') return coincide('busquedaNombre');
  if (tipo === 'cedula') return (campos.busquedaCedula || '').includes(texto.replace(/\D/g, ''));
  if (tipo === 'telefono') return (campos.busquedaTelefono || '').includes(texto.replace(/\D/g, '')) || coincide('busquedaPago');
  if (tipo === 'referencia') return (campos.busquedaReferencia || '').includes(texto.replace(/\D/g, ''));
  return ['busquedaNombre','busquedaCedula','busquedaTelefono','busquedaReferido',
    'busquedaReferencia','busquedaPago'].some(coincide) ||
    (/^\d+$/.test(texto) && (campos.busquedaCartones || '').split(/\s+/).includes(texto));
}
function aplicarFiltrosInscripcionesAdmin() {
  const filas = document.querySelectorAll('#tabla-comprobantes tbody tr');
  const origen = document.getElementById('filtroOrigenSlot')?.value || 'todos';
  let visibles = 0;
  filas.forEach(tr => {
    const mostrar = coincideOrigenInscripcion(origen, tr.dataset.origenRegistro) &&
      coincideBusquedaInscripciones(tr, busquedaInscripcionesTextoActivo, busquedaInscripcionesTipoActivo);
    tr.hidden = !mostrar;
    if (mostrar) visibles++;
  });
  const resultado = document.getElementById('admin-buscar-resultado');
  if (resultado) {
    resultado.textContent = busquedaInscripcionesTextoActivo
      ? (visibles ? visibles + ' compra(s) encontrada(s) entre los registros cargados.'
                  : 'No se encontraron coincidencias en los registros cargados.')
      : (origen === 'todos' ? '' : visibles + ' registro(s) de este tipo.');
  }
}
function buscarInscripcionesAdmin() {
  const campo = document.getElementById('admin-buscar-texto');
  const selector = document.getElementById('admin-buscar-tipo');
  busquedaInscripcionesTextoActivo = normalizarBusquedaInscripciones(campo?.value);
  busquedaInscripcionesTipoActivo = selector?.value || 'todos';
  aplicarFiltrosInscripcionesAdmin();
}
function limpiarBusquedaInscripcionesAdmin() {
  const campo = document.getElementById('admin-buscar-texto');
  const selector = document.getElementById('admin-buscar-tipo');
  if (campo) campo.value = '';
  if (selector) selector.value = 'todos';
  busquedaInscripcionesTextoActivo = '';
  busquedaInscripcionesTipoActivo = 'todos';
  aplicarFiltrosInscripcionesAdmin();
}
function filtrarOrigenInscripciones() { aplicarFiltrosInscripcionesAdmin(); }

function coincideOrigenInscripcion(filtro,origen){return filtro==='todos'||(filtro==='compra'?(origen==='compra'||origen==='bot'||origen==='soporte'):filtro===origen);}

// Keep the administrator's view in this tab without storing any new credentials.
window.addEventListener('pagehide',()=>{
 try{
  if(!sessionStorage.getItem('admin_session_token')){sessionStorage.removeItem('admin_vista_panel_v1');return;}
  if(document.getElementById('admin-panel')?.classList.contains('oculto')===false)sessionStorage.setItem('admin_vista_panel_v1','panel');
  else if(sesionActiva)sessionStorage.setItem('admin_vista_panel_v1','publica');
 }catch{/* An unavailable view bookmark never grants access. */}
});





