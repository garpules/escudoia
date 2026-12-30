/* EscudoIA: compara el texto de dos PDF, palabra por palabra. Todo dentro del navegador.
   Usa pdf.js, de Mozilla (pdfjs.js y pdfjs-ayudante.js, licencia Apache 2.0 en pdfjs-licencia.txt).
   Uso: const r = await EscudoCompara.comparar(bytesA, bytesB, avance)
   r = { estado: 'mismo'|'igual'|'cambios'|'distintos'|'sintexto'|'protegido'|'no', cual: 1|2,
         cambios:[{pa,pb,antes,ahora,izq,der,numero}], casillas:[{n,antes,ahora}], bordes:[{antes,ahora}], vista:[páginas], avisos:[texto], paginas:[a,b], palabras:[a,b] } */
(function (global) {
  'use strict';
  let motor = null;
  const lector = () => motor || (motor = import('./pdfjs.js').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('pdfjs-ayudante.js', document.baseURI).href; return m; }).catch(e => { motor = null; throw e; }));

  // Lo que se compara: misma letra aunque cambie el tipo de comilla, de guion o de letra unida (ﬁ)
  const llave = p => p.normalize('NFKC').replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '').replace(/[‘’‚′`´]/g, "'").replace(/[“”„«»″]/g, '"').replace(/[‐‑‒–—―−]/g, '-').replace(/(\p{L})-(?=\p{L})/gu, '$1');

  async function abre(b) {
    const m = await lector();
    // pdf.js se queda con los bytes que recibe: se le da una copia
    return m.getDocument({ data: b.slice(), useSystemFonts: true, enableXfa: false, verbosity: 0 }).promise;
  }

  async function lee(doc, paso) {
    const paginas = [], casillas = new Map(); let raras = 0, letras = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i), t = await p.getTextContent(), alto = p.view[3] - p.view[1], lineas = [];
      let l = null;
      for (const it of t.items) {
        if (it.str === undefined) continue;
        if (!l) l = { s: '', y: null };
        if (it.str.trim() && l.y === null) l.y = (it.transform[5] - p.view[1]) / alto;
        l.s += it.str;
        if (it.hasEOL) { if (l.s.trim()) lineas.push(l); l = null; }
      }
      if (l && l.s.trim()) lineas.push(l);
      for (const x of lineas) for (const c of x.s) if (c.trim()) { letras++; if (/[\uFFFD\uE000-\uF8FF\u0000-\u001F]/.test(c)) raras++; }
      // Lo escrito en las casillas de un formulario no va con el texto de la página
      const notas = await p.getAnnotations();
      notas.forEach((a, k) => {
        if (a.subtype === 'Widget' && a.fieldType && a.fieldType !== 'Sig') { let v = a.fieldValue; if (Array.isArray(v)) v = v.join(', '); if (a.radioButton || !casillas.has(a.fieldName)) casillas.set(a.fieldName || 'p' + i + '-' + k, { n: a.alternativeText || a.fieldName || 'Casilla', v: v === 'Off' || v == null ? '' : String(v), marca: !!(a.checkBox || a.radioButton) }); }
        else if (a.subtype === 'FreeText' && a.contentsObj && a.contentsObj.str) lineas.push({ s: a.contentsObj.str, y: 0.5 });
      });
      paginas.push(lineas); p.cleanup(); paso();
    }
    return { paginas, casillas, raras: letras ? raras / letras : 0 };
  }

  /* Encabezados y pies: se repiten en muchas páginas y, si el texto se mueve, caen en medio de las frases. Se comparan aparte. */
  function separa(paginas) {
    const veces = new Map(), clave = l => llave(l.s).replace(/\s+/g, ' ').trim().replace(/\d+/g, '#'), borde = l => l.y !== null && (l.y > 0.88 || l.y < 0.12);
    paginas.forEach(ls => new Set(ls.filter(borde).map(clave)).forEach(k => veces.set(k, (veces.get(k) || 0) + 1)));
    const minimo = Math.max(3, Math.ceil(paginas.length * 0.5)), textos = new Map(), palabras = [];
    paginas.forEach((ls, i) => {
      const cuerpo = ls.filter(l => {
        const k = clave(l), rep = borde(l) && veces.get(k) >= minimo;
        if (rep) { if (!textos.has(k)) textos.set(k, new Set()); textos.get(k).add(l.s.replace(/\s+/g, ' ').trim()); return false; }
        return !(borde(l) && /^[-–—\s]*(p[áa]g(ina|\.)?\s*)?\d{1,4}(\s*(de|\/)\s*\d{1,4})?[-–—\s]*$/i.test(l.s)); // número de página suelto
      });
      for (const l of cuerpo) {
        for (const w of l.s.split(/\s+/)) {
          if (!w || !llave(w)) continue;
          const u = palabras[palabras.length - 1];
          if (u && u.corte) { u.corte = false; if (/^\p{Ll}/u.test(w)) { u.t = u.t.replace(/[-‐\u00AD]$/, '') + w; u.k = llave(u.t); continue; } }
          palabras.push({ t: w, k: llave(w), p: i + 1, corte: false });
        }
        const u = palabras[palabras.length - 1]; if (u) u.corte = /\p{L}[-‐\u00AD]$/u.test(l.s.trim()); // palabra partida al final de la línea
      }
    });
    // Un texto que cambia de número en cada página lleva el número de página: esos números no cuentan
    const bordes = new Set(); textos.forEach((s, k) => { const v = s.size === 1 ? [...s][0] : k.replace(/#/g, '…'); if (v.replace(/p[áa]g(ina|s)?\.?|\bde\b|[…\d\s|\/.\-–—]/gi, '')) bordes.add(v); });
    return { palabras, bordes };
  }

  /* Diferencias entre dos listas: primero ancla en trozos únicos y después afina */
  function difiere(a, b) {
    const igual = new Int32Array(a.length).fill(-1);
    const pila = [[0, a.length, 0, b.length]];
    while (pila.length) {
      let [i, I, j, J] = pila.pop();
      while (i < I && j < J && a[i] === b[j]) igual[i++] = j++;
      while (i < I && j < J && a[I - 1] === b[J - 1]) igual[--I] = --J;
      const n = I - i, m = J - j; if (!n || !m) continue;
      if (n * m <= 6e6) { fino(a, b, i, I, j, J, igual); continue; }
      let hecho = false;
      for (const largo of [6, 3, 1]) {
        const A = unicos(a, i, I, largo), B = unicos(b, j, J, largo), pares = [];
        A.forEach((x, k) => { if (x >= 0 && B.get(k) >= 0) pares.push([x, B.get(k)]); });
        const cad = crece(pares.sort((x, y) => x[0] - y[0])); if (!cad.length) continue;
        let x = i, y = j; for (const [u, v] of cad) { if (u < x || v < y) continue; for (let k = 0; k < largo; k++) igual[u + k] = v + k; pila.push([x, u, y, v]); x = u + largo; y = v + largo; }
        pila.push([x, I, y, J]); hecho = true; break;
      }
      if (!hecho && n > 1 && m > 1) { const q = 2000; pila.push([i, Math.min(I, i + q), j, Math.min(J, j + q)]); if (n > q && m > q) pila.push([i + q, I, j + q, J]); }
    }
    return igual;
  }
  function unicos(a, i, I, l) { const m = new Map(); for (let x = i; x + l <= I; x++) { const k = l === 1 ? a[x] : a.slice(x, x + l).join(' '); m.set(k, m.has(k) ? -1 : x); } return m; }
  function crece(p) { // la cadena más larga que avanza en los dos
    const cola = [], ant = new Array(p.length);
    p.forEach((x, i) => { let lo = 0, hi = cola.length; while (lo < hi) { const c = (lo + hi) >> 1; if (p[cola[c]][1] < x[1]) lo = c + 1; else hi = c; } ant[i] = lo ? cola[lo - 1] : -1; cola[lo] = i; });
    const r = []; for (let k = cola.length ? cola[cola.length - 1] : -1; k >= 0; k = ant[k]) r.push(p[k]); return r.reverse();
  }
  function fino(a, b, i, I, j, J, igual) {
    const n = I - i, m = J - j, w = m + 1, t = new Uint16Array((n + 1) * w);
    for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) t[x * w + y] = a[i + x] === b[j + y] ? t[(x + 1) * w + y + 1] + 1 : Math.max(t[(x + 1) * w + y], t[x * w + y + 1]);
    for (let x = 0, y = 0; x < n && y < m;) if (a[i + x] === b[j + y] && t[x * w + y] === t[(x + 1) * w + y + 1] + 1) igual[i + x++] = j + y++; else if (t[(x + 1) * w + y] >= t[x * w + y + 1]) x++; else y++;
  }

  function junta(A, B) {
    const igual = difiere(A.map(x => x.k), B.map(x => x.k)), trozos = []; let i = 0, j = 0, iguales = 0;
    while (i < A.length || j < B.length) {
      if (i < A.length && igual[i] === j) { i++; j++; iguales++; continue; }
      const c = { i, j }; while (i < A.length && igual[i] < 0) i++; const hasta = i < A.length ? igual[i] : B.length; j = hasta; c.I = i; c.J = j; trozos.push(c);
    }
    // Si solo se quita o se pone una frase, se coloca para que empiece donde empieza la frase
    for (const c of trozos) {
      const [L, a, z] = c.i === c.I ? [B, 'j', 'J'] : c.j === c.J ? [A, 'i', 'I'] : []; if (!L) continue;
      const fin = k => k === 0 || /[.:;?!]$/.test(L[k - 1].t); let s = 0;
      while (s < 40 && c.i - s > 0 && c.j - s > 0 && !fin(c[a] - s) && L[c[a] - s - 1].k === L[c[z] - s - 1].k && A[c.i - s - 1].k === B[c.j - s - 1].k) s++;
      if (s && fin(c[a] - s)) { c.i -= s; c.I -= s; c.j -= s; c.J -= s; }
    }
    // Dos cambios con una o dos palabras en medio se leen mejor juntos
    const r = [];
    for (const c of trozos) { const u = r[r.length - 1]; if (u && c.i - u.I <= 1 && (u.I - u.i) + (u.J - u.j) + (c.I - c.i) + (c.J - c.j) > 2) { u.I = c.I; u.J = c.J; } else r.push(c); }
    const dice = (L, x, y) => L.slice(x, y).map(w => w.t).join(' '), pega = s => llave(s).replace(/\s+/g, '');
    const cambios = r.map(c => ({
      pa: (A[c.i] || A[A.length - 1] || { p: 1 }).p, pb: (B[c.j] || B[B.length - 1] || { p: 1 }).p, antes: dice(A, c.i, c.I), ahora: dice(B, c.j, c.J),
      izq: dice(B, Math.max(0, c.j - 7), c.j), der: dice(B, c.J, c.J + 7)
    })).filter(c => pega(c.antes) !== pega(c.ahora) || /\d\s+\d/.test(c.antes + '|' + c.ahora));
    const cifras = s => (s.match(/\d+(?:[.,]\d+)*/g) || []).join(' ');
    cambios.forEach(c => { c.numero = cifras(c.antes) !== cifras(c.ahora); });
    return { cambios, iguales };
  }

  // Si las palabras coinciden, se mira también el dibujo de cada página: fotos, firmas, tachones
  async function mira(da, db, paso, sinBordes) {
    const r = [], n = Math.min(da.numPages, 40);
    const pinta = async (d, i) => {
      const p = await d.getPage(i), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: 600 / v0.width }), c = document.createElement('canvas');
      c.width = Math.round(v.width); c.height = Math.round(v.height); const x = c.getContext('2d', { willReadFrequently: true });
      await p.render({ canvasContext: x, canvas: c, viewport: v }).promise; p.cleanup(); const q = x.getImageData(0, 0, c.width, c.height); c.width = 0; return q;
    };
    for (let i = 1; i <= n; i++) {
      const a = await pinta(da, i), b = await pinta(db, i); paso();
      if (Math.abs(a.width - b.width) > 2 || Math.abs(a.height - b.height) > 6) { r.push(i); continue; }
      const L = 12, an = Math.min(a.width, b.width), al = Math.min(a.height, b.height); let mal = 0;
      for (let y = sinBordes ? Math.round(al * 0.12) : 0; y + L <= (sinBordes ? al * 0.88 : al); y += L) for (let x = 0; x + L <= an; x += L) {
        let s = 0; for (let u = 0; u < L; u++) for (let w = 0; w < L; w++) { const k = ((y + u) * a.width + x + w) * 4, g = ((y + u) * b.width + x + w) * 4; s += Math.abs(a.data[k] - b.data[g]) + Math.abs(a.data[k + 1] - b.data[g + 1]) + Math.abs(a.data[k + 2] - b.data[g + 2]); }
        if (s / (L * L * 3) > 6) mal++;
      }
      if (mal) r.push(i);
    }
    return { paginas: r, vistas: n };
  }

  const cosas = (l) => l.length === 1 ? 'la página ' + l[0] : 'las páginas ' + l.slice(0, 15).join(', ') + (l.length > 15 ? '…' : '');
  async function comparar(a, b, avance) {
    const vacio = { cambios: [], casillas: [], bordes: [], vista: [], avisos: [], paginas: [0, 0], palabras: [0, 0] };
    if (a.length === b.length && a.every((x, i) => x === b[i])) return { ...vacio, estado: 'mismo' };
    const docs = [];
    try {
      for (const [i, x] of [a, b].entries()) {
        if (!new TextDecoder('latin1').decode(x.subarray(0, 1024)).includes('%PDF')) return { ...vacio, estado: 'no', cual: i + 1 };
        try { docs.push(await abre(x)); } catch (e) { console.warn(e); if (/import|module|fetch/i.test(e.message) && e.name === 'TypeError') throw e; return { ...vacio, estado: e.name === 'PasswordException' ? 'protegido' : 'no', cual: i + 1 }; }
      }
      const [da, db] = docs, total = da.numPages + db.numPages; let van = 0;
      const paso = () => { van++; if (avance) avance(Math.min(99, Math.round(van / total * 100))); };
      const ta = await lee(da, paso), tb = await lee(db, paso), A = separa(ta.paginas), B = separa(tb.paginas);
      const r = { ...vacio, avisos: [], paginas: [da.numPages, db.numPages], palabras: [A.palabras.length, B.palabras.length] };
      const sin = t => t.paginas.map((l, i) => l.length ? 0 : i + 1).filter(Boolean), sa = sin(ta), sb = sin(tb);
      if (A.palabras.length < 3 || B.palabras.length < 3) return { ...r, estado: 'sintexto', cual: A.palabras.length < 3 ? 1 : 2 };
      if (sa.length) r.avisos.push('En el primer PDF, ' + cosas(sa) + (sa.length === 1 ? ' no tiene' : ' no tienen') + ' texto que leer. Puede ser una foto o un escaneo. Compáralo tú a mano.');
      if (sb.length) r.avisos.push('En el segundo PDF, ' + cosas(sb) + (sb.length === 1 ? ' no tiene' : ' no tienen') + ' texto que leer. Puede ser una foto o un escaneo. Compáralo tú a mano.');
      if (ta.raras > 0.02 || tb.raras > 0.02) r.avisos.push('Uno de los PDF usa letras que no se pueden leer bien. Puede haber cambios que no salgan aquí.');
      const j = junta(A.palabras, B.palabras); r.cambios = j.cambios;
      const nombres = new Set([...ta.casillas.keys(), ...tb.casillas.keys()]);
      nombres.forEach(n => { const x = ta.casillas.get(n), y = tb.casillas.get(n), u = x ? x.v : '', v = y ? y.v : ''; if (llave(u) !== llave(v)) { const q = z => z && (x || y).marca ? 'Marcada' + (z === 'Yes' || z === 'On' || z === '1' ? '' : ' (' + z + ')') : z; r.casillas.push({ n: (x || y).n, antes: q(u), ahora: q(v) }); } });
      const ka = new Map([...A.bordes].map(s => [llave(s), s])), kb = new Map([...B.bordes].map(s => [llave(s), s]));
      const qa = [...ka].filter(([k]) => !kb.has(k)).map(x => x[1]), qb = [...kb].filter(([k]) => !ka.has(k)).map(x => x[1]);
      for (let i = 0; i < Math.max(qa.length, qb.length); i++) r.bordes.push({ antes: qa[i] || '', ahora: qb[i] || '' });
      const parecido = 2 * j.iguales / (A.palabras.length + B.palabras.length);
      if (parecido < 0.35) return { ...r, estado: 'distintos' };
      if (!r.cambios.length && da.numPages === db.numPages) {
        van = 0; const v = await mira(da, db, () => { van++; if (avance) avance(Math.min(99, Math.round(van / Math.min(40, da.numPages) * 100)), true); }, r.bordes.length > 0);
        r.vista = v.paginas; r.miradas = v.vistas;
        if (v.vistas < da.numPages) r.avisos.push('Las fotos y los dibujos solo los hemos comparado en las primeras ' + v.vistas + ' páginas.');
        const crudo = x => { const t = new TextDecoder('latin1').decode(x); return /\/(JPXDecode|JBIG2Decode)/.test(t); };
        if (crudo(a) || crudo(b)) r.avisos.push('Hay imágenes de un tipo que no podemos comparar. Míralas tú.');
      } else if (!r.cambios.length) r.avisos.push('Las palabras coinciden, pero no tienen el mismo número de páginas. No hemos comparado las fotos ni los dibujos.');
      if (r.cambios.length) r.avisos.push('Solo hemos comparado las palabras. Mira tú las fotos, las firmas y los dibujos.');
      return { ...r, estado: r.cambios.length || r.casillas.length || r.bordes.length || r.vista.length ? 'cambios' : 'igual' };
    } finally { docs.forEach(d => { try { d.loadingTask ? d.loadingTask.destroy() : d.destroy(); } catch (e) { /* ya cerrado */ } }); }
  }
  global.EscudoCompara = { comparar };
})(window);
