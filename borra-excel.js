/* EscudoIA: borra de verdad lo escondido de un Excel (hojas, filas y columnas). Lo usa limpia-excel.js.
   Las hojas escondidas se quitan. Las filas y columnas escondidas se vacían, sin mover nada de sitio.
   Si una fórmula a la vista usa algo borrado, se queda su resultado en lugar de la fórmula.
   Si no se puede hacer con seguridad, lanza un error con `motivo`, escrito para la persona.
   Uso: EscudoBorra.borra({ f, fuera, z, hojas, util }) cambia las fichas de `f`, apunta en `fuera` las que sobran y devuelve un informe. */
(function (global) {
  'use strict';
  const MAXF = 1048576, MAXC = 16384;
  const para = t => { const e = new Error('Excel: ' + t); e.motivo = t; throw e; };
  const local = (d, n) => [...d.getElementsByTagNameNS('*', n)];
  const hijos = (e, n) => [...e.children].filter(x => x.localName === n);
  const atrib = (e, k) => { const m = new RegExp('\\s' + k + '="([^"]*)"').exec(e); return m ? m[1] : null; };
  const si = v => v === '1' || v === 'true';
  const num = s => { let n = 0; for (const c of s.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64; return n; };
  const letra = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const abre = t => t.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[n] || m);
  const cierra = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rels = n => n.replace(/([^/]+)$/, '_rels/$1.rels');
  const clave = s => s.toLowerCase();
  const zona = t => { const m = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(t || ''); return m ? { r1: +m[2], c1: num(m[1]), r2: +(m[4] || m[2]), c2: num(m[3] || m[1]) } : null; };
  const toca = (a, b) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;

  /* ---- Fórmulas ---- */
  // Su resultado puede depender de celdas que no nombran, o del número de hojas
  const RARAS = /^(?:_xl\w+\.)*(INDIRECT|OFFSET|GETPIVOTDATA|CELL|INFO|SHEETS?|FORMULATEXT|ISFORMULA|LAMBDA|LET|RTD|CALL|REGISTER\.ID|CUBE\w*|EVALUATE|GET\.\w+|SINGLE|ANCHORARRAY)$/i;
  const REF = /\$?[A-Z]{1,3}\$?\d{1,7}(?::\$?[A-Z]{1,3}\$?\d{1,7})?(?![\p{L}\p{N}_.(![])/iuy, COLS = /\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![\p{L}\p{N}_.(![])/iuy, FILAS = /\$?\d{1,7}:\$?\d{1,7}(?![\p{L}\p{N}_.])/uy;
  const NOMBRE = /[\p{L}_\\][\p{L}\p{N}_.\\?]*/uy, NUMERO = /\d+\.?\d*(?:E[+-]?\d+)?|\.\d+(?:E[+-]?\d+)?/iy, FALLO = /#(?:REF!|N\/A|NAME\?|VALUE!|DIV\/0!|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA|FIELD!|BLOCKED!|UNKNOWN!)/iy;
  const casa = (r, t, i) => { r.lastIndex = i; const m = r.exec(t); return m ? m[0] : ''; };
  function trozo(t) { // «$B2:C$5» → zona y qué partes son fijas
    const p = t.split(':').map(x => /^(\$?)([A-Z]*)(\$?)(\d*)$/i.exec(x)), q = p[1] || p[0];
    const lee = m => m[2] ? { fc: !!m[1], c: num(m[2]), fr: !!m[3], r: +m[4] } : { fc: true, c: 0, fr: !!(m[1] || m[3]), r: +m[4] };
    const a = lee(p[0]), b = lee(q), soloC = !a.r, soloF = !a.c;
    return { a, b, soloC, soloF, r1: soloC ? 1 : Math.min(a.r, b.r), r2: soloC ? MAXF : Math.max(a.r, b.r), c1: soloF ? 1 : Math.min(a.c, b.c), c2: soloF ? MAXC : Math.max(a.c, b.c) };
  }
  // Separa una fórmula en lo que nombra. Ante la duda, `raro`: se trata como si usara algo borrado.
  function parte(t) {
    const o = { refs: [], nombres: [], tablas: [], textos: [], raro: false }; let i = t[0] === '=' ? 1 : 0, hoja = null, prefijo = false, externo = false;
    const fin = () => { hoja = null; prefijo = externo = false; };
    while (i < t.length) {
      const c = t[i]; let m;
      if (c === '"') { let j = i + 1, s = ''; for (; j < t.length; j++) { if (t[j] === '"') { if (t[j + 1] === '"') j++; else break; } s += t[j]; } o.textos.push(s); i = j + 1; continue; }
      if (c === "'") { let j = i + 1, s = ''; for (; j < t.length; j++) { if (t[j] === "'") { if (t[j + 1] === "'") j++; else break; } s += t[j]; } i = j + 1; if (t[i] !== '!') { o.raro = true; return o; } i++; prefijo = true; externo = /\[/.test(s); hoja = s; if (!externo && s.includes(':')) o.raro = true; continue; }
      if (c === '[') { m = /^\[\d+\]([\p{L}\p{N}_.]*)!/u.exec(t.slice(i, i + 200)); if (!m) { o.raro = true; return o; } i += m[0].length; prefijo = externo = true; continue; }
      if (c === '#') { m = casa(FALLO, t, i); if (!m) { o.raro = true; i++; } else i += m.length; fin(); continue; }
      if ((m = casa(REF, t, i) || casa(COLS, t, i) || casa(FILAS, t, i))) { if (!externo) o.refs.push({ hoja, prefijo, i, t: m, ...trozo(m) }); i += m.length; fin(); continue; }
      if ((m = casa(NOMBRE, t, i))) {
        i += m.length;
        if (t[i] === '!') { i++; prefijo = true; externo = false; hoja = m; continue; }
        if (t[i] === ':' && /^:[\p{L}\p{N}_.]+!/u.test(t.slice(i, i + 200))) { o.raro = true; i++; continue; }
        if (t[i] === '(') { if (RARAS.test(m)) o.raro = true; fin(); continue; }
        if (t[i] === '[') { let n = 0; for (; i < t.length; i++) { if (t[i] === "'") i++; else if (t[i] === '[') n++; else if (t[i] === ']' && !--n) { i++; break; } } if (!externo) o.tablas.push(m); fin(); continue; }
        if (!externo && !/^(TRUE|FALSE)$/i.test(m)) o.nombres.push({ hoja, n: m });
        fin(); continue;
      }
      if ((m = casa(NUMERO, t, i))) { i += m.length; continue; }
      if (c === ':' || c === '$' || c === '!') { o.raro = true; i++; continue; }
      if (/[\s+\-*\/^&=<>(),;{}%@|]/.test(c)) { i++; continue; }
      o.raro = true; i++;
    }
    return o;
  }
  // Una fórmula compartida se escribe una vez y las demás celdas la copian movida
  function mueve(t, p, df, dc) {
    let s = '', i = 0, mal = false;
    const una = (x, conC, conF) => { let c = '', r = ''; if (conC) { const n = x.c + (x.fc ? 0 : dc); if (n < 1 || n > MAXC) mal = true; c = (x.fc ? '$' : '') + letra(n); } if (conF) { const n = x.r + (x.fr ? 0 : df); if (n < 1 || n > MAXF) mal = true; r = (x.fr ? '$' : '') + n; } return c + r; };
    for (const r of p.refs) { s += t.slice(i, r.i) + una(r.a, !r.soloF, !r.soloC) + (r.t.includes(':') ? ':' + una(r.b, !r.soloF, !r.soloC) : ''); i = r.i + r.t.length; }
    return mal ? null : s + t.slice(i);
  }

  /* ---- Celdas ---- */
  const DATOS = /<(?:\w+:)?sheetData\b[^>]*?(?:\/>|>[\s\S]*<\/(?:\w+:)?sheetData>)/;
  const FILA = /<((?:\w+:)?)row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g, CELDA = /<((?:\w+:)?)c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
  const F = /<(?:\w+:)?f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?f>)/, V = /<(?:\w+:)?v\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?v>)/, IS = /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/;
  const textoDe = x => abre([...x.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)].map(m => m[1] || '').join(''));
  // Recorre filas y celdas; cada función puede devolver el texto nuevo
  function recorre(t, celda, fila) {
    let r = 0;
    return t.replace(FILA, (todo, p, a, dentro) => {
      r = +(atrib(a, 'r') || r + 1); let c = 0; const esc = si(atrib(a, 'hidden'));
      const nuevo = dentro === undefined ? '' : dentro.replace(CELDA, (k, pc, ac, x) => {
        const q = atrib(ac, 'r'), z = q && zona(q); c = z ? z.c1 : c + 1;
        const s = celda({ todo: k, p: pc, a: ac, x: x || '', r: z ? z.r1 : r, c, esc }); return s === undefined ? k : s;
      });
      if (fila) fila(r, esc);
      return nuevo === (dentro || '') ? todo : nuevo.trim() ? '<' + p + 'row' + a + '>' + nuevo + '</' + p + 'row>' : '<' + p + 'row' + a.replace(/\sspans="[^"]*"/, '') + '/>';
    });
  }

  function borra({ f, fuera, z, hojas, util }) {
    const { xml, cierraXml, destino, CAB } = util, hay = r => [...z.keys()].some(n => r.test(n) && !fuera.has(n));
    if (hay(/vbaProject\.bin$/i) || hay(/^xl\/(macrosheets|dialogsheets)\//)) para('Lleva macros, que son pequeños programas, y podrían necesitar lo escondido.');
    if (hay(/^xl\/(slicers|slicerCaches|timelines|timelineCaches)\//)) para('Lleva botones de filtro (segmentación de datos), que guardan una copia de los datos.');
    if (hay(/^xl\/(model|queryTables)\/|^xl\/connections\.xml$/)) para('Trae datos de otro sitio, como una base de datos, y guarda una copia que no sabemos borrar.');
    if (hay(/^xl\/(ctrlProps|activeX)\//) || [...f].some(([n, t]) => /\.vml$/i.test(n) && /Fmla(Link|Range|Macro|Pict|Group)\b/.test(t))) para('Lleva botones o listas dibujadas que pueden usar lo escondido.');
    if (hay(/^xl\/richData\//)) para('Lleva imágenes o datos enlazados dentro de las celdas, y guardan una copia que no sabemos borrar.');

    const L = 'xl/workbook.xml', dl = xml(f.get(L));
    const enlaces = n => { const t = f.get(rels(n)); return t ? [...xml(t).documentElement.children].map(e => ({ id: e.getAttribute('Id'), tipo: (e.getAttribute('Type') || '').replace(/^.*\//, ''), a: e.getAttribute('TargetMode') === 'External' ? null : destino(rels(n), e.getAttribute('Target') || '') })) : []; };
    const info = { hojas: [], celdas: 0, resultados: 0, listas: 0, formatos: 0, dinamicas: 0, enlaces: 0, dibujos: 0, titulos: [], combinadas: 0, conserva: new Map(), comentarios: false, repetidos: [] };
    const H = hojas.map((h, i) => ({ ...h, i, k: clave(h.nombre), u: enlaces(h.f) })), porNombre = new Map(H.map(h => [h.k, h]));
    const calc = local(dl, 'calcPr')[0], sinCalcular = calc && (si(calc.getAttribute('fullCalcOnLoad')) || si(calc.getAttribute('forceFullCalc')));

    // Tablas y nombres definidos
    const tablas = new Map(), nombres = [];
    for (const h of H) for (const u of h.u) if (u.tipo === 'table' && f.has(u.a)) { const d = xml(f.get(u.a)), e = d.documentElement, q = { h, n: u.a, d, e, zona: zona(e.getAttribute('ref')) }; if (!q.zona) para('Tiene una tabla hecha de una forma poco común.'); tablas.set(clave(e.getAttribute('displayName') || e.getAttribute('name') || ''), q); tablas.set(clave(e.getAttribute('name') || ''), q); }
    local(dl, 'definedName').forEach(e => { const l = e.getAttribute('localSheetId'); nombres.push({ e, n: clave(e.getAttribute('name') || ''), h: l === null ? null : H[+l], p: parte(e.textContent) }); });

    // Qué hay escondido en cada hoja
    const combinadas = (h, t) => [...t.matchAll(/<(?:\w+:)?mergeCell\b[^>]*\sref="([^"]+)"/g)].map(m => zona(m[1])).filter(Boolean);
    for (const h of H) {
      const t = f.get(h.f), m = DATOS.exec(t); h.datos = m ? m[0] : ''; h.cols = []; h.filas = new Set();
      if (/<(?:\w+:)?sheetData\b/.test(t) && !m) para('Tiene una hoja hecha de una forma poco común.');
      (t.match(/<(?:\w+:)?col\b[^>]*>/g) || []).forEach(e => { if (si(atrib(e, 'hidden'))) h.cols.push([+atrib(e, 'min'), +atrib(e, 'max')]); });
      for (const e of h.datos.matchAll(/<(?:\w+:)?row\b([^>]*)>/g)) if (si(atrib(e[1], 'hidden'))) h.filas.add(+(atrib(e[1], 'r') || para('Tiene filas sin numerar.')));
      const esC = c => h.cols.some(([a, b]) => c >= a && c <= b); h.esC = esC;
      h.ver = new Set(); // celdas combinadas que empiezan en lo escondido pero se ven
      if (h.cols.length || h.filas.size) for (const q of combinadas(h, t)) {
        if (!esC(q.c1) && !h.filas.has(q.r1)) continue;
        let c = false, r = false; for (let i = q.c1; i <= q.c2 && !c; i++) c = !esC(i); for (let i = q.r1; i <= q.r2 && !r; i++) r = !h.filas.has(i);
        if (c && r) h.ver.add(q.r1 + ',' + q.c1);
      }
    }
    const esconde = (h, r, c) => !h.entera && (h.filas.has(r) || h.esC(c)) && !h.ver.has(r + ',' + c);
    const muerta = h => h.modo !== 'visible' && !info.conserva.has(h.k);

    // Dibujos puestos del todo sobre filas o columnas escondidas
    for (const h of H) if (!muerta(h) && (h.cols.length || h.filas.size)) for (const u of h.u) if (u.tipo === 'drawing' && f.has(u.a)) {
      const d = xml(f.get(u.a)); let n = 0;
      [...d.documentElement.children].forEach(e => {
        const de = hijos(e, 'from')[0], a = hijos(e, 'to')[0] || de; if (!de) return;
        const v = (x, k) => +(hijos(x, k)[0] || { textContent: 0 }).textContent;
        let c = true, r = true; const c2 = Math.max(v(de, 'col'), v(a, 'col') - (v(a, 'colOff') ? 0 : 1)), r2 = Math.max(v(de, 'row'), v(a, 'row') - (v(a, 'rowOff') ? 0 : 1));
        for (let i = v(de, 'col'); i <= c2 && c; i++) c = h.esC(i + 1);
        for (let i = v(de, 'row'); i <= r2 && r; i++) r = h.filas.has(i + 1);
        if (c || r) { e.remove(); n++; }
      });
      if (n) { info.dibujos += n; f.set(u.a, cierraXml(d)); poda(u.a); }
    }
    function poda(n) { // enlaces que ya no usa nadie en esa ficha
      const k = rels(n), t = f.get(k); if (!t) return; const d = xml(t), x = f.get(n); let c = false;
      [...d.documentElement.children].forEach(e => { if (/\/(image|hyperlink|chart|chartEx|diagram\w+|oleObject|package)$/.test(e.getAttribute('Type') || '') && !x.includes('"' + e.getAttribute('Id') + '"')) { e.remove(); c = true; } });
      if (c) f.set(k, cierraXml(d));
    }

    // Celdas que se van a borrar, para saber si una fórmula las usa
    let algo = false; // si al final no se borra nada, no se toca ninguna fórmula
    function mide() {
      for (const h of H) {
        h.va = muerta(h); h.entera = info.conserva.has(h.k); h.porFila = new Map(); h.porCol = new Map(); h.ordenF = []; h.ordenC = [];
        if (h.va || h.entera || !(h.cols.length || h.filas.size)) continue;
        recorre(h.datos, q => {
          if (!q.x || !(V.test(q.x) || IS.test(q.x) || F.test(q.x)) || !esconde(h, q.r, q.c)) return;
          const a = h.porFila.get(q.r), b = h.porCol.get(q.c);
          if (h.filas.has(q.r)) { if (a) { a[0] = Math.min(a[0], q.c); a[1] = Math.max(a[1], q.c); } else h.porFila.set(q.r, [q.c, q.c]); }
          if (h.esC(q.c)) { if (b) { b[0] = Math.min(b[0], q.r); b[1] = Math.max(b[1], q.r); } else h.porCol.set(q.c, [q.r, q.r]); }
        });
        h.ordenF = [...h.porFila.keys()].sort((a, b) => a - b); h.ordenC = [...h.porCol.keys()].sort((a, b) => a - b);
      }
      algo = H.some(h => h.va || h.ordenF.length || h.ordenC.length);
    }
    const desde = (v, x) => { let a = 0, b = v.length; while (a < b) { const m = (a + b) >> 1; if (v[m] < x) a = m + 1; else b = m; } return a; };
    function pisa(h, q, sinF, sinC) { // ¿la zona toca alguna celda con datos que se borra?
      if (!sinF) for (let i = desde(h.ordenF, q.r1); i < h.ordenF.length && h.ordenF[i] <= q.r2; i++) { const [a, b] = h.porFila.get(h.ordenF[i]); if (a <= q.c2 && b >= q.c1) return true; }
      if (!sinC) for (let i = desde(h.ordenC, q.c1); i < h.ordenC.length && h.ordenC[i] <= q.c2; i++) { const [a, b] = h.porCol.get(h.ordenC[i]); if (a <= q.r2 && b >= q.r1) return true; }
      return false;
    }
    const buscaNombre = (x, h) => { const k = clave(x.n), d = x.hoja ? porNombre.get(clave(x.hoja)) : h; return nombres.find(q => q.n === k && q.h && q.h === d) || nombres.find(q => q.n === k && !q.h); };
    const nombraMuerta = t => { const k = clave(t); return H.some(h => h.va && k.includes(h.k)); };
    // base: celda desde la que se escribió y cuánto se extiende (validaciones y colores valen para toda una zona)
    function usa(p, h, base, vistos = new Set()) {
      if (!algo) return false;
      if (p.raro || p.textos.some(nombraMuerta)) return true;
      for (const r of p.refs) {
        const d = r.prefijo ? porNombre.get(clave(r.hoja || '')) : h; if (!d) return true;
        if (d.va) return true;
        if (base === 'nombre' && !r.soloC && !r.soloF && !(r.a.fc && r.a.fr && r.b.fc && r.b.fr)) return true;
        let q = r, sinF = false, sinC = false;
        if (base && base !== 'nombre') {
          q = { r1: r.r1, r2: Math.min(MAXF, r.r2 + (r.b.fr ? 0 : base.f)), c1: r.c1, c2: Math.min(MAXC, r.c2 + (r.b.fc ? 0 : base.c)) };
          sinF = d === h && !r.soloC && !r.a.fr && !r.b.fr && r.r1 === base.r1 && r.r2 === base.r1; sinC = d === h && !r.soloF && !r.a.fc && !r.b.fc && r.c1 === base.c1 && r.c2 === base.c1;
        }
        if (pisa(d, q, sinF, sinC)) return true;
      }
      for (const t of p.tablas) { const q = tablas.get(clave(t)); if (!q || q.h.va || pisa(q.h, q.zona)) return true; }
      for (const x of p.nombres) {
        const t = !x.hoja && tablas.get(clave(x.n)); if (t) { if (t.h.va || pisa(t.h, t.zona)) return true; continue; }
        const q = buscaNombre(x, h); if (!q || vistos.has(q)) return true;
        if (usa(q.p, q.h || h, 'nombre', new Set(vistos).add(q))) return true;
      }
      return false;
    }
    // Hojas que nombra una fórmula, también a través de nombres y tablas
    function hojasDe(p, h, vistos = new Set()) {
      const s = new Set(); if (p.raro) return null;
      p.refs.forEach(r => { const d = r.prefijo ? porNombre.get(clave(r.hoja || '')) : h; if (d) s.add(d); });
      for (const t of p.tablas) { const q = tablas.get(clave(t)); if (q) s.add(q.h); }
      for (const x of p.nombres) { const q = buscaNombre(x, h); if (q && !vistos.has(q)) { const y = hojasDe(q.p, q.h || h, new Set(vistos).add(q)); if (!y) return null; y.forEach(k => s.add(k)); } }
      return s;
    }

    // Lo que se puede alcanzar desde el principio del archivo. Lo demás sobra.
    function alcanza() {
      const v = new Set(), cola = ['']; const van = new Set(H.filter(h => h.va).map(h => h.f));
      while (cola.length) { const n = cola.pop(), k = n ? rels(n) : '_rels/.rels'; if (!f.has(k)) continue; v.add(k); for (const e of xml(f.get(k)).documentElement.children) { if (e.getAttribute('TargetMode') === 'External') continue; const a = destino(k, e.getAttribute('Target') || ''); if (a && !v.has(a) && !fuera.has(a) && !van.has(a)) { v.add(a); cola.push(a); } } }
      return v;
    }

    // Un gráfico que usa una hoja escondida se quedaría vacío: esa hoja se conserva y se avisa
    for (let vuelta = 0; ; vuelta++) {
      mide(); const antes = info.conserva.size, v = alcanza();
      const guarda = (p, h, porque) => { const s = hojasDe(p, h); if (!s) para('Hay ' + porque + ' con una fórmula que no sabemos seguir.'); let n = 0; s.forEach(d => { if (d.va || d.ordenF.length || d.ordenC.length) { info.conserva.set(d.k, porque); n++; } }); return n; };
      for (const n of v) if (/^xl\/charts\/chart[^/]*\.xml$/.test(n)) {
        const d = xml(f.get(n)), oculto = local(d, 'plotVisOnly')[0], soloVisto = !oculto || oculto.getAttribute('val') !== '0'; let c = false;
        for (const e of local(d, 'f')) {
          const p = parte(e.textContent); if (!usa(p, null)) continue;
          const ref = e.parentElement, tx = ref.parentElement, valor = local(ref, 'v')[0];
          if (ref.localName === 'strRef' && tx.localName === 'tx' && tx.parentElement.localName === 'ser' && valor && local(ref, 'v').length === 1) { const q = d.createElementNS(ref.namespaceURI, (ref.prefix ? ref.prefix + ':' : '') + 'v'); q.textContent = valor.textContent; ref.replaceWith(q); c = true; continue; }
          const s = hojasDe(p, null);
          if (soloVisto && s && p.refs.length && !p.nombres.length && !p.tablas.length && p.refs.every(r => { const q = r.prefijo && porNombre.get(clave(r.hoja)); return q && !q.va && !pisa(q, r, true, false); })) { hijos(ref, 'numCache').concat(hijos(ref, 'strCache'), hijos(ref, 'multiLvlStrCache')).forEach(x => x.remove()); c = true; continue; }
          guarda(p, null, 'un gráfico');
        }
        if (c) f.set(n, cierraXml(d));
      }
      for (const h of H) if (!h.va) { const t = f.get(h.f).replace(DATOS, ''); if (/:sparkline\b/.test(t)) for (const e of local(xml(t), 'sparkline')) for (const q of local(e, 'f')) { const p = parte(q.textContent); if (usa(p, h)) guarda(p, h, 'un minigráfico'); } }
      if (info.conserva.size === antes) break;
      if (vuelta > H.length) para('Los gráficos usan lo escondido de una forma que no sabemos seguir.');
    }
    const vivas = H.filter(h => !h.va); info.hojas = H.filter(h => h.va).map(h => h.nombre);

    // Tablas dinámicas: guardan una copia de los datos de los que salieron
    const caches = [...alcanza()].filter(n => /^xl\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/.test(n)), malas = new Set();
    for (const n of caches) {
      const d = xml(f.get(n)), c = local(d, 'cacheSource')[0], w = local(d, 'worksheetSource')[0]; let mala = false;
      if (w && [...w.attributes].some(a => a.localName === 'id' && a.prefix)) mala = false; // sale de otro archivo
      else if (w) {
        const h = w.getAttribute('sheet') ? porNombre.get(clave(w.getAttribute('sheet'))) : null, q = zona(w.getAttribute('ref')), k = w.getAttribute('name');
        if (k) { const t = tablas.get(clave(k)), m = t ? null : buscaNombre({ n: k }, h); mala = t ? t.h.va || pisa(t.h, t.zona) : !m || usa(m.p, m.h, 'nombre'); } else mala = !h || h.va || !q || pisa(h, q);
      } else mala = !c || c.getAttribute('type') === 'consolidation';
      if (mala) malas.add(n);
    }
    const usadas = new Set();
    for (const h of vivas) for (const u of h.u) if (u.tipo === 'pivotTable') { const c = enlaces(u.a).find(x => x.tipo === 'pivotCacheDefinition'); if (c && malas.has(c.a)) { fuera.add(u.a); info.dinamicas++; } else if (c) usadas.add(c.a); }
    for (const n of caches) if (!usadas.has(n)) { malas.add(n); fuera.add(n); }
    if (malas.size) {
      for (const n of alcanza()) if (/^xl\/charts\//.test(n) && /<(?:\w+:)?pivotSource\b/.test(f.get(n) || '')) para('Lleva un gráfico dinámico que usa lo escondido.');
      const ids = new Set(enlaces(L).filter(u => malas.has(u.a)).map(u => u.id));
      local(dl, 'pivotCache').forEach(e => { if ([...e.attributes].some(a => a.localName === 'id' && a.prefix && ids.has(a.value))) { const p = e.parentElement; e.remove(); if (!p.children.length) p.remove(); } });
    }

    // Hoja por hoja
    const quitados = new Set(), vistos = new Set(), usados = new Set(), esperado = new Map();
    const cadenas = enlaces(L).find(u => u.tipo === 'sharedStrings'), SI = /<((?:\w+:)?)si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g, textos = [];
    if (cadenas && f.has(cadenas.a)) for (const m of f.get(cadenas.a).matchAll(SI)) textos.push(m[2] ? textoDe(m[2]) : '');
    const dice = q => { const t = atrib(q.a, 't'), v = V.exec(q.x), s = IS.exec(q.x); return t === 's' ? textos[+(v && v[1])] : t === 'inlineStr' ? s && textoDe(s[1]) : t === 'str' ? v && abre(v[1] || '') : null; };
    for (const h of H) if (h.va) recorre(h.datos, q => { info.celdas += V.test(q.x) || IS.test(q.x) ? 1 : 0; const s = dice(q); if (s) quitados.add(s.trim()); });

    for (const h of vivas) {
      const titulos = new Map(), mias = [...new Set(tablas.values())].filter(q => q.h === h);
      for (const q of mias) { // el título de una tabla tiene que existir: se cambia por uno inventado
        const cols = local(q.d, 'tableColumn'), conTit = q.e.getAttribute('headerRowCount') !== '0', tocada = pisa(h, q.zona); let c = false;
        const hayNombre = n => cols.some(x => clave(x.getAttribute('name')) === clave(n));
        cols.forEach((e, i) => {
          const col = q.zona.c1 + i, r = q.zona.r1;
          if (conTit ? esconde(h, r, col) : tocada && !h.entera && h.esC(col)) { let n = 'Columna' + (i + 1); while (hayNombre(n)) n += '_'; quitados.add((e.getAttribute('name') || '').trim()); e.setAttribute('name', n); if (conTit) titulos.set(r + ',' + col, n); if (e.getAttribute('uniqueName')) e.setAttribute('uniqueName', n); info.titulos.push(n); c = true; }
        });
        if (tocada) cols.forEach(e => { [...e.children].forEach(x => { if (/^(calculatedColumnFormula|totalsRowFormula)$/.test(x.localName)) { x.remove(); c = true; } }); ['totalsRowFunction', 'totalsRowLabel'].forEach((k, j) => { if (e.hasAttribute(k) && (!j ? true : esconde(h, q.zona.r2, q.zona.c1 + cols.indexOf(e)))) { e.removeAttribute(k); c = true; } }); });
        else local(q.d, 'calculatedColumnFormula').concat(local(q.d, 'totalsRowFormula')).forEach(x => { if (usa(parte(x.textContent), h)) { x.remove(); c = true; } });
        local(q.d, 'filterColumn').forEach(x => { if (!h.entera && h.esC(q.zona.c1 + +x.getAttribute('colId'))) { x.remove(); c = true; } });
        if (c) f.set(q.n, cierraXml(q.d));
      }

      // Primero se decide qué fórmulas cambian; después se escribe
      const aValor = new Set(), padres = new Map(), sueltas = new Set(), memoria = new Map();
      const mira = t => { let p = memoria.get(t); if (!p) { p = parte(t); if (memoria.size < 5000) memoria.set(t, p); } return p; };
      if (/<(?:\w+:)?f\b/.test(h.datos)) {
        recorre(h.datos, q => { const m = F.exec(q.x); if (m && atrib(m[1], 't') === 'shared' && m[2]) { const t = abre(m[2]); padres.set(atrib(m[1], 'si'), { r: q.r, c: q.c, t, p: parte(t) }); } });
        recorre(h.datos, q => {
          const m = F.exec(q.x); if (!m) return; const tipo = atrib(m[1], 't'), k = q.r + ',' + q.c, oculta = esconde(h, q.r, q.c); let t = m[2] ? abre(m[2]) : '', grupo = null;
          if (tipo === 'shared') { grupo = atrib(m[1], 'si'); const pa = padres.get(grupo); t = pa ? mueve(pa.t, pa.p, q.r - pa.r, q.c - pa.c) : null; }
          if (oculta) { if (grupo !== null) sueltas.add(grupo); return; }
          const zr = tipo === 'array' ? zona(atrib(m[1], 'ref')) : null;
          if (t === null || tipo === 'dataTable' || (!t && tipo !== 'shared') || (zr && pisa(h, zr)) || usa(mira(t), h)) { aValor.add(k); if (grupo !== null) sueltas.add(grupo); }
        });
      }
      if (aValor.size && sinCalcular) para('El programa que lo hizo no guardó los resultados de las fórmulas. Ábrelo con Excel o LibreOffice, guárdalo como .xlsx y vuelve a probar.');
      const sale = new Map(); let datos = recorre(h.datos, q => {
        const k = q.r + ',' + q.c, lleno = V.test(q.x) || IS.test(q.x);
        if (esconde(h, q.r, q.c)) {
          const s = dice(q); if (s) quitados.add(s.trim()); if (lleno) info.celdas++;
          if (!titulos.has(k)) return '';
          const e = atrib(q.a, 's'); return '<' + q.p + 'c r="' + letra(q.c) + q.r + '"' + (e ? ' s="' + e + '"' : '') + ' t="inlineStr"><' + q.p + 'is><' + q.p + 't>' + titulos.get(k) + '</' + q.p + 't></' + q.p + 'is></' + q.p + 'c>';
        }
        if (h.ver.has(k) && lleno) info.combinadas++;
        const s = dice(q); if (s) vistos.add(s.trim()); if (atrib(q.a, 't') === 's' && V.test(q.x)) usados.add(+V.exec(q.x)[1]);
        const m = F.exec(q.x), vv = V.exec(q.x), is = IS.exec(q.x); sale.set(k, (atrib(q.a, 't') || 'n') + '|' + (vv ? vv[1] || '' : is ? is[1] : ''));
        if (!m) return;
        if (aValor.has(k)) { if (!vv && !is) para('Hay fórmulas sin el resultado guardado. Ábrelo con Excel o LibreOffice, guárdalo como .xlsx y vuelve a probar.'); info.resultados++; return q.todo.replace(m[0], '').replace(/^(<[^>]*?)\scm="[^"]*"/, '$1'); }
        if (atrib(m[1], 't') === 'shared' && sueltas.has(atrib(m[1], 'si'))) { const pa = padres.get(atrib(m[1], 'si')), p = /^<(\w+:)?/.exec(m[0])[1] || ''; return q.todo.replace(m[0], () => '<' + p + 'f>' + cierra(mueve(pa.t, pa.p, q.r - pa.r, q.c - pa.c)) + '</' + p + 'f>'); }
      });
      esperado.set(h.f, sale);

      // El resto de la hoja: listas desplegables, colores, enlaces y filtros
      const t = f.get(h.f), hueco = t.replace(DATOS, m => { const p = /^<(\w+:)?/.exec(m)[1] || ''; return '<' + p + 'sheetData/>'; }), d = xml(hueco); let c = false;
      const quita = e => { const p = e.parentElement; e.remove(); c = true; if (p && !p.children.length && /^(dataValidations|conditionalFormattings?|hyperlinks|ext|extLst|scenarios|dataRefs|dataConsolidate)$/.test(p.localName)) quita(p); else if (p && p.localName === 'dataValidations') p.setAttribute('count', p.children.length); };
      const baseDe = s => { const v = (s || '').trim().split(/\s+/).map(zona).filter(Boolean); if (!v.length) return null; const r1 = Math.min(...v.map(x => x.r1)), c1 = Math.min(...v.map(x => x.c1)); return { r1, c1, f: Math.max(...v.map(x => x.r2)) - r1, c: Math.max(...v.map(x => x.c2)) - c1 }; };
      const sq = e => e.getAttribute('sqref') || (hijos(e, 'sqref')[0] || { textContent: '' }).textContent;
      local(d, 'customSheetViews').forEach(quita);
      local(d, 'dataValidation').forEach(e => { const b = baseDe(sq(e)); if (hijos(e, 'formula1').concat(hijos(e, 'formula2')).some(x => x.textContent.trim() && usa(parte(x.textContent.trim()), h, b))) { quita(e); info.listas++; } });
      local(d, 'conditionalFormatting').forEach(g => {
        const b = baseDe(sq(g)), sobra = g.getAttribute('pivot') === '1' && malas.size;
        hijos(g, 'cfRule').forEach(e => {
          const fs = [...hijos(e, 'formula').map(x => x.textContent), ...local(e, 'f').map(x => x.textContent), ...local(e, 'cfvo').filter(x => x.getAttribute('type') === 'formula').map(x => x.getAttribute('val') || '')];
          if (!sobra && !fs.some(x => x.trim() && usa(parte(x.trim()), h, b))) return;
          const id = local(e, 'id')[0]; quita(e); info.formatos++;
          if (id) local(d, 'cfRule').forEach(x => { if (x.getAttribute('id') === id.textContent) { const p = x.parentElement; quita(x); if (p.isConnected && !hijos(p, 'cfRule').length) quita(p); } });
        });
        if (g.isConnected && !hijos(g, 'cfRule').length) quita(g);
      });
      local(d, 'hyperlink').forEach(e => { const q = zona(e.getAttribute('ref')), l = e.getAttribute('location'); if ((q && esconde(h, q.r1, q.c1)) || (l && nombraMuerta(l) && usa(parte(l.replace(/^#/, '')), h))) { quita(e); info.enlaces++; } });
      const af = [...d.documentElement.children].find(x => x.localName === 'autoFilter'), za = af && zona(af.getAttribute('ref')); if (za) hijos(af, 'filterColumn').forEach(x => { if (!h.entera && h.esC(za.c1 + +x.getAttribute('colId'))) quita(x); });
      local(d, 'scenario').forEach(quita); local(d, 'dataConsolidate').forEach(quita);
      if (c || datos !== h.datos) {
        const base = c ? cierraXml(d) : hueco; f.set(h.f, base.replace(/<(?:\w+:)?sheetData\b[^>]*\/>/, () => datos)); if (c) poda(h.f);
      }
      // Comentarios puestos en celdas que ya no están
      for (const u of h.u) if (/^(comments|threadedComment)$/.test(u.tipo) && f.has(u.a)) for (const e of local(xml(f.get(u.a)), 'comment').concat(local(xml(f.get(u.a)), 'threadedComment'))) { const q = zona(e.getAttribute('ref')); if (q && esconde(h, q.r1, q.c1)) info.comentarios = true; }
    }

    // El libro: hojas, nombres y pestaña abierta
    const nuevo = new Map(); vivas.forEach((h, i) => nuevo.set(h.i, i));
    local(dl, 'sheet').filter(e => e.parentElement.localName === 'sheets').forEach((e, i) => { if (!nuevo.has(i)) e.remove(); });
    for (const q of nombres) {
      const s = hojasDe(q.p, q.h);
      if ((q.h && q.h.va) || (s && [...s].some(h => h.va)) || (!s && nombraMuerta(q.e.textContent))) { const p = q.e.parentElement; q.e.remove(); if (!p.children.length) p.remove(); }
      else if (q.h) q.e.setAttribute('localSheetId', nuevo.get(q.h.i));
    }
    const primera = Math.max(0, vivas.findIndex(h => h.modo === 'visible'));
    local(dl, 'workbookView').forEach(e => ['activeTab', 'firstSheet'].forEach(k => { if (e.hasAttribute(k)) { const v = nuevo.get(+e.getAttribute(k)); e.setAttribute(k, v === undefined ? primera : v); } }));
    local(dl, 'customWorkbookViews').forEach(e => e.remove());
    f.set(L, cierraXml(dl));

    // Textos que ya no usa ninguna celda. El hueco se queda para no cambiar los números de los demás.
    if (cadenas && f.has(cadenas.a)) { let i = 0; f.set(cadenas.a, f.get(cadenas.a).replace(SI, (m, p) => usados.has(i++) ? m : '<' + p + 'si><' + p + 't/></' + p + 'si>')); }

    enlaces(L).filter(u => u.tipo === 'calcChain').forEach(u => { if (z.has(u.a)) fuera.add(u.a); });
    const v = alcanza();
    for (const n of z.keys()) if (n !== '[Content_Types].xml' && !v.has(n)) fuera.add(n);
    [...fuera].forEach(n => { if (!z.has(n)) fuera.delete(n); });
    return { info, quitados: new Set([...quitados].filter(s => s && !vistos.has(s))), vistos, esperado, muertas: H.filter(h => h.va).map(h => h.nombre) };
  }

  /* Comprueba la copia ya hecha: las celdas a la vista valen lo mismo y lo borrado no aparece. */
  function comprueba(fichas, r) {
    const mal = m => { throw new Error('Excel: ' + m); };
    for (const [n, sale] of r.esperado) {
      const t = fichas.get(n), m = t && DATOS.exec(t); let c = 0; if (!t) mal('falta una hoja');
      if (m) recorre(m[0], q => { const v = V.exec(q.x), s = IS.exec(q.x), k = sale.get(q.r + ',' + q.c); if (k === undefined) { if (!(s && r.info.titulos.includes(textoDe(s[1])))) mal('sobra una celda'); return; } c++; if (k !== (atrib(q.a, 't') || 'n') + '|' + (v ? v[1] || '' : s ? s[1] : '')) mal('una celda cambió'); });
      if (c !== sale.size) mal('faltan celdas');
    }
    const largos = [...r.quitados].filter(s => s.length >= 5 && !/^[\d\s.,%€$/:-]+$/.test(s)).slice(0, 3000), sitio = new Set();
    for (const [n, t] of fichas) {
      if (/^xl\/(styles|theme\/[^/]+)\.xml$|^\[Content|\.rels$/.test(n) && !/worksheets/.test(n)) continue;
      const k = t.replace(/<((?:\w+:)?(?:t|v))\b[^>]*>[^<]*<\/\1>/g, '').toLowerCase(); // sin lo que se lee en las celdas
      for (const h of r.muertas) { const a = cierra(h).toLowerCase(), b = a.replace(/'/g, "''"); for (const x of [a + '!', b + "'!", b.replace(/'/g, '&apos;') + '&apos;!']) { let i = -1; while ((i = k.indexOf(x, i + 1)) >= 0) if (!/[\p{L}\p{N}_.\]]/u.test(k[i - 1] || ' ')) mal('queda el nombre de una hoja en ' + n); } }
      for (const m of t.matchAll(/>([^<]+)<|\s(?:name|displayName|val|descr|title|display|tooltip|prompt|promptTitle|error|errorTitle|caption|totalsRowLabel)="([^"]*)"/g)) { const s = abre(m[1] || m[2] || '').trim(); if (s.length >= 3 && r.quitados.has(s) && !/^[\d\s.,-]+$/.test(s)) sitio.add(s); }
      if (!/^xl\/(worksheets|sharedStrings)/.test(n) || t.length < 200000) { const x = abre(t); for (const s of largos) if (x.includes(s) && !sitio.has(s)) { if (/^xl\/sharedStrings/.test(n) || /^xl\/worksheets/.test(n)) { if ([...r.vistos].some(y => y.includes(s))) continue; } sitio.add(s); } }
    }
    r.info.repetidos = [...sitio].slice(0, 5);
  }

  global.EscudoBorra = { borra, comprueba, parte, mueve };
})(window);
