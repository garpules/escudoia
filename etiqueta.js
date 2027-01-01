/* EscudoIA: lector de la etiqueta C2PA (credenciales de contenido).
   Lee la etiqueta, comprueba su firma y si la imagen cambió después. No envía nada.
   No mira si quien firma está en la lista oficial de confianza.
   Uso: const r = await EscudoEtiqueta.leer(bytes) */
(function (global) {
  'use strict';

  const utf8 = b => new TextDecoder().decode(b);
  // TextDecoder('latin1') cambia algunos bytes, por eso se convierte a mano.
  const ascii = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; };
  const u32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
  const junta = partes => { const o = new Uint8Array(partes.reduce((n, p) => n + p.length, 0)); let i = 0; partes.forEach(p => { o.set(p, i); i += p.length; }); return o; };
  const iguales = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
  const HUELLAS = { sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' };
  const huella = async (alg, b) => new Uint8Array(await crypto.subtle.digest(HUELLAS[alg], b));

  /* ---------- Sacar la etiqueta del archivo ---------- */
  function deJpeg(b) {
    const grupos = new Map(); let p = 2;
    while (p + 4 <= b.length && b[p] === 0xff) {
      const m = b[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xda || m === 0xd9) break;
      if (m === 1 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
      const largo = (b[p + 2] << 8) | b[p + 3];
      if (largo < 2) break;
      const s = b.subarray(p + 4, p + 2 + largo);
      if (m === 0xeb && s[0] === 0x4a && s[1] === 0x50 && s.length > 16) {
        const n = (s[2] << 8) | s[3], orden = u32(s, 4);
        if (!grupos.has(n)) grupos.set(n, []);
        // Cada trozo repite la cabecera de la caja; solo se guarda la del primero.
        grupos.get(n).push({ orden, d: s.subarray(grupos.get(n).length ? 16 : 8) });
      }
      p += 2 + largo;
    }
    for (const g of grupos.values()) {
      const t = junta(g.sort((a, c) => a.orden - c.orden).map(x => x.d));
      if (esAlmacen(t, 0)) return t;
    }
    return null;
  }
  function dePng(b) {
    for (let p = 8; p + 12 <= b.length;) {
      const largo = u32(b, p), tipo = ascii(b.subarray(p + 4, p + 8));
      if (tipo === 'caBX') return b.subarray(p + 8, p + 8 + largo);
      p += 12 + largo;
    }
    return null;
  }
  function deWebp(b) {
    for (let p = 12; p + 8 <= b.length;) {
      const largo = (b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24)) >>> 0;
      if (ascii(b.subarray(p, p + 4)) === 'C2PA') return b.subarray(p + 8, p + 8 + largo);
      p += 8 + largo + (largo & 1);
    }
    return null;
  }
  const esAlmacen = (b, p) => b.length > p + 24 && ascii(b.subarray(p + 4, p + 8)) === 'jumb' && ascii(b.subarray(p + 12, p + 20)) === 'jumdc2pa';
  // HEIC, AVIF y vídeos: se busca la caja por su principio.
  function buscando(b) {
    for (let p = b.indexOf(0x6a, 4); p > 0; p = b.indexOf(0x6a, p + 1))
      if (b[p + 1] === 0x75 && esAlmacen(b, p - 4)) return b.subarray(p - 4, p - 4 + u32(b, p - 4));
    return null;
  }
  function saca(b) {
    if (b[0] === 0xff && b[1] === 0xd8) return { formato: 'JPG', t: deJpeg(b) };
    const i = ascii(b.subarray(0, 12));
    if (b[0] === 0x89 && i.slice(1, 4) === 'PNG') return { formato: 'PNG', t: dePng(b) };
    if (i.startsWith('RIFF') && i.endsWith('WEBP')) return { formato: 'WebP', t: deWebp(b) };
    if (i.slice(4, 8) === 'ftyp') { const m = ascii(b.subarray(8, 32)); return { formato: /avif|avis/.test(m) ? 'AVIF' : /heic|heix|mif1|msf1|heim/.test(m) ? 'HEIC' : 'vídeo', t: buscando(b), cajas: true }; }
    return null;
  }

  /* ---------- Cajas JUMBF y CBOR ---------- */
  function cajas(b) {
    const r = [];
    for (let p = 0; p + 8 <= b.length;) {
      const largo = u32(b, p) || b.length - p;
      if (largo < 8 || p + largo > b.length) break;
      r.push({ tipo: ascii(b.subarray(p + 4, p + 8)), d: b.subarray(p + 8, p + largo) });
      p += largo;
    }
    return r;
  }
  function abre(d) {
    const c = cajas(d), j = c[0] && c[0].tipo === 'jumd' ? c[0].d : null;
    if (!j || j.length < 17) return { nombre: '', clase: '', dentro: [], crudo: d };
    const fin = j.indexOf(0, 17);
    return { clase: ascii(j.subarray(0, 4)), nombre: j[16] & 2 ? utf8(j.subarray(17, fin < 0 ? j.length : fin)) : '', dentro: c.slice(1), crudo: d };
  }

  function cbor(b) {
    let p = 0, vueltas = 0;
    const FIN = {};
    function numero(a) {
      if (a < 24) return a;
      const n = 1 << (a - 24); if (a > 27 || p + n > b.length) throw new Error('CBOR');
      let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p++];
      return v;
    }
    function uno(hondo) {
      if (hondo > 60 || ++vueltas > 200000 || p >= b.length) throw new Error('CBOR');
      const t = b[p] >> 5, a = b[p++] & 31;
      if (a === 31) {
        if (t === 7) return FIN;
        const r = []; for (let x; (x = uno(hondo + 1)) !== FIN;) r.push(x);
        if (t === 2) return junta(r);
        if (t === 3) return r.join('');
        if (t === 4) return r;
        const o = {}; for (let i = 0; i + 1 < r.length; i += 2) o[r[i]] = r[i + 1]; return o;
      }
      if (t === 7) {
        if (a === 20 || a === 21) return a === 21;
        if (a < 24) return null;
        const q = p, n = numero(a), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        return a === 27 ? v.getFloat64(q) : a === 26 ? v.getFloat32(q) : a === 24 ? n : null;
      }
      const n = numero(a);
      if (t === 0) return n;
      if (t === 1) return -1 - n;
      if (t === 2 || t === 3) { if (p + n > b.length) throw new Error('CBOR'); const s = b.subarray(p, p += n); return t === 2 ? s : utf8(s); }
      if (t === 4) { const r = []; for (let i = 0; i < n; i++) r.push(uno(hondo + 1)); return r; }
      if (t === 5) { const o = {}; for (let i = 0; i < n; i++) { const k = uno(hondo + 1); o[k] = uno(hondo + 1); } return o; }
      return uno(hondo + 1); // las marcas de tipo (tag) no hacen falta
    }
    return uno(0);
  }
  function contenido(c) {
    try {
      for (const d of c.dentro) {
        if (d.tipo === 'cbor') return cbor(d.d);
        if (d.tipo === 'json') return JSON.parse(utf8(d.d));
      }
    } catch (e) { /* una parte ilegible no impide leer las demás */ }
    return null;
  }

  /* ---------- Firma ---------- */
  function der(b, p) {
    let n = b[p + 1], q = p + 2;
    if (n & 128) { const k = n & 127; n = 0; for (let i = 0; i < k; i++) n = n * 256 + b[q++]; }
    if (!(q + n <= b.length)) throw new Error('DER');
    return { tipo: b[p], ini: p, d: q, fin: q + n };
  }
  const hijos = (b, x) => { const r = []; for (let p = x.d; p < x.fin;) { const h = der(b, p); r.push(h); p = h.fin; } return r; };
  const oid = (b, x) => [...b.subarray(x.d, x.fin)].map(n => n.toString(16).padStart(2, '0')).join('');

  function certificado(b) {
    const campos = hijos(b, hijos(b, der(b, 0))[0]);
    if (campos[0].tipo === 0xa0) campos.shift();
    const nombre = {};
    hijos(b, campos[4]).forEach(r => hijos(b, r).forEach(par => { const [k, v] = hijos(b, par); nombre[oid(b, k)] = utf8(b.subarray(v.d, v.fin)); }));
    return { organizacion: nombre['55040a'] || '', nombre: nombre['550403'] || '', clave: b.subarray(campos[5].ini, campos[5].fin) };
  }

  const FIRMAS = { '-7': ['ECDSA', 'SHA-256'], '-35': ['ECDSA', 'SHA-384'], '-36': ['ECDSA', 'SHA-512'], '-37': ['RSA-PSS', 'SHA-256', 32], '-38': ['RSA-PSS', 'SHA-384', 48], '-39': ['RSA-PSS', 'SHA-512', 64], '-8': ['Ed25519'] };
  const CURVAS = { '2a8648ce3d030107': 'P-256', '2b81040022': 'P-384', '2b81040023': 'P-521' };
  const RSA = [0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0];
  const largoDer = n => n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  const cadena = b => junta([new Uint8Array(b.length < 24 ? [0x40 | b.length] : b.length < 256 ? [0x58, b.length] : b.length < 65536 ? [0x59, b.length >> 8, b.length & 255] : [0x5a, b.length >>> 24, (b.length >> 16) & 255, (b.length >> 8) & 255, b.length & 255]), b]);

  async function compruebaFirma(cose, reclamo) {
    const r = { organizacion: '', nombre: '', fecha: null, bien: null };
    if (!Array.isArray(cose) || cose.length < 4) return r;
    const [prot, suelta, , firma] = cose, cab = prot.length ? cbor(prot) : {};
    const cadenaCert = cab['33'] || cab.x5chain || (suelta && (suelta['33'] || suelta.x5chain));
    const cert = Array.isArray(cadenaCert) ? cadenaCert[0] : cadenaCert;
    // La fecha la pone un servicio de sellado: se busca su campo dentro del sello.
    const sello = suelta && (suelta.sigTst2 || suelta.sigTst), val = sello && sello.tstTokens && sello.tstTokens[0] && sello.tstTokens[0].val;
    const f = val && /\x18[\x0f-\x16](\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:\.\d+)?Z/.exec(ascii(val));
    if (f) r.fecha = new Date(Date.UTC(+f[1], f[2] - 1, +f[3], +f[4], +f[5], +f[6]));
    if (!cert) return r;
    try {
      const c = certificado(cert); r.organizacion = c.organizacion; r.nombre = c.nombre;
      const alg = FIRMAS[cab['1']]; if (!alg) return r;
      let clave = c.clave, tipo = { name: alg[0] }, modo = { name: alg[0] };
      const [id, bits] = hijos(clave, der(clave, 0));
      if (alg[0] === 'ECDSA') { tipo.namedCurve = CURVAS[oid(clave, hijos(clave, id)[1])]; modo.hash = alg[1]; }
      if (alg[0] === 'RSA-PSS') {
        // El navegador solo acepta claves RSA con el identificador común.
        const cuerpo = junta([new Uint8Array(RSA), clave.subarray(bits.ini, bits.fin)]);
        clave = junta([new Uint8Array([0x30, ...largoDer(cuerpo.length)]), cuerpo]); tipo.hash = alg[1]; modo.saltLength = alg[2];
      }
      const k = await crypto.subtle.importKey('spki', clave, tipo, false, ['verify']);
      const mensaje = junta([new Uint8Array([0x84, 0x6a]), new TextEncoder().encode('Signature1'), cadena(prot), new Uint8Array([0x40]), cadena(reclamo)]);
      r.bien = await crypto.subtle.verify(modo, k, firma, mensaje);
    } catch (e) { r.bien = null; }
    return r;
  }

  /* ---------- Cada ficha de la etiqueta ---------- */
  async function ficha(m) {
    const partes = m.dentro.filter(c => c.tipo === 'jumb').map(c => abre(c.d));
    const reclamo = partes.find(c => c.clase === 'c2cl' || /^c2pa\.claim/.test(c.nombre));
    const firma = partes.find(c => c.clase === 'c2cs' || c.nombre === 'c2pa.signature');
    const almacen = partes.find(c => c.clase === 'c2as' || c.nombre === 'c2pa.assertions');
    const datos = (reclamo && contenido(reclamo)) || {};
    const lista = (almacen ? almacen.dentro : []).filter(c => c.tipo === 'jumb').map(c => abre(c.d)).map(c => ({ nombre: c.nombre, crudo: c.crudo, datos: contenido(c) }));
    const info = [].concat(datos.claim_generator_info || [])[0];
    const f = { id: m.nombre, programa: (info && info.name) || String(datos.claim_generator || '').split(/[\s(]/)[0].replace(/[_/]+/g, ' ').trim(), partes: lista, intacta: null };
    f.firma = reclamo && firma ? await compruebaFirma(contenido(firma), (reclamo.dentro.find(c => c.tipo === 'cbor') || { d: new Uint8Array(0) }).d) : { bien: null };

    const citas = [].concat(datos.assertions || [], datos.created_assertions || [], datos.gathered_assertions || []);
    let bien = 0;
    for (const c of citas) {
      const parte = lista.find(x => x.nombre === String(c.url || '').split('/').pop()), alg = c.alg || datos.alg || 'sha256';
      if (!parte || !HUELLAS[alg]) continue; // pudo quitarse a propósito y estar permitido
      if (iguales(await huella(alg, parte.crudo), c.hash)) bien++; else { f.intacta = false; break; }
    }
    if (f.intacta !== false && bien) f.intacta = true;
    f.alg = datos.alg || 'sha256';
    f.citadas = citas.map(c => String(c.url || '').split('/').pop());
    return f;
  }

  /* ¿La imagen es la misma que cuando se puso la etiqueta? */
  async function imagenIgual(b, f, largo) {
    const h = f.partes.find(x => x.nombre === 'c2pa.hash.data' && f.citadas.includes(x.nombre)), d = h && h.datos;
    if (!d || !d.hash || !HUELLAS[d.alg || f.alg]) return { estado: null };
    const fuera = (d.exclusions || []).slice().sort((x, y) => x.start - y.start), trozos = [];
    let p = 0, total = 0;
    for (const e of fuera) {
      if (!(e.start >= p) || !(e.length >= 0)) return { estado: null };
      trozos.push(b.subarray(p, e.start)); p = e.start + e.length; total += e.length;
    }
    trozos.push(b.subarray(p));
    const igual = iguales(await huella(d.alg || f.alg, junta(trozos)), d.hash);
    return { estado: igual, parcial: igual && total > largo * 1.05 + 4096 };
  }

  /* ---------- Pasos en español ---------- */
  const ORIGEN = {
    trainedAlgorithmicMedia: ['ia', 'Se creó con IA'], compositeWithTrainedAlgorithmicMedia: ['parte', 'Se cambió o se completó una parte con IA'],
    compositeSynthetic: ['parte', 'Se juntaron partes y alguna es artificial'],
    digitalCapture: ['camara', 'Se hizo con una cámara'], computationalCapture: ['camara', 'Se hizo con la cámara de un móvil, que mezcla varias tomas'], compositeCapture: ['camara', 'Se juntaron varias fotos de cámara'],
    negativeFilm: ['otro', 'Se pasó a digital desde un negativo'], positiveFilm: ['otro', 'Se pasó a digital desde una diapositiva'], print: ['otro', 'Se pasó a digital desde papel'],
    digitalCreation: ['otro', 'Se hizo con un programa, sin decir que se usara IA'], digitalArt: ['otro', 'Se hizo con un programa, sin decir que se usara IA'], humanEdits: ['otro', 'La cambió una persona'], minorHumanEdits: ['otro', 'La retocó una persona'],
    algorithmicMedia: ['otro', 'La hizo un programa sin IA generativa'], dataDrivenMedia: ['otro', 'Se hizo a partir de datos'], screenCapture: ['otro', 'Es una captura de pantalla'], virtualRecording: ['otro', 'Se grabó en un mundo virtual'], composite: ['otro', 'Se juntaron varias imágenes']
  };
  const ACCION = {
    'c2pa.created': 'Se creó', 'c2pa.opened': 'Se abrió en un programa', 'c2pa.placed': 'Se metió otra imagen dentro', 'c2pa.edited': 'Se cambió algo, sin decir qué',
    'c2pa.edited.metadata': 'Se cambiaron los datos escritos', 'c2pa.color_adjustments': 'Se cambiaron la luz o los colores', 'c2pa.adjustedColor': 'Se cambiaron la luz o los colores', 'c2pa.enhanced': 'Se mejoró la imagen', 'c2pa.cropped': 'Se recortó', 'c2pa.resized': 'Se cambió de tamaño', 'c2pa.resized.proportional': 'Se cambió de tamaño',
    'c2pa.orientation': 'Se giró', 'c2pa.filtered': 'Se puso un filtro', 'c2pa.drawing': 'Se dibujó encima', 'c2pa.converted': 'Se pasó a otro formato', 'c2pa.transcoded': 'Se pasó a otro formato', 'c2pa.repackaged': 'Se volvió a guardar', 'c2pa.published': 'Se publicó', 'c2pa.removed': 'Se quitó una parte', 'c2pa.deleted': 'Se borró una parte', 'c2pa.trimmed': 'Se acortó', 'c2pa.addedText': 'Se añadió texto', 'c2pa.redacted': 'Se ocultó un dato de la etiqueta', 'c2pa.unknown': 'Se hizo un cambio que no se explica'
  };
  const corta = t => String(t).slice(0, 80);

  function pasos(f) {
    const r = [], origenes = [];
    f.partes.filter(x => /^c2pa\.actions/.test(x.nombre) && x.datos && Array.isArray(x.datos.actions)).forEach(x => x.datos.actions.forEach(a => {
      const marca = /synthid|watermark/i.test((a.description || '') + ' ' + (a.action || ''));
      const clave = String(a.digitalSourceType || '').split('/').pop(), o = ORIGEN[clave], crear = a.action === 'c2pa.created';
      if (o && !marca) origenes.push({ tipo: o[0], crear });
      let t = marca ? 'Se añadió una marca de agua invisible' + (/synthid/i.test(a.description || '') ? ' (SynthID)' : '')
        : o && crear ? o[1] : o && o[0] === 'ia' ? 'Se cambió con IA' : o && o[0] === 'parte' ? o[1]
        : ACCION[a.action] || 'Otro paso: «' + corta(String(a.action).replace(/^c2pa\./, '')) + '»';
      const con = a.softwareAgent && (a.softwareAgent.name || (typeof a.softwareAgent === 'string' ? a.softwareAgent : ''));
      r.push({ t, con: con ? corta(con) : '' });
    }));
    return { r, origenes };
  }

  /* ---------- Todo junto ---------- */
  const limpio = (x, hondo) => x instanceof Uint8Array ? '(' + x.length + ' bytes)' : Array.isArray(x) ? x.slice(0, 200).map(y => limpio(y, hondo + 1)) : x && typeof x === 'object' ? hondo > 12 ? '…' : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, limpio(v, hondo + 1)])) : x;

  async function leer(b) {
    const s = b.length > 12 ? saca(b) : null;
    if (!s) return { estado: 'error' };
    if (!s.t || !esAlmacen(s.t, 0)) {
      const m = /provenance\s*=\s*["'](https?:\/\/[^"']{5,300})["']/.exec(ascii(b.subarray(0, 1048576)));
      return { estado: 'no', formato: s.formato, fuera: m ? m[1] : '' };
    }
    if (u32(s.t, 0) > s.t.length) return { estado: 'rota', formato: s.formato }; // el archivo está cortado
    const fichas = [];
    for (const c of abre(cajas(s.t)[0] ? cajas(s.t)[0].d : s.t.subarray(8)).dentro) if (c.tipo === 'jumb') fichas.push(await ficha(abre(c.d)));
    if (!fichas.length) return { estado: 'rota', formato: s.formato };
    const ultima = fichas[fichas.length - 1];
    const imagen = s.cajas ? { estado: null } : await imagenIgual(b, ultima, s.t.length);
    const historia = [], origenes = [];
    fichas.forEach(f => { const p = pasos(f); origenes.push(...p.origenes); p.r.forEach(x => { const a = historia[historia.length - 1]; if (!a || a.t !== x.t || a.con !== x.con) historia.push(x); }); });
    const hay = t => origenes.some(o => o.tipo === t);
    const dice = !hay('ia') && !hay('parte') ? hay('camara') ? 'camara' : 'otro'
      : origenes.some(o => o.tipo === 'ia' && o.crear) && !origenes.some(o => o.crear && o.tipo !== 'ia') && !hay('parte') && !historia.some(h => h.t === ACCION['c2pa.placed']) ? 'ia' : 'parte';
    const obra = ultima.partes.find(x => /CreativeWork/.test(x.nombre) && x.datos), autor = obra && [].concat(obra.datos.author || []).map(a => a && a.name).filter(Boolean).join(', ');
    return {
      estado: 'si', formato: s.formato, dice, historia, imagen, autor: autor ? corta(autor) : '',
      intacta: fichas.some(f => f.intacta === false || f.firma.bien === false) ? false : ultima.firma.bien && ultima.intacta ? true : null,
      firma: { quien: ultima.firma.organizacion || ultima.firma.nombre || '', fecha: ultima.firma.fecha }, programa: corta(ultima.programa), fichas: fichas.length,
      tecnico: fichas.map(f => ({ ficha: f.id, programa: f.programa, firmante: f.firma.organizacion || f.firma.nombre || null, fecha: f.firma.fecha || null, firma_correcta: f.firma.bien, datos_intactos: f.intacta, contenido: Object.fromEntries(f.partes.map(p => [p.nombre, limpio(p.datos, 0)])) }))
    };
  }

  global.EscudoEtiqueta = { leer };
})(window);
