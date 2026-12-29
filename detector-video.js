/* EscudoIA: detector de vídeos, versión 1.
   Lee solo los datos guardados dentro del archivo (MP4, MOV, 3GP, WebM y MKV).
   No analiza las imágenes ni el sonido y no envía nada a ningún sitio.
   Lee el archivo a trozos, así que un vídeo grande no llena la memoria.
   Uso: const r = await EscudoVideo.analizar(archivo)   // File o Blob */
(function (global) {
  'use strict';

  const latin = b => new TextDecoder('latin1').decode(b);
  const utf8 = b => new TextDecoder('utf-8').decode(b);
  const MB = 1024 * 1024, MAX_FICHA = 5 * MB, MAX_MOOV = 64 * MB, MAX_BLOQUES = 20000;
  const vista = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const trozo = async (f, a, z) => new Uint8Array(await f.slice(a, Math.min(z, f.size)).arrayBuffer());

  /* ---------- Listas de programas ---------- */
  // Solo se comparan con los campos donde un programa firma o con una ficha que ya declara IA.
  const IA = [
    [/Sora\b/, 'Sora'], [/openai|chatgpt/i, 'OpenAI'], [/\bVeo\b|google gemini|made with google ai/i, 'Google AI'],
    [/runwayml|runway gen/i, 'Runway'], [/kling ?ai/i, 'Kling AI'], [/pika labs|pika\.art/i, 'Pika'],
    [/luma ai|luma dream machine/i, 'Luma'], [/heygen/i, 'HeyGen'], [/synthesia/i, 'Synthesia'],
    [/hailuo/i, 'Hailuo'], [/seedance/i, 'Seedance'], [/dreamina/i, 'Dreamina'],
    [/adobe firefly/i, 'Adobe Firefly'], [/comfyui/i, 'ComfyUI'], [/midjourney/i, 'Midjourney']
  ];
  const EDITORES = [
    [/premiere/i, 'Adobe Premiere'], [/after effects/i, 'Adobe After Effects'], [/davinci|resolve studio/i, 'DaVinci Resolve'],
    [/final cut/i, 'Final Cut'], [/imovie/i, 'iMovie'], [/capcut/i, 'CapCut'], [/filmora/i, 'Filmora'],
    [/inshot/i, 'InShot'], [/kinemaster/i, 'KineMaster'], [/canva\b/i, 'Canva'], [/camtasia/i, 'Camtasia'],
    [/clipchamp/i, 'Clipchamp'], [/vegas pro|magix vegas/i, 'VEGAS'], [/kdenlive/i, 'Kdenlive'], [/shotcut/i, 'Shotcut'], [/remotion/i, 'Remotion']
  ];
  // Estos programas convierten o empaquetan: no demuestran una edición.
  const CONVERSORES = /\bLavf|\bLavc|handbrake|ffmpeg/i;
  const busca = (lista, t) => { const f = lista.find(([re]) => re.test(t || '')); return f ? f[1] : null; };

  const vacio = formato => ({ formato, campos: {}, xmp: '', c2pa: '', creado: 0 });
  const pon = (d, clave, valor) => {
    valor = String(valor).replace(/\0+$/, '').trim();
    if (clave && valor) d.campos[clave] = d.campos[clave] ? d.campos[clave] + '\n' + valor : valor;
  };

  /* ---------- MP4, MOV y 3GP ---------- */
  const UUID_C2PA = 'd8fec3d61b0e483c92975828877ec481', UUID_XMP = 'be7acfcb97a942e89c71999491e3afac';
  const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

  // Recorre las cajas de un trozo ya leído y llama a fn(tipo, contenido).
  function cajas(b, fn) {
    const v = vista(b);
    let p = 0;
    while (p + 8 <= b.length) {
      let n = v.getUint32(p), cab = 8;
      if (n === 1) { if (p + 16 > b.length) return; n = v.getUint32(p + 8) * 4294967296 + v.getUint32(p + 12); cab = 16; }
      else if (n === 0) n = b.length - p;
      if (n < cab) return;
      fn(latin(b.subarray(p + 4, p + 8)), b.subarray(p + cab, Math.min(p + n, b.length)));
      p += n;
    }
  }

  function leerMeta(b, d) {
    // En MP4 lleva 4 bytes delante; en algunos MOV no.
    const c = latin(b.subarray(4, 8)) === 'hdlr' ? b : b.subarray(4);
    const claves = [];
    // Las cámaras Sony guardan aquí una ficha en XML con el modelo y la fecha.
    cajas(c, (t, s) => {
      if (t !== 'xml ') return;
      const x = utf8(s.subarray(4)), dev = (/<Device\b[^>]*>/.exec(x) || [''])[0];
      const lee = (re, y) => (re.exec(y) || ['', ''])[1];
      pon(d, 'make', lee(/manufacturer="([^"]*)"/, dev)); pon(d, 'model', lee(/modelName="([^"]*)"/, dev));
      pon(d, 'creationdate', lee(/<CreationDate value="([^"]*)"/, x));
    });
    cajas(c, (t, s) => { if (t === 'keys') cajas(s.subarray(8), (_, k) => claves.push(utf8(k))); });
    cajas(c, (t, s) => {
      if (t !== 'ilst') return;
      cajas(s, (tipo, item) => {
        const n = [...tipo].every(x => x.charCodeAt(0) < 128) ? tipo.split('').reduce((a, x) => a * 256 + x.charCodeAt(0), 0) : 0;
        let clave = n > 0 && n <= claves.length ? claves[n - 1] : tipo;
        cajas(item, (h, x) => {
          if (h === 'name' && tipo === '----') clave = utf8(x.subarray(4));
          else if (h === 'data' && x.length > 8 && vista(x).getUint32(0) === 1) pon(d, clave, utf8(x.subarray(8)));
        });
      });
    });
  }

  // Fotogramas por segundo de una pista de vídeo; 0 si es de sonido o no se sabe.
  function fotogramas(trak) {
    let video = false, escala = 0, n = 0, dura = 0;
    const baja = b => cajas(b, (t, s) => {
      if (t === 'mdia' || t === 'minf' || t === 'stbl') baja(s);
      else if (t === 'hdlr' && latin(s.subarray(8, 12)) === 'vide') video = true;
      else if (t === 'mdhd' && s.length >= 24) escala = vista(s).getUint32(s[0] === 1 ? 20 : 12);
      else if (t === 'stts' && s.length >= 8) {
        const v = vista(s), c = Math.min(v.getUint32(4), (s.length - 8) >> 3);
        for (let i = 0; i < c; i++) { const k = v.getUint32(8 + i * 8); n += k; dura += k * v.getUint32(12 + i * 8); }
      }
    });
    baja(trak);
    return video && dura ? n * escala / dura : 0;
  }

  function leerMoov(b, d) {
    cajas(b, (t, s) => {
      if (t === 'trak') { leerMoov(s, d); d.fps = d.fps || fotogramas(s); }
      else if (t === 'meta') leerMeta(s, d);
      else if (t === 'mvhd' && s.length >= 12) {
        const v = vista(s), seg = s[0] === 1 ? v.getUint32(4) * 4294967296 + v.getUint32(8) : v.getUint32(4);
        if (seg > 2082844800) d.creado = (seg - 2082844800) * 1000; // cuenta desde 1904
      } else if (t === 'udta') cajas(s, (u, x) => {
        if (u === 'meta') leerMeta(x, d);
        else if (u === 'XMP_') d.xmp += utf8(x);
        else if (u[0] === '©' && x.length > 4) pon(d, u, utf8(x.subarray(4, 4 + vista(x).getUint16(0))));
      });
    });
  }

  async function leerMp4(f) {
    const d = vacio('MOV'); // sin cabecera ftyp es un MOV antiguo
    let p = 0;
    for (let i = 0; i < MAX_BLOQUES && p + 8 <= f.size; i++) {
      const c = await trozo(f, p, p + 32), v = vista(c), tipo = latin(c.subarray(4, 8));
      let n = v.getUint32(0), cab = 8;
      if (n === 1) { if (c.length < 16) break; n = v.getUint32(8) * 4294967296 + v.getUint32(12); cab = 16; }
      else if (n === 0) n = f.size - p;
      if (n < cab) break;
      const ini = p + cab, fin = p + n;
      if (tipo === 'ftyp') { const m = latin(c.subarray(cab, cab + 4)); d.formato = m === 'qt  ' ? 'MOV' : /^3g/.test(m) ? '3GP' : 'MP4'; }
      else if (tipo === 'moov' && n <= MAX_MOOV) leerMoov(await trozo(f, ini, fin), d);
      else if (tipo === 'meta' && n <= MAX_FICHA) leerMeta(await trozo(f, ini, fin), d);
      else if (tipo === 'uuid' && c.length >= cab + 16) {
        const id = hex(c.subarray(cab, cab + 16));
        if (id === UUID_C2PA) d.c2pa += latin(await trozo(f, ini + 16, Math.min(fin, ini + MAX_FICHA)));
        else if (id === UUID_XMP) d.xmp += utf8(await trozo(f, ini + 16, Math.min(fin, ini + MAX_FICHA)));
      }
      p = fin;
    }
    return d;
  }

  /* ---------- WebM y MKV ---------- */
  // Devuelve { id, n, cab } del elemento que empieza en p; n = -1 si el tamaño es desconocido.
  function elemento(b, p) {
    const largo = x => { for (let i = 0; i < 8; i++) if (x & (128 >> i)) return i + 1; return 0; };
    const a = largo(b[p]); if (!a || a > 4 || p + a >= b.length) return null;
    let id = 0; for (let i = 0; i < a; i++) id = id * 256 + b[p + i];
    const q = p + a, z = largo(b[q]); if (!z || q + z > b.length) return null;
    let n = b[q] & (255 >> z), todos = n === (255 >> z);
    for (let i = 1; i < z; i++) { n = n * 256 + b[q + i]; if (b[q + i] !== 255) todos = false; }
    return { id, n: todos ? -1 : n, cab: a + z };
  }
  function elementos(b, fn) {
    let p = 0;
    while (p < b.length) {
      const e = elemento(b, p); if (!e || e.n < 0) return;
      fn(e.id, b.subarray(p + e.cab, p + e.cab + e.n)); p += e.cab + e.n;
    }
  }
  function etiqueta(b, d) {
    let clave = '', valor = '';
    elementos(b, (id, s) => { if (id === 0x45a3) clave = utf8(s); else if (id === 0x4487) valor = utf8(s); else if (id === 0x67c8) etiqueta(s, d); });
    pon(d, clave, valor);
  }

  async function leerWebm(f) {
    const d = vacio('WebM');
    let p = 0;
    for (let i = 0; i < MAX_BLOQUES && p < f.size; i++) {
      const c = await trozo(f, p, p + 16), e = elemento(c, 0);
      if (!e) break;
      const ini = p + e.cab;
      if (e.id === 0x18538067) { p = ini; continue; } // Segment: se entra dentro
      if (e.n < 0) break;
      if (e.n <= MAX_FICHA) {
        if (e.id === 0x1a45dfa3) elementos(await trozo(f, ini, ini + e.n), (id, s) => { if (id === 0x4282 && /matroska/.test(latin(s))) d.formato = 'MKV'; });
        else if (e.id === 0x1549a966) elementos(await trozo(f, ini, ini + e.n), (id, s) => { if (id === 0x5741) pon(d, 'WritingApp', utf8(s)); });
        else if (e.id === 0x1254c367) elementos(await trozo(f, ini, ini + e.n), (id, s) => { if (id === 0x7373) elementos(s, (x, y) => { if (x === 0x67c8) etiqueta(y, d); }); });
      }
      p = ini + e.n;
    }
    return d;
  }

  /* ---------- Tipo de archivo ---------- */
  const FOTO = /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1|avif|avis)/;
  async function formato(f) {
    const b = await trozo(f, 0, 12);
    if (b.length < 8) return null;
    const t = latin(b.subarray(4, 8));
    if (t === 'ftyp') return FOTO.test(latin(b.subarray(8, 12))) ? null : 'mp4';
    if (/^(moov|mdat|wide|free|skip)$/.test(t)) return 'mp4'; // MOV antiguos, sin cabecera
    if (hex(b.subarray(0, 4)) === '1a45dfa3') return 'webm';
    return null;
  }

  /* ---------- Señales ---------- */
  const campoXmp = (xmp, n) => {
    const m = new RegExp(n + '\\s*=\\s*["\']([^"\']*)["\']').exec(xmp) || new RegExp('<' + n + '[^>]*>([^<]*)<').exec(xmp);
    return m ? m[1].trim() : '';
  };
  const corta = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;

  // Etiqueta obligatoria en China (GB 45438-2025): 1 = hecho con IA, 2 = posible, 3 = sospecha.
  function etiquetaChina(d) {
    const textos = [d.xmp.replace(/&quot;/g, '"')];
    for (const [k, v] of Object.entries(d.campos)) {
      textos.push(v);
      if (/aigc/i.test(k) && /^[A-Za-z0-9+/=\s]+$/.test(v)) try { textos.push(atob(v.replace(/\s/g, ''))); } catch (e) { /* no era base64 */ }
    }
    for (const t of textos) {
      const m = /"Label"\s*:\s*"?([123])\b/.exec(t);
      if (m && /"(ContentProducer|ProduceID)"/.test(t)) return +m[1];
    }
    return 0;
  }

  function evaluar(d, nombre) {
    const ia = [], edicion = [], camara = [], notas = [];
    const c = d.campos, n = nombre || '';
    const toma = re => { const k = Object.keys(c).find(x => re.test(x)); return k ? c[k] : ''; };

    /* IA */
    const creada = /trainedAlgorithmicMedia/, mezclada = /compositeWithTrainedAlgorithmicMedia|compositeSynthetic/;
    if (creada.test(d.c2pa) || mezclada.test(d.c2pa)) {
      const quien = busca(IA, d.c2pa) || (/Google/.test(d.c2pa) ? 'Google' : null);
      ia.push({ t: 'Credenciales de contenido', d: 'El archivo lleva una ficha de origen que declara el uso de IA' + (quien ? ', y en ella aparece el nombre ' + quien : '') + '. No hemos comprobado su firma digital.' });
    }
    if (creada.test(d.xmp) || mezclada.test(d.xmp))
      ia.push({ t: 'Etiqueta de origen', d: 'Los datos del archivo dicen que el vídeo se creó o se modificó con IA.' });
    const china = etiquetaChina(d);
    if (china === 1) ia.push({ t: 'Etiqueta de contenido con IA', d: 'Lleva la etiqueta que China exige a los contenidos hechos con IA.' });
    else if (china) notas.push({ t: 'Etiqueta de posible IA', d: 'Una plataforma lo marcó como posible contenido hecho con IA, sin confirmarlo.' });

    const firmas = Object.keys(c).filter(k => /software|encoder|©too|©swr|WritingApp|encoded_by|©enc/i.test(k)).map(k => c[k]);
    firmas.push(campoXmp(d.xmp, 'xmp:CreatorTool'));
    // El comentario es texto libre: solo cuenta si empieza como una firma («Made with…»).
    const coment = toma(/^(comment|©cmt)$/i);
    if (/^(made|created|generated|edited) (with|by|in)\b/i.test(coment)) firmas.push(corta(coment, 80));
    const nombreIA = firmas.map(f => busca(IA, f)).find(Boolean);
    if (nombreIA) ia.push({ t: 'Programa de IA', d: 'El archivo guarda el nombre de ' + nombreIA + '.' });
    const soloComfy = !ia.length;
    const comfy = Object.values(c).some(v => /\\?"class_type\\?"\s*:/.test(v));
    if (comfy)
      ia.push({ t: 'Instrucciones del generador', d: 'Conserva el esquema de trabajo de ComfyUI, un programa que se usa para crear o transformar vídeos con IA.' });

    /* Edición */
    const historia = [...d.xmp.matchAll(/stEvt:softwareAgent(?:=["']|>)([^"'<]*)/g)].map(m => m[1]);
    const editores = [...new Set([...firmas, ...historia].map(f => busca(EDITORES, f)).filter(Boolean))];
    if (editores.length) edicion.push({ t: 'Programa de edición', d: 'El archivo pasó por ' + editores.join(' y ') + '. No sabemos qué se cambió: puede ser solo un corte o un título.' });
    if (/c2pa\.(?:edited(?!\.metadata)|drawing|filtered|color_adjustments|placed|cropped|resized)/.test(d.c2pa))
      edicion.push({ t: 'Ediciones declaradas', d: 'La ficha de origen del archivo registra cambios hechos después de crearlo.' });

    /* Cámara */
    const marca = toma(/(^|\.)(make|manufacturer)$|^©mak$/i).split('\n')[0], modelo = toma(/(^|\.)model$|^©mod$/i).split('\n')[0];
    const cuando = fecha(toma(/creationdate$|^©day$/i)) || (d.creado ? fecha(new Date(d.creado).toISOString()) : '');
    const aparato = [modelo.toLowerCase().startsWith(marca.toLowerCase()) ? '' : marca, modelo].filter(Boolean).join(' ');
    const completa = !!(marca && modelo && cuando);
    if (completa) camara.push({ t: 'Datos de cámara', d: 'El archivo dice que se grabó con ' + corta(aparato, 60) + ' el ' + cuando + '.' });
    else if (aparato) camara.push({ t: 'Datos de cámara incompletos', d: 'Aparece ' + corta(aparato, 60) + ', pero falta el resto de los datos.' });
    const captura = /digitalCapture|computationalCapture|compositeCapture/.test(d.c2pa);
    if (captura) camara.push({ t: 'Origen en una cámara', d: 'La ficha de origen dice que el vídeo salió de una cámara. No hemos comprobado su firma digital.' });

    /* Pistas que no deciden */
    const pantalla = /screen[ _-]?record|grabaci[oó]n de pantalla|RPReplay/i.test(n);
    if (pantalla) notas.push({ t: 'Parece una grabación de pantalla', d: 'Al hacerla se pierden los datos del vídeo original.' });
    else if (/-WA\d{4}|whatsapp/i.test(n)) notas.push({ t: 'Parece venir de WhatsApp', d: 'Al enviarlo se suelen borrar los datos ocultos.' });
    if (!aparato && toma(/^com\.android\.version$/)) notas.push({ t: 'Pasó por un Android', d: 'Lo guardó un aparato Android, pero muchos no anotan el modelo. No podemos saber si lo grabó su cámara.' });
    if (firmas.some(f => CONVERSORES.test(f))) notas.push({ t: 'Vídeo convertido', d: 'Un programa volvió a guardar el archivo. Es muy común y no indica engaño, pero puede borrar datos.' });

    /* Resultado */
    const sinIA = { t: 'Sin marcas de IA en el archivo', d: 'No encontramos ninguna, pero se pueden borrar: que falten no demuestra nada.' };
    const r = { formato: d.formato, fps: d.fps || 0 };
    if (ia.length) {
      r.tipo = 'ia';
      // El esquema de ComfyUI no aclara si se partió de cero o de un vídeo real.
      r.veredicto = comfy && soloComfy ? 'Hecho o modificado con IA' : mezclada.test(d.c2pa + d.xmp) || camara.length ? 'Modificado con IA' : 'Hecho con IA';
      r.pruebas = [...ia, ...edicion, ...camara];
      if (!camara.length) r.pruebas.push({ t: 'Sin rastro de cámara', d: 'No aparece ningún modelo de cámara ni de teléfono.' });
      r.limite = 'Nos basamos en lo que declara el propio archivo. Alguien podría haber añadido esos datos a propósito, aunque no es habitual.';
    } else if (china) {
      r.tipo = 'sin'; r.veredicto = 'Posible IA, sin confirmar';
      r.pruebas = [...notas, ...edicion, ...camara];
      r.limite = 'Es el aviso de una plataforma, no una prueba.';
    } else if (edicion.length && !camara.length) {
      r.tipo = 'sin'; r.veredicto = 'Editado, pero no sabemos de dónde salió';
      r.pruebas = [...edicion, { t: 'Sin rastro de cámara', d: 'Puede ser una grabación montada o un vídeo de IA guardado con un editor.' }, ...notas, sinIA];
      r.limite = 'Este resultado no significa que sea real ni que sea falso.';
    } else if (edicion.length) {
      r.tipo = 'editada'; r.veredicto = 'Editado, sin señales de IA';
      r.pruebas = [...edicion, ...camara, ...notas, sinIA];
      r.limite = 'Algunos editores incluyen herramientas de IA y no siempre lo dejan escrito en el archivo.';
    } else if ((completa || captura) && !pantalla) {
      r.tipo = 'real'; r.veredicto = 'Parece grabado con una cámara';
      r.pruebas = [...camara, ...notas, { t: 'Sin programas de edición', d: 'El archivo no nombra ninguno de los que conocemos.' }, sinIA];
      r.limite = 'Esos datos se pueden falsificar, y un corte hecho en el propio móvil puede no dejar rastro. Esta versión no analiza la imagen ni el sonido.';
    } else {
      r.tipo = 'sin'; r.veredicto = 'Sin pruebas suficientes';
      r.pruebas = [...notas, ...camara];
      if (!r.pruebas.length) r.pruebas.push({ t: 'Sin datos de origen', d: 'El archivo no dice con qué cámara o programa se hizo. Es lo normal si viene de una red social o de un chat.' });
      r.pruebas.push(sinIA, { t: 'Qué puedes hacer', d: 'Busca el archivo original, sin pasar por chats ni grabaciones de pantalla, y vuelve a probar.' });
      r.limite = 'Este resultado no significa que sea real ni que sea falso.';
    }
    return r;
  }

  function fecha(t) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
  }

  async function analizar(f, nombre) {
    const t = await formato(f);
    if (!t) return { tipo: 'error', veredicto: 'No podemos leer este archivo', pruebas: [{ t: 'Formato no admitido', d: 'Prueba con un vídeo MP4, MOV, 3GP, WebM o MKV.' }], limite: '' };
    return evaluar(t === 'mp4' ? await leerMp4(f) : await leerWebm(f), nombre || f.name);
  }

  global.EscudoVideo = { analizar, esVideo: async f => !!(await formato(f)) };
})(window);
