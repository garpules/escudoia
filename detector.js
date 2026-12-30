/* EscudoIA: detector de imágenes, versión 1.
   Lee solo los datos guardados dentro del archivo (EXIF, XMP, IPTC, textos PNG y
   credenciales C2PA). No analiza los píxeles y no envía nada a ningún sitio.
   Uso: const r = await EscudoDetector.analizar(bytes, nombre) */
(function (global) {
  'use strict';

  const latin = b => new TextDecoder('latin1').decode(b);
  const utf8 = b => new TextDecoder('utf-8').decode(b);
  const MAX_TEXTO = 5 * 1024 * 1024;

  /* ---------- Listas de programas ---------- */
  // Solo se comparan con los campos donde un programa firma, nunca con descripciones libres.
  const IA = [
    [/dall[\s·.\-]?e/i, 'DALL·E'], [/chatgpt|gpt-4o|gpt-image|openai/i, 'OpenAI'],
    [/midjourney/i, 'Midjourney'], [/stable[\s-]?diffusion|automatic1111/i, 'Stable Diffusion'],
    [/novelai/i, 'NovelAI'], [/comfyui/i, 'ComfyUI'], [/invokeai/i, 'InvokeAI'],
    [/fooocus/i, 'Fooocus'], [/adobe firefly/i, 'Adobe Firefly'], [/leonardo\.?ai/i, 'Leonardo.Ai'],
    [/ideogram/i, 'Ideogram'], [/made with google ai|google gemini/i, 'Google AI'],
    [/black forest labs|flux\.1/i, 'FLUX'], [/bing image creator/i, 'Bing Image Creator']
  ];
  const EDITORES = [
    [/photoshop(?! lightroom)/i, 'Adobe Photoshop'], [/lightroom/i, 'Adobe Lightroom'], [/\bgimp\b/i, 'GIMP'],
    [/snapseed/i, 'Snapseed'], [/picsart/i, 'Picsart'], [/canva\b/i, 'Canva'],
    [/affinity/i, 'Affinity'], [/pixelmator/i, 'Pixelmator'], [/paint\.net/i, 'Paint.NET'],
    [/capcut/i, 'CapCut'], [/vsco/i, 'VSCO'], [/facetune/i, 'Facetune'],
    [/photopea/i, 'Photopea'], [/krita/i, 'Krita'], [/capture one/i, 'Capture One'],
    [/darktable/i, 'darktable'], [/photoscape/i, 'PhotoScape']
  ];
  const busca = (lista, texto) => { const f = lista.find(([re]) => re.test(texto || '')); return f ? f[1] : null; };

  /* ---------- EXIF ---------- */
  const TAGS = {
    0x010e: 'descripcion', 0x010f: 'marca', 0x0110: 'modelo', 0x0131: 'programa', 0x0132: 'fechaGuardado',
    0x829a: 'exposicion', 0x829d: 'apertura', 0x8827: 'iso', 0x9003: 'fechaFoto',
    0x920a: 'focal', 0x9286: 'comentario', 0xa434: 'objetivo'
  };
  const TAM = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  function leerExif(b) {
    const out = {};
    if (b.length < 8) return out;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const orden = latin(b.subarray(0, 2));
    if (orden !== 'II' && orden !== 'MM') return out;
    const le = orden === 'II';
    if (v.getUint16(2, le) !== 42) return out;
    const vistos = new Set();
    const ifd = pos => {
      if (vistos.has(pos) || pos + 2 > b.length) return;
      vistos.add(pos);
      const n = v.getUint16(pos, le);
      for (let i = 0; i < n; i++) {
        const e = pos + 2 + i * 12;
        if (e + 12 > b.length) return;
        const tag = v.getUint16(e, le), tipo = v.getUint16(e + 2, le), cuenta = v.getUint32(e + 4, le);
        if (tag === 0x8769) { ifd(v.getUint32(e + 8, le)); continue; }
        const nombre = TAGS[tag];
        if (!nombre || !TAM[tipo]) continue;
        const bytes = TAM[tipo] * cuenta;
        const p = bytes <= 4 ? e + 8 : v.getUint32(e + 8, le);
        if (p + bytes > b.length || !cuenta) continue;
        if (tag === 0x9286) {
          // Prefijo de 8 bytes con la codificación; quitar los ceros sirve para UTF-16 con texto simple.
          out[nombre] = latin(b.subarray(p + 8, p + bytes)).replace(/\0/g, '').trim();
        } else if (tipo === 2) {
          out[nombre] = utf8(b.subarray(p, p + bytes)).replace(/\0[\s\S]*$/, '').trim();
        } else if (tipo === 3) out[nombre] = v.getUint16(p, le);
        else if (tipo === 4) out[nombre] = v.getUint32(p, le);
        else if (tipo === 5) { const d = v.getUint32(p + 4, le); if (d) out[nombre] = v.getUint32(p, le) / d; }
      }
    };
    ifd(v.getUint32(4, le));
    return out;
  }

  /* ---------- Contenedores ---------- */
  function vacio(formato) { return { formato, exif: {}, xmp: '', iptc: '', c2pa: '', textos: {} }; }

  function leerJpeg(b) {
    const d = vacio('JPEG'), jumb = [];
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) break;
      const m = b[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xda || m === 0xd9) break;
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
      const largo = v.getUint16(p + 2);
      if (largo < 2) break;
      const s = b.subarray(p + 4, Math.min(p + 2 + largo, b.length));
      const ini = latin(s.subarray(0, 40));
      if (m === 0xe1 && ini.startsWith('Exif\0\0')) Object.assign(d.exif, leerExif(s.subarray(6)));
      else if (m === 0xe1 && ini.startsWith('http://ns.adobe.com/xap/1.0/\0')) d.xmp += utf8(s.subarray(29));
      else if (m === 0xe1 && ini.startsWith('http://ns.adobe.com/xmp/extension/\0')) d.xmp += utf8(s.subarray(75));
      else if (m === 0xed) d.iptc += latin(s);
      else if (m === 0xfe) d.textos.Comment = utf8(s);
      else if (m === 0xeb && ini.startsWith('JP') && s.length > 16) {
        // Los trozos 2, 3... repiten 8 bytes de cabecera que hay que saltar para no partir palabras.
        const z = new DataView(s.buffer, s.byteOffset, s.byteLength).getUint32(4);
        jumb.push(latin(s.subarray(z > 1 ? 16 : 8)));
      }
      p += 2 + largo;
    }
    d.c2pa = jumb.join('');
    return d;
  }

  async function descomprimir(b) {
    try {
      const lector = new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      const partes = []; let total = 0;
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        partes.push(value); total += value.length;
        if (total > MAX_TEXTO) { lector.cancel(); break; }
      }
      return new Uint8Array(await new Blob(partes).arrayBuffer());
    } catch (e) { return new Uint8Array(0); }
  }

  async function leerPng(b) {
    const d = vacio('PNG');
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 8;
    while (p + 12 <= b.length) {
      const largo = v.getUint32(p), tipo = latin(b.subarray(p + 4, p + 8));
      if (p + 12 + largo > b.length) break;
      const s = b.subarray(p + 8, p + 8 + largo);
      const cero = s.indexOf(0), clave = cero > 0 ? latin(s.subarray(0, cero)) : '';
      if (tipo === 'eXIf') Object.assign(d.exif, leerExif(s));
      else if (tipo === 'caBX') d.c2pa += latin(s);
      else if (tipo === 'tEXt' && clave) d.textos[clave] = latin(s.subarray(cero + 1));
      else if (tipo === 'zTXt' && clave) d.textos[clave] = latin(await descomprimir(s.subarray(cero + 2)));
      else if (tipo === 'iTXt' && clave) {
        const f1 = s.indexOf(0, cero + 3), f2 = f1 < 0 ? -1 : s.indexOf(0, f1 + 1);
        if (f2 > 0) {
          const cuerpo = s.subarray(f2 + 1);
          const texto = utf8(s[cero + 1] ? await descomprimir(cuerpo) : cuerpo);
          if (clave === 'XML:com.adobe.xmp') d.xmp += texto; else d.textos[clave] = texto;
        }
      }
      p += 12 + largo;
      if (tipo === 'IEND') break;
    }
    return d;
  }

  function leerWebp(b) {
    const d = vacio('WebP');
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 12;
    while (p + 8 <= b.length) {
      const tipo = latin(b.subarray(p, p + 4)), largo = v.getUint32(p + 4, true);
      const s = b.subarray(p + 8, Math.min(p + 8 + largo, b.length));
      if (tipo === 'EXIF') Object.assign(d.exif, leerExif(latin(s.subarray(0, 6)) === 'Exif\0\0' ? s.subarray(6) : s));
      else if (tipo === 'XMP ') d.xmp += utf8(s);
      else if (tipo === 'C2PA') d.c2pa += latin(s);
      p += 8 + largo + (largo & 1);
    }
    return d;
  }

  // HEIC, AVIF y GIF: se buscan los bloques conocidos dentro del archivo.
  function leerPorBusqueda(b, formato) {
    const d = vacio(formato), t = latin(b);
    const e = /Exif\0\0(?=II\*\0|MM\0\*)/.exec(t);
    if (e) d.exif = leerExif(b.subarray(e.index + 6));
    const x = t.indexOf('<x:xmpmeta');
    if (x >= 0) { const f = t.indexOf('</x:xmpmeta>', x); if (f > 0) d.xmp = utf8(b.subarray(x, f)); }
    const j = t.search(/jumb[\s\S]{0,64}c2pa/);
    if (j >= 0) d.c2pa = t.slice(j, j + MAX_TEXTO);
    return d;
  }

  async function leer(b) {
    if (b[0] === 0xff && b[1] === 0xd8) return leerJpeg(b);
    const ini = latin(b.subarray(0, 12));
    // Se mira el byte directamente: el navegador lee «latin1» como windows-1252 y cambia el 0x89.
    if (b[0] === 0x89 && ini.slice(1, 4) === 'PNG') return leerPng(b);
    if (ini.startsWith('RIFF') && ini.endsWith('WEBP')) return leerWebp(b);
    if (ini.startsWith('GIF8')) return leerPorBusqueda(b, 'GIF');
    if (ini.slice(4, 8) === 'ftyp') return leerPorBusqueda(b, /avif|avis/.test(latin(b.subarray(8, 32))) ? 'AVIF' : 'HEIC');
    return null;
  }

  /* ---------- Señales ---------- */
  const campoXmp = (xmp, nombre) => {
    const m = new RegExp(nombre + '\\s*=\\s*["\']([^"\']*)["\']').exec(xmp) || new RegExp('<' + nombre + '[^>]*>([^<]*)<').exec(xmp);
    return m ? m[1].trim() : '';
  };
  const corta = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;

  function evaluar(d, nombre) {
    const ia = [], edicion = [], camara = [], notas = [];
    const x = d.exif, tx = d.textos;
    const enC2pa = re => re.test(d.c2pa);

    /* IA */
    // La norma IPTC/C2PA escribe estas palabras exactas; "algorithmicMedia" a secas no es IA generativa.
    const creada = /trainedAlgorithmicMedia/, mezclada = /compositeWithTrainedAlgorithmicMedia|compositeSynthetic/;
    if (enC2pa(creada) || enC2pa(mezclada)) {
      const quien = busca(IA, d.c2pa) || (/Google/.test(d.c2pa) ? 'Google' : null);
      ia.push({ t: 'Credenciales de contenido', d: 'El archivo lleva una ficha de origen que declara el uso de IA' + (quien ? ', y en ella aparece el nombre ' + quien : '') + '. No hemos comprobado su firma digital.' });
    }
    if (creada.test(d.xmp) || mezclada.test(d.xmp))
      ia.push({ t: 'Etiqueta de origen', d: 'Los datos del archivo dicen que la imagen se creó o se modificó con IA.' });

    const firmas = [x.programa, campoXmp(d.xmp, 'xmp:CreatorTool'), campoXmp(d.xmp, 'photoshop:Credit'), tx.Software, tx.Source, tx.Comment]
      .filter(f => typeof f === 'string' && f);
    let nombreIA = null;
    for (const f of firmas) if ((nombreIA = busca(IA, f))) break;
    if (!nombreIA && /Made with Google AI/i.test(d.iptc)) nombreIA = 'Google AI';
    if (nombreIA) ia.push({ t: 'Programa de IA', d: 'El archivo guarda el nombre de ' + nombreIA + '.' });

    const receta = [tx.parameters, x.comentario].find(t => typeof t === 'string' && /Steps:\s*\d+/.test(t) && /Sampler:|CFG scale:/.test(t));
    if (receta) ia.push({ t: 'Instrucciones del generador', d: 'Conserva el texto con el que se pidió la imagen: «' + corta(receta.replace(/\s+/g, ' ').trim(), 110) + '».' });
    else if (/"class_type"\s*:/.test(tx.prompt || '')) ia.push({ t: 'Instrucciones del generador', d: 'Conserva el esquema de trabajo de ComfyUI, un programa para generar imágenes con IA.' });
    else if (tx.invokeai_metadata || tx['sd-metadata']) ia.push({ t: 'Instrucciones del generador', d: 'Conserva los ajustes de InvokeAI, un programa para generar imágenes con IA.' });
    const desc = [tx.Description, x.descripcion].find(t => typeof t === 'string' && /Job ID:\s*[0-9a-f]{8}-/i.test(t));
    if (desc) ia.push({ t: 'Descripción de Midjourney', d: 'El texto guardado tiene el formato y el número de trabajo que deja Midjourney.' });

    /* Edición */
    const historia = [...d.xmp.matchAll(/stEvt:softwareAgent(?:=["']|>)([^"'<]*)/g)].map(m => m[1]);
    const editores = [...new Set([...firmas, ...historia].map(f => busca(EDITORES, f)).filter(Boolean))];
    if (editores.length) edicion.push({ t: 'Programa de edición', d: 'El archivo pasó por ' + editores.join(' y ') + '. No sabemos qué se cambió: puede ser solo un recorte o un ajuste de luz.' });
    // Aquí solo nombres largos: la ficha incluye miniaturas y uno corto podría salir por azar.
    const enFicha = /Photoshop/.test(d.c2pa) ? 'Adobe Photoshop' : /Lightroom/.test(d.c2pa) ? 'Adobe Lightroom' : null;
    if (enFicha && !editores.length) edicion.push({ t: 'Programa de edición', d: 'La ficha de origen del archivo nombra ' + enFicha + '.' });
    if (enC2pa(/c2pa\.(?:edited(?!\.metadata)|drawing|filtered|color_adjustments|placed|cropped|resized)/))
      edicion.push({ t: 'Ediciones declaradas', d: 'La ficha de origen del archivo registra cambios hechos después de crearlo.' });

    /* Cámara */
    const ajustes = ['exposicion', 'apertura', 'iso', 'focal'].filter(k => x[k]).length;
    // Muchas cámaras repiten la marca dentro del modelo («Canon» + «Canon PowerShot S40»).
    const repite = x.marca && x.modelo && x.modelo.toLowerCase().startsWith(x.marca.toLowerCase());
    const aparato = [repite ? '' : x.marca, x.modelo].filter(Boolean).join(' ');
    const completa = !!(x.marca && x.modelo && x.fechaFoto && ajustes >= 2);
    if (completa) camara.push({ t: 'Datos de cámara completos', d: 'Hecha con ' + corta(aparato, 60) + ' el ' + fecha(x.fechaFoto) + ', con sus ajustes de disparo.' });
    else if (aparato) camara.push({ t: 'Datos de cámara incompletos', d: 'Aparece ' + corta(aparato, 60) + ', pero faltan la fecha o los ajustes de disparo.' });
    const captura = enC2pa(/digitalCapture|computationalCapture|compositeCapture/);
    if (captura) camara.push({ t: 'Origen en una cámara', d: 'La ficha de origen dice que la imagen salió de una cámara. No hemos comprobado su firma digital.' });

    /* Pistas para el caso sin pruebas */
    const n = nombre || '';
    if (/screenshot|captura/i.test([n, tx.Software, x.comentario, campoXmp(d.xmp, 'exif:UserComment')].join(' ')) || /<exif:UserComment>[\s\S]{0,200}Screenshot/.test(d.xmp))
      notas.push({ t: 'Parece una captura de pantalla', d: 'Al hacerla se pierden los datos de la imagen original.' });
    else if (/-WA\d{4}|whatsapp/i.test(n))
      notas.push({ t: 'Parece venir de WhatsApp', d: 'Al enviarla se borran casi todos los datos ocultos.' });

    /* Resultado */
    const sinIA = { t: 'Sin marcas de IA en el archivo', d: 'No encontramos ninguna, pero se pueden borrar: que falten no demuestra nada.' };
    const r = { formato: d.formato };
    if (ia.length) {
      const modificada = mezclada.test(d.c2pa + d.xmp) || camara.length > 0;
      r.tipo = 'ia';
      r.veredicto = modificada ? 'Modificada con IA' : 'Hecha con IA';
      r.pruebas = [...ia, ...edicion, ...camara];
      if (!camara.length) r.pruebas.push({ t: 'Sin rastro de cámara', d: 'No aparece ningún modelo de cámara ni de teléfono.' });
      r.limite = 'Nos basamos en lo que declara el propio archivo. Alguien podría haber añadido esos datos a propósito, aunque no es habitual.';
    } else if (edicion.length && !camara.length) {
      // Sin rastro de cámara, una imagen de IA guardada con un editor se ve igual que una foto retocada.
      r.tipo = 'sin';
      r.veredicto = 'Editada, pero no sabemos de dónde salió';
      r.pruebas = [...edicion, { t: 'Sin rastro de cámara', d: 'Puede ser una foto retocada o una imagen de IA guardada con un editor.' }, sinIA];
      r.limite = 'Este resultado no significa que sea real ni que sea falsa.';
    } else if (edicion.length) {
      r.tipo = 'editada';
      r.veredicto = 'Editada, sin señales de IA';
      r.pruebas = [...edicion, ...camara, sinIA];
      r.limite = 'Algunos editores incluyen herramientas de IA y no siempre lo dejan escrito en el archivo.';
    } else if (completa || captura) {
      r.tipo = 'real';
      r.veredicto = 'Todo apunta a que es real';
      r.pruebas = [...camara, { t: 'Sin programas de edición', d: 'El archivo no nombra ninguno de los que conocemos.' }, sinIA];
      r.limite = 'Los datos de cámara se pueden falsificar o copiar de otra foto. Esta versión no analiza la imagen en sí.';
    } else {
      r.tipo = 'sin';
      r.veredicto = 'Sin pruebas suficientes';
      r.pruebas = [...notas, ...camara];
      if (!notas.length && !camara.length) r.pruebas.push({ t: 'Sin datos de origen', d: 'El archivo no dice con qué cámara o programa se hizo. Es lo normal si viene de una red social o de un chat.' });
      r.pruebas.push(sinIA, { t: 'Qué puedes hacer', d: 'Busca el archivo original, sin pasar por chats ni capturas, y vuelve a probar.' });
      r.limite = 'Este resultado no significa que sea real ni que sea falsa.';
    }
    return r;
  }

  function fecha(t) {
    const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(String(t));
    return m ? m[3] + '/' + m[2] + '/' + m[1] : 'una fecha que no se entiende';
  }

  async function analizar(bytes, nombre) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const d = b.length > 3 ? await leer(b) : null;
    if (!d) return { tipo: 'error', veredicto: 'No podemos leer este archivo', pruebas: [{ t: 'Formato no admitido', d: 'Prueba con una imagen JPG, PNG, WebP, HEIC, AVIF o GIF.' }], limite: '' };
    return evaluar(d, nombre);
  }

  global.EscudoDetector = { analizar };
})(window);
