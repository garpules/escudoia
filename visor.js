/* EscudoIA: lee y traduce todos los datos ocultos de una foto. No envía nada a ningún sitio.
   Necesita limpiador.js, que separa el archivo en piezas.
   Uso: const r = await EscudoVisor.leer(bytes)   (con { raw: true } lee tambien los RAW de camara)
   r = { formato, grupos: [{ id, t, datos: [[nombre, valor]] }], lugar, miniatura } o null si no es una foto que sepamos leer. */
(function (global) {
  'use strict';

  const latin = b => { let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return t; };
  const utf8 = b => new TextDecoder().decode(b);
  const corta = (t, n) => { t = String(t).replace(/[\0-\x08\x0b-\x1f]+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const num = (n, d) => Number(n.toFixed(d)).toLocaleString('es-ES', { maximumFractionDigits: d });

  /* ---------- EXIF ---------- */
  const TAM = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8 };
  function leeExif(b) {
    const x = {};
    if (b.length < 8) return x;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), o = latin(b.subarray(0, 2)), le = o === 'II', vistos = new Set();
    if ((o !== 'II' && o !== 'MM') || v.getUint16(2, le) !== 42) return x;
    const uno = (tipo, p) => {
      if (tipo === 3) return v.getUint16(p, le);
      if (tipo === 4) return v.getUint32(p, le);
      if (tipo === 5) { const d = v.getUint32(p + 4, le); return d ? v.getUint32(p, le) / d : NaN; }
      if (tipo === 6) return v.getInt8(p);
      if (tipo === 8) return v.getInt16(p, le);
      if (tipo === 9) return v.getInt32(p, le);
      if (tipo === 10) { const d = v.getInt32(p + 4, le); return d ? v.getInt32(p, le) / d : NaN; }
      return b[p];
    };
    const recorre = (pos, zona) => {
      if (vistos.has(pos) || pos + 2 > b.length) return 0;
      vistos.add(pos);
      const n = v.getUint16(pos, le);
      for (let i = 0; i < n; i++) {
        const e = pos + 2 + i * 12;
        if (e + 12 > b.length) return 0;
        const tag = v.getUint16(e, le), tipo = v.getUint16(e + 2, le), cuenta = v.getUint32(e + 4, le);
        if (zona === 'b' && tag === 0x8769) { recorre(v.getUint32(e + 8, le), 'e'); continue; }
        if (zona === 'b' && tag === 0x8825) { recorre(v.getUint32(e + 8, le), 'g'); continue; }
        const largo = (TAM[tipo] || 0) * cuenta, p = largo <= 4 ? e + 8 : v.getUint32(e + 8, le);
        if (!largo || p + largo > b.length) continue;
        const crudo = b.subarray(p, p + largo);
        x[zona + tag.toString(16)] = tipo === 2 ? utf8(crudo).replace(/\0[\s\S]*$/, '').trim()
          : tipo === 7 || (tipo === 1 && cuenta > 4) ? crudo
          : cuenta === 1 ? uno(tipo, p) : Array.from({ length: Math.min(cuenta, 8) }, (_, k) => uno(tipo, p + k * TAM[tipo]));
      }
      return pos + 2 + n * 12 + 4 <= b.length ? v.getUint32(pos + 2 + n * 12, le) : 0;
    };
    const mini = recorre(v.getUint32(4, le), 'b');
    if (mini) recorre(mini, 'm');
    const a = x.m201, l = x.m202;
    if (a && l && a + l <= b.length && b[a] === 0xff && b[a + 1] === 0xd8) x.miniatura = b.slice(a, a + l);
    return x;
  }

  const fecha = t => { const m = /^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d:\d\d(?::\d\d)?))?/.exec(t); return m && m[1] !== '0000' ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' a las ' + m[4] : '') : ''; };
  const texto = v => typeof v === 'string' ? v : '';
  const numero = v => { const n = Array.isArray(v) ? v[0] : v; return typeof n === 'number' && isFinite(n) ? n : null; };
  const elige = lista => v => lista[numero(v)] || '';
  const conNum = f => v => { const n = numero(v); return n === null ? '' : f(n); };
  const utf16 = v => v instanceof Uint8Array ? new TextDecoder('utf-16le').decode(v.subarray(0, v.length & ~1)).replace(/\0[\s\S]*$/, '') : '';
  const comentario = v => {
    if (!(v instanceof Uint8Array)) return texto(v);
    const c = v.subarray(8), t = latin(v.subarray(0, 7)) === 'UNICODE' ? new TextDecoder(c[0] === 0 ? 'utf-16be' : 'utf-16le').decode(c.subarray(0, c.length & ~1)) : utf8(c);
    return t.replace(/\0/g, '');
  };
  const segundos = conNum(n => n <= 0 ? '' : n < 1 ? '1/' + Math.round(1 / n) + ' de segundo' : num(n, 1) + ' segundos');

  // Clave, nombre y cómo se cuenta. Lo que no está aquí no se enseña con nombre raro: se cuenta al final.
  const CAMPOS = {
    cuando: [['e9003', 'Foto hecha', fecha], ['e9011', 'Zona horaria', texto], ['e9004', 'Pasada a digital', fecha], ['b132', 'Archivo guardado', fecha]],
    aparato: [['b10f', 'Marca', texto], ['b110', 'Modelo', texto], ['ea433', 'Marca del objetivo', texto], ['ea434', 'Objetivo', texto], ['b131', 'Programa', texto], ['b13c', 'Equipo', texto], ['ea431', 'Número de serie de la cámara', texto], ['ea435', 'Número de serie del objetivo', texto], ['ea420', 'Código único de la foto', texto]],
    persona: [['b13b', 'Autor', texto], ['ea430', 'Dueño de la cámara', texto], ['b8298', 'Derechos', texto], ['b10e', 'Descripción', texto], ['e9286', 'Comentario', comentario], ['b9c9b', 'Título', utf16], ['b9c9c', 'Comentario de Windows', utf16], ['b9c9d', 'Autor en Windows', utf16], ['b9c9e', 'Etiquetas', utf16], ['b9c9f', 'Asunto', utf16]],
    ajustes: [
      ['e829a', 'Tiempo de exposición', segundos], ['e829d', 'Apertura', conNum(n => n ? 'f/' + num(n, 1) : '')], ['e8827', 'Sensibilidad', conNum(n => n ? 'ISO ' + n : '')],
      ['e920a', 'Distancia focal', conNum(n => n ? num(n, 1) + ' mm' : '')], ['ea405', 'Equivalente en 35 mm', conNum(n => n ? n + ' mm' : '')], ['ea404', 'Zoom digital', conNum(n => n > 1.05 ? num(n, 1) + ' aumentos' : '')],
      ['e9209', 'Flash', conNum(n => n & 1 ? 'Saltó' : 'No saltó')], ['e9204', 'Compensación de luz', conNum(n => n ? (n > 0 ? '+' : '') + num(n, 1) : '')],
      ['e8822', 'Modo', elige(['', 'Manual', 'Automático', 'Prioridad a la apertura', 'Prioridad a la velocidad', 'Creativo', 'Acción', 'Retrato', 'Paisaje'])],
      ['e9207', 'Medición de la luz', elige(['', 'Media', 'Centro', 'Un punto', 'Varios puntos', 'Toda la escena', 'Parcial'])], ['ea403', 'Balance de blancos', elige(['Automático', 'Manual'])],
      ['ea406', 'Tipo de escena', elige(['', 'Paisaje', 'Retrato', 'Noche'])], ['b112', 'Orientación', elige(['', 'Normal', 'En espejo', 'Girada 180°', 'En espejo, boca abajo', 'En espejo, de lado', 'Girada a la derecha', 'En espejo, de lado', 'Girada a la izquierda'])]
    ]
  };

  function gps(x) {
    const g = (k, ref, max) => {
      const a = x[k]; if (!Array.isArray(a) || !isFinite(a[0])) return null;
      const n = (a[0] + (a[1] || 0) / 60 + (a[2] || 0) / 3600) * (/[SW]/i.test(texto(x[ref])) ? -1 : 1);
      return Math.abs(n) <= max ? n : null;
    };
    const la = g('g2', 'g1', 90), lo = g('g4', 'g3', 180), datos = [];
    const lugar = la !== null && lo !== null && (la || lo) ? { la, lo } : null;
    if (lugar) datos.push(['Coordenadas', la.toFixed(6) + ', ' + lo.toFixed(6)]);
    const alt = numero(x.g6); if (alt !== null && lugar) datos.push(['Altura', num(numero(x.g5) === 1 ? -alt : alt, 0) + ' metros']);
    const dir = numero(x.g11); if (dir !== null) datos.push(['Hacia dónde apuntaba', num(dir, 0) + '° ' + ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'][Math.round(dir / 45) % 8]]);
    if (texto(x.g1d)) { const h = Array.isArray(x.g7) ? ' a las ' + x.g7.slice(0, 2).map(n => String(Math.floor(n)).padStart(2, '0')).join(':') + ' (hora universal)' : ''; const f = fecha(x.g1d); if (f) datos.push(['Hora del satélite', f + h]); }
    return { lugar, datos };
  }

  /* ---------- Textos: IPTC, PNG y XMP ---------- */
  const IPTC = { 5: 'Título', 25: 'Palabra clave', 80: 'Autor', 85: 'Cargo del autor', 90: 'Ciudad', 92: 'Zona', 95: 'Provincia o región', 101: 'País', 105: 'Titular', 110: 'Crédito', 115: 'Fuente', 116: 'Derechos', 120: 'Pie de foto' };
  function leeIptc(b) {
    const r = [], ini = latin(b).indexOf('8BIM\x04\x04');
    if (ini < 0) return r;
    // Nombre del bloque (longitud par), 4 bytes de tamaño y después los campos.
    const nom = b[ini + 6], p0 = ini + 6 + ((nom + 2) & ~1), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (p0 + 4 > b.length) return r;
    let p = p0 + 4; const fin = Math.min(b.length, p + v.getUint32(p0));
    while (p + 5 <= fin && b[p] === 0x1c) {
      const n = v.getUint16(p + 3); if (n & 0x8000) break;
      if (b[p + 1] === 2 && IPTC[b[p + 2]] && n) r.push([IPTC[b[p + 2]], utf8(b.subarray(p + 5, Math.min(p + 5 + n, fin)))]);
      p += 5 + n;
    }
    return r;
  }

  async function infla(b) {
    try {
      const l = new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(), partes = []; let n = 0;
      for (;;) { const { done, value } = await l.read(); if (done) break; partes.push(value); n += value.length; if (n > 1e6) { l.cancel(); break; } }
      return new Uint8Array(await new Blob(partes).arrayBuffer());
    } catch (e) { return new Uint8Array(0); }
  }
  async function textoPng(p) {
    const s = p.datos, c = s.indexOf(0); if (c < 1) return null;
    const clave = latin(s.subarray(0, c));
    if (p.tipo === 'tEXt') return [clave, latin(s.subarray(c + 1))];
    if (p.tipo === 'zTXt') return [clave, latin(await infla(s.subarray(c + 2)))];
    const a = s.indexOf(0, c + 3), z = a < 0 ? -1 : s.indexOf(0, a + 1);
    return z < 0 ? null : [clave, utf8(s[c + 1] ? await infla(s.subarray(z + 1)) : s.subarray(z + 1))];
  }

  const XMP = { 'xmp:CreatorTool': 'Programa', 'xmp:CreateDate': 'Creada', 'xmp:ModifyDate': 'Modificada', 'xmp:MetadataDate': 'Datos cambiados', 'photoshop:DateCreated': 'Fecha', 'photoshop:City': 'Ciudad', 'photoshop:Country': 'País', 'photoshop:Credit': 'Crédito', 'dc:creator': 'Autor', 'dc:title': 'Título', 'dc:description': 'Descripción', 'dc:rights': 'Derechos', 'dc:subject': 'Palabra clave', 'xmp:Rating': 'Puntuación', 'exif:GPSLatitude': 'Latitud', 'exif:GPSLongitude': 'Longitud', 'Iptc4xmpExt:DigitalSourceType': 'Origen declarado' };
  function leeXmp(t) {
    const r = [];
    for (const m of t.match(/<rdf:RDF[\s\S]*?<\/rdf:RDF>/g) || []) {
      const usa = [...new Set([...m.matchAll(/[<\s\/]([\w-]+):[\w-]+/g)].map(k => k[1]))].filter(k => k !== 'xmlns' && k !== 'xml');
      // Se declaran todos los prefijos: algunos quedan definidos fuera del trozo que se lee.
      const raiz = '<r ' + usa.map(k => 'xmlns:' + k + '="urn:' + k + '"').join(' ') + '>' + m.replace(/\sxmlns:[\w-]+=("[^"]*"|'[^']*')/g, '') + '</r>';
      const doc = new DOMParser().parseFromString(raiz, 'text/xml');
      if (doc.querySelector('parsererror')) continue;
      const pon = (n, v) => { v = (v || '').trim(); if (/Date/.test(n)) v = fecha(v) || v; if (v && r.length < 80 && !r.some(d => d[0] === (XMP[n] || n) && d[1] === v)) r.push([XMP[n] || n, v]); };
      for (const e of doc.getElementsByTagName('*')) {
        for (const a of e.attributes) if (!/^(xmlns|rdf|xml):|^xmlns$/.test(a.name)) pon(a.name, a.value);
        if (!e.children.length && e.textContent.trim()) { let q = e; while (q && /^rdf:/.test(q.nodeName)) q = q.parentElement; pon(q && q.nodeName !== 'r' ? q.nodeName : 'Dato', e.textContent); }
      }
    }
    return r;
  }

  /* ---------- Todo junto ---------- */
  function trocea(b, raw) {
    const f = EscudoLimpiador.formato(b);
    if (f) return { f, piezas: EscudoLimpiador.piezas(b) };
    const t = latin(b.subarray(0, 32));
    if (raw && /^(II\*\0|MM\0\*)/.test(t)) return { f: 'RAW', piezas: [{ clase: 'exif', datos: b }] };
    const otro = t.startsWith('GIF8') ? 'GIF' : t.slice(4, 8) === 'ftyp' ? (/avif|avis/.test(t) ? 'AVIF' : /heic|heix|hevc|mif1|msf1|heim|heis/.test(t) ? 'HEIC' : '') : '';
    if (!otro) return null;
    // En estos formatos los bloques se buscan dentro del archivo.
    const todo = latin(b), piezas = [], e = /Exif\0\0(?=II\*\0|MM\0\*)/.exec(todo), x = todo.indexOf('<x:xmpmeta'), z = x < 0 ? -1 : todo.indexOf('</x:xmpmeta>', x);
    if (e) piezas.push({ clase: 'exif', datos: b.subarray(e.index + 6) });
    if (z > 0) piezas.push({ clase: 'xmp', datos: b.subarray(x, z + 12) });
    if (/jumb[\s\S]{0,64}c2pa/.test(todo)) piezas.push({ clase: 'ficha', datos: b.subarray(0, 0) });
    return { f: otro, piezas };
  }

  async function leer(b, op) {
    const a = trocea(b, op && op.raw);
    if (!a) return null;
    const de = c => a.piezas.filter(p => p.clase === c), x = {};
    de('exif').forEach(p => { const e = leeExif(p.datos); for (const k in e) if (!(k in x)) x[k] = e[k]; });
    const grupos = [], pon = (id, t, datos) => {
      const d = datos.map(([n, v]) => [n, corta(v, 400)]).filter(([, v]) => v);
      if (d.length) grupos.push({ id, t, datos: d });
    };
    const campos = g => CAMPOS[g].filter(([k]) => k in x).map(([k, n, f]) => [n, f(x[k])]);
    const g = gps(x);
    pon('lugar', 'Dónde se hizo', g.datos);
    pon('cuando', 'Cuándo se hizo', campos('cuando'));
    pon('aparato', 'Con qué se hizo', campos('aparato'));
    const textos = [];
    for (const p of de('texto')) {
      if (p.tipo) { const t = await textoPng(p); if (t) textos.push(t); }
      else if (p.crudo[1] === 0xfe) textos.push(['Comentario', utf8(p.datos)]);
      else textos.push(...leeIptc(p.datos));
    }
    pon('persona', 'Nombres y textos', [...campos('persona'), ...textos]);
    pon('ajustes', 'Ajustes de la cámara', campos('ajustes'));
    pon('xmp', 'Etiquetas de programas', leeXmp(de('xmp').map(p => utf8(p.datos)).join('')));
    const mas = [];
    if (de('ficha').length) mas.push(['Ficha de origen (C2PA)', 'La lleva. Dice con qué se creó o se editó la imagen.']);
    if (x.e927c) mas.push(['Datos propios del fabricante', num((x.e927c.length || 0) / 1024, 1) + ' KB en un formato que solo entiende la marca de la cámara.']);
    const cola = de('cola');
    if (cola.length) {
      // Samsung cierra con «SEFT» un apunte propio; solo si dentro hay un vídeo es una foto con movimiento.
      const fin = cola[cola.length - 1].datos, dentro = cola.map(p => latin(p.datos)).join('');
      const samsung = latin(fin.subarray(-4)) === 'SEFT';
      mas.push(['Datos añadidos al final', /ftyp(mp4|isom|qt|MSNV|avc1|hvc1)/.test(dentro) ? 'Un vídeo corto: es una foto con movimiento.' : samsung ? 'Un apunte que añaden los móviles Samsung.' : 'Puede ser un vídeo corto u otra versión de la foto.']);
    }
    pon('mas', 'Otras cosas que lleva', mas);
    return { formato: a.f, grupos, lugar: g.lugar, ubicada: !!g.lugar || grupos.some(k => k.id === 'xmp' && k.datos.some(d => d[0] === 'Latitud')), miniatura: x.miniatura || null };
  }

  global.EscudoVisor = { leer };
})(window);
