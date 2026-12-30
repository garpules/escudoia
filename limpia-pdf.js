/* EscudoIA: quita los datos ocultos de un PDF. Todo dentro del navegador. Necesita cambios-pdf.js.
   Uso: const r = await EscudoLimpiaPDF.limpiar(bytes)
   r = { estado: 'ok' | 'nada' | 'firmado' | 'protegido' | 'raro' | 'no', lleva:[{t,v}], avisos:[texto], limpio: Blob }
   No retoca el archivo: copia a uno nuevo solo las piezas que se usan. Así se queda fuera también la versión anterior.
   Ante cualquier duda no devuelve nada: mejor sin copia que con una copia rota. */
(function (global) {
  'use strict';
  const { cadena, fecha, infla } = global.EscudoPDF.util;
  const aTexto = b => new TextDecoder('windows-1252').decode(b); // un carácter por byte
  const aBytes = t => Uint8Array.from(t, c => c.charCodeAt(0));
  const falla = m => { throw new Error('PDF: ' + m); };
  const REF = /^(\d+)\s+(\d+)\s+R(?![A-Za-z])/;

  /* ---- Lector de valores ---- */
  function hueco(s, p) {
    for (;;) {
      const c = s.charCodeAt(p);
      if (c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0) p++;
      else if (c === 37) { while (p < s.length && s[p] !== '\n' && s[p] !== '\r') p++; } else return p;
    }
  }
  function salta(s, p) { // devuelve dónde acaba el valor que empieza en p
    const c = s[p];
    if (c === '<' && s[p + 1] === '<') return dic(s, p).fin;
    if (c === '[') { p = hueco(s, p + 1); while (s[p] !== ']') { if (p >= s.length) falla('lista'); p = hueco(s, salta(s, p)); } return p + 1; }
    if (c === '(') {
      let n = 1;
      for (p++; n; p++) { if (p >= s.length) falla('texto'); const k = s[p]; if (k === '\\') p++; else if (k === '(') n++; else if (k === ')') n--; }
      return p;
    }
    if (c === '<') { const f = s.indexOf('>', p); if (f < 0) falla('hexadecimal'); return f + 1; }
    const r = REF.exec(s.substr(p, 30)); if (r) return p + r[0].length;
    const m = /^\/?[^\s\0<>[\](){}\/%]*/.exec(s.substr(p, 300));
    if (!m || !m[0]) falla('valor'); return p + m[0].length;
  }
  function dic(s, p) {
    if (s[p] !== '<' || s[p + 1] !== '<') falla('ficha');
    const pares = []; let i = hueco(s, p + 2);
    while (s[i] !== '>' || s[i + 1] !== '>') {
      if (s[i] !== '/') falla('clave');
      const k = salta(s, i), v = hueco(s, k), f = salta(s, v);
      pares.push({ k: s.slice(i + 1, k), ini: i, v, f, t: s.slice(v, Math.min(f, v + 4000)) });
      i = hueco(s, f);
    }
    return { pares, fin: i + 2, de: k => { const x = pares.find(y => y.k === k); return x ? x.t : ''; } };
  }

  /* ---- Índice del archivo: dónde está la última versión de cada pieza ---- */
  async function abre(b) {
    const base = aTexto(b.subarray(0, 1024)).indexOf('%PDF-');
    if (base < 0) return null;
    const s = aTexto(b), tabla = new Map(), vistos = new Set(), cajas = new Map();
    const d = { s, b, base, tabla, root: '', info: '', cifrado: false, comprimido: false };
    const pon = (n, x) => { if (!tabla.has(n)) tabla.set(n, x); };

    async function seccion(o) {
      if (vistos.has(o)) return; vistos.add(o);
      let p = hueco(s, o + base), t;
      if (s.substr(p, 4) === 'xref') {
        const libres = []; p = hueco(s, p + 4);
        for (let m; (m = /^(\d+)\s+(\d+)\s+/.exec(s.substr(p, 40)));) {
          p += m[0].length;
          for (let i = 0; i < +m[2]; i++) {
            const e = /^\s*(\d{10})\s(\d{5})\s([nf])\s*/.exec(s.substr(p, 24)); if (!e) falla('tabla');
            p += e[0].length;
            const n = +m[1] + i;
            if (e[3] === 'n') pon(n, { off: +e[1] + base, gen: +e[2] }); else libres.push(n);
          }
        }
        if (s.substr(p, 7) !== 'trailer') falla('final');
        t = dic(s, hueco(s, p + 7));
        if (t.de('XRefStm')) await seccion(+t.de('XRefStm'));
        libres.forEach(n => pon(n, null));
      } else {
        const m = /^\d+\s+\d+\s+obj/.exec(s.substr(p, 30)); if (!m) falla('índice');
        const q = pieza(d, { off: p, gen: 0 }); t = q.dic;
        if (!q.crudo || t.de('Type') !== '/XRef') falla('índice comprimido');
        d.comprimido = true;
        const x = await descomprime(q), w = t.de('W').match(/\d+/g).map(Number), ancho = w[0] + w[1] + w[2];
        const zonas = (t.de('Index') || '[0 ' + t.de('Size') + ']').match(/\d+/g).map(Number);
        const lee = (i, n) => { let r = 0; while (n--) r = r * 256 + x[i++]; return r; };
        let i = 0;
        for (let z = 0; z + 1 < zonas.length; z += 2) for (let k = 0; k < zonas[z + 1]; k++, i += ancho) {
          if (i + ancho > x.length) falla('índice corto');
          const tipo = w[0] ? lee(i, w[0]) : 1, a = lee(i + w[0], w[1]), c = lee(i + w[0] + w[1], w[2]);
          pon(zonas[z] + k, tipo === 1 ? { off: a + base, gen: c } : tipo === 2 ? { caja: a, sitio: c, gen: 0 } : null);
        }
      }
      if (t.de('Encrypt')) d.cifrado = true;
      if (!d.root) { d.root = t.de('Root'); }
      if (!d.info) d.info = t.de('Info');
      if (t.de('Prev')) await seccion(parseInt(t.de('Prev'), 10));
    }
    const u = s.lastIndexOf('startxref'), m = /^startxref\s+(\d+)/.exec(s.substr(u, 40));
    if (u < 0 || !m) falla('sin final');
    await seccion(+m[1]);

    d.trae = async n => {
      const x = tabla.get(n); if (!x) return null;
      if (x.off !== undefined) { if (!new RegExp('^\\s*' + n + '\\s+' + x.gen + '\\s+obj').test(s.substr(x.off, 40))) falla('pieza ' + n + ' fuera de sitio'); return pieza(d, x); }
      if (!cajas.has(x.caja)) {
        const y = tabla.get(x.caja); if (!y || y.off === undefined) falla('caja');
        const q = pieza(d, y), r = await descomprime(q), t = aTexto(r), pri = parseInt(q.dic.de('First'), 10), nums = t.slice(0, pri).trim().split(/\s+/).map(Number);
        cajas.set(x.caja, { b: r, s: t, pri, nums });
      }
      const c = cajas.get(x.caja); let i = x.sitio * 2;
      if (c.nums[i] !== n) { i = c.nums.findIndex((v, k) => k % 2 === 0 && v === n); if (i < 0) falla('pieza ' + n + ' perdida'); }
      const p = hueco(c.s, c.pri + c.nums[i + 1]), esDic = c.s.substr(p, 2) === '<<' ? dic(c.s, p) : null;
      return { s: c.s, b: c.b, p, fin: esDic ? esDic.fin : salta(c.s, p), dic: esDic, gen: 0 };
    };
    return d;
  }

  function pieza(d, x) {
    const { s, b } = d, m = /^\s*\d+\s+\d+\s+obj/.exec(s.substr(x.off, 40)); if (!m) falla('pieza');
    const p = hueco(s, x.off + m[0].length);
    if (s.substr(p, 6) === 'endobj') return { s: 'null', b: aBytes('null'), p: 0, fin: 4, dic: null, gen: x.gen };
    const esDic = s.substr(p, 2) === '<<' ? dic(s, p) : null, fin = esDic ? esDic.fin : salta(s, p), o = { s, b, p, fin, dic: esDic, gen: x.gen };
    let q = hueco(s, fin);
    if (esDic && s.substr(q, 6) === 'stream') {
      q += 6; if (b[q] === 13) q++; if (b[q] === 10) q++;
      let l = esDic.de('Length'); const r = REF.exec(l);
      if (r) { const y = d.tabla.get(+r[1]); if (y && y.off !== undefined) { const z = pieza(d, y); l = z.s.slice(z.p, z.fin); } else l = ''; }
      let f = /^\d+$/.test(l) ? q + +l : -1;
      if (f < 0 || !/^\s*endstream/.test(s.substr(f, 16))) { // longitud equivocada: hasta la marca de cierre
        f = s.indexOf('endstream', q); if (f < 0) falla('sin cierre');
        if (s[f - 1] === '\n') f--; if (s[f - 1] === '\r') f--;
      }
      o.crudo = b.subarray(q, f);
    }
    return o;
  }

  async function descomprime(q) {
    const f = q.dic.de('Filter');
    if (!f) return q.crudo;
    if (!/^\[?\s*\/FlateDecode\s*\]?$/.test(f)) falla('compresión rara');
    const x = await infla(q.crudo, 9e7), pm = q.dic.de('DecodeParms'), pr = /\/Predictor\s+(\d+)/.exec(pm);
    if (!pr || +pr[1] < 2) return x;
    if (+pr[1] < 10) falla('predictor');
    const col = +(/\/Columns\s+(\d+)/.exec(pm) || [0, 1])[1], n = Math.floor(x.length / (col + 1)), r = new Uint8Array(n * col);
    for (let y = 0; y < n; y++) {
      const t = x[y * (col + 1)];
      for (let i = 0; i < col; i++) {
        const a = i ? r[y * col + i - 1] : 0, u = y ? r[(y - 1) * col + i] : 0, c = i && y ? r[(y - 1) * col + i - 1] : 0;
        const g = a + u - c, pa = Math.abs(g - a), pu = Math.abs(g - u), pc = Math.abs(g - c);
        r[y * col + i] = x[y * (col + 1) + 1 + i] + (t === 1 ? a : t === 2 ? u : t === 3 ? (a + u) >> 1 : t === 4 ? (pa <= pu && pa <= pc ? a : pu <= pc ? u : c) : 0);
      }
    }
    return r;
  }

  /* ---- Fotos JPG de dentro: fuera cámara, lugar y comentarios. La marca de IA se queda. ---- */
  const ORIGEN = /compositeWithTrainedAlgorithmicMedia|trainedAlgorithmicMedia/i;
  const IA = /trainedAlgorithmicMedia|c2pa|jumb/i;
  function foto(j) {
    if (j[0] !== 255 || j[1] !== 216) return null;
    const deja = [j.subarray(0, 2)]; let p = 2, quitado = 0;
    while (p + 4 <= j.length) {
      if (j[p] !== 255) return null;
      const m = j[p + 1]; if (m === 255) { p++; continue; }
      if (m === 218) { deja.push(j.subarray(p)); return quitado ? deja : null; }
      const l = 2 + j[p + 2] * 256 + j[p + 3], seg = j.subarray(p, p + l);
      if (l < 4 || p + l > j.length) return null;
      if ((m === 0xE1 || m === 0xED || m === 0xFE) && !IA.test(aTexto(seg))) quitado++; else deja.push(seg);
      p += l;
    }
    return null;
  }

  const junta = partes => { let n = 0; partes.forEach(x => n += x.length); const r = new Uint8Array(n); n = 0; partes.forEach(x => { r.set(x, n); n += x.length; }); return r; };
  async function comprime(b) { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
  const NOTAS = /^\/(Text|Highlight|Ink|FreeText|Underline|StrikeOut|Squiggly|Stamp|Square|Circle|Line|Polygon|PolyLine|Caret|Popup|FileAttachment)$/;
  const cuantas = async d => { const r = REF.exec(d.root), c = r && await d.trae(+r[1]), q = c && c.dic && REF.exec(c.dic.de('Pages')), o = q && await d.trae(+q[1]); return o && o.dic ? o.dic.de('Count') : ''; };

  /* ---- Copia limpia ---- */
  async function copia(d, marca) {
    const raiz = REF.exec(d.root); if (!raiz) falla('sin raíz');
    const piezas = new Map(), cola = [+raiz[1]], cuenta = { fotos: 0, notas: new Set(), adjuntos: false, fichas: 0, ia: '' };
    // Una ficha se queda fuera entera; si dice que hay IA, se apunta para dejar solo esa marca
    const ficha = async o => {
      cuenta.fichas++;
      if (!o || !o.crudo) return;
      let t = ''; try { t = new TextDecoder().decode(await descomprime(o)); } catch (e) { t = aTexto(o.crudo); }
      const m = ORIGEN.exec(t); if (m) cuenta.ia = m[0];
    };
    const mete = t => { for (const m of t.matchAll(/(\d+)\s+\d+\s+R(?![A-Za-z])/g)) if (!piezas.has(+m[1])) cola.push(+m[1]); };
    while (cola.length) {
      const n = cola.pop(); if (piezas.has(n)) continue;
      const o = await d.trae(n); if (!o) { piezas.set(n, null); continue; }
      if (!o.dic) { piezas.set(n, { gen: o.gen, cab: [o.b.subarray(o.p, o.fin)] }); mete(o.s.slice(o.p, o.fin)); continue; }
      if (o.crudo && o.dic.de('Type') === '/Metadata') { await ficha(o); piezas.set(n, null); continue; }
      const nota = NOTAS.test(o.dic.de('Subtype')) && o.dic.de('Rect');
      if (o.dic.de('Type') === '/EmbeddedFile' || o.dic.de('EF')) cuenta.adjuntos = true;
      const m0 = REF.exec(o.dic.de('Metadata')); if (m0 && !piezas.has(+m0[1])) { await ficha(await d.trae(+m0[1])); piezas.set(+m0[1], null); }
      const fuera = o.dic.pares.filter(x => {
        if (x.k === 'Metadata' && REF.test(x.t)) return true;
        if (x.k === 'PieceInfo' || x.k === 'LastModified') return true;
        if (nota && (x.k === 'T' || x.k === 'M' || x.k === 'CreationDate')) { if (x.k === 'T') { const v = cadena(o.s, o.b, x.v); if (v) cuenta.notas.add(v); } return true; }
        return o.crudo && x.k === 'Length';
      });
      const cab = []; let p = o.p;
      fuera.forEach(x => { cab.push(o.b.subarray(p, x.ini)); mete(o.s.slice(p, x.ini)); p = x.f; });
      cab.push(o.b.subarray(p, o.fin - 2)); mete(o.s.slice(p, o.fin - 2));
      const x = { gen: o.gen, cab };
      if (o.crudo) {
        x.datos = [o.crudo];
        if (/^\[?\s*\/DCTDecode\s*\]?$/.test(o.dic.de('Filter'))) { const j = foto(o.crudo); if (j) { x.datos = j; cuenta.fotos++; } }
        cab.push(aBytes('/Length ' + x.datos.reduce((a, y) => a + y.length, 0)));
      }
      cab.push(aBytes('>>')); piezas.set(n, x);
    }
    if (cuenta.ia) {
      piezas.get(+raiz[1]).cab.splice(-1, 0, aBytes('/Metadata ' + marca + ' 0 R'));
      const t = new TextEncoder().encode('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"><Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/' + cuenta.ia + '</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="r"?>'); piezas.set(marca, { gen: 0, cab: [aBytes('<</Type/Metadata/Subtype/XML/Length ' + t.length + '>>')], datos: [t] });
    }

    const sal = []; let pos = 0;
    const pon = x => { sal.push(x); pos += x.length; };
    const ver = (/^%PDF-(\d\.\d)/.exec(d.s.substr(d.base, 12)) || [0, '1.7'])[1];
    pon(aBytes('%PDF-' + (d.comprimido && ver < '1.5' ? '1.5' : ver) + '\n%')); pon(new Uint8Array([226, 227, 207, 211, 10]));
    const lugar = new Map(), orden = [...piezas.keys()].filter(n => piezas.get(n)).sort((a, b) => a - b);
    let alto = 0; for (const n of orden) alto = Math.max(alto, n);
    const escribe = (n, x) => { lugar.set(n, [1, pos, x.gen]); pon(aBytes(n + ' ' + x.gen + ' obj\n')); x.cab.forEach(pon); if (x.datos) { pon(aBytes('\nstream\n')); x.datos.forEach(pon); pon(aBytes('\nendstream')); } pon(aBytes('\nendobj\n')); };
    const agrupa = d.comprimido && global.CompressionStream, sueltas = [];
    for (const n of orden) { const x = piezas.get(n); if (agrupa && !x.datos && !x.gen) sueltas.push(n); else escribe(n, x); }
    for (let i = 0; i < sueltas.length; i += 200) {
      const caja = ++alto, grupo = sueltas.slice(i, i + 200), cuerpos = []; let ind = '', q = 0;
      grupo.forEach((n, k) => { ind += n + ' ' + q + ' '; lugar.set(n, [2, caja, k]); const c = junta([...piezas.get(n).cab, aBytes('\n')]); cuerpos.push(c); q += c.length; });
      const z = await comprime(junta([aBytes(ind), ...cuerpos]));
      escribe(caja, { gen: 0, cab: [aBytes('<</Type/ObjStm/N ' + grupo.length + '/First ' + ind.length + '/Filter/FlateDecode/Length ' + z.length + '>>')], datos: [z] });
    }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
    const cola2 = '/Root ' + raiz[1] + ' ' + raiz[2] + ' R/ID[<' + id + '><' + id + '>]';
    if (agrupa) {
      const yo = ++alto, ini = pos, x = new Uint8Array((alto + 1) * 7); lugar.set(yo, [1, ini, 0]);
      lugar.forEach(([t, a, c], n) => { const i = n * 7; x[i] = t; x[i + 1] = a >>> 24; x[i + 2] = a >>> 16; x[i + 3] = a >>> 8; x[i + 4] = a; x[i + 5] = c >> 8; x[i + 6] = c; });
      x[5] = x[6] = 255;
      const z = await comprime(x);
      escribe(yo, { gen: 0, cab: [aBytes('<</Type/XRef/Size ' + (alto + 1) + '/W[1 4 2]' + cola2 + '/Filter/FlateDecode/Length ' + z.length + '>>')], datos: [z] });
      pon(aBytes('startxref\n' + ini + '\n%%EOF\n'));
    } else {
      const ini = pos; let t = 'xref\n0 ' + (alto + 1) + '\n0000000000 65535 f \n';
      for (let n = 1; n <= alto; n++) { const l = lugar.get(n); t += l ? String(l[1]).padStart(10, '0') + ' ' + String(l[2]).padStart(5, '0') + ' n \n' : '0000000000 00001 f \n'; }
      pon(aBytes(t + 'trailer\n<</Size ' + (alto + 1) + cola2 + '>>\nstartxref\n' + ini + '\n%%EOF\n'));
    }
    return { bytes: junta(sal), cuenta, piezas: orden.length };
  }

  const FICHA = [['Author', 'Autor'], ['Title', 'Título'], ['Company', 'Empresa'], ['Manager', 'Responsable'], ['Subject', 'Asunto'], ['Keywords', 'Palabras clave']];
  async function limpiar(b) {
    let d, antes;
    try { antes = await global.EscudoPDF.mirar(b); if (!antes) return { estado: 'no', lleva: [], avisos: [] }; d = await abre(b); } catch (e) { console.warn(e); return { estado: 'raro', lleva: [], avisos: [] }; }
    if (d.cifrado) return { estado: 'protegido', lleva: [], avisos: [] };
    if (/\/ByteRange\s*\[/.test(d.s) || antes.senales.some(x => x.t === 'Lleva una firma digital')) return { estado: 'firmado', lleva: [], avisos: [] };
    try {
      const lleva = [], r = REF.exec(d.info), info = r && await d.trae(+r[1]);
      const saca = k => { const x = info && info.dic && info.dic.pares.find(y => y.k === k); return x && /^[(<]/.test(x.t) ? cadena(info.s, info.b, x.v) : ''; };
      const raiz = REF.exec(d.root), cat = raiz && await d.trae(+raiz[1]), mr = cat && cat.dic && REF.exec(cat.dic.de('Metadata')), mo = mr && await d.trae(+mr[1]);
      const xmp = mo && mo.crudo ? new TextDecoder().decode(await descomprime(mo)) : '';
      const delXmp = k => { const m = new RegExp('<' + k + '[^>]*>\\s*(?:<rdf:\\w+>\\s*<rdf:li[^>]*>)?([^<]*)<').exec(xmp); return m ? m[1].replace(/&amp;/g, '&').trim() : ''; };
      FICHA.forEach(([k, t]) => { const v = saca(k) || (k === 'Author' ? delXmp('dc:creator') : k === 'Title' ? delXmp('dc:title') : ''); if (v) lleva.push({ t, v: v.slice(0, 300) }); });
      antes.datos.filter(x => x.t !== 'Fechas y programas').forEach(x => lleva.push(x));
      const otros = info && info.dic ? info.dic.pares.map(x => x.k).filter(k => !FICHA.some(f => f[0] === k) && !/^(Creator|Producer|CreationDate|ModDate|Trapped)$/.test(k) && saca(k)) : [];
      if (otros.length) lleva.push({ t: 'Otros datos', v: otros.slice(0, 6).map(k => (fecha(saca(k)) || { texto: saca(k).slice(0, 80) }).texto).join(' · ') });

      let alto = 0; for (const n of d.tabla.keys()) alto = Math.max(alto, n);
      if (alto > 3e6) falla('demasiadas piezas');
      const c = await copia(d, alto + 1), esIA = !!c.cuenta.ia;
      if (antes.versiones.length) lleva.push({ t: 'Versión anterior', v: 'Lo que ponía antes de los últimos cambios sigue dentro.' });
      if (c.cuenta.notas.size) lleva.push({ t: 'Quién escribió las notas', v: [...c.cuenta.notas].slice(0, 6).join(' · ') });
      if (c.cuenta.fotos) lleva.push({ t: 'Datos de las fotos', v: c.cuenta.fotos === 1 ? 'Una foto de dentro guarda datos. A veces son la cámara, la fecha o el lugar.' : c.cuenta.fotos + ' fotos de dentro guardan datos. A veces son la cámara, la fecha o el lugar.' });
      if (!lleva.length && c.cuenta.fichas > (esIA ? 1 : 0)) lleva.push({ t: 'Ficha interna', v: 'Hay una ficha con datos técnicos.' });

      // Se vuelve a abrir la copia: mismas páginas, mismas piezas y nada de lo que había que quitar
      const n = await abre(c.bytes), otra = await global.EscudoPDF.mirar(c.bytes);
      if (!await cuantas(d) || await cuantas(n) !== await cuantas(d)) falla('las páginas no coinciden');
      if (n.info || otra.versiones.length || otra.datos.some(x => x.t !== 'Fechas y programas')) falla('quedan datos');
      let tope = 0; for (const k of n.tabla.keys()) tope = Math.max(tope, k);
      const rep = await copia(n, tope + 1); if (rep.piezas !== c.piezas || rep.cuenta.ia !== c.cuenta.ia) falla('faltan piezas');

      const avisos = [];
      if (c.cuenta.adjuntos) avisos.push('Este PDF lleva otros archivos adjuntos. Los dejamos como estaban, con sus datos.');
      if (esIA || IA.test(xmp)) avisos.push('Este PDF dice que se hizo con IA. Esa marca la dejamos en su sitio.');
      return { estado: lleva.length ? 'ok' : 'nada', lleva, avisos, limpio: new Blob([c.bytes], { type: 'application/pdf' }), antes: b.length, despues: c.bytes.length };
    } catch (e) { console.warn(e); return { estado: 'raro', lleva: [], avisos: [], motivo: e.message }; }
  }

  global.EscudoLimpiaPDF = { limpiar };
})(window);
