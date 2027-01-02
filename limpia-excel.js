/* EscudoIA: enseña y quita los datos ocultos de un Excel (.xlsx, .xlsm). Todo dentro del navegador.
   Necesita detector.js, limpiador.js (fotos), limpia-word.js (ZIP y fichas comunes) y borra-excel.js (borrar lo escondido).
   Uso: const r = await EscudoExcel.mirar(bytes)
   r = { estado: 'ok'|'nada'|'firmado'|'viejo'|'binario'|'otro'|'no'|'raro', lleva:[{t,v}], escondido:[{t,v}], comentarios:[{q,t}], avisos:[texto] }
   const blob = await r.limpia({ comentarios: true (quitarlos), mostrar: true (dejar a la vista lo escondido), borrar: true (borrar lo escondido) })
   Con borrar, blob.informe cuenta qué se ha borrado y qué no. Si no se puede, el error lleva `motivo`, escrito para la persona.
   Sin borrar, las celdas no se tocan y al final se comparan una a una. */
(function (global) {
  'use strict';
  const { abreZip, lee, suma, entrada, cierraZip, xml, cierraXml, etiquetas, destino, deFicha, deEmpresa, RUTA, CAB } = global.EscudoWord.util;
  const falla = m => { throw new Error('Excel: ' + m); };
  const aTexto = b => new TextDecoder().decode(b), aBytes = t => new TextEncoder().encode(t);
  const TIPO = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12' };
  const NUBE = /sharepoint\.com|docs\.live\.net|onedrive/i;
  const HOJA = /^xl\/(worksheets|chartsheets|dialogsheets|macrosheets)\/[^/]+\.xml$/;
  const COMENTARIOS = /^xl\/(comments[^/]*|comments\/[^/]+|threadedComments\/[^/]+|persons\/[^/]+)\.xml$/;
  const local = (d, n) => [...d.getElementsByTagNameNS('*', n)];
  const rels = n => n.replace(/([^/]+)$/, '_rels/$1.rels');
  const si = v => v === '1' || v === 'true';
  const cosas = (n, una, varias) => n + ' ' + (n === 1 ? una : varias);
  const atrib = (e, k) => { const m = new RegExp('\\s' + k + '="([^"]*)"').exec(e); return m ? m[1] : null; };
  const letra = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const enlaza = (f, n) => { const t = f.get(rels(n)); return t ? [...xml(t).documentElement.children].map(e => ({ id: e.getAttribute('Id'), tipo: (e.getAttribute('Type') || '').replace(/^.*\//, ''), a: e.getAttribute('Target') || '', externo: e.getAttribute('TargetMode') === 'External' })) : []; };
  // Todo lo que hay en las celdas: referencia, tipo, fórmula y valor. Sirve para comprobar que la copia dice lo mismo.
  function celdas(t) { const s = /<(?:\w+:)?sheetData\b[^>]*>([\s\S]*)<\/(?:\w+:)?sheetData>/.exec(t); return s ? s[1].replace(/<(?:\w+:)?row\b[^>]*>/g, m => '<fila ' + (atrib(m, 'r') || '') + '>') : ''; }

  // Fichas de comentarios: cada programa las pone donde quiere, así que también se mira de qué tipo dicen ser
  function notasDe(z, fichas) {
    const s = new Set([...z.keys()].filter(n => COMENTARIOS.test(n))), t = fichas.get('[Content_Types].xml');
    if (t) local(xml(t), 'Override').forEach(e => { if (/[./](comments|threadedcomments|person)\+xml$/i.test(e.getAttribute('ContentType') || '')) s.add((e.getAttribute('PartName') || '').replace(/^\//, '')); });
    return s;
  }

  // Una nota antigua se dibuja con VML. En el mismo archivo puede haber botones, que no hay que perder.
  // Cada programa escribe las etiquetas con su prefijo (v:shape, ns0:shape): se buscan por lo que son, no por cómo se escriben.
  const ES_NOTA = /ObjectType\s*=\s*["']Note["']/;
  const DIBUJO = 'urn:schemas-microsoft-com:vml', DE_EXCEL = 'urn:schemas-microsoft-com:office:excel';
  function sinNotas(t) {
    let d = null; try { d = xml(t); } catch (e) { return sinNotasSuelto(t); } // algunos dibujos antiguos no son XML correcto
    const datos = [...d.getElementsByTagNameNS(DE_EXCEL, 'ClientData')], notas = datos.filter(e => e.getAttribute('ObjectType') === 'Note'), formas = notas.map(e => e.parentElement);
    if (!notas.length || formas.some(e => !e || e.namespaceURI !== DIBUJO)) falla('notas');
    formas.forEach(e => e.remove());
    return ['shape', 'group', 'rect', 'oval', 'line', 'roundrect', 'polyline', 'curve', 'arc', 'image'].some(n => d.getElementsByTagNameNS(DIBUJO, n).length) ? new XMLSerializer().serializeToString(d.documentElement) : null;
  }
  function sinNotasSuelto(t) {
    const formas = [...t.matchAll(/<v:shape\b[\s\S]*?<\/v:shape>/g)], notas = formas.filter(m => ES_NOTA.test(m[0]));
    if ((t.match(new RegExp(ES_NOTA.source, 'g')) || []).length !== notas.length) falla('notas');
    if (notas.length === (t.match(/<x:ClientData\b/g) || []).length && notas.length === formas.length && !/<v:(group|rect|oval|line|roundrect)\b/.test(t)) return null;
    let r = t; notas.forEach(m => { r = r.replace(m[0], ''); }); return r;
  }

  async function mirar(b) {
    if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11) return { estado: 'viejo' };
    if (b[0] !== 0x50 || b[1] !== 0x4B) return { estado: 'no' };
    try {
      const z = abreZip(b), fichas = new Map();
      if (!z.has('xl/workbook.xml')) return { estado: z.has('xl/workbook.bin') ? 'binario' : [...z.keys()].some(n => /^(word|ppt)\//.test(n)) ? 'otro' : 'no' };
      if ([...z.keys()].some(n => n.startsWith('_xmlsignatures/'))) return { estado: 'firmado' };
      for (const [n, e] of z) if (/\.(xml|rels|vml)$/i.test(n)) {
        const x = await lee(e); if (suma(x) !== e.crc) falla('dañado');
        const t = x[0] === 0xFF || x[0] === 0xFE ? new TextDecoder(x[0] === 0xFF ? 'utf-16le' : 'utf-16be').decode(x) : aTexto(x);
        fichas.set(n, t.replace(/^\uFEFF/, '').replace(/^<\?xml[^>]*encoding="utf-16"[^>]*\?>/i, CAB.trim()));
      }
      const lleva = [], escondido = [], comentarios = [], avisos = [], gente = new Set();
      const pon = (t, v) => { v = String(v || '').replace(/\s+/g, ' ').trim(); if (v) lleva.push({ t, v: v.slice(0, 300) }); };
      deFicha(fichas, pon);

      // El libro y sus hojas
      const L = 'xl/workbook.xml', libro = fichas.get(L), dl = xml(libro), uniones = enlaza(fichas, L), rutas = new Set();
      const quien = local(dl, 'fileSharing')[0]; if (quien && quien.getAttribute('userName')) gente.add(quien.getAttribute('userName'));
      local(dl, 'customWorkbookView').forEach(e => { const v = e.getAttribute('name') || ''; if (!/^Vista \d+$/.test(v)) gente.add(v); });
      local(dl, 'absPath').forEach(e => { const v = e.getAttribute('url'); if (v) rutas.add(v); });
      const hojas = local(dl, 'sheet').filter(e => e.parentElement.localName === 'sheets').map(e => {
        const id = [...e.attributes].find(a => a.localName === 'id' && a.prefix), u = id && uniones.find(x => x.id === id.value);
        return { nombre: e.getAttribute('name'), modo: e.getAttribute('state') || 'visible', f: u && destino(rels(L), u.a) };
      });
      if (!hojas.length || hojas.some(h => !fichas.has(h.f))) falla('hojas');
      for (const h of hojas) {
        const t = fichas.get(h.f), llenas = (t.match(/<(?:\w+:)?(?:v|is)>/g) || []).length;
        if (h.modo !== 'visible') escondido.push({ t: 'Hoja «' + h.nombre + '»', v: (llenas ? cosas(llenas, 'celda con datos', 'celdas con datos') : 'Sin datos en las celdas') + (h.modo === 'veryHidden' ? '. Está tan escondida que Excel no la enseña en el menú.' : '.') });
        const cols = [], filas = (t.match(/<(?:\w+:)?row\b[^>]*>/g) || []).filter(e => si(atrib(e, 'hidden')));
        (t.match(/<(?:\w+:)?col\b[^>]*>/g) || []).forEach(e => { if (si(atrib(e, 'hidden'))) { const a = +atrib(e, 'min'), c = +atrib(e, 'max'); if (a <= 1000) cols.push(a === c ? letra(a) : letra(a) + '-' + (c >= 16384 ? 'final' : letra(c))); } });
        // Solo cuentan si guardan algo: mucha gente esconde las columnas vacías de la derecha
        const conDatos = new Set(); for (const m of t.matchAll(/<(?:\w+:)?c\b([^>]*[^/])>/g)) { const r = /\sr="([A-Z]+)\d+"/.exec(m[1]); if (r) conDatos.add(r[1]); }
        const num = s => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0), usadas = [...conDatos].map(num);
        const utiles = cols.filter(c => { const [a, f] = c.split('-'); const i = num(a), k = f === 'final' ? 16384 : f ? num(f) : i; return usadas.some(x => x >= i && x <= k); });
        let filasUtiles = 0; if (filas.length) for (const m of t.matchAll(/<(?:\w+:)?row\b([^>]*[^/])>([\s\S]*?)<\/(?:\w+:)?row>/g)) if (si(atrib(m[1], 'hidden')) && /<(?:\w+:)?(?:v|is)>/.test(m[2])) filasUtiles++;
        const filtro = /<(?:\w+:)?filterColumn\b/.test(t);
        if (utiles.length) escondido.push({ t: 'Columnas de «' + h.nombre + '»', v: utiles.slice(0, 12).join(', ') + (utiles.length > 12 ? '…' : '') });
        if (filasUtiles) escondido.push({ t: 'Filas de «' + h.nombre + '»', v: cosas(filasUtiles, 'fila con datos', 'filas con datos') + (filtro ? '. Las esconde un filtro.' : '.') });
      }

      // Comentarios y notas
      const personas = new Map(), notas = notasDe(z, fichas);
      for (const [n, t] of fichas) if (/^xl\/persons\//.test(n) || (notas.has(n) && /<(?:\w+:)?personList\b/.test(t))) local(xml(t), 'person').forEach(p => { personas.set(p.getAttribute('id'), p.getAttribute('displayName') || ''); gente.add(p.getAttribute('displayName') || ''); });
      for (const [n, t] of fichas) {
        if (!notas.has(n) || /persons/.test(n)) continue;
        const d = xml(t);
        if (local(d, 'threadedComment').length) local(d, 'threadedComment').forEach(c => comentarios.push({ q: personas.get(c.getAttribute('personId')) || '', t: local(c, 'text').map(x => x.textContent).join('').trim() }));
        else {
          const a = local(d, 'author').map(x => x.textContent.trim());
          a.forEach(x => { if (!/^tc=/.test(x)) gente.add(x); });
          local(d, 'comment').forEach(c => { const q = a[+c.getAttribute('authorId')] || ''; if (/^tc=/.test(q)) return; let s = local(c, 't').filter(x => x.parentElement.localName !== 'rPh').map(x => x.textContent).join('').trim(); if (q && s.startsWith(q + ':')) s = s.slice(q.length + 1).trim(); comentarios.push({ q, t: s }); });
        }
      }

      // Cosas que cuentan quién y dónde
      let historial = false, tablas = 0;
      for (const [n, t] of fichas) {
        if (/^xl\/revisions\//.test(n)) { historial = true; for (const m of t.matchAll(/\s(?:userName|name)="([^"]*)"/g)) if (/revisionHeaders|userNames/.test(n)) gente.add(m[1]); }
        if (/^xl\/pivotCache\/pivotCacheDefinition/.test(n)) { const q = /\srefreshedBy="([^"]*)"/.exec(t); if (q && q[1]) gente.add(q[1]); }
        if (/^xl\/pivotCache\/pivotCacheRecords/.test(n)) tablas++;
        if (n.endsWith('.rels')) { for (const r of enlacesDe(t)) if (r.externo && (RUTA.test(r.a) || (/externalLink/i.test(r.tipo) && NUBE.test(r.a)))) rutas.add(r.a); }
        else if (/^xl\/drawings\//.test(n)) etiquetas(t, e => { if (/^<\w+:cNvPr\b/.test(e)) for (const m of e.matchAll(/\s(?:descr|title|name)="([^"]*)"/g)) if (RUTA.test(m[1])) rutas.add(m[1]); return e; });
      }
      gente.delete(''); gente.delete('Autor');
      if (gente.size) pon('Personas que nombra', [...gente].slice(0, 8).join(' · '));
      if (rutas.size) pon('Carpetas y archivos tuyos', [...rutas].slice(0, 4).map(x => { try { return decodeURIComponent(x); } catch (e) { return x; } }).join(' · '));
      if (historial) pon('Historial de cambios', 'Guarda qué se cambió y quién lo hizo, de cuando se compartió el libro.');
      const imp = new Set();
      for (const [n, e] of z) if (/^xl\/printerSettings\//.test(n)) { const x = await lee(e); let s = ''; for (let i = 0; i + 1 < Math.min(64, x.length); i += 2) { const c = x[i] | x[i + 1] << 8; if (!c) break; s += String.fromCharCode(c); } imp.add(/^[\x20-\x7E\u00A0-\u024F]{3,}$/.test(s) ? s : 'Ajustes de una impresora'); }
      if (imp.size) pon('Impresora', [...imp].slice(0, 4).join(' · '));

      // Fotos, etiquetas y miniatura
      const fotos = new Map(); let sinMirar = 0, ia = false;
      for (const [n, e] of z) if (/^xl\/media\/.+\.(jpe?g|png|webp)$/i.test(n)) {
        try { const r = await global.EscudoLimpiador.limpiar(await lee(e)); if (r.ia) ia = true; if (r.habia.length) fotos.set(n, r.limpia); } catch (err) { console.warn(n, err); sinMirar++; }
      }
      if (fotos.size) pon('Datos de las fotos', fotos.size === 1 ? 'Una foto de dentro guarda datos. A veces son la cámara, la fecha o el lugar.' : fotos.size + ' fotos de dentro guardan datos. A veces son la cámara, la fecha o el lugar.');
      if ([...z.keys()].some(n => n.startsWith('docMetadata/'))) pon('Etiqueta de la empresa', 'Guarda una etiqueta interna que identifica a la organización.');
      if (deEmpresa(fichas).length) pon('Fichas de la empresa', 'Datos internos del sistema donde se guardaba el documento.');
      if ([...z.keys()].some(n => /^docProps\/thumbnail\./i.test(n))) pon('Miniatura', 'Una imagen de la primera hoja, que puede ser de una versión anterior.');

      const hay = r => [...z.keys()].some(n => r.test(n));
      if (tablas) avisos.push('Hay una tabla dinámica. Puede guardar una copia de todos los datos de los que salió, aunque hayas borrado esa hoja. Solo la quitamos si salió de algo escondido y eliges borrarlo.');
      if (hay(/^xl\/externalLinks\//)) avisos.push('Hay fórmulas que usan otro archivo de Excel. Dentro queda una copia de esos valores. No la quitamos. Si la copia limpia pide actualizar enlaces, elige que no.');
      if (hay(/^xl\/(connections\.xml|queryTables\/|model\/)/) || [...fichas].some(([n, t]) => /^customXml\/item\d+\.xml$/.test(n) && /DataMashup/.test(t.slice(0, 400)))) avisos.push('Trae datos de otro sitio, como una base de datos o una web. Puede llevar dentro la dirección. No la quitamos.');
      if (hay(/^xl\/embeddings\//)) avisos.push('Lleva dentro otros archivos, como un Word. No los limpiamos.');
      if (hay(/vbaProject\.bin$/i)) avisos.push('Lleva macros, que son pequeños programas. No las tocamos.');
      if (ia) avisos.push('Una imagen de dentro dice que se hizo con IA. Esa marca la dejamos en su sitio.');
      if (sinMirar) avisos.push(sinMirar === 1 ? 'Hay una imagen que no hemos podido limpiar. Se queda como estaba.' : 'Hay ' + sinMirar + ' imágenes que no hemos podido limpiar. Se quedan como estaban.');
      return { estado: lleva.length || escondido.length || comentarios.length ? 'ok' : 'nada', lleva, escondido, comentarios, avisos, limpia: q => limpia({ z, fichas, fotos, hojas, notas, macros: hay(/vbaProject\.bin$/i) }, q || {}) };
    } catch (e) { console.warn(e); return { estado: 'raro', motivo: e.message }; }
  }
  const enlacesDe = t => [...xml(t).documentElement.children].map(e => ({ tipo: e.getAttribute('Type') || '', a: e.getAttribute('Target') || '', externo: e.getAttribute('TargetMode') === 'External' }));

  async function limpia({ z, fichas, fotos, hojas, notas, macros }, { comentarios, mostrar, borrar }) {
    const f = new Map(fichas), fuera = new Set();
    for (const n of z.keys()) if (/^docProps\/(custom\.xml|thumbnail\.)/i.test(n) || /^(docMetadata|xl\/revisions|xl\/printerSettings)\//.test(n) || (comentarios && notas.has(n))) fuera.add(n);
    for (const n of deEmpresa(fichas)) { const i = /item(\d+)/.exec(n)[1]; [n, 'customXml/_rels/item' + i + '.xml.rels', 'customXml/itemProps' + i + '.xml'].forEach(k => { if (z.has(k)) fuera.add(k); }); }
    // Lo escondido se borra lo primero. Si había comentarios en esas celdas, se van todos.
    let borrado = null;
    if (borrar) {
      borrado = global.EscudoBorra.borra({ f, fuera, z, hojas, util: global.EscudoWord.util });
      if (borrado.info.comentarios && !comentarios) { comentarios = true; for (const n of z.keys()) if (notas.has(n)) fuera.add(n); } else borrado.info.comentarios = false;
    }
    if (comentarios) for (const [n, t] of fichas) if (/\.vml$/i.test(n) && !fuera.has(n) && ES_NOTA.test(t)) {
      const r = sinNotas(t);
      if (r !== null) f.set(n, r); else { fuera.add(n); if (z.has(rels(n))) fuera.add(rels(n)); }
    }
    if (f.has('docProps/core.xml')) f.set('docProps/core.xml', CAB + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>');
    if (f.has('docProps/app.xml')) f.set('docProps/app.xml', CAB + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>');

    // Enlaces: se apuntan los que desaparecen para quitar también quien los usa
    const idsFuera = new Map();
    for (const [n, t] of f) {
      if (fuera.has(n)) continue;
      if (n === '[Content_Types].xml') { const d = xml(t); [...d.documentElement.children].forEach(e => { if (e.localName === 'Override' && fuera.has(e.getAttribute('PartName').slice(1))) e.remove(); }); f.set(n, cierraXml(d)); continue; }
      if (!n.endsWith('.rels')) continue;
      const d = xml(t), ids = new Set(); let toca = false;
      [...d.documentElement.children].forEach(e => {
        const a = e.getAttribute('Target') || '', externo = e.getAttribute('TargetMode') === 'External';
        if (!externo && fuera.has(destino(n, a))) { ids.add(e.getAttribute('Id')); e.remove(); toca = true; }
        else if (externo && (RUTA.test(a) || (/externalLink/i.test(e.getAttribute('Type')) && NUBE.test(a)))) { e.setAttribute('Target', a.replace(/[#?].*$/, '').replace(/^.*(?:[\\/]|%5C)/i, '') || 'archivo'); toca = true; }
      });
      if (toca) f.set(n, cierraXml(d));
      if (ids.size) idsFuera.set(n.replace('_rels/', '').replace(/\.rels$/, ''), ids);
    }

    const nombres = new Set(); // autores de notas, para quitarlos también del principio del texto
    for (const [n, t] of f) {
      if (fuera.has(n) || n.endsWith('.rels') || n === '[Content_Types].xml' || !n.startsWith('xl/')) continue;
      const ids = idsFuera.get(n) || new Set(); let x = t;
      if (n === 'xl/workbook.xml') {
        x = x.replace(/<mc:AlternateContent\b(?:(?!<\/mc:AlternateContent>)[\s\S])*?absPath[\s\S]*?<\/mc:AlternateContent>/g, '').replace(/<x15ac:absPath\b[^>]*\/>/g, '').replace(/<xr:revisionPtr\b[^>]*\/>/g, '')
          .replace(/<(?:\w+:)?fileSharing\b[^>]*>/, e => e.replace(/\suserName="[^"]*"/, ''));
        let vista = 0; x = x.replace(/<(?:\w+:)?customWorkbookView\b[^>]*>/g, e => e.replace(/\sname="[^"]*"/, () => ' name="Vista ' + ++vista + '"'));
        if (mostrar) x = x.replace(/<(?:\w+:)?sheet\b[^>]*>/g, e => e.replace(/\sstate="(?:hidden|veryHidden)"/, ''));
      } else if (HOJA.test(n)) {
        const [antes, resto] = parte(x, 'sheetData');
        const toca = s => etiquetas(s, e => {
          if (/^<(?:\w+:)?legacyDrawing\b/.test(e)) return ids.has(atrib(e, '\\w+:id')) ? '' : e;
          if (/^<(?:\w+:)?pageSetup\b/.test(e) && ids.has(atrib(e, '\\w+:id'))) return e.replace(/\s\w+:id="[^"]*"/, '');
          if (mostrar && /^<(?:\w+:)?col\b/.test(e) && si(atrib(e, 'hidden'))) return e.replace(/\shidden="[^"]*"/, '').replace(/\swidth="0(?:\.0+)?"/, ' width="10"');
          if (mostrar && /^<(?:\w+:)?sheetFormatPr\b/.test(e)) return e.replace(/\szeroHeight="[^"]*"/, '');
          return e;
        });
        x = toca(antes) + (mostrar ? resto.medio.replace(/<(?:\w+:)?row\b[^>]*>/g, e => si(atrib(e, 'hidden')) ? e.replace(/\shidden="[^"]*"/, '').replace(/\sht="0(?:\.0+)?"/, '') : e) : resto.medio) + toca(resto.fin);
        if ([...ids].some(i => x.includes('r:id="' + i + '"'))) falla('enlace suelto');
      } else if (/^xl\/pivotCache\/pivotCacheDefinition/.test(n)) x = etiquetas(x, e => /^<(?:\w+:)?pivotCacheDefinition\b/.test(e) ? e.replace(/\srefreshedBy="[^"]*"/, '').replace(/\srefreshedDate(?:Iso)?="[^"]*"/g, '') : e);
      else if (/^xl\/persons\//.test(n)) x = etiquetas(x, e => /^<(?:\w+:)?person\b/.test(e) ? e.replace(/\sdisplayName="[^"]*"/, ' displayName="Autor"').replace(/\suserId="[^"]*"/, ' userId="Autor"').replace(/\sproviderId="[^"]*"/, ' providerId="None"') : e);
      else if (/^xl\/threadedComments\//.test(n)) x = etiquetas(x, e => e.replace(/\sdT="[^"]*"/, ''));
      else if (notas.has(n)) {
        const d = xml(x), a = local(d, 'author'), q = a.map(e => e.textContent.trim());
        local(d, 'comment').forEach(c => { const v = q[+c.getAttribute('authorId')], p = local(c, 't')[0]; if (v && p && !/^tc=/.test(v) && p.textContent.startsWith(v)) p.textContent = 'Autor' + p.textContent.slice(v.length); });
        a.forEach((e, i) => { if (!/^tc=/.test(q[i])) { nombres.add(q[i]); e.textContent = 'Autor'; } });
        x = cierraXml(d);
      } else if (/^xl\/drawings\/[^/]+\.xml$/.test(n)) x = etiquetas(x, e => /^<\w+:cNvPr\b/.test(e) ? e.replace(/\s(descr|title|name)="([^"]*)"/g, (m, k, v) => RUTA.test(v) ? ' ' + k + '=""' : m) : e);
      if (x !== t) { if (!/\.vml$/i.test(n)) xml(x); f.set(n, x); }
    }

    const s = new Map();
    for (const [n, e] of z) {
      if (fuera.has(n)) continue;
      if (f.has(n) && f.get(n) !== fichas.get(n)) s.set(n, await entrada(aBytes(f.get(n))));
      else if (fotos.has(n)) s.set(n, await entrada(fotos.get(n)));
      else s.set(n, e);
    }
    const blob = cierraZip(s, macros ? TIPO.xlsm : TIPO.xlsx);

    // Se vuelve a abrir: las celdas tienen que ser las mismas y no quedar nada de la lista
    const bytes = new Uint8Array(await blob.arrayBuffer()), y = abreZip(bytes);
    if (y.size !== z.size - fuera.size) falla('faltan partes');
    for (const [n, e] of y) if (suma(await lee(e)) !== e.crc) falla('copia dañada');
    if (!borrado) { for (const h of hojas) if (celdas(aTexto(await lee(y.get(h.f))).replace(/^\uFEFF/, '')) !== celdas(fichas.get(h.f))) falla('las celdas no coinciden'); }
    else { const t = new Map(); for (const [n, e] of y) if (/\.(xml|rels|vml)$/i.test(n)) t.set(n, aTexto(await lee(e)).replace(/^\uFEFF/, '')); global.EscudoBorra.comprueba(t, borrado); }
    const r = await mirar(bytes);
    if (r.estado === 'raro' || r.lleva.length || (comentarios && r.comentarios.length) || (mostrar && r.escondido.length)) falla('quedan datos: ' + (r.lleva || []).map(q => q.t).join());
    if (borrado) {
      const { conserva, titulos, combinadas } = borrado.info, guardadas = hojas.filter(h => conserva.has(h.nombre.toLowerCase()));
      const quedan = r.escondido.filter(x => guardadas.some(h => x.t.endsWith('«' + h.nombre + '»')));
      if (quedan.length !== r.escondido.length && !titulos.length && !combinadas) falla('queda algo escondido');
      blob.informe = { ...borrado.info, conserva: guardadas.map(h => ({ hoja: h.nombre, porque: conserva.get(h.nombre.toLowerCase()) })), quedan };
    }
    return blob;
  }
  // Separa lo de antes, las celdas y lo de después: en las celdas solo se tocan las filas escondidas
  function parte(t, n) {
    const a = t.search(new RegExp('<(?:\\w+:)?' + n + '\\b')), m = new RegExp('</(?:\\w+:)?' + n + '>').exec(t);
    if (a < 0 || !m) return [t, { medio: '', fin: '' }];
    const f = m.index + m[0].length; return [t.slice(0, a), { medio: t.slice(a, f), fin: t.slice(f) }];
  }

  global.EscudoExcel = { mirar };
})(window);
