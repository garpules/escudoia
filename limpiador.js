/* EscudoIA: quita los datos ocultos de una foto (JPG, PNG y WebP) sin volver a comprimirla.
   Copia la imagen tal cual y deja fuera lo demás. Conserva el color, la orientación y,
   si el archivo declara que está hecho con IA, esa marca. No envía nada a ningún sitio.
   Necesita detector.js. Uso: const r = await EscudoLimpiador.limpiar(bytes) */
(function (global) {
  'use strict';

  const latin = b => { let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return t; };
  const bytes = t => Uint8Array.from(t, c => c.charCodeAt(0) & 255);
  const vista = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const une = partes => {
    const r = new Uint8Array(partes.reduce((n, p) => n + p.length, 0)); let i = 0;
    for (const p of partes) { r.set(p, i); i += p.length; }
    return r;
  };

  /* ---------- Leer los datos personales del EXIF ---------- */
  const TAM = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  function leeExif(b) {
    const x = {};
    if (b.length < 8) return x;
    const v = vista(b), o = latin(b.subarray(0, 2));
    if (o !== 'II' && o !== 'MM') return x;
    const le = o === 'II', vistos = new Set();
    if (v.getUint16(2, le) !== 42) return x;
    const recorre = (pos, zona) => {
      if (vistos.has(pos) || pos + 2 > b.length) return 0;
      vistos.add(pos);
      const n = v.getUint16(pos, le);
      for (let i = 0; i < n; i++) {
        const e = pos + 2 + i * 12;
        if (e + 12 > b.length) return 0;
        const tag = v.getUint16(e, le), tipo = v.getUint16(e + 2, le), cuenta = v.getUint32(e + 4, le);
        if (zona === 'base' && tag === 0x8769) { recorre(v.getUint32(e + 8, le), 'exif'); continue; }
        if (zona === 'base' && tag === 0x8825) { recorre(v.getUint32(e + 8, le), 'gps'); continue; }
        const largo = (TAM[tipo] || 0) * cuenta, p = largo <= 4 ? e + 8 : v.getUint32(e + 8, le);
        if (!largo || p + largo > b.length) continue;
        const valor = () => {
          if (tipo === 2) return new TextDecoder().decode(b.subarray(p, p + largo)).replace(/\0[\s\S]*$/, '').trim();
          if (tipo === 3) return v.getUint16(p, le);
          if (tipo === 5 || tipo === 10) return Array.from({ length: Math.min(cuenta, 3) }, (_, k) => v.getUint32(p + k * 8, le) / (v.getUint32(p + k * 8 + 4, le) || 1));
          return true;
        };
        x[zona + tag.toString(16)] = valor();
      }
      return pos + 2 + n * 12 + 4 <= b.length ? v.getUint32(pos + 2 + n * 12, le) : 0;
    };
    const mini = recorre(v.getUint32(4, le), 'base');
    if (mini) { x.miniatura = true; }
    return x;
  }

  /* ---------- Separar el archivo en piezas ---------- */
  // Cada pieza: { clase, datos } donde clase es 'imagen' (se queda) o el tipo de dato oculto.
  function abreJpeg(b) {
    const v = vista(b), piezas = [];
    let p = 2;
    const pon = (clase, a, z, desde) => piezas.push({ clase, crudo: b.subarray(a, z), datos: b.subarray(desde === undefined ? a : desde, z) });
    while (p + 2 <= b.length) {
      if (b[p] !== 0xff) throw new Error('JPEG dañado');
      const m = b[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xd9) { p += 2; break; }
      if (p + 4 > b.length) throw new Error('JPEG dañado');
      const fin = p + 2 + v.getUint16(p + 2);
      if (fin > b.length || fin < p + 4) throw new Error('JPEG dañado');
      const ini = latin(b.subarray(p + 4, Math.min(p + 44, fin)));
      if (m === 0xda) {
        // Los datos de la imagen llegan hasta la siguiente marca que no sea de relleno ni de reinicio.
        let q = fin;
        while (q + 1 < b.length && !(b[q] === 0xff && b[q + 1] !== 0 && b[q + 1] !== 0xff && !(b[q + 1] >= 0xd0 && b[q + 1] <= 0xd7))) q++;
        if (q + 1 >= b.length) q = b.length;
        pon('imagen', p, q); p = q; continue;
      }
      if (m === 0xe0) pon(ini.startsWith('JFIF\0') ? 'cabecera' : 'otros', p, fin);
      else if (m === 0xe1 && ini.startsWith('Exif\0\0')) pon('exif', p, fin, p + 10);
      else if (m === 0xe1 && ini.startsWith('http://ns.adobe.com/x')) pon('xmp', p, fin, p + 4);
      else if (m === 0xe2 && ini.startsWith('ICC_PROFILE\0')) pon('imagen', p, fin);
      else if (m === 0xeb) pon('ficha', p, fin, p + 4);
      else if (m === 0xee && ini.startsWith('Adobe')) pon('imagen', p, fin);
      else if (m === 0xfe || m === 0xed) pon('texto', p, fin, p + 4);
      else if (m >= 0xe1 && m <= 0xef) pon('otros', p, fin);
      else pon('imagen', p, fin);
      p = fin;
    }
    // Detrás del final algunos móviles guardan otra foto, un vídeo o más datos.
    if (p < b.length) pon('cola', p, b.length);
    return piezas;
  }

  const PNG_IMAGEN = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'bKGD', 'pHYs', 'hIST', 'acTL', 'fcTL', 'fdAT']);
  function abrePng(b) {
    const v = vista(b), piezas = [];
    let p = 8;
    while (p + 12 <= b.length) {
      const largo = v.getUint32(p), tipo = latin(b.subarray(p + 4, p + 8)), fin = p + 12 + largo;
      if (fin > b.length) throw new Error('PNG dañado');
      const datos = b.subarray(p + 8, p + 8 + largo);
      const clase = PNG_IMAGEN.has(tipo) ? 'imagen' : tipo === 'eXIf' ? 'exif' : tipo === 'caBX' ? 'ficha'
        : tipo === 'iTXt' && latin(datos.subarray(0, 18)) === 'XML:com.adobe.xmp\0' ? 'xmp' : /^(tEXt|zTXt|iTXt)$/.test(tipo) ? 'texto' : 'otros';
      piezas.push({ clase, tipo, crudo: b.subarray(p, fin), datos });
      p = fin;
      if (tipo === 'IEND') break;
    }
    if (p < b.length) piezas.push({ clase: 'cola', crudo: b.subarray(p), datos: b.subarray(p) });
    return piezas;
  }

  const WEBP_IMAGEN = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
  function abreWebp(b) {
    const v = vista(b), piezas = [], total = Math.min(b.length, 8 + v.getUint32(4, true));
    let p = 12;
    while (p + 8 <= total) {
      const tipo = latin(b.subarray(p, p + 4)), largo = v.getUint32(p + 4, true), fin = p + 8 + largo + (largo & 1);
      if (p + 8 + largo > b.length) throw new Error('WebP dañado');
      let datos = b.subarray(p + 8, p + 8 + largo);
      const clase = WEBP_IMAGEN.has(tipo) ? 'imagen' : tipo === 'EXIF' ? 'exif' : tipo === 'XMP ' ? 'xmp' : tipo === 'C2PA' ? 'ficha' : 'otros';
      if (clase === 'exif' && latin(datos.subarray(0, 6)) === 'Exif\0\0') datos = datos.subarray(6);
      piezas.push({ clase, tipo, crudo: largo & 1 ? une([b.subarray(p, p + 8 + largo), new Uint8Array(1)]) : b.subarray(p, fin), datos });
      p = fin;
    }
    if (total < b.length) piezas.push({ clase: 'cola', crudo: b.subarray(total), datos: b.subarray(total) });
    return piezas;
  }

  function formato(b) {
    if (b[0] === 0xff && b[1] === 0xd8) return 'JPG';
    if (b[0] === 0x89 && latin(b.subarray(1, 4)) === 'PNG') return 'PNG';
    if (latin(b.subarray(0, 4)) === 'RIFF' && latin(b.subarray(8, 12)) === 'WEBP') return 'WebP';
    return null;
  }
  const ABRE = { JPG: abreJpeg, PNG: abrePng, WebP: abreWebp };

  /* ---------- Contar qué lleva ---------- */
  function resume(piezas) {
    const x = {}; let xmp = '';
    piezas.filter(p => p.clase === 'exif').forEach(p => { const e = leeExif(p.datos); for (const k in e) if (!(k in x)) x[k] = e[k]; });
    piezas.filter(p => p.clase === 'xmp').forEach(p => { xmp += new TextDecoder().decode(p.datos); });
    const hay = c => piezas.some(p => p.clase === c), lista = [];
    const texto = k => typeof x[k] === 'string' && x[k] ? x[k] : '';
    const grados = (k, ref) => { const g = x[k]; if (!Array.isArray(g)) return null; const n = g[0] + (g[1] || 0) / 60 + (g[2] || 0) / 3600; return /[SW]/i.test(texto(ref)) ? -n : n; };
    const la = grados('gps2', 'gps1'), lo = grados('gps4', 'gps3');
    const lugar = la !== null && lo !== null && (la || lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180;
    const enXmp = /GPSLatitude/.test(xmp);
    if (lugar || enXmp) lista.push({ id: 'ubicacion', t: 'Ubicación', d: lugar ? 'El punto exacto donde se hizo: ' + la.toFixed(5) + ', ' + lo.toFixed(5) + '.' : 'El lugar donde se hizo la foto.' });
    const f = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d)/.exec(texto('exif9003') || texto('base132'));
    if (f) lista.push({ id: 'fecha', t: 'Fecha y hora', d: f[3] + '/' + f[2] + '/' + f[1] + ' a las ' + f[4] + '.' });
    const marca = texto('base10f'), modelo = texto('base110');
    const aparato = modelo.toLowerCase().startsWith(marca.toLowerCase()) ? modelo : (marca + ' ' + modelo).trim();
    if (aparato) lista.push({ id: 'aparato', t: 'Cámara o teléfono', d: aparato.slice(0, 60) + '.' });
    if (texto('exifa431') || texto('exifa435') || texto('exifa420')) lista.push({ id: 'serie', t: 'Números de identificación', d: 'El número de serie de la cámara o el código único de la foto.' });
    const autor = texto('base13b') || texto('exifa430');
    if (autor) lista.push({ id: 'autor', t: 'Nombre del autor', d: autor.slice(0, 60) + '.' });
    if (texto('base131')) lista.push({ id: 'programa', t: 'Programa usado', d: texto('base131').slice(0, 60) + '.' });
    if (x.miniatura) lista.push({ id: 'miniatura', t: 'Miniatura escondida', d: 'Una copia pequeña que puede enseñar la foto de antes de recortarla.' });
    if (hay('texto')) lista.push({ id: 'texto', t: 'Textos guardados', d: 'Comentarios, títulos o notas de algún programa.' });
    if (hay('cola')) lista.push({ id: 'cola', t: 'Datos añadidos al final', d: 'Algunos teléfonos guardan ahí un vídeo corto u otra versión de la foto.' });
    // Lo que queda por nombrar: solo se dice si de verdad hay algo más que la orientación.
    const resto = xmp || hay('ficha') || hay('otros') || Object.keys(x).some(k => k !== 'base112');
    if (resto) lista.push({ id: 'otros', t: 'Otros datos técnicos', d: 'Ajustes de la foto, historial de edición o etiquetas de programas.' });
    return { lista, giro: x.base112 >= 2 && x.base112 <= 8 ? x.base112 : 1 };
  }

  /* ---------- Escribir lo poco que se añade ---------- */
  const TABLA = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const o of b) c = TABLA[(c ^ o) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const n32 = (n, le) => { const b = new Uint8Array(4); vista(b).setUint32(0, n, le); return b; };
  const trozoPng = (tipo, d) => { const c = une([bytes(tipo), d]); return une([n32(d.length), c, n32(crc(c))]); };
  const trozoWebp = (tipo, d) => une([bytes(tipo), n32(d.length, true), d, new Uint8Array(d.length & 1)]);
  const trozoJpeg = (marca, d) => une([new Uint8Array([0xff, marca, (d.length + 2) >> 8, (d.length + 2) & 255]), d]);
  // EXIF mínimo: solo dice cómo hay que girar la foto.
  const exifGiro = g => new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, g, 0, 0, 0, 0, 0, 0]);
  const xmpIA = mezcla => bytes('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/' + (mezcla ? 'compositeWithTrainedAlgorithmicMedia' : 'trainedAlgorithmicMedia') + '"/></rdf:RDF></x:xmpmeta>');

  function escribe(f, piezas, giro, xmp) {
    if (f === 'JPG') {
      const extra = [];
      if (giro > 1) extra.push(trozoJpeg(0xe1, une([bytes('Exif\0\0'), exifGiro(giro)])));
      if (xmp) extra.push(trozoJpeg(0xe1, une([bytes('http://ns.adobe.com/xap/1.0/\0'), xmp])));
      const cab = piezas.filter(p => p.clase === 'cabecera').slice(0, 1), resto = piezas.filter(p => p.clase !== 'cabecera');
      return une([new Uint8Array([0xff, 0xd8]), ...cab.map(p => p.crudo), ...extra, ...resto.map(p => p.crudo), new Uint8Array([0xff, 0xd9])]);
    }
    if (f === 'PNG') {
      const extra = [];
      if (giro > 1) extra.push(trozoPng('eXIf', exifGiro(giro)));
      if (xmp) extra.push(trozoPng('iTXt', une([bytes('XML:com.adobe.xmp\0\0\0\0\0'), xmp])));
      return une([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), piezas[0].crudo, ...extra, ...piezas.slice(1).map(p => p.crudo)]);
    }
    const partes = piezas.map(p => {
      if (p.tipo !== 'VP8X') return p.crudo;
      const c = p.crudo.slice(); c[8] = (c[8] & ~0x0c) | (giro > 1 ? 8 : 0) | (xmp ? 4 : 0); return c;
    });
    if ((giro > 1 || xmp) && !piezas.some(p => p.tipo === 'VP8X')) throw new Error('WebP sin cabecera ampliada');
    if (giro > 1) partes.push(trozoWebp('EXIF', exifGiro(giro)));
    if (xmp) partes.push(trozoWebp('XMP ', xmp));
    const cuerpo = une([bytes('WEBP'), ...partes]);
    return une([bytes('RIFF'), n32(cuerpo.length, true), cuerpo]);
  }

  /* ---------- Limpiar ---------- */
  async function limpiar(b) {
    const f = formato(b);
    if (!f) return null;
    const piezas = ABRE[f](b), antes = resume(piezas);
    const dice = await EscudoDetector.analizar(b, ''), ia = dice.tipo === 'ia';
    // La ficha de origen solo se queda si es la que declara la IA.
    const fichaIA = ia && /rainedAlgorithmicMedia|compositeSynthetic/.test(piezas.filter(p => p.clase === 'ficha').map(p => latin(p.datos)).join(''));
    const quedan = piezas.filter(p => p.clase === 'imagen' || p.clase === 'cabecera' || (fichaIA && p.clase === 'ficha'));
    let limpia = escribe(f, quedan, antes.giro, null);
    if (ia && (await EscudoDetector.analizar(limpia, '')).tipo !== 'ia')
      limpia = escribe(f, quedan, antes.giro, xmpIA(dice.veredicto === 'Modificada con IA'));
    // Se vuelve a leer el resultado: lo que se dice a la persona sale de aquí, no de lo que creemos haber quitado.
    const despues = resume(ABRE[f](limpia)).lista.filter(x => !(ia && x.id === 'otros'));
    if (despues.length) throw new Error('Han quedado datos: ' + despues.map(x => x.id).join(', '));
    if (ia && (await EscudoDetector.analizar(limpia, '')).tipo !== 'ia') throw new Error('Se ha perdido la marca de IA');
    return { formato: f, limpia, habia: antes.lista, ia, giro: antes.giro };
  }

  global.EscudoLimpiador = { limpiar, formato, piezas: b => ABRE[formato(b)](b) };
})(window);
