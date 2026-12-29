/* EscudoIA: reconocedor de marcas visibles, versión 1.
   Compara trozos de la imagen con la forma de una marca conocida (correlación normalizada, de -1 a 1).
   La forma se guarda en marcas-datos.js. Todo ocurre en el navegador. */
(function (global) {
  'use strict';
  const LADO = 352; // el lado corto se lleva a esta medida: la marca guarda proporción con él

  function gris(fuente, w, h) {
    const e = LADO / Math.min(w, h), W = Math.round(w * e), H = Math.round(h * e), c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high'; g.drawImage(fuente, 0, 0, W, H);
    const p = g.getImageData(0, 0, W, H).data, d = new Float32Array(W * H);
    for (let i = 0; i < d.length; i++) d[i] = 0.3 * p[i * 4] + 0.59 * p[i * 4 + 1] + 0.11 * p[i * 4 + 2];
    return { d, w: W, h: H };
  }
  function mitad(a) {
    const w = a.w >> 1, h = a.h >> 1, d = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = 2 * y * a.w + 2 * x; d[y * w + x] = (a.d[i] + a.d[i + 1] + a.d[i + a.w] + a.d[i + a.w + 1]) / 4; }
    return { d, w, h };
  }
  // Recorte con interpolación, llevado a W × H.
  function recorta(a, x0, y0, ancho, alto, W, H) {
    const d = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const fx = Math.min(a.w - 1.001, Math.max(0, x0 + (x + 0.5) * ancho / W - 0.5)), fy = Math.min(a.h - 1.001, Math.max(0, y0 + (y + 0.5) * alto / H - 0.5));
      const ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy, i = iy * a.w + ix;
      d[y * W + x] = (a.d[i] * (1 - u) + a.d[i + 1] * u) * (1 - v) + (a.d[i + a.w] * (1 - u) + a.d[i + a.w + 1] * u) * v;
    }
    return { d, w: W, h: H };
  }
  function normal(a) {
    const n = a.d.length; let m = 0, s = 0;
    for (const x of a.d) m += x / n;
    for (const x of a.d) s += (x - m) * (x - m);
    s = Math.sqrt(s) || 1;
    return { d: a.d.map(x => (x - m) / s), w: a.w, h: a.h };
  }
  function puntos(a, t, x, y) {
    const n = t.w * t.h; let s = 0, s2 = 0, c = 0;
    for (let j = 0, k = 0; j < t.h; j++) for (let i = (y + j) * a.w + x, f = i + t.w; i < f; i++, k++) { const v = a.d[i]; s += v; s2 += v * v; c += v * t.d[k]; }
    const va = s2 - s * s / n;
    return va < n * 4 ? 0 : c / Math.sqrt(va); // zona lisa: no hay nada que comparar
  }

  // zona = { x0, y0, x1, y1 } limita dónde puede estar el centro; evitar, dónde no.
  function buscar(a, forma, zona, evitar) {
    const chica = mitad(a), base = { d: forma.d, w: forma.w, h: forma.h };
    let cand = [];
    for (const e of [0.85, 0.93, 1.01, 1.1, 1.2]) {
      const t = normal(recorta(base, 0, 0, base.w, base.h, Math.round(base.w * e / 2), Math.round(base.h * e / 2)));
      const mios = [];
      for (let y = 0; y + t.h <= chica.h; y++) for (let x = 0; x + t.w <= chica.w; x++) {
        const cx = 2 * x + t.w, cy = 2 * y + t.h;
        if (zona && (cx < zona.x0 || cx > zona.x1 || cy < zona.y0 || cy > zona.y1)) continue;
        if (evitar && cx > evitar.x0 && cx < evitar.x1 && cy > evitar.y0 && cy < evitar.y1) continue;
        const p = puntos(chica, t, x, y);
        if (mios.length < 5 || p > mios[mios.length - 1].p) {
          const v = mios.findIndex(m => Math.abs(m.x - x) < 4 && Math.abs(m.y - y) < 4);
          if (v >= 0) { if (p > mios[v].p) mios[v] = { p, x, y, e }; } else mios.push({ p, x, y, e });
          mios.sort((m, n) => n.p - m.p); mios.length = Math.min(5, mios.length);
        }
      }
      cand = cand.concat(mios);
    }
    cand.sort((m, n) => n.p - m.p);
    let mejor = { p: 0 };
    for (const c of cand.slice(0, 8)) for (const k of [0.96, 1, 1.04]) {
      const e = c.e * k, t = normal(recorta(base, 0, 0, base.w, base.h, Math.round(base.w * e), Math.round(base.h * e)));
      for (let y = Math.max(0, 2 * c.y - 3); y <= Math.min(a.h - t.h, 2 * c.y + 3); y++) for (let x = Math.max(0, 2 * c.x - 3); x <= Math.min(a.w - t.w, 2 * c.x + 3); x++) {
        const p = puntos(a, t, x, y);
        if (p > mejor.p) mejor = { p, x, y, w: t.w, h: t.h };
      }
    }
    return mejor;
  }

  const formas = () => (global.EscudoFormas || []).map(f => f.lista || (f.lista = { nombre: f.nombre, umbral: f.umbral, d: Float32Array.from(atob(f.b64), c => c.charCodeAt(0) - 128), w: f.w, h: f.h }));
  global.EscudoMarcas = { gris, recorta, normal, buscar, formas };
})(window);
