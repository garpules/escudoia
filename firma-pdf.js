/* EscudoIA: busca firmas digitales en un PDF y comprueba si el documento cambió desde entonces. Todo dentro del navegador.
   Necesita cambios-pdf.js?v=3 (EscudoPDF). Uso: const r = await EscudoFirma.mirar(bytes)  → null si no es un PDF
   r = { hueco, firmas:[{ sello, estado:'bien'|'mal'|'duda', motivo, nombre, entidad, emisor, propia, fecha, caducado, antigua, despues:''|'sello'|'firma'|'algo', fin }] }
   «bien» = los bytes firmados son los mismos y la firma cuadra con su certificado. NO dice si el certificado es de fiar. */
(function (global) {
  'use strict';
  const texto = b => new TextDecoder('windows-1252').decode(b);
  const iguales = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const une = l => { const r = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of l) { r.set(x, p); p += x.length; } return r; };

  /* ASN.1: { t: etiqueta, v: contenido, todo: bytes completos, h: hijos } */
  function nodo(b, p, hondo) {
    if (p + 2 > b.length || hondo > 40) throw new Error('ASN.1 cortado');
    const ini = p, t = b[p++]; if ((t & 31) === 31) throw new Error('ASN.1 raro');
    let n = b[p++], h = null;
    if (n === 128) { // longitud abierta: acaba en 00 00
      h = []; const c = p; while (b[p] || b[p + 1]) { const x = nodo(b, p, hondo + 1); h.push(x); p = x.fin; if (p + 1 >= b.length) throw new Error('ASN.1 cortado'); }
      return { t, h, v: b.subarray(c, p), fin: p + 2, todo: b.subarray(ini, p + 2) };
    }
    if (n > 128) { let k = n - 128; if (k > 4) throw new Error('ASN.1 enorme'); n = 0; while (k--) n = n * 256 + b[p++]; }
    if (p + n > b.length) throw new Error('ASN.1 cortado');
    const v = b.subarray(p, p + n);
    if (t & 32) { h = []; for (let q = p; q < p + n;) { const x = nodo(b, q, hondo + 1); if (x.fin > p + n) throw new Error('ASN.1 roto'); h.push(x); q = x.fin; } }
    return { t, h, v, fin: p + n, todo: b.subarray(ini, p + n) };
  }
  const lee = b => nodo(b, 0, 0);
  const octetos = n => n.h ? une(n.h.map(octetos)) : n.v; // puede venir a trozos
  const oid = n => { const r = []; let x = 0; for (const c of n.v) { x = x * 128 + (c & 127); if (c < 128) { r.push(x); x = 0; } } const a = Math.min(2, Math.floor(r[0] / 40)); return [a, r[0] - a * 40, ...r.slice(1)].join('.'); };
  const cadena = n => n.t === 30 ? new TextDecoder('utf-16be').decode(n.v) : n.t === 12 ? new TextDecoder().decode(n.v) : texto(n.v);
  const cuando = n => { const s = texto(n.v), m = (n.t === 23 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/).exec(s); if (!m) return null; const a = n.t === 23 ? +m[1] + (+m[1] < 50 ? 2000 : 1900) : +m[1]; return Date.UTC(a, m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)); };

  const RESUMEN = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' };
  const RSA = { '1.2.840.113549.1.1.5': 'SHA-1', '1.2.840.113549.1.1.11': 'SHA-256', '1.2.840.113549.1.1.12': 'SHA-384', '1.2.840.113549.1.1.13': 'SHA-512' };
  const EC = { '1.2.840.10045.4.1': 'SHA-1', '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384', '1.2.840.10045.4.3.4': 'SHA-512' };
  const CURVA = { '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66] };
  class Duda extends Error {}
  const resume = async (h, b) => { if (!h) throw new Duda('resumen'); return new Uint8Array(await crypto.subtle.digest(h, b)); };

  function nombre(n) { const r = {}; for (const g of n.h) for (const p of g.h) { const k = oid(p.h[0]); if (!(k in r)) r[k] = cadena(p.h[1]).trim(); } return { cn: r['2.5.4.3'] || [r['2.5.4.42'], r['2.5.4.4']].filter(Boolean).join(' ') || '', o: r['2.5.4.10'] || '' }; }
  function certificado(n) {
    const t = n.h[0].h, i = t[0].t === 0xA0 ? 1 : 0; let ski = null;
    const ext = t.find(x => x.t === 0xA3); if (ext) for (const e of ext.h[0].h) if (oid(e.h[0]) === '2.5.29.14') ski = lee(octetos(e.h[e.h.length - 1])).v;
    return { serie: t[i].v, emisor: t[i + 2], desde: cuando(t[i + 3].h[0]), hasta: cuando(t[i + 3].h[1]), sujeto: t[i + 4], clave: t[i + 5], ski };
  }

  async function verifica(cert, alg, resumenFirma, firma, datos) {
    const a = oid(alg.h[0]), k = cert.clave, tipo = oid(k.h[0].h[0]), s = crypto.subtle;
    if (tipo === '1.2.840.10045.2.1') {
      const c = CURVA[oid(k.h[0].h[1])], h = EC[a] || RESUMEN[a] || resumenFirma; if (!c || !h) throw new Duda('curva');
      const rs = lee(firma).h, r = new Uint8Array(c[1] * 2);
      rs.forEach((x, i) => { let v = x.v; while (v.length > c[1] && !v[0]) v = v.subarray(1); if (v.length > c[1] || i > 1) throw new Error('firma rota'); r.set(v, c[1] * (i + 1) - v.length); });
      return s.verify({ name: 'ECDSA', hash: h }, await s.importKey('spki', k.todo, { name: 'ECDSA', namedCurve: c[0] }, false, ['verify']), r, datos);
    }
    if (tipo !== '1.2.840.113549.1.1.1') throw new Duda('clave');
    if (a === '1.2.840.113549.1.1.10') {
      let h = 'SHA-1', sal = 20; if (alg.h[1] && alg.h[1].h) for (const x of alg.h[1].h) { if (x.t === 0xA0) h = RESUMEN[oid(x.h[0].h[0])]; if (x.t === 0xA2) sal = x.h[0].v.reduce((n, y) => n * 256 + y, 0); }
      if (!h) throw new Duda('resumen');
      return s.verify({ name: 'RSA-PSS', saltLength: sal }, await s.importKey('spki', k.todo, { name: 'RSA-PSS', hash: h }, false, ['verify']), firma, datos);
    }
    const h = RSA[a] || (a === '1.2.840.113549.1.1.1' && resumenFirma); if (!h) throw new Duda('método');
    return s.verify('RSASSA-PKCS1-v1_5', await s.importKey('spki', k.todo, { name: 'RSASSA-PKCS1-v1_5', hash: h }, false, ['verify']), firma, datos);
  }

  /* Un paquete de firma (CMS) contra los bytes que dice firmar */
  async function comprueba(cms, rango, sub, f) {
    const raiz = lee(cms); if (oid(raiz.h[0]) !== '1.2.840.113549.1.7.2') throw new Duda('paquete');
    const p = raiz.h[1].h[0].h, dentro = p[2], certs = p.filter(x => x.t === 0xA0).flatMap(x => x.h).filter(x => x.t === 48).map(certificado);
    const firmantes = p[p.length - 1].h; if (!firmantes.length) throw new Duda('sin firmante');
    const q = firmantes[0].h, quien = q[1];
    const c = certs.find(x => quien.t === 48 ? iguales(x.emisor.todo, quien.h[0].todo) && iguales(x.serie, quien.h[1].v) : x.ski && iguales(x.ski, quien.v));
    const resumenAlg = RESUMEN[oid(q[2].h[0])], conAtr = q[3].t === 0xA0, atr = conAtr ? q[3] : null, alg = q[conAtr ? 4 : 3], firma = octetos(q[conAtr ? 5 : 4]);
    const da = k => { const x = atr && atr.h.find(y => oid(y.h[0]) === k); return x && x.h[1].h[0]; };
    if (c) { const s = nombre(c.sujeto), e = nombre(c.emisor); Object.assign(f, { nombre: s.cn || s.o, entidad: s.o === s.cn ? '' : s.o, emisor: e.cn && e.o && !e.cn.includes(e.o) ? e.cn + ' (' + e.o + ')' : e.cn || e.o, propia: iguales(c.sujeto.todo, c.emisor.todo) }); }
    const h = da('1.2.840.113549.1.9.5'); if (h) f.hora = cuando(h);
    if (!c) throw new Duda('sin certificado');

    // 1. ¿Los bytes del PDF son los que se firmaron?
    const contenido = dentro.h[1] ? octetos(dentro.h[1].h[0]) : null; let firmado = rango;
    if (contenido) {
      firmado = contenido;
      if (sub === 'ETSI.RFC3161' || oid(dentro.h[0]) === '1.2.840.113549.1.9.16.1.4') {
        const t = lee(contenido).h, m = t[2].h; f.sello = true; f.hora = cuando(t[4]);
        if (!iguales(m[1].v, await resume(RESUMEN[oid(m[0].h[0])], rango))) return false;
      } else if (sub === 'adbe.pkcs7.sha1') { if (!iguales(contenido, await resume('SHA-1', rango))) return false; f.antigua = true; }
      else if (contenido.length && !iguales(contenido, rango)) throw new Duda('contenido');
    }
    if (resumenAlg === 'SHA-1') f.antigua = true;
    if (f.hora && c.hasta) f.caducado = f.hora > c.hasta || f.hora < c.desde;
    // 2. ¿La firma cuadra con el certificado?
    if (!atr) return verifica(c, alg, resumenAlg, firma, firmado);
    const md = da('1.2.840.113549.1.9.4'); if (!md) throw new Duda('sin resumen');
    if (!iguales(octetos(md), await resume(resumenAlg, firmado))) return false;
    const orden = atr.todo.slice(); orden[0] = 0x31;
    return verifica(c, alg, resumenAlg, firma, orden);
  }

  async function mirar(b) {
    const doc = await global.EscudoPDF.mirar(b); if (!doc) return null;
    const s = texto(b), firmas = [], re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
    for (let m; (m = re.exec(s));) {
      const [a, n, c, d] = m.slice(1).map(Number), f = { sello: false, estado: 'duda', motivo: '', nombre: '', entidad: '', emisor: '', propia: false, fecha: '', caducado: false, antigua: false, despues: '', fin: c + d };
      const ini = s.lastIndexOf(' obj', m.index), fin = s.indexOf('endobj', m.index), dic = s.slice(Math.max(0, ini), fin < 0 ? m.index + 40000 : fin);
      const sub = (/\/SubFilter\s*\/([\w.]+)/.exec(dic) || [])[1] || '';
      if (!n && !c && !d) continue; // plantilla sin rellenar
      firmas.push(f);
      // Lo único que puede quedar fuera es la propia firma, y tiene que estar dentro de este mismo objeto
      const fuera = s[n] !== '<' && s[n - 1] === '<' && s[c] === '>' ? 1 : 0, hueco = s.slice(n - fuera, c + fuera), hex = /^\s*<([0-9A-Fa-f\s]*)>\s*$/.exec(hueco);
      if (a !== 0 || c < n || c + d > b.length || !hex || n < ini || (fin >= 0 && c > fin)) { f.estado = 'mal'; f.motivo = c + d > b.length && a === 0 ? 'cortado' : 'fuera'; f.fin = 0; continue; }
      try {
        const h = hex[1].replace(/\s+/g, ''), cms = new Uint8Array(h.length >> 1); for (let i = 0; i < cms.length; i++) cms[i] = parseInt(h.substr(i * 2, 2), 16);
        if (sub === 'adbe.x509.rsa_sha1' || !cms.some(x => x)) throw new Duda('tipo');
        f.estado = await comprueba(cms, une([b.subarray(0, n), b.subarray(c, c + d)]), sub, f) ? 'bien' : 'mal'; if (f.estado === 'mal') f.motivo = 'cambio';
      } catch (e) { f.estado = 'duda'; f.motivo = e instanceof Duda ? e.message : 'leer'; if (!(e instanceof Duda)) console.warn('Firma sin comprobar', e); }
      const hora = f.hora ? new Date(f.hora) : null, t = hora ? { texto: hora.toLocaleString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) } : /\/M\s*\((D:[^)]{8,30})\)/.test(dic) ? global.EscudoPDF.util.fecha(/\/M\s*\((D:[^)]{8,30})\)/.exec(dic)[1]) : null;
      f.fecha = t ? t.texto : ''; delete f.hora;
      // Lo que se guardó después de esta firma
      if (s.slice(f.fin).trim()) {
        const g = doc.guardados.filter(x => x.fin > f.fin + 4), raro = !g.length || s.slice(g[g.length - 1].fin).trim() || g.some(x => x.paginas || x.nuevas || x.notas || x.campos || !(x.firma || x.sello));
        f.despues = raro ? 'algo' : g.some(x => x.firma) ? 'firma' : 'sello';
      }
    }
    // ¿Hay una casilla para firmar que sigue vacía? Solo se mira si no hay ninguna firma.
    return { firmas, hueco: !firmas.length && doc.casillaFirma, protegido: /\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(s) };
  }
  global.EscudoFirma = { mirar };
})(window);
