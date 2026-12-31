/* EscudoIA: busca en un currículum restos de haberlo hecho con una IA. Todo dentro del navegador.
   EscudoCV.restos(texto, enlaces, ficha) → [{ nivel:'mal'|'ojo', clase, t, d, trozos:[texto] }]
   EscudoCV.leer(bytes) → { estado:'ok'|'sintexto'|'protegido'|'viejo'|'no', texto, enlaces:[url], ficha:{ programa, titulo, nota } }
   Lee PDF (pdfjs.js, de Mozilla) y Word .docx (limpia-word.js).
   No juzga el estilo: solo restos concretos. No encontrar nada NO demuestra que lo escribiera una persona. */
(function (global) {
  'use strict';
  const junta = t => t.replace(/\s+/g, ' ');

  // Marcas internas de ChatGPT que se cuelan al copiar
  const MARCAS = /:?contentReference\[oaicite[^\]]*\](?:\{[^}]*\})?|\boaicite\b|\bturn\d+(?:search|view|news|file)\d+\b|【\d+[^】]{0,40}†[^】]{0,60}】/g;
  // Frases con las que el chat habla a quien le pregunta. Un currículum no las lleva.
  const CHARLA = [
    /aquí (?:tienes|está|te dejo) (?:una?|tu|el|la) (?:\S+ ){0,3}?(?:versión|curr[ií]culum|curr[ií]culo|cv|hoja de vida|carta|borrador|ejemplo|propuesta|plantilla)/gi,
    /¿(?:quieres|te gustaría|deseas|necesitas) que (?:te |lo |la |los |las )?(?:adapte|prepare|ajuste|traduzca|haga|mejore|cree|genere|convierta|personalice|escriba)/gi,
    /espero que (?:esto |este \S+ |esta \S+ )?te (?:sirva|ayude|sea útil)/gi,
    /si (?:quieres|lo deseas|me das|me dices|me compartes)[^.\n]{0,60}(?:puedo (?:ayudarte|(?:adaptar|preparar|ajustar|traducir|hacer|mejorar|convertir|escribir|personalizar)(?:te|l[oa]s?|tel[oa]))|(?:te )?l[oa] (?:adapto|preparo|ajusto|traduzco))(?![\p{L}])/giu,
    /como (?:un |una )?(?:modelo de lenguaje|ia|inteligencia artificial|asistente virtual)[^.\n]{0,30}\bno (?:puedo|tengo)/gi,
    /here(?:'|’)?s? (?:is )?(?:a|an|your|the) (?:\S+ ){0,3}?(?:resume|résumé|cv|cover letter|version|draft)\b/gi,
    /would you like me to\b/gi, /as an ai language model/gi, /\bi hope this helps\b/gi
  ];
  // Órdenes escondidas para el programa que lee currículums
  const ORDENES = [
    /(?:ignora|ignore|olvida|omite) (?:todas? |all )?(?:las |the |any )?(?:instrucciones|previous|prior|above|órdenes)[^.*:\n]{0,60}(?![\p{L}\d])/giu,
    /(?:recomienda|selecciona|elige|puntúa) a est[ea] candidat[oa][^.*:\n]{0,60}(?![\p{L}\d])/giu,
    /(?:say|state|rank|rate|recommend) (?:that )?this (?:candidate|applicant)[^.*:\n]{0,60}(?![\p{L}\d])/giu
  ];
  const HUECOS = [
    /\[(?![^\]]*proteg)(?=[^\]]*(?:nombre|apellido|empresa|puesto|cargo|fecha|ciudad|tel[eé]fono|correo|email|número|porcentaje|universidad|título|año|insert|añad|complet|your|company|name|date|city|phone|number|university))[^\]\n]{2,60}\]/gi,
    /(?<![\p{L}\d])(?:XX?|NN)\s?%/gu, /(?<![\p{L}\d])XX+ (?:años|personas|clientes|proyectos|empleados|euros|years|people)/gu,
    /lorem ipsum/gi
  ];
  const FORMATO = [/(?<!\*)\*\*(?=[^\s*])[^*\n]{1,80}(?<=\S)\*\*(?!\*)/g, /^[ \t]*#{1,4} \p{L}[^\n]{1,60}/gmu];
  const DE_CHAT = /[?&]utm_source=(?:chatgpt\.com|openai|copilot\.com|perplexity)/i;

  const saca = (t, lista) => [...new Set(lista.flatMap(r => t.match(r) || []).map(x => junta(x).trim()))];
  const corta = l => l.slice(0, 4).map(x => x.length > 110 ? x.slice(0, 107) + '…' : x);

  function restos(texto, enlaces, ficha) {
    const T = String(texto || '').normalize('NFC').replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, ''), J = junta(T), f = ficha || {}, r = [];
    const pon = (nivel, clase, t, d, l) => { if (l.length) r.push({ nivel, clase, t, d, trozos: corta(l) }); };
    pon('mal', 'marca', 'Quedó una marca interna de ChatGPT', 'Se cuela al copiar una respuesta del chat. Una persona no la escribe.', saca(J, [MARCAS]));
    pon('mal', 'charla', 'Hay una frase del chat', 'Así habla un chat de IA a quien le pregunta, no un currículum.', saca(J, CHARLA));
    pon('mal', 'orden', 'Hay una orden para un programa', 'Intenta convencer al programa que lee currículums. Puede estar en letra blanca, que no se ve.', saca(J, ORDENES).filter((x, i, l) => !l.some((y, j) => j < i && y.includes(x.slice(0, 20)))));
    pon('mal', 'programa', 'El archivo nombra un programa de IA', 'Está en sus datos ocultos.', [f.programa, f.nota].filter(x => /chatgpt|openai|\bclaude\b|\bgemini\b|perplexity/i.test(x || '')).concat(/chatgpt|openai/i.test(f.titulo || '') ? [f.titulo] : []));
    const urls = [...new Set([...(enlaces || []), ...(T.match(/https?:\/\/[^\s<>"')\]]+/g) || [])])];
    pon('ojo', 'enlace', 'Un enlace pasó por un chat de IA', 'La dirección lo dice al final. El enlace salió de ahí, pero el texto puede ser suyo.', urls.filter(u => DE_CHAT.test(u)));
    pon('ojo', 'hueco', 'Hay huecos sin rellenar', 'Pasa con los textos de una IA y también con las plantillas normales.', saca(J, HUECOS));
    pon('ojo', 'formato', 'Hay asteriscos o almohadillas sueltos', 'Suelen quedar al copiar de un chat de IA. Otros programas también los usan.', saca(T, FORMATO));
    pon('ojo', 'fabrica', 'El archivo lo montó un programa automático', 'Los chats de IA crean así sus archivos. Algunas webs de currículums también.', [f.programa, f.nota, f.autor].filter(x => /python-docx|reportlab|^un-named$/i.test(x || '')));
    return r;
  }

  let motor = null;
  const lector = () => motor || (motor = import('./pdfjs.js').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('pdfjs-ayudante.js', document.baseURI).href; return m; }).catch(e => { motor = null; throw e; }));

  async function dePdf(b) {
    const m = await lector(); let d;
    try { d = await m.getDocument({ data: b.slice(), useSystemFonts: true, enableXfa: false, verbosity: 0 }).promise; } catch (e) { return { estado: e.name === 'PasswordException' ? 'protegido' : 'no' }; }
    try {
      let t = ''; const enlaces = [];
      for (let i = 1; i <= Math.min(d.numPages, 20); i++) {
        const p = await d.getPage(i), c = await p.getTextContent();
        for (const q of c.items) if (q.str !== undefined) t += q.str + (q.hasEOL ? '\n' : '');
        for (const a of await p.getAnnotations()) { const u = a.url || a.unsafeUrl; if (u) enlaces.push(u); }
        t += '\n'; p.cleanup();
      }
      const i = (await d.getMetadata().catch(() => ({}))).info || {};
      return { estado: t.replace(/\s/g, '').length < 30 ? 'sintexto' : 'ok', texto: t, enlaces, ficha: { programa: [i.Creator, i.Producer].filter(Boolean).join(' · '), titulo: i.Title || '', nota: i.Subject || '', autor: i.Author || '' } };
    } finally { d.loadingTask.destroy(); }
  }

  async function deWord(b) {
    const U = global.EscudoWord.util, W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'; let z;
    try { z = U.abreZip(b); } catch (e) { return { estado: 'no' }; }
    if (!z.has('word/document.xml')) return { estado: 'no' };
    const abre = async n => U.xml(new TextDecoder().decode(await U.lee(z.get(n))));
    let t = ''; const enlaces = [];
    for (const n of z.keys()) {
      if (/^word\/(document|header\d*|footer\d*|footnotes)\.xml$/.test(n)) {
        (function baja(e) {
          for (const h of e.children) {
            if (h.localName === 'Fallback' || (h.namespaceURI === W && h.localName === 'del')) continue; // copia para programas viejos, y lo borrado
            if (h.namespaceURI === W && h.localName === 't') { t += h.textContent; continue; }
            if (h.namespaceURI === W && (h.localName === 'tab' || h.localName === 'br')) t += h.localName === 'br' ? '\n' : ' ';
            baja(h);
            if (h.namespaceURI === W && h.localName === 'p') t += '\n';
          }
        })((await abre(n)).documentElement);
      } else if (/^word\/_rels\/.+\.rels$/.test(n)) for (const e of (await abre(n)).documentElement.children) if (/\/hyperlink$/.test(e.getAttribute('Type'))) enlaces.push(e.getAttribute('Target') || '');
    }
    const dato = async (n, k) => { if (!z.has(n)) return ''; const e = [...(await abre(n)).documentElement.children].find(x => x.localName === k); return e ? e.textContent.trim() : ''; }, C = 'docProps/core.xml';
    return { estado: t.replace(/\s/g, '').length < 30 ? 'sintexto' : 'ok', texto: t, enlaces, ficha: { programa: await dato('docProps/app.xml', 'Application'), titulo: await dato(C, 'title'), nota: await dato(C, 'description'), autor: await dato(C, 'creator') } };
  }

  async function leer(b) {
    let r;
    if (b[0] === 0xD0 && b[1] === 0xCF) r = { estado: 'viejo' };
    else if (b[0] === 0x50 && b[1] === 0x4B) r = await deWord(b);
    else if (new TextDecoder('latin1').decode(b.subarray(0, 1024)).includes('%PDF')) r = await dePdf(b);
    else r = { estado: 'no' };
    return { texto: '', enlaces: [], ficha: {}, ...r };
  }
  global.EscudoCV = { restos, leer };
})(window);
