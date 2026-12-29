/* EscudoIA: ejecuta el modelo de imagen fuera de la página para no congelarla. Licencias en licencias.txt */
'use strict';
importScripts('ort.wasm.min.js');
const PIEZAS = {
  motor: { trozos: ['ia-motor-1.bin', 'ia-motor-2.bin'], bytes: 14848852 },
  modelo: { trozos: ['ia-modelo-1.bin', 'ia-modelo-2.bin', 'ia-modelo-3.bin', 'ia-modelo-4.bin', 'ia-modelo-5.bin'], bytes: 43778110 }
};
const TOTAL = PIEZAS.motor.bytes + PIEZAS.modelo.bytes;
let bajado = 0, lista = null;

async function trozo(nombre) {
  let caja = null, r = null;
  try { caja = await caches.open('escudoia-ia-1'); r = await caja.match(nombre); } catch (e) { caja = null; }
  if (!r) {
    r = await fetch(nombre);
    if (!r.ok) throw new Error('descarga');
    if (caja) try { await caja.put(nombre, r.clone()); } catch (e) { /* sin sitio: se usa sin guardar */ }
  }
  const lector = r.body.getReader(), partes = [];
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    partes.push(value); bajado += value.length;
    postMessage({ tipo: 'carga', parte: bajado / TOTAL });
  }
  return partes;
}
async function pieza(p) {
  const partes = [];
  for (const n of p.trozos) partes.push(...await trozo(n));
  const b = new Uint8Array(await new Blob(partes).arrayBuffer());
  if (b.length !== p.bytes) { try { await caches.delete('escudoia-ia-1'); } catch (e) { /* nada que borrar */ } throw new Error('descarga incompleta'); }
  return b;
}
async function prepara() {
  bajado = 0;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { mjs: new URL('ort-wasm-simd-threaded.mjs', self.location.href).href };
  ort.env.wasm.wasmBinary = await pieza(PIEZAS.motor);
  return ort.InferenceSession.create(await pieza(PIEZAS.modelo), { executionProviders: ['wasm'] });
}

onmessage = async e => {
  const { id, lado, pixeles } = e.data;
  try {
    if (!lista) lista = prepara();
    const s = await lista;
    if (!pixeles) { postMessage({ id, tipo: 'listo' }); return; }
    const n = lado * lado, x = new Float32Array(n * 3), M = [0.485, 0.456, 0.406], D = [0.229, 0.224, 0.225];
    for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) x[c * n + i] = (pixeles[i * 4 + c] / 255 - M[c]) / D[c];
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, lado, lado]) });
    postMessage({ id, tipo: 'nota', nota: Number(r[s.outputNames[0]].data[0]) });
  } catch (err) { lista = null; postMessage({ id, tipo: 'error', texto: String(err && err.message || err) }); }
};
