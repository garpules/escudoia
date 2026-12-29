/* EscudoIA: pistas visibles, versión 1.
   Mira la imagen o unos fotogramas del vídeo dentro del navegador: esquinas, logos fijos, medidas y nombre.
   Son pistas, no pruebas: nunca convierten un resultado en «Hecho con IA».
   La excepción es una marca reconocida (marcas.js): entonces se dice qué marca lleva.
   Uso: const v = await EscudoPistas.mirar(archivo, esVideo); r = EscudoPistas.sumar(r, v, nombre) */
(function (global) {
  'use strict';

  const espera = (el, ev, ms) => new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error('tiempo agotado: ' + ev)), ms);
    el.addEventListener(ev, () => { clearTimeout(t); ok(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); mal(new Error('no se puede mostrar')); }, { once: true });
  });
  const lienzo = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  const ESQUINAS = [['arriba a la izquierda', 0, 0], ['arriba a la derecha', 1, 0], ['abajo a la izquierda', 0, 1], ['abajo a la derecha', 1, 1]];
  const ANCHO = 0.36, ALTO = 0.16; // parte de la imagen que ocupa cada esquina

  function recortes(fuente, w, h) {
    return ESQUINAS.map(([donde, x, y]) => {
      const cw = Math.round(w * ANCHO), ch = Math.round(h * ALTO), c = lienzo(Math.min(cw, 480), Math.round(ch * Math.min(1, 480 / cw)));
      c.getContext('2d').drawImage(fuente, x ? w - cw : 0, y ? h - ch : 0, cw, ch, 0, 0, c.width, c.height);
      return { donde, lienzo: c };
    });
  }

  /* Un logo fijo: bordes que no cambian mientras el resto del vídeo sí se mueve. */
  function logoFijo(cuadros, w, h) {
    const n = cuadros.length, px = w * h;
    if (n < 5) return null;
    const media = new Float32Array(px), des = new Float32Array(px);
    for (const q of cuadros) for (let i = 0; i < px; i++) media[i] += q[i] / n;
    for (const q of cuadros) for (let i = 0; i < px; i++) des[i] += Math.abs(q[i] - media[i]) / n;
    const movido = des.reduce((a, x) => a + (x > 6), 0) / px;
    if (movido < 0.5) return null; // cámara quieta: todo parecería un logo
    let mejor = null;
    const cw = Math.round(w * ANCHO), ch = Math.round(h * ALTO);
    for (const [donde, ex, ey] of ESQUINAS) {
      const x0 = ex ? w - cw : 1, y0 = ey ? h - ch : 1, x1 = ex ? w - 1 : cw, y1 = ey ? h - 1 : ch;
      let fijos = 0, quietos = 0, total = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = y * w + x; total++;
        if (des[i] < 4) quietos++;
        const borde = Math.abs(media[i + 1] - media[i - 1]) + Math.abs(media[i + w] - media[i - w]);
        if (borde > 60 && des[i] < borde * 0.12) fijos++;
      }
      // Si toda la esquina está quieta (cielo, pared, barra negra) no se puede distinguir un logo.
      if (quietos / total < 0.6 && fijos / total > 0.012 && (!mejor || fijos > mejor.fijos)) mejor = { donde, fijos };
    }
    return mejor;
  }

  const respira = () => new Promise(ok => setTimeout(ok));
  /* Compara las imágenes con las marcas conocidas. Un acierto claro basta; si es más flojo, hacen falta dos. */
  async function marca(grises, ms) {
    if (!global.EscudoMarcas) return null;
    const fin = performance.now() + ms, uno = grises.length === 1;
    for (const f of global.EscudoMarcas.formas()) {
      let flojos = 0;
      for (const a of grises) {
        await respira();
        const p = global.EscudoMarcas.buscar(a, f).p;
        if (p >= (uno ? f.umbral : f.umbral + 0.04)) return f.nombre;
        if (!uno && p >= f.umbral - 0.02 && ++flojos >= 2) return f.nombre;
        if (performance.now() > fin) break;
      }
    }
    return null;
  }

  async function mirar(f, esVideo) {
    const url = URL.createObjectURL(f);
    try {
      if (!esVideo) {
        const im = new Image(); im.src = url; await im.decode();
        const W = im.naturalWidth, H = im.naturalHeight;
        return { w: W, h: H, esquinas: recortes(im, W, H), marca: global.EscudoMarcas ? await marca([global.EscudoMarcas.gris(im, W, H)], 8000) : null };
      }
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      const listo = espera(v, 'loadeddata', 8000); v.src = url; await listo;
      const w = v.videoWidth, h = v.videoHeight, d = isFinite(v.duration) ? v.duration : 0;
      if (!w) return null;
      const pw = 240, ph = Math.max(2, Math.round(240 * h / w)), c = lienzo(pw, ph), g = c.getContext('2d', { willReadFrequently: true });
      const cuadros = [], grises = [], fin = performance.now() + 7000;
      let esquinas = recortes(v, w, h);
      if (d <= 1 && global.EscudoMarcas) grises.push(global.EscudoMarcas.gris(v, w, h));
      for (let k = 0; k < 9 && d > 1 && performance.now() < fin; k++) {
        const salto = espera(v, 'seeked', 3000); v.currentTime = d * (0.06 + 0.11 * k); await salto;
        g.drawImage(v, 0, 0, pw, ph);
        const p = g.getImageData(0, 0, pw, ph).data, q = new Float32Array(pw * ph);
        for (let i = 0; i < q.length; i++) q[i] = 0.3 * p[i * 4] + 0.59 * p[i * 4 + 1] + 0.11 * p[i * 4 + 2];
        cuadros.push(q);
        if (global.EscudoMarcas) grises.push(global.EscudoMarcas.gris(v, w, h));
        if (k === 4) esquinas = recortes(v, w, h);
      }
      v.removeAttribute('src'); v.load();
      return { w, h, dur: d, esquinas, logo: logoFijo(cuadros, pw, ph), marca: await marca(grises, 8000) };
    } catch (e) { return null; } // formato que el navegador no muestra: se sigue sin pistas visibles
    finally { URL.revokeObjectURL(url); }
  }

  /* Nombres que ponen los propios generadores al descargar. Se pueden cambiar, por eso solo son pista. */
  const NOMBRES = [
    [/^gemini_generated_(image|video)/i, 'Gemini'], [/^chatgpt image /i, 'ChatGPT'], [/^dall[·. _-]?e /i, 'DALL·E'],
    [/^comfyui_\d/i, 'ComfyUI'], [/^firefly[ _]/i, 'Adobe Firefly'], [/^kling_\d/i, 'Kling AI']
  ];
  const cerca = (x, lista, m) => lista.some(y => Math.abs(x - y) <= m);
  // Tamaños que usan los generadores y que casi ninguna cámara produce.
  const FOTO_IA = new Set(['1024x1024', '1024x1536', '1536x1024', '1024x1792', '1792x1024', '1344x768', '768x1344', '1344x756', '832x1216', '1216x832', '1152x896', '896x1152', '1408x768', '768x1408']);
  const VIDEO_IA = new Set(['1104x832', '832x1104', '1584x672', '672x1584', '1024x1792', '1792x1024', '832x480', '480x832', '1280x704', '704x1280']);

  function sumar(r, v, nombre) {
    if (v && v.marca) {
      const p = { t: 'Marca visible de ' + v.marca, d: 'Hemos encontrado en la imagen el logo de ' + v.marca + ', una IA que crea vídeos.' };
      if (r.tipo === 'ia') return Object.assign({}, r, { pruebas: [p, ...r.pruebas] });
      return Object.assign({}, r, { tipo: 'ia', veredicto: 'Lleva la marca de ' + v.marca + ', una IA', pruebas: [p, ...r.pruebas.filter(x => x.t !== 'Sin marcas de IA en el archivo' && x.t !== 'Qué puedes hacer')],
        limite: 'Alguien podría pegar ese logo encima de un vídeo real, y nuestro reconocedor también puede confundirse. Compruébalo tú en la imagen.' });
    }
    if (r.tipo !== 'sin' && r.tipo !== 'editada') return r;
    const extra = [], quien = (NOMBRES.find(([re]) => re.test(nombre || '')) || [])[1];
    if (quien) extra.push({ t: 'Nombre típico de una IA', d: 'El archivo se llama como los que descarga ' + quien + '. Cualquiera puede cambiar un nombre, así que es solo una pista.' });
    if (v) {
      const medida = v.w + 'x' + v.h;
      if (v.dur) {
        const redonda = cerca(v.dur, [4, 5, 6, 8, 10, 12, 15], 0.22);
        if (redonda && (VIDEO_IA.has(medida) || (cerca(r.fps || 0, [16, 24], 0.01) && Math.max(v.w, v.h) <= 1920)))
          extra.push({ t: 'Duración y formato parecidos a los de una IA', d: 'Dura ' + Math.round(v.dur) + ' segundos casi justos y mide ' + v.w + ' × ' + v.h + ', algo habitual en vídeos generados. Un vídeo real también puede coincidir.' });
      } else if (FOTO_IA.has(medida)) extra.push({ t: 'Tamaño habitual en una IA', d: 'Mide ' + v.w + ' × ' + v.h + ', un tamaño que usan mucho los generadores. Una imagen real recortada también puede coincidir.' });
      if (v.logo) extra.push({ t: 'Hay algo fijo ' + v.logo.donde, d: 'Puede ser un logo o un texto. Mira las esquinas ampliadas: si pone el nombre de una IA, es una señal importante. También puede ser de una tele, de TikTok o de un editor.' });
    }
    if (!extra.length) return r;
    const s = Object.assign({}, r, { pruebas: [...extra, ...r.pruebas], pistas: extra.length });
    if (quien && r.tipo === 'sin') { s.veredicto = 'Posible IA, sin confirmar'; s.limite = 'Son pistas, no pruebas. No basta para asegurar que lo hizo una IA.'; }
    return s;
  }

  global.EscudoPistas = { mirar, sumar };
})(window);
