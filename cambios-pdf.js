/* EscudoIA: busca señales de cambios en un PDF. Todo dentro del navegador.
   Uso: const r = await EscudoPDF.mirar(bytes)  → null si no es un PDF
   r = { nivel, titulo, nota, avisos:[texto], senales:[{t,d}], datos:[{t,v}], versiones:[{t,fin}] }
   Un PDF se puede guardar «añadiendo al final»: entonces la versión anterior sigue dentro, hasta el byte `fin`. */
(function (global) {
  'use strict';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const aTexto = b => new TextDecoder('windows-1252').decode(b); // un carácter por byte: las posiciones coinciden
  const TOPE = 60 * 1024 * 1024; // máximo que se descomprime en total

  async function infla(b, resto) {
    const partes = []; let n = 0;
    try {
      const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(), l = ds.readable.getReader();
      w.write(b).catch(() => {}); w.close().catch(() => {});
      for (;;) { const { done, value } = await l.read(); if (done) break; partes.push(value); n += value.length; if (n > resto) { l.cancel().catch(() => {}); break; } }
    } catch (e) { /* bytes de más al final o datos rotos: vale lo leído */ }
    const s = new Uint8Array(n); let p = 0;
    for (const x of partes) { s.set(x, p); p += x.length; }
    return s;
  }

  /* Contenido de un «stream» que empieza tras el diccionario situado en `ini`. */
  function flujo(s, b, ini) {
    const st = s.indexOf('stream', ini);
    if (st < 0) return null;
    let p = st + 6;
    if (b[p] === 13) p++;
    if (b[p] === 10) p++;
    const dic = s.slice(ini, st), l = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dic);
    let fin = l ? p + +l[1] : -1;
    if (fin < 0 || fin > b.length || !/^\s*endstream/.test(s.substr(fin, 14))) fin = s.indexOf('endstream', p);
    return fin < 0 ? null : { dic, datos: b.subarray(p, fin) };
  }

  /* Cada vez que el archivo se guardó: posición, final y si añade algo. */
  function secciones(s, base) {
    const lin = /\/Linearized[\s\S]{0,300}/.exec(s.slice(base, base + 1500)), largo = lin && /\/L\s+(\d+)/.exec(lin[0]);
    const primera = largo && +largo[1] <= s.length - base ? +largo[1] + base : 0; // un PDF «rápido para web» trae dos partes de origen
    const lista = [], re = /startxref\s+(\d+)\s*(?:%%EOF[ \t]*(?:\r\n|\r|\n)?)?/g;
    for (let m; (m = re.exec(s));) {
      const fin = m.index + m[0].length;
      if (primera && fin < primera - 8) continue;
      const cab = [+m[1] + base, +m[1]].map(o => s.substr(o, 60)).find(x => /^\s*(xref\b|\d+\s+\d+\s+obj\b)/.test(x));
      if (!cab) continue;
      const vacia = /^\s*xref\s+0\s+0\s+trailer/.test(cab); // Word añade siempre una parte vacía: no es un cambio
      if (vacia && lista.length) { lista[lista.length - 1].fin = fin; continue; }
      lista.push({ pos: m.index, fin });
    }
    return lista;
  }

  /* Texto de un valor PDF: (literal) o <hexadecimal>. */
  function cadena(s, b, p) {
    while (/\s/.test(s[p])) p++;
    const o = [];
    if (s[p] === '<' && s[p + 1] !== '<') {
      const h = s.slice(p + 1, s.indexOf('>', p)).replace(/[^0-9a-f]/gi, '');
      for (let i = 0; i < h.length; i += 2) o.push(parseInt((h.substr(i, 2) + '0').slice(0, 2), 16));
    } else if (s[p] === '(') {
      let hondo = 1; p++;
      for (; p < b.length && o.length < 2000; p++) {
        let c = b[p];
        if (c === 92) {
          const e = s[++p], oct = /^[0-7]{1,3}/.exec(s.substr(p, 3));
          if (oct) { o.push(parseInt(oct[0], 8) & 255); p += oct[0].length - 1; continue; }
          if (e === '\r') { if (s[p + 1] === '\n') p++; continue; }
          if (e === '\n') continue;
          const k = 'nrtbf'.indexOf(e); o.push(k >= 0 ? [10, 13, 9, 8, 12][k] : b[p]); continue;
        }
        if (c === 40) hondo++;
        if (c === 41 && !--hondo) break;
        o.push(c);
      }
    } else return '';
    const u = new Uint8Array(o);
    const t = u[0] === 254 && u[1] === 255 ? new TextDecoder('utf-16be').decode(u.subarray(2)) : u[0] === 239 && u[1] === 187 ? new TextDecoder().decode(u) : aTexto(u);
    return t.replace(/[\u0000-\u001f]+/g, ' ').trim();
  }

  function fecha(t) {
    let m = /^(?:D:)?(\d{4})(\d\d)(\d\d)(?:(\d\d)(\d\d)(\d\d)?)?\s*(?:(Z)|([+-])(\d\d)'?(\d\d)?)?/.exec(t || '') ||
      /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?)?(?:(Z)|([+-])(\d\d):?(\d\d))?/.exec(t || '');
    if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31 || +m[1] < 1985) return null;
    const local = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    const zona = m[7] ? 0 : m[8] ? (m[8] === '-' ? -1 : 1) * (+m[9] * 60 + +(m[10] || 0)) : null;
    return { local, utc: zona === null ? null : local - zona * 60000, texto: +m[3] + ' de ' + MESES[m[2] - 1] + ' de ' + m[1] + (m[4] ? ', ' + m[4] + ':' + m[5] + (zona === 0 ? ' (hora universal)' : '') : '') };
  }
  const resta = (a, b) => a.utc !== null && b.utc !== null ? a.utc - b.utc : a.local - b.local;

  // Primero los más concretos. e = sirve para cambiar PDF; d = diseño; c = se imprimió o convirtió; o = oficina
  const PROGRAMAS = [
    [/modified using itext/i, 'e', 'iText'], [/ilovepdf/i, 'e', 'iLovePDF'], [/smallpdf/i, 'e', 'Smallpdf'], [/sejda|sambox/i, 'e', 'Sejda o PDFsam'], [/pdfescape/i, 'e', 'PDFescape'],
    [/pdfelement|wondershare/i, 'e', 'PDFelement'], [/foxit (?!.*(creator|printer))/i, 'e', 'Foxit'], [/pdf-xchange (?!.*(printer|standard|lite))/i, 'e', 'PDF-XChange'], [/nitro/i, 'e', 'Nitro'],
    [/pdffiller/i, 'e', 'pdfFiller'], [/dochub/i, 'e', 'DocHub'], [/xodo/i, 'e', 'Xodo'], [/stirling/i, 'e', 'Stirling PDF'], [/pdf24/i, 'e', 'PDF24'], [/pypdf|pikepdf|pdftk|qpdf|pymupdf|mupdf/i, 'e', 'un programa que retoca PDF'],
    [/adobe acrobat(?! (distiller|pdfmaker))/i, 'e', 'Adobe Acrobat'],
    [/photoshop/i, 'd', 'Photoshop'], [/\bgimp\b/i, 'd', 'GIMP'], [/canva\b/i, 'd', 'Canva'], [/illustrator/i, 'd', 'Illustrator'], [/inkscape/i, 'd', 'Inkscape'], [/coreldraw/i, 'd', 'CorelDRAW'], [/affinity/i, 'd', 'Affinity'], [/^draw$/i, 'd', 'LibreOffice Draw'],
    [/google docs/i, 'o', 'Google Docs'], [/microsoft.{0,3} word|\bword\b.*microsoft|pdfmaker.*word/i, 'o', 'Word'], [/microsoft.{0,3} excel|pdfmaker.*excel/i, 'o', 'Excel'], [/microsoft.{0,3} powerpoint/i, 'o', 'PowerPoint'], [/^writer$/i, 'o', 'LibreOffice Writer'], [/^calc$/i, 'o', 'LibreOffice Calc'],
    [/skia\/pdf/i, 'c', 'un navegador o un móvil Android'], [/quartz/i, 'c', 'un iPhone o un Mac'], [/print to pdf/i, 'c', 'la impresora PDF de Windows'], [/ghostscript/i, 'c', 'un programa que convierte PDF'], [/pdfcreator|cutepdf|dopdf/i, 'c', 'una impresora PDF']
  ];
  const programa = t => { const p = t && PROGRAMAS.find(x => x[0].test(t)); return p ? { clase: p[1], nombre: p[2] } : null; };

  async function mirar(b) {
    const base = aTexto(b.subarray(0, 1024)).indexOf('%PDF-');
    if (base < 0) return null;
    const s = aTexto(b);
    let partes = secciones(s, base);
    const roto = !partes.length;
    if (roto) partes = [{ pos: s.length, fin: s.length }];
    const cifrado = /\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(s);

    // Objetos: número → definiciones en orden { s, b, p, sec }
    const objetos = new Map(), textos = partes.map(() => []);
    const seccion = p => { const i = partes.findIndex(x => p < x.fin); return i < 0 ? partes.length - 1 : i; };
    const anota = (n, o) => { if (!objetos.has(n)) objetos.set(n, []); objetos.get(n).push(o); };
    partes.forEach((x, i) => textos[i].push(s.slice(i ? partes[i - 1].fin : 0, x.fin)));
    const re = /(?:^|[\s>])(\d{1,8})\s+\d{1,5}\s+obj\b/g;
    let gasto = 0;
    for (let m; (m = re.exec(s));) {
      const p = m.index + m[0].length, sec = seccion(p);
      anota(+m[1], { s, b, p, sec });
      if (!cifrado && gasto < TOPE && /^\s*<<(?:(?!stream|endobj)[\s\S]){0,400}\/ObjStm\b/.test(s.substr(p, 460))) {
        const f = flujo(s, b, p), pri = f && /\/First\s+(\d+)/.exec(f.dic);
        if (!pri || !/FlateDecode/.test(f.dic)) continue;
        const d = await infla(f.datos, TOPE - gasto), t = aTexto(d), nums = t.slice(0, +pri[1]).trim().split(/\s+/).map(Number);
        gasto += d.length; textos[sec].push(t.slice(+pri[1]));
        for (let k = 0; k + 1 < nums.length; k += 2) anota(nums[k], { s: t, b: d, p: +pri[1] + nums[k + 1], fin: k + 3 < nums.length ? +pri[1] + nums[k + 3] : t.length, sec });
      }
    }
    const cuerpo = o => { if (o.fin) return o.s.slice(o.p, o.fin); const f = o.s.indexOf('endobj', o.p); return o.s.slice(o.p, Math.min(f < 0 ? o.s.length : f, o.p + 60000)); };
    const ultimo = n => { const l = objetos.get(n); return l && l[l.length - 1]; };
    const busca = (re2) => { let r = null; for (const t of textos) for (const x of t) for (const m of x.matchAll(re2)) r = +m[1]; return r; };

    // Ficha del documento
    const nInfo = busca(/\/Info\s+(\d+)\s+\d+\s+R/g), fichas = nInfo === null || cifrado ? [] : objetos.get(nInfo) || [];
    const campo = (o, k) => { if (!o) return ''; const c = cuerpo(o), m = new RegExp('/' + k + '\\s*(?=[(<])').exec(c); return m ? cadena(o.s, o.b, o.p + m.index + m[0].length) : ''; };
    let xmp = '';
    if (!cifrado) for (const l of objetos.values()) for (const o of l) {
      const c = o.s.substr(o.p, 1500);
      if (!/\/Type\s*\/Catalog\b/.test(c.split('endobj')[0])) continue;
      const m = /\/Metadata\s+(\d+)\s+\d+\s+R/.exec(cuerpo(o)), q = m && ultimo(+m[1]), f = q && !q.fin && flujo(q.s, q.b, q.p);
      if (f) xmp = new TextDecoder().decode(/FlateDecode/.test(f.dic) ? await infla(f.datos, 4e6) : f.datos);
    }
    const x = k => { const m = new RegExp(k + '\\s*=\\s*["\']([^"\']*)["\']|<' + k + '[^>]*>\\s*(?:<rdf:\\w+>\\s*<rdf:li[^>]*>)?([^<]*)<').exec(xmp); return m ? (m[1] || m[2] || '').replace(/&amp;/g, '&').trim() : ''; };
    const ini = fichas[0], fin = fichas[fichas.length - 1];
    const hecho = fecha(campo(ini, 'CreationDate')) || fecha(x('xmp:CreateDate')), otroHecho = fecha(campo(fin, 'CreationDate')), xHecho = fecha(x('xmp:CreateDate'));
    const cambiado = fecha(campo(fin, 'ModDate')) || fecha(x('xmp:ModifyDate'));
    const nombres = [...new Set([campo(ini, 'Creator'), campo(ini, 'Producer'), campo(fin, 'Creator'), campo(fin, 'Producer'), x('xmp:CreatorTool'), x('pdf:Producer')].filter(Boolean))];
    const progs = []; nombres.forEach(n => { const p = programa(n); if (p && !progs.some(q => q.nombre === p.nombre)) progs.push(p); });

    // Qué se añadió cada vez que se volvió a guardar
    const conContenido = new Set();
    textos.forEach(t => t.forEach(y => { for (const m of y.matchAll(/\/Contents\s*(\[[^\]]{0,4000}\]|\d+\s+\d+\s+R)/g)) for (const q of m[1].matchAll(/(\d+)\s+\d+\s+R/g)) conContenido.add(+q[1]); }));
    const dibujo = c => ((/\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(c) || [])[1] || '').replace(/\s+/g, ' ');
    const tipos = [];
    for (let i = 1; i < partes.length; i++) {
      const t = textos[i].join('\n'), q = { firma: /\/ByteRange\s*\[/.test(t), sello: /\/DSS\b|\/VRI\b/.test(t) };
      q.notas = /\/Subtype\s*\/(Text|Highlight|Ink|FreeText|Underline|StrikeOut|Squiggly|Stamp|Square|Circle|Line|Polygon|Caret)\b/.test(t);
      q.campos = !q.firma && /\/FT\s*\/(Tx|Btn|Ch)\b/.test(t);
      for (const [n, l] of objetos) {
        const aqui = l.filter(o => o.sec === i); if (!aqui.length) continue;
        const antes = l.filter(o => o.sec < i).pop();
        if (antes && conContenido.has(n)) q.paginas = true; // el dibujo de una página que ya estaba
        const hoja = aqui.map(cuerpo).find(c => /\/Type\s*\/Page\b(?!s)/.test(c));
        if (!hoja) continue;
        if (!antes) q.nuevas = true;
        else if (dibujo(cuerpo(antes)) !== dibujo(hoja)) q.paginas = true; // la página usa otro dibujo
      }
      tipos.push(q);
    }
    const alguno = k => tipos.some(q => q[k]), firmas = tipos.filter(q => q.firma).length || (/\/ByteRange\s*\[\s*\d/.test(s) ? 1 : 0);
    const soloFirma = tipos.length && tipos.every(q => (q.firma || q.sello) && !q.paginas && !q.nuevas && !q.notas && !q.campos);
    let trasFirma = false; { let visto = /\/ByteRange\s*\[/.test(textos[0].join('\n')); for (const q of tipos) { if (q.firma) visto = true; else if (visto && !q.sello) trasFirma = true; } }

    const senales = [], avisos = [];
    const lapso = hecho && cambiado ? resta(cambiado, hecho) : 0, masTarde = lapso > 120000;
    // Si el último guardado coincide con la hora de la firma, ese guardado es la propia firma
    const horas = firmas && !cifrado ? [...s.matchAll(/\/M\s*\((D:[^)]{8,30})\)/g)].map(m => fecha(m[1])).filter(Boolean) : [];
    const alFirmar = masTarde && horas.some(h => Math.abs(resta(cambiado, h)) < 600000);
    if (alguno('paginas') || alguno('nuevas')) senales.push({ t: alguno('nuevas') && !alguno('paginas') ? 'Se añadieron páginas' : 'Cambió el contenido de alguna página', d: 'Se guardó encima del original. No sabemos si cambió una letra, una imagen o algo que no se ve. Compara las dos versiones.' });
    if (alguno('notas')) senales.push({ t: 'Se añadieron notas o dibujos', d: 'Alguien puso comentarios, subrayados, texto o sellos encima del documento.' });
    if (alguno('campos')) senales.push({ t: 'Se rellenó o se tocó un formulario', d: 'Es normal en solicitudes y contratos.' });
    if (tipos.length && !soloFirma && !senales.length) senales.push({ t: 'Hay algo añadido al final', d: 'El archivo tiene ' + partes.length + ' partes guardadas una detrás de otra.' });
    if (firmas) senales.push({ t: 'Lleva una firma digital', d: trasFirma ? 'Se añadió algo después de firmar. Puede ser otra firma o un sello, pero ábrelo con Adobe Acrobat Reader para comprobarlo.' : 'No comprobamos si es válida. Ábrelo con Adobe Acrobat Reader y mira el panel de firmas.' });
    if (masTarde) senales.push({ t: 'Se guardó después de hacerlo', d: 'Se hizo el ' + hecho.texto + ' y se guardó otra vez el ' + cambiado.texto + '. ' + (alFirmar ? 'Coincide con la hora de la firma.' : 'Puede ser por un cambio, una firma o por hacerlo más ligero.') });
    const edita = progs.filter(p => p.clase === 'e');
    edita.forEach(p => senales.push({ t: 'Pasó por ' + p.nombre, d: 'Sirve para cambiar un PDF, pero también para juntarlo, comprimirlo o firmarlo. No sabemos qué se hizo.' }));
    progs.filter(p => p.clase === 'd').forEach(p => senales.push({ t: 'Pasó por ' + p.nombre, d: 'Es un programa de diseño, normal en folletos, carteles y formularios. En una nómina o un recibo del banco es más raro: pregunta a quien lo hizo.' }));
    progs.filter(p => p.clase === 'o').forEach(p => senales.push({ t: 'Se hizo con ' + p.nombre, d: 'Es muy normal, también en documentos oficiales. No dice nada malo ni bueno.' }));
    if (!progs.some(p => p.clase !== 'c')) progs.filter(p => p.clase === 'c').forEach(p => senales.push({ t: 'Se guardó con ' + p.nombre, d: 'Al imprimir o convertir se crea un PDF nuevo. Si hubo cambios antes, aquí ya no se ven.' }));

    const ahora = Date.now() + 864e5;
    if (hecho && cambiado && lapso < -864e5) avisos.push('La fecha del último guardado es anterior a la de creación. Eso no cuadra: alguna está mal o se cambió.');
    if ((hecho && hecho.local > ahora) || (cambiado && cambiado.local > ahora)) avisos.push('Tiene una fecha que todavía no ha llegado. El reloj estaba mal o alguien la cambió.');
    const otra = [xHecho, otroHecho].find(f => f && hecho && Math.abs(resta(f, hecho)) > 1.5 * 864e5);
    if (otra) avisos.push('Guarda dos fechas de creación distintas: ' + hecho.texto + ' y ' + otra.texto + '.');
    if (cifrado) avisos.push('Este PDF está protegido, así que no podemos leer sus fechas ni sus programas.');
    if (roto) avisos.push('El archivo parece incompleto o reparado, así que podemos haber pasado algo por alto.');

    const contenido = alguno('paginas') || alguno('nuevas');
    let nivel, titulo, nota;
    if (contenido) { nivel = 'cambiado'; titulo = 'Se cambió después de hacerlo'; nota = 'El archivo guarda señales claras. Eso no quiere decir que haya engaño: mucha gente corrige sus propios documentos.'; }
    else if (tipos.length && !soloFirma && !alguno('notas') && !alguno('campos') && !trasFirma) { nivel = 'guardado'; titulo = 'Se volvió a guardar'; nota = 'No vemos cambios en las páginas. Suele pasar al cambiar el título, el autor u otros datos que no se ven.'; }
    else if (alguno('notas') || alguno('campos') || (tipos.length && !soloFirma)) { nivel = 'anadido'; titulo = 'Se le añadió algo después'; nota = 'No vemos que cambiara el texto original de las páginas.'; }
    else if (alFirmar && !edita.length && !avisos.length) { nivel = 'firmado'; titulo = 'Se firmó después de hacerlo'; nota = 'Firmar un PDF lo guarda otra vez. Es lo normal, y no vemos otros cambios.'; }
    else if (masTarde || edita.length || avisos.length > (cifrado ? 1 : 0) + (roto ? 1 : 0)) { nivel = soloFirma && !edita.length ? 'firmado' : 'senales'; titulo = soloFirma && !edita.length ? 'Se firmó después de hacerlo' : 'Encontramos señales de cambios'; nota = soloFirma && !edita.length ? 'Firmar un PDF lo guarda otra vez. Es lo normal.' : 'No son una prueba: no sabemos qué cambió ni si fue algo importante.'; }
    else if (soloFirma) { nivel = 'firmado'; titulo = 'Se firmó después de hacerlo'; nota = 'Firmar un PDF lo guarda otra vez. Es lo normal.'; }
    else if (cifrado || roto) { nivel = 'poco'; titulo = 'No hemos podido mirarlo todo'; nota = 'En lo que hemos podido leer no encontramos señales de cambios.'; }
    else { nivel = 'nada'; titulo = 'No encontramos señales de cambios'; nota = 'Eso no asegura que nadie lo tocara: al imprimirlo o convertirlo, las señales se borran.'; }

    const datos = [];
    if (hecho) datos.push({ t: 'Se hizo', v: hecho.texto });
    if (cambiado) datos.push({ t: 'Último guardado', v: cambiado.texto });
    if (nombres.length) datos.push({ t: 'Programas que nombra', v: nombres.slice(0, 5).join(' · ') });
    if (!cifrado && !datos.length) datos.push({ t: 'Fechas y programas', v: 'El archivo no los guarda.' });

    // La última versión previa a un cambio y, si hay más, la primera de todas
    const versiones = [];
    if (partes.length > 1) {
      const v = partes.slice(0, -1);
      versiones.push({ t: 'Guardar la versión anterior', fin: v[v.length - 1].fin });
      if (v.length > 1) versiones.push({ t: 'Guardar la primera versión', fin: v[0].fin });
    }
    // Para firma-pdf.js: qué trae cada guardado posterior, y si hay una casilla de firma
    const guardados = partes.map((x, i) => ({ fin: x.fin, ...(i ? tipos[i - 1] : {}) })), casillaFirma = textos.some(t => t.some(y => /\/FT\s*\/Sig\b/.test(y)));
    return { nivel, titulo, nota, avisos, senales, datos, versiones, guardados, casillaFirma };
  }

  global.EscudoPDF = { mirar, util: { cadena, fecha, infla } };
})(window);
