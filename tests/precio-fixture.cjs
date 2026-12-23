// Las pruebas que extraen una función de script.js deben evaluar el precio y
// el paso de compra en el mismo ámbito para compartir el estado de validación.
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../script.js'), 'utf8');
function parte(desde, hasta) {
  const i = source.indexOf(desde);
  const j = source.indexOf(hasta, i + 1);
  if (i < 0 || j < 0) throw new Error('No se encontró el bloque ' + desde);
  return source.slice(i, j);
}
const precio = parte('function isTrue(v)', 'async function mostrarVentana(id)');
const navegacion = parte('function esperarEtapaCompra(', 'window.estadoEnvioCompra =') +
  precio + parte('async function mostrarVentana(id)', '// Guardar datos del formulario');
const monto = parte('function actualizarMonto()', '// ==================== FUNCIONES DE PAGO');
const camposPago = `
  <p><span id="monto-pago"></span></p>
  <button id="btnCopiarTodoPago"></button>
  <div id="aviso-cambio-precio" hidden></div>
  <div id="estado-precio" hidden><span></span><button></button></div>`;
function configuracion(unitario, abierta = true) {
  return {data: [
    {clave: 'precio_carton', valore: String(unitario)},
    {clave: 'ventas_abierta', valor: abierta}
  ]};
}
module.exports = {precio, navegacion, monto, camposPago, configuracion};
