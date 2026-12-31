/* EscudoIA: comprueba los números de una factura. Todo dentro del navegador.
   EscudoFactura.iban(texto) → { ok, motivo, pais, codigo, limpio, bonito }
   EscudoFactura.nif(texto)  → { ok, motivo, tipo, limpio }
   EscudoFactura.sumas({ base, iva, retencion, total }) → { ok, debe, falta, tipo }  (en céntimos por dentro)
   EscudoFactura.leer(bytes) → { estado:'ok'|'sintexto'|'protegido'|'no', cuentas:[iban], nifs:[nif] }  (usa pdfjs.js, de Mozilla)
   Un número bien escrito NO dice de quién es la cuenta. */
(function (global) {
  'use strict';
  // País: letras del IBAN, nombre y largo total
  const PAISES = Object.fromEntries('ES España 24|AD Andorra 24|AT Austria 20|BE Bélgica 16|BG Bulgaria 22|CH Suiza 21|CY Chipre 28|CZ Chequia 24|DE Alemania 22|DK Dinamarca 18|EE Estonia 20|FI Finlandia 18|FR Francia 27|GB Reino_Unido 22|GI Gibraltar 23|GR Grecia 27|HR Croacia 21|HU Hungría 28|IE Irlanda 22|IS Islandia 26|IT Italia 27|LI Liechtenstein 21|LT Lituania 20|LU Luxemburgo 20|LV Letonia 21|MC Mónaco 27|MT Malta 31|NL Países_Bajos 18|NO Noruega 15|PL Polonia 28|PT Portugal 25|RO Rumanía 24|SE Suecia 24|SI Eslovenia 19|SK Eslovaquia 24|SM San_Marino 27|VA Vaticano 22|AE Emiratos_Árabes_Unidos 23|AL Albania 28|BA Bosnia_y_Herzegovina 20|BR Brasil 29|CR Costa_Rica 22|DO República_Dominicana 28|GE Georgia 22|GT Guatemala 28|IL Israel 23|MD Moldavia 24|ME Montenegro 22|MK Macedonia_del_Norte 19|RS Serbia 22|SA Arabia_Saudí 24|SV El_Salvador 28|TN Túnez 24|TR Turquía 26|UA Ucrania 29|XK Kosovo 20'.split('|').map(x => { const [c, n, l] = x.split(' '); return [c, { nombre: n.replace(/_/g, ' '), largo: +l }]; }));
  const limpia = t => String(t || '').normalize('NFKC').toUpperCase().replace(/[\s.\-–—/_]/g, '');

  function iban(t) {
    const s = limpia(t).replace(/^IBAN:?/, ''), codigo = s.slice(0, 2), p = PAISES[codigo], r = { ok: false, motivo: '', pais: p ? p.nombre : '', codigo, limpio: s, bonito: s.replace(/(.{4})(?=.)/g, '$1 ') };
    if (!s) return { ...r, motivo: 'vacio' };
    if (/^\d{20}$/.test(s)) return { ...r, codigo: '', motivo: 'viejo' };
    if (/[*•X]{3,}/.test(s)) return { ...r, motivo: 'tapado' };
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return { ...r, motivo: 'forma' };
    if (!p) return { ...r, motivo: 'pais' };
    if (s.length !== p.largo) return { ...r, motivo: 'largo', sobra: s.length - p.largo };
    let n = 0; for (const c of s.slice(4) + s.slice(0, 4)) n = (c >= 'A' ? n * 100 + c.charCodeAt(0) - 55 : n * 10 + +c) % 97;
    if (n !== 1) return { ...r, motivo: 'control' };
    if (codigo === 'ES') { // España lleva además dos cifras de control propias
      if (!/^\d+$/.test(s.slice(2))) return { ...r, motivo: 'forma' };
      const P = [1, 2, 4, 8, 5, 10, 9, 7, 3, 6], d = x => { const k = 11 - [...x].reduce((a, c, i) => a + +c * P[i], 0) % 11; return k === 11 ? 0 : k === 10 ? 1 : k; };
      if (s.slice(12, 14) !== '' + d('00' + s.slice(4, 12)) + d(s.slice(14))) return { ...r, motivo: 'control' };
    }
    return { ...r, ok: true };
  }

  function nif(t) {
    const s = limpia(t).replace(/^(NIF|CIF|NIE|DNI|VAT):?/, '').replace(/^ES(?=[A-Z0-9]{9}$)/, ''), r = { ok: false, motivo: '', tipo: '', limpio: s }, L = 'TRWAGMYFPDXBNJZSQVHLCKE';
    if (!s) return { ...r, motivo: 'vacio' };
    let m = /^([XYZ]?)(\d{7,8})([A-Z])$/.exec(s);
    if (m && (m[1] ? m[2].length === 7 : m[2].length === 8)) { r.tipo = m[1] ? 'persona extranjera' : 'persona'; const ok = L[+((m[1] ? 'XYZ'.indexOf(m[1]) : '') + m[2]) % 23] === m[3]; return { ...r, ok, motivo: ok ? '' : 'control' }; }
    m = /^([A-HJ-NP-SUVW])(\d{7})([0-9A-J]|[A-Z])$/.exec(s);
    if (!m) return { ...r, motivo: 'forma' };
    if (/[KLM]/.test(m[1])) { r.tipo = 'persona'; const ok = L[+m[2] % 23] === m[3] || control(m[2], m[1], m[3]); return { ...r, ok, motivo: ok ? '' : 'control' }; }
    r.tipo = { A: 'sociedad anónima', B: 'sociedad limitada', F: 'cooperativa', G: 'asociación o fundación', E: 'comunidad de bienes', H: 'comunidad de propietarios', J: 'sociedad civil', N: 'entidad extranjera', P: 'ayuntamiento u otra entidad local', Q: 'organismo público', R: 'entidad religiosa', S: 'administración pública', U: 'unión temporal de empresas', W: 'sucursal de una empresa extranjera' }[m[1]] || 'entidad';
    const ok = control(m[2], m[1], m[3]); return { ...r, ok, motivo: ok ? '' : 'control' };
  }
  function control(n, tipo, c) {
    let s = 0; [...n].forEach((x, i) => { if (i % 2) s += +x; else { const d = +x * 2; s += d > 9 ? d - 9 : d; } }); const k = (10 - s % 10) % 10;
    if (/[NPQRSWKLM]/.test(tipo)) return c === 'JABCDEFGHI'[k]; // estas terminan siempre en letra
    if (/[ABEH]/.test(tipo)) return c === '' + k;
    return c === '' + k || c === 'JABCDEFGHI'[k];
  }

  // «1.234,56», «1234.56», «1,234.56 €» → céntimos. null si no se entiende
  function dinero(t) {
    let s = String(t == null ? '' : t).normalize('NFKC').replace(/[€\s'’]|EUR/gi, '').replace('−', '-'); if (!s) return null;
    if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
    const menos = s[0] === '-'; if (menos) s = s.slice(1);
    const c = s.lastIndexOf(','), p = s.lastIndexOf('.'), k = Math.max(c, p); let ent = s, dec = '';
    if (k >= 0) { const tras = s.length - k - 1, unico = s.indexOf(s[k]) === k, dos = c >= 0 && p >= 0; if ((dos && unico) || (unico && tras !== 3)) { ent = s.slice(0, k); dec = s.slice(k + 1); } }
    if (dec.length > 2 && /[^0]/.test(dec.slice(2)) && dec.length > 4) return null;
    const v = Math.round(+(ent.replace(/[.,]/g, '') || 0) * 100 + +('0.' + (dec || 0)) * 100); return Number.isFinite(v) ? (menos ? -v : v) : null;
  }
  function sumas(x) {
    const b = dinero(x.base), i = dinero(x.iva), t = dinero(x.total), r = x.retencion ? dinero(x.retencion) : 0;
    if (b === null || i === null || t === null || r === null) return null;
    const debe = b + i - Math.abs(r), tipo = b ? Math.round(i / b * 1000) / 10 : 0;
    return { ok: Math.abs(debe - t) <= 2, debe, falta: t - debe, tipo, normal: !b || [21, 10, 4, 0].some(q => Math.abs(i - b * q / 100) <= Math.max(2, Math.abs(b) * 0.0005)) };
  }

  /* Busca cuentas y NIF en un texto */
  function busca(texto) {
    const T = texto.normalize('NFKC').replace(/[\u00AD\u200B-\u200D\uFEFF]/g, ''), cuentas = new Map(), nifs = new Map();
    const re = /(^|[^A-Z0-9])([A-Z]{2}[ .\-]?\d[ ]?\d)(?=((?:[\s.\-]{0,3}[A-Z0-9]){10,40}))/gi;
    for (let m; (m = re.exec(T));) {
      const cod = m[2].slice(0, 2).toUpperCase(), p = PAISES[cod]; if (!p) continue;
      const todo = limpia(m[2] + m[3]), junto = /IBAN|CUENTA/i.test(T.slice(Math.max(0, m.index - 40), m.index + 2)), corto = /^ES\d+/.exec(todo);
      if (junto && corto && corto[0].length > 17 && corto[0].length < 24) { cuentas.set(corto[0], iban(corto[0])); continue; }
      if (todo.length < p.largo) continue;
      const c = iban(todo.slice(0, p.largo)), cerca = /IBAN|CUENTA|C\/C|CCC|ACCOUNT|TRANSFER|PAGO|BANCO|BANK/i.test(T.slice(Math.max(0, m.index - 60), m.index + 2));
      // Una mal escrita solo cuenta si está junto a la palabra «cuenta» o tiene toda la pinta
      if (c.ok || (cerca && !/[a-z]/.test(m[2] + m[3].slice(0, p.largo)) && (cod !== 'ES' || /^ES\d{22}$/.test(c.limpio)))) cuentas.set(c.limpio, c);
    }
    const rn = /(^|[^A-Z0-9])((?:ES[\s\-]?)?(?:\d{2}\.?\d{3}\.?\d{3}[\s\-]?[A-Z]|[XYZ][\s\-]?\d{7}[\s\-]?[A-Z]|[A-HJ-NP-SUVW][\s\-]?\d{2}\.?\d{3}\.?\d{2}[\s\-]?[0-9]|[A-HJ-NP-SUVW][\s\-]?\d{7}[\s\-]?[A-J0-9]))(?![A-Z0-9])/gi;
    for (let m; (m = rn.exec(T));) {
      rn.lastIndex = m.index + m[0].length;
      const n = nif(m[2]), cerca = /(N\.?I\.?F|C\.?I\.?F|N\.?I\.?E|D\.?N\.?I|VAT|FISCAL)[^A-Z0-9]{0,6}$/i.test(T.slice(Math.max(0, m.index - 30), m.index + m[1].length));
      if (n.motivo === 'forma') continue;
      if (cerca || (n.ok && !/\s/.test(m[2]))) nifs.set(n.limpio, n);
    }
    return { cuentas: [...cuentas.values()], nifs: [...nifs.values()] };
  }

  let motor = null;
  const lector = () => motor || (motor = import('./pdfjs.js').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('pdfjs-ayudante.js', document.baseURI).href; return m; }).catch(e => { motor = null; throw e; }));
  async function leer(b) {
    const nada = { cuentas: [], nifs: [] };
    if (!new TextDecoder('latin1').decode(b.subarray(0, 1024)).includes('%PDF')) return { ...nada, estado: 'no' };
    const m = await lector(); let d;
    try { d = await m.getDocument({ data: b.slice(), useSystemFonts: true, enableXfa: false, verbosity: 0 }).promise; } catch (e) { return { ...nada, estado: e.name === 'PasswordException' ? 'protegido' : 'no' }; }
    try {
      let t = '';
      for (let i = 1; i <= Math.min(d.numPages, 40); i++) {
        const p = await d.getPage(i), c = await p.getTextContent(); let y = null, x = null;
        for (const q of c.items) { if (q.str === undefined) continue; // un hueco grande en la misma línea separa dos datos
          if (y !== null && Math.abs(q.transform[5] - y) < 2 && x !== null && q.transform[4] - x > 25) t += ' | '; t += q.str + (q.hasEOL ? '\n' : ''); if (q.str) { y = q.transform[5]; x = q.transform[4] + q.width; } }
        for (const a of await p.getAnnotations()) if (a.fieldValue && typeof a.fieldValue === 'string') t += '\n' + a.fieldValue;
        t += '\n'; p.cleanup();
      }
      return t.replace(/\s/g, '').length < 10 ? { ...nada, estado: 'sintexto' } : { ...busca(t), estado: 'ok' };
    } finally { d.loadingTask.destroy(); }
  }
  global.EscudoFactura = { iban, nif, dinero, sumas, busca, leer };
})(window);
