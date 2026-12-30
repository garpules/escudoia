/* EscudoIA: enseña y quita los datos ocultos de un Word (.docx). Todo dentro del navegador.
   Necesita detector.js y limpiador.js (para las fotos de dentro).
   Uso: const r = await EscudoWord.mirar(bytes)
   r = { estado: 'ok'|'nada'|'firmado'|'viejo'|'otro'|'no'|'raro', lleva:[{t,v}], borrado:[texto], comentarios:[{q,t}], avisos:[texto], revision: hay comentarios o cambios }
   const blob = await r.limpia(quitarRevision)  → con true deja el texto final, sin comentarios ni cambios guardados.
   Un .docx es un ZIP con fichas XML. Lo que no se toca se copia tal cual; al final se vuelve a abrir y se compara el texto. */
(function (global) {
  'use strict';
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', CAB = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const falla = m => { throw new Error('Word: ' + m); };
  const aTexto = b => new TextDecoder().decode(b), aBytes = t => new TextEncoder().encode(t);
  const pasa = async (b, x) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(x)).arrayBuffer());
  const TOPE = 400e6;

  /* ---- ZIP ---- */
  function abreZip(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let f = b.length - 22;
    while (f >= 0 && v.getUint32(f, true) !== 0x06054b50) f--;
    if (f < 0) falla('sin índice');
    const n = v.getUint16(f + 10, true); let p = v.getUint32(f + 16, true), total = 0;
    if (n === 0xFFFF || p === 0xFFFFFFFF) falla('demasiado grande');
    const z = new Map();
    for (let i = 0; i < n; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) falla('índice');
      const marcas = v.getUint16(p + 8, true), modo = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), c = v.getUint32(p + 20, true), t = v.getUint32(p + 24, true), ln = v.getUint16(p + 28, true), o = v.getUint32(p + 42, true);
      const nombre = aTexto(b.subarray(p + 46, p + 46 + ln));
      if (marcas & 1) falla('cifrado');
      if (modo !== 0 && modo !== 8) falla('compresión');
      const ini = o + 30 + v.getUint16(o + 26, true) + v.getUint16(o + 28, true);
      if (v.getUint32(o, true) !== 0x04034b50 || ini + c > b.length) falla('entrada');
      if ((total += t) > TOPE) falla('demasiado grande');
      if (!nombre.endsWith('/')) z.set(nombre, { modo, crc, tam: t, datos: b.subarray(ini, ini + c) });
      p += 46 + ln + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return z;
  }
  const lee = async e => e.modo ? pasa(e.datos, new DecompressionStream('deflate-raw')) : e.datos;
  const TABLA = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const suma = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = TABLA[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
  async function entrada(b) { return { modo: 8, crc: suma(b), tam: b.length, datos: await pasa(b, new CompressionStream('deflate-raw')) }; }
  function cierraZip(z, tipo) { // sin fechas ni datos añadidos: también cuentan cosas
    const s = [], ind = []; let pos = 0, li = 0;
    for (const [nombre, e] of z) {
      const n = aBytes(nombre), c = new Uint8Array(30 + n.length), d = new Uint8Array(46 + n.length), a = new DataView(c.buffer), q = new DataView(d.buffer), marcas = n.length !== nombre.length ? 0x800 : 0;
      a.setUint32(0, 0x04034b50, true); a.setUint16(4, 20, true); a.setUint16(6, marcas, true); a.setUint16(8, e.modo, true); a.setUint16(12, 0x21, true); a.setUint32(14, e.crc, true); a.setUint32(18, e.datos.length, true); a.setUint32(22, e.tam, true); a.setUint16(26, n.length, true); c.set(n, 30);
      q.setUint32(0, 0x02014b50, true); q.setUint16(4, 20, true); q.setUint16(6, 20, true); q.setUint16(8, marcas, true); q.setUint16(10, e.modo, true); q.setUint16(14, 0x21, true); q.setUint32(16, e.crc, true); q.setUint32(20, e.datos.length, true); q.setUint32(24, e.tam, true); q.setUint16(28, n.length, true); q.setUint32(42, pos, true); d.set(n, 46);
      s.push(c, e.datos); pos += c.length + e.datos.length; ind.push(d); li += d.length;
    }
    const f = new Uint8Array(22), v = new DataView(f.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, z.size, true); v.setUint16(10, z.size, true); v.setUint32(12, li, true); v.setUint32(16, pos, true);
    return new Blob([...s, ...ind, f], { type: tipo || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  /* ---- XML ---- */
  function xml(t) { const d = new DOMParser().parseFromString(t, 'application/xml'); if (d.getElementsByTagName('parsererror').length) falla('ficha rota'); return d; }
  const cierraXml = d => CAB + new XMLSerializer().serializeToString(d.documentElement);
  const todos = (d, n) => [...d.getElementsByTagNameNS(W, n)];
  const etiquetas = (t, f) => t.replace(/<[^!?](?:"[^"]*"|'[^']*'|[^>"'])*>/g, f); // solo dentro de las etiquetas, nunca en el texto
  const carpeta = n => n.slice(0, n.lastIndexOf('/') + 1);
  function destino(rels, t) { // «word/_rels/document.xml.rels» + «comments.xml» → «word/comments.xml»
    if (t[0] === '/') return t.slice(1);
    const p = carpeta(rels).replace(/_rels\/$/, '').split('/').filter(Boolean);
    t.split('/').forEach(x => { if (x === '..') p.pop(); else if (x !== '.') p.push(x); });
    return p.join('/');
  }
  const RUTA = /[a-z]:\\|file:|\\\\[^\\]+\\/i;
  const CON_TEXTO = /^word\/(document\d*|header\d+|footer\d+|footnotes|endnotes)\.xml$/;
  // Fichas que SharePoint mete en el documento: el texto de la página no depende de ellas
  const DE_EMPRESA = /office\/2006\/metadata\/(contentType|properties|longProperties|customXsn)|sharepoint\/v3\/contenttype\/forms|sharepoint\/events/;
  const deEmpresa = fichas => [...fichas].filter(([n, t]) => /^customXml\/item\d+\.xml$/.test(n) && DE_EMPRESA.test(t.slice(0, 1500))).map(([n]) => n);
  const DE_NOTAS = /^word\/(comments\w*|people)\.xml$/;

  function fecha(t) {
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(t || '');
    return m ? +m[3] + ' de ' + ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m[2] - 1] + ' de ' + m[1] + (m[4] ? ', ' + m[4] + ':' + m[5] : '') : '';
  }

  // Autor, fechas y programa: igual en Word y en Excel
  function deFicha(fichas, pon) {
    const de = (f, k) => { const t = fichas.get(f); if (!t) return ''; const e = [...xml(t).documentElement.children].find(x => x.localName === k); return e ? e.textContent.trim() : ''; };
    const C = 'docProps/core.xml', A = 'docProps/app.xml';
    pon('Autor', de(C, 'creator')); pon('Última persona que lo guardó', de(C, 'lastModifiedBy')); pon('Empresa', de(A, 'Company')); pon('Responsable', de(A, 'Manager'));
    [['title', 'Título'], ['subject', 'Asunto'], ['keywords', 'Palabras clave'], ['description', 'Descripción'], ['category', 'Categoría']].forEach(([k, t]) => pon(t, de(C, k)));
    pon('Se hizo', fecha(de(C, 'created'))); pon('Último guardado', fecha(de(C, 'modified'))); pon('Última vez que se imprimió', fecha(de(C, 'lastPrinted')));
    const min = +de(A, 'TotalTime'), rev = +de(C, 'revision');
    if (min > 0) pon('Tiempo que estuvo abierto', min < 60 ? min + (min === 1 ? ' minuto' : ' minutos') : Math.floor(min / 60) + ' h ' + min % 60 + ' min');
    if (rev > 1) pon('Veces que se guardó', rev);
    const prog = de(A, 'Application'); if (prog) pon('Programa', prog + (de(A, 'AppVersion') ? ' ' + de(A, 'AppVersion') : ''));
    const propias = fichas.has('docProps/custom.xml') ? [...xml(fichas.get('docProps/custom.xml')).documentElement.children] : [];
    if (propias.length) pon('Datos de la empresa o del programa', propias.slice(0, 6).map(x => x.getAttribute('name') + ': ' + x.textContent.trim().slice(0, 80)).join(' · '));
  }

  /* Texto final: lo que se lee si se aceptan los cambios. Con `todo`, también lo borrado. */
  const FUERA = ['del', 'moveFrom'];
  function texto(d, todo) {
    let r = '';
    (function baja(e) {
      for (const h of e.children) {
        if (h.namespaceURI === W) {
          if (!todo && FUERA.includes(h.localName)) continue;
          if (!todo && h.localName === 'tr' && [...h.children].some(x => x.localName === 'trPr' && [...x.children].some(y => y.localName === 'del'))) continue;
          if (h.localName === 't' || (todo && h.localName === 'delText')) { r += h.textContent; continue; }
          if (h.localName === 'tab') r += '\t';
        }
        baja(h);
      }
    })(d.documentElement);
    return r;
  }

  /* Acepta los cambios guardados y quita las señales de los comentarios. */
  function acepta(d) {
    const quita = e => e.remove(), abre = e => e.replaceWith(...e.childNodes);
    if (todos(d, 'cellDel').length || todos(d, 'cellMerge').length) falla('cambios en celdas');
    todos(d, 'tr').forEach(f => { if ([...f.children].some(x => x.localName === 'trPr' && [...x.children].some(y => y.namespaceURI === W && y.localName === 'del'))) f.remove(); });
    todos(d, 'tbl').forEach(t => { if (![...t.children].some(x => x.localName === 'tr' || x.localName === 'sdt' || x.localName === 'customXml')) t.remove(); });
    // Marca de párrafo borrada: se une con el siguiente, como hace Word
    todos(d, 'p').reverse().forEach(p => {
      const pp = [...p.children].find(x => x.localName === 'pPr'), rp = pp && [...pp.children].find(x => x.localName === 'rPr');
      if (!rp || ![...rp.children].some(x => x.namespaceURI === W && FUERA.includes(x.localName))) return;
      const resto = [...p.childNodes].filter(x => x !== pp);
      const queda = resto.some(x => x.nodeType === 1 && !(x.namespaceURI === W && (FUERA.includes(x.localName) || /^(bookmark|comment|moveFromRange|moveToRange|proofErr)/.test(x.localName))));
      let s = p.nextElementSibling; while (s && s.namespaceURI === W && /^(bookmark|comment|moveFromRange|moveToRange|proofErr)/.test(s.localName)) s = s.nextElementSibling;
      if ([...pp.children].some(x => x.localName === 'sectPr')) return;
      if (s && s.namespaceURI === W && s.localName === 'p') {
        const sp = [...s.children].find(x => x.localName === 'pPr');
        if (sp) sp.after(...resto); else s.prepend(...resto);
        p.remove();
      } else if (!queda && s && s.localName !== 'sectPr' && s.localName !== 'tbl') p.remove();
    });
    ['del', 'moveFrom', 'rPrChange', 'pPrChange', 'sectPrChange', 'tblPrChange', 'tblPrExChange', 'tblGridChange', 'trPrChange', 'tcPrChange', 'numberingChange', 'cellIns',
      'moveFromRangeStart', 'moveFromRangeEnd', 'moveToRangeStart', 'moveToRangeEnd', 'customXmlInsRangeStart', 'customXmlInsRangeEnd', 'customXmlDelRangeStart', 'customXmlDelRangeEnd',
      'customXmlMoveFromRangeStart', 'customXmlMoveFromRangeEnd', 'customXmlMoveToRangeStart', 'customXmlMoveToRangeEnd', 'commentRangeStart', 'commentRangeEnd'].forEach(n => todos(d, n).forEach(quita));
    ['ins', 'moveTo'].forEach(n => todos(d, n).forEach(abre)); // en las propiedades van vacías: abrirlas es quitarlas
    todos(d, 'commentReference').forEach(c => { const r = c.parentElement; c.remove(); if (r.localName === 'r' && ![...r.children].some(x => x.localName !== 'rPr')) r.remove(); });
  }

  async function mirar(b) {
    if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11) return { estado: 'viejo' };
    if (b[0] !== 0x50 || b[1] !== 0x4B) return { estado: 'no' };
    let z; const fichas = new Map();
    try {
      z = abreZip(b);
      if (!z.has('word/document.xml')) return { estado: [...z.keys()].some(n => /^(xl|ppt)\//.test(n)) ? 'otro' : 'no' };
      if ([...z.keys()].some(n => n.startsWith('_xmlsignatures/'))) return { estado: 'firmado' };
      for (const [n, e] of z) if (/\.(xml|rels)$/i.test(n)) { const x = await lee(e); if (suma(x) !== e.crc) falla('dañado'); let t = x[0] === 0xFF || x[0] === 0xFE ? new TextDecoder(x[0] === 0xFF ? 'utf-16le' : 'utf-16be').decode(x) : aTexto(x); fichas.set(n, t.replace(/^\uFEFF/, '').replace(/^<\?xml[^>]*encoding="utf-16"[^>]*\?>/i, CAB.trim())); }
      const lleva = [], avisos = [], pon = (t, v) => { v = String(v || '').replace(/\s+/g, ' ').trim(); if (v) lleva.push({ t, v: v.slice(0, 300) }); };
      deFicha(fichas, pon);

      // Rutas del ordenador: suelen llevar el nombre de usuario
      const rutas = new Set();
      for (const [n, t] of fichas) {
        if (n.endsWith('.rels')) for (const r of xml(t).documentElement.children) { const x = r.getAttribute('Target') || ''; if (r.getAttribute('TargetMode') === 'External' && RUTA.test(x)) rutas.add(x); }
        else etiquetas(t, e => { const m = /\s(?:descr|title|name)="([^"]*)"/g; for (let q; (q = m.exec(e));) if (RUTA.test(q[1]) && /^<\w+:(docPr|cNvPr)\b/.test(e)) rutas.add(q[1]); return e; });
      }
      if (rutas.size) pon('Carpetas de tu ordenador', [...rutas].slice(0, 4).map(x => { try { return decodeURIComponent(x); } catch (e) { return x; } }).join(' · '));

      // Comentarios y cambios guardados
      const gente = new Set(), borrado = [], comentarios = []; let cambios = 0;
      const huellas = [...fichas.values()].some(t => /<[^<>]*\sw:rsid\w*="|<w:rsids>/.test(t));
      const autor = e => { const a = e.getAttributeNS(W, 'author'); if (a) gente.add(a); return a || ''; };
      const partes = [...fichas.keys()].filter(n => CON_TEXTO.test(n));
      for (const n of partes) {
        const d = xml(fichas.get(n));
        for (const k of ['ins', 'del', 'moveFrom', 'moveTo', 'rPrChange', 'pPrChange', 'tblPrChange', 'trPrChange', 'tcPrChange', 'sectPrChange', 'cellIns', 'cellDel', 'cellMerge']) todos(d, k).forEach(e => { cambios++; autor(e); });
        let previo = null, junto = '';
        const cierra = () => { if (junto.trim()) borrado.push(junto.trim()); junto = ''; };
        todos(d, 'delText').forEach(e => { let q = e.parentElement; while (q && q.localName !== 'p') q = q.parentElement; if (q !== previo) { cierra(); previo = q; } junto += e.textContent; });
        cierra();
        if (todos(d, 'instrText').some(e => RUTA.test(e.textContent))) avisos.push('Un campo del documento nombra una carpeta de tu ordenador. No lo quitamos.');
        if (todos(d, 'vanish').some(e => !/^(0|false|off)$/.test(e.getAttributeNS(W, 'val') || '') && e.parentElement.parentElement.localName === 'r')) avisos.push('Hay texto oculto que no se ve en la página. No lo quitamos: en Word, activa «Mostrar todo» (¶) para encontrarlo.');
      }
      if (fichas.has('word/comments.xml')) todos(xml(fichas.get('word/comments.xml')), 'comment').forEach(e => { const q = autor(e), t = todos(e, 't').map(x => x.textContent).join('').trim(); comentarios.push({ q, t }); });
      if (fichas.has('word/people.xml')) for (const e of xml(fichas.get('word/people.xml')).documentElement.children) { const a = [...e.attributes].find(x => x.localName === 'author'); if (a) gente.add(a.value); }
      if (gente.size) pon('Quién comentó o cambió algo', [...gente].slice(0, 8).join(' · '));

      // Fotos de dentro
      const fotos = new Map(); let sinMirar = 0, ia = false;
      for (const [n, e] of z) if (/^word\/media\/.+\.(jpe?g|png|webp)$/i.test(n)) {
        try { const x = await lee(e), r = await global.EscudoLimpiador.limpiar(x); if (r.ia) ia = true; if (r.habia.length) fotos.set(n, r.limpia); } catch (err) { console.warn(n, err); sinMirar++; }
      }
      if (fotos.size) pon('Datos de las fotos', fotos.size === 1 ? 'Una foto de dentro guarda datos. A veces son la cámara, la fecha o el lugar.' : fotos.size + ' fotos de dentro guardan datos. A veces son la cámara, la fecha o el lugar.');
      const etiqueta = [...z.keys()].some(n => n.startsWith('docMetadata/'));
      if (etiqueta) pon('Etiqueta de la empresa', 'Guarda una etiqueta interna que identifica a la organización.');
      if (deEmpresa(fichas).length) pon('Fichas de la empresa', 'Datos internos del sistema donde se guardaba el documento.');
      const mini = [...z.keys()].filter(n => /^docProps\/thumbnail\./i.test(n));
      if (mini.length) pon('Miniatura', 'Una imagen de la primera página, que puede ser de una versión anterior.');
      if (!lleva.length && huellas) pon('Marcas de cada sesión', 'Word apunta un código cada vez que se edita el documento.');

      if (ia) avisos.push('Una imagen de dentro dice que se hizo con IA. Esa marca la dejamos en su sitio.');
      if (sinMirar) avisos.push(sinMirar === 1 ? 'Hay una imagen que no hemos podido limpiar. Se queda como estaba.' : 'Hay ' + sinMirar + ' imágenes que no hemos podido limpiar. Se quedan como estaban.');
      if ([...fichas].some(([n, t]) => /^customXml\/item\d+\.xml$/.test(n) && !/officeDocument\/2006\/bibliography/.test(t) && !DE_EMPRESA.test(t.slice(0, 1500)))) avisos.push('Lleva fichas internas de una plantilla o de un programa. No las limpiamos.');
      if ([...z.keys()].some(n => n.startsWith('word/embeddings/'))) avisos.push('Lleva dentro otros archivos, como una tabla de Excel. No los limpiamos.');
      if ([...z.keys()].some(n => /vbaProject\.bin$/i.test(n))) avisos.push('Lleva macros, que son pequeños programas. No las tocamos.');
      const con = { z, fichas, partes, fotos };
      return { estado: lleva.length || borrado.length || comentarios.length ? 'ok' : 'nada', lleva, borrado, comentarios, cambios, avisos: [...new Set(avisos)], revision: !!(cambios || comentarios.length), limpia: q => limpia(con, q) };
    } catch (e) { console.warn(e); return { estado: 'raro', motivo: e.message }; }
  }

  async function limpia({ z, fichas, partes, fotos }, quitar) {
    const f = new Map(fichas), fuera = new Set([...z.keys()].filter(n => /^docProps\/(custom\.xml|thumbnail\.)/i.test(n) || n.startsWith('docMetadata/') || n === 'word/people.xml' || (quitar && DE_NOTAS.test(n))));
    for (const n of deEmpresa(fichas)) {
      const i = /item(\d+)/.exec(n)[1];
      [n, 'customXml/_rels/item' + i + '.xml.rels', 'customXml/itemProps' + i + '.xml'].forEach(k => { if (z.has(k)) fuera.add(k); });
    }
    // Las fechas de los comentarios van también en fichas aparte
    if (!quitar) [...z.keys()].forEach(n => { if (/^word\/commentsExtensible\.xml$/.test(n)) fuera.add(n); });
    if (f.has('docProps/core.xml')) f.set('docProps/core.xml', CAB + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>');
    if (f.has('docProps/app.xml')) f.set('docProps/app.xml', CAB + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>');

    const antes = new Map();
    for (const n of partes) antes.set(n, texto(xml(f.get(n)), !quitar));
    if (quitar) for (const n of partes) { if (!/<w:(ins|del|move|comment|cell|customXml|\w+Change)/.test(f.get(n))) continue; const d = xml(f.get(n)); acepta(d); f.set(n, cierraXml(d)); }

    for (const [n, t] of f) {
      if (n === '[Content_Types].xml') { const d = xml(t); [...d.documentElement.children].forEach(e => { if (e.localName === 'Override' && fuera.has(e.getAttribute('PartName').slice(1))) e.remove(); }); f.set(n, cierraXml(d)); continue; }
      if (n.endsWith('.rels')) {
        const d = xml(t); let toca = false;
        [...d.documentElement.children].forEach(e => {
          const a = e.getAttribute('Target') || '', externo = e.getAttribute('TargetMode') === 'External';
          if (!externo && fuera.has(destino(n, a))) { e.remove(); toca = true; } else if (externo && /\/attachedTemplate$/.test(e.getAttribute('Type'))) { e.remove(); toca = true; } else if (externo && RUTA.test(a)) { e.setAttribute('Target', a.replace(/[#?].*$/, '').replace(/^.*[\\/]/, '') || 'archivo'); toca = true; }
        });
        if (toca) f.set(n, cierraXml(d)); continue;
      }
      if (!n.startsWith('word/')) continue;
      let x = etiquetas(t, e => {
        e = e.replace(/\sw:rsid\w*="[^"]*"/g, '');
        if (/\sw:author="/.test(e)) e = e.replace(/\sw:author="[^"]*"/, ' w:author="Autor"').replace(/\sw:date="[^"]*"/, /^<w:move(From|To)RangeStart/.test(e) ? ' w:date="2000-01-01T00:00:00Z"' : '').replace(/\sw16du:dateUtc="[^"]*"/, '').replace(/\sw:initials="[^"]*"/, ' w:initials="A"');
        if (/^<\w+:(docPr|cNvPr)\b/.test(e)) e = e.replace(/\s(descr|title|name)="([^"]*)"/g, (m, k, v) => RUTA.test(v) ? ' ' + k + '=""' : m);
        return e;
      });
      // Lo que en la página muestra el título o el autor se queda como está, sin volver a buscarlo en la ficha que quitamos
      x = x.replace(/<w(?:15)?:dataBinding\b[^>]*(?:core-properties|extended-properties|metadata\/properties)[^>]*\/>/g, '')
        .replace(/<w:fldSimple\b(?![^>]*w:fldLock)(?=[^>]*w:instr="\s*(?:AUTHOR|TITLE|SUBJECT|KEYWORDS|COMMENTS|DOCPROPERTY|LASTSAVEDBY|CREATEDATE|SAVEDATE|PRINTDATE|EDITTIME|REVNUM|INFO|TEMPLATE)\b)/gi, '<w:fldSimple w:fldLock="true"')
        .replace(/<w:fldChar\b(?![^>]*w:fldLock)(?=[^>]*w:fldCharType="begin"(?:(?!<w:fldChar\b)[\s\S])*?<w:instrText[^>]*>\s*(?:AUTHOR|TITLE|SUBJECT|KEYWORDS|COMMENTS|DOCPROPERTY|LASTSAVEDBY|CREATEDATE|SAVEDATE|PRINTDATE|EDITTIME|REVNUM|INFO|TEMPLATE)\b)/gi, '<w:fldChar w:fldLock="true"');
      if (n === 'word/settings.xml') x = x.replace(/<w:rsids>[\s\S]*?<\/w:rsids>/, '').replace(/<w:rsids\/>/, '').replace(/<w:attachedTemplate\b[^>]*\/>/, '').replace(/<w(?:14|15):docId\b[^>]*\/>/g, '').replace(/<w:mailMerge>[\s\S]*?<\/w:mailMerge>/, '');
      if (x !== t) { xml(x); f.set(n, x); }
    }

    const s = new Map();
    for (const [n, e] of z) {
      if (fuera.has(n)) continue;
      if (f.has(n) && f.get(n) !== fichas.get(n)) s.set(n, await entrada(aBytes(f.get(n))));
      else if (fotos.has(n)) s.set(n, await entrada(fotos.get(n)));
      else s.set(n, e);
    }
    const blob = cierraZip(s);

    // Se vuelve a abrir: tiene que decir lo mismo y no quedar nada de la lista
    const y = abreZip(new Uint8Array(await blob.arrayBuffer()));
    if (y.size !== z.size - fuera.size) falla('faltan partes');
    for (const [n, e] of y) if (suma(await lee(e)) !== e.crc) falla('copia dañada');
    for (const n of partes) if (texto(xml(aTexto(await lee(y.get(n)))), true) !== antes.get(n)) falla('el texto no coincide');
    const r = await mirar(new Uint8Array(await blob.arrayBuffer()));
    const quedan = (r.lleva || []).filter(q => !(q.t === 'Quién comentó o cambió algo' && q.v === 'Autor'));
    if (r.estado === 'raro' || quedan.length || (quitar && (r.cambios || r.comentarios.length || r.borrado.length))) falla('quedan datos: ' + quedan.map(q => q.t).join());
    return blob;
  }

  global.EscudoWord = { mirar, util: { abreZip, lee, suma, entrada, cierraZip, xml, cierraXml, etiquetas, destino, fecha, deFicha, deEmpresa, RUTA, CAB } };
})(window);
