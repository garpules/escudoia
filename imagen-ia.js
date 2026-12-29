/* EscudoIA: mira si los fotogramas de un vídeo parecen hechos con IA. Todo dentro del navegador.
   Uso: const q = await EscudoImagen.analizar(archivo, (texto) => {}); r = EscudoImagen.sumar(r, q) */
(function (global) {
  'use strict';
  const LADO = 384, CORTO = 440, CUADROS = 8, CORTE = 3; // medidas del modelo; corte más estricto que el de sus autores (1,39), que acusaba a un vídeo real
  let obrero = null, sig = 0, avisa = () => {};
  const esperas = new Map();

  function arranca() {
    if (obrero) return obrero;
    const w = new Worker('ia-worker.js');
    const falla = m => { esperas.forEach(p => p.mal(new Error(m))); esperas.clear(); w.terminate(); if (obrero === w) obrero = null; };
    w.onmessage = e => {
      const m = e.data;
      if (m.tipo === 'carga') { avisa('Descargando… ' + Math.min(100, Math.round(m.parte * 100)) + ' %'); return; }
      if (m.tipo === 'error') { falla(m.texto); return; }
      const p = esperas.get(m.id); esperas.delete(m.id); if (p) p.ok(m);
    };
    w.onerror = e => { e.preventDefault(); falla(e.message || 'no se pudo iniciar'); };
    return obrero = w;
  }
  const pide = (datos, traspaso) => new Promise((ok, mal) => {
    const id = ++sig; esperas.set(id, { ok, mal });
    arranca().postMessage(Object.assign({ id }, datos), traspaso || []);
  });

  const espera = (el, ev, ms) => new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error('vídeo: ' + ev)), ms);
    el.addEventListener(ev, () => { clearTimeout(t); ok(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); mal(new Error('vídeo')); }, { once: true });
  });

  /* Fotogramas repartidos por el vídeo. Los negros o lisos no se juzgan. */
  async function fotogramas(f) {
    const url = URL.createObjectURL(f), v = document.createElement('video'), salida = [];
    try {
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      const listo = espera(v, 'loadeddata', 10000); v.src = url; await listo;
      const w = v.videoWidth, h = v.videoHeight, d = isFinite(v.duration) ? v.duration : 0, k = CORTO / Math.min(w, h);
      const c = document.createElement('canvas'); c.width = c.height = LADO;
      const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
      for (let i = 0; i < CUADROS; i++) {
        if (d > 0.3) { const s = espera(v, 'seeked', 4000); v.currentTime = d * (0.08 + 0.84 * i / (CUADROS - 1)); await s; }
        g.drawImage(v, (LADO - w * k) / 2, (LADO - h * k) / 2, w * k, h * k);
        const p = g.getImageData(0, 0, LADO, LADO).data;
        let s = 0, s2 = 0, n = 0;
        for (let j = 0; j < p.length; j += 16) for (let q = 0; q < 3; q++) { const x = p[j + q]; s += x; s2 += x * x; n++; }
        if (Math.sqrt(s2 / n - (s / n) ** 2) > 6) salida.push(p);
        if (d <= 0.3) break;
      }
      return { cuadros: salida, minimo: d <= 0.3 ? 1 : 4 };
    } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
  }

  async function analizar(f, progreso) {
    avisa = progreso || (() => {});
    avisa('Mirando el vídeo…');
    const { cuadros, minimo } = await fotogramas(f);
    if (cuadros.length < minimo) return { estado: 'vacio', notas: [] };
    avisa('Preparando…');
    await pide({});
    const notas = [];
    for (const p of cuadros) {
      avisa('Analizando imagen ' + (notas.length + 1) + ' de ' + cuadros.length + '…');
      notas.push((await pide({ lado: LADO, pixeles: p }, [p.buffer])).nota);
    }
    const o = [...notas].sort((a, b) => a - b), m = o.length >> 1, nota = o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
    return { estado: nota > CORTE ? 'ia' : 'nada', nota, notas, alto: notas.filter(x => x > CORTE).length };
  }

  function sumar(r, q) {
    if (q.estado === 'vacio') return Object.assign({}, r, { pruebas: [...r.pruebas, { t: 'No hay imagen que juzgar', d: 'El vídeo está casi todo negro o liso.' }] });
    if (q.estado === 'nada') return Object.assign({}, r, { pruebas: [...r.pruebas, { t: 'La imagen no da señales claras de IA', d: 'Hemos analizado ' + q.notas.length + ' imágenes del vídeo. Esto no demuestra que sea real: con vídeos comprimidos se nos escapan bastantes.' }] });
    const p = { t: 'La imagen parece de IA', d: 'Lo parece en ' + q.alto + ' de las ' + q.notas.length + ' imágenes del vídeo que hemos analizado.' };
    if (r.tipo === 'ia') return Object.assign({}, r, { pruebas: [...r.pruebas, p] });
    const limite = 'Es la opinión de un programa y puede equivocarse, sobre todo con dibujos, videojuegos o vídeos con muchos efectos. No la uses como única prueba para acusar a nadie.';
    if (r.tipo === 'real') return Object.assign({}, r, { tipo: 'sin', veredicto: 'Señales contradictorias', pruebas: [...r.pruebas, p], limite: 'El archivo tiene datos de cámara, pero la imagen parece de IA. ' + limite });
    return Object.assign({}, r, { tipo: 'ia-imagen', veredicto: 'La imagen parece hecha con IA', pruebas: [p, ...r.pruebas.filter(x => x.t !== 'Qué puedes hacer')], limite });
  }

  global.EscudoImagen = { analizar, sumar, posible: !!(global.Worker && global.WebAssembly && global.ReadableStream) };
})(window);
