/* EscudoIA: mira qué aporta cada archivo para demostrar que una imagen es tuya. No envía nada a ningún sitio.
   Necesita detector.js, limpiador.js y visor.js.
   Uso: const r = await EscudoPruebas.mirar(file)
   r = { nombre, nivel: 'fuerte' | 'ayuda' | 'poco' | 'ojo' | 'error', titulo, frases: [], resumen, huella } */
(function (global) {
  'use strict';

  const MAX_FOTO = 150 * 1024 * 1024, MAX_HUELLA = 400 * 1024 * 1024;
  const RAW = /\.(dng|cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|x3f|3fr|iiq|rwl|gpr)$/i;
  const CABEZA_RAW = /^(II\*\0|MM\0\*|IIRO|IIRS|MMOR|IIU\0|FUJIFILM|FOVb|II\x1a\0|[\s\S]{4}ftypcrx )/;
  const VIDEO = /\.(mp4|mov|m4v|webm|avi|mkv)$/i;
  const latin = b => { let t = ''; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return t; };
  const trozo = async (f, a, z) => new Uint8Array(await f.slice(Math.max(0, a), z).arrayBuffer());

  /* ---------- Proyectos de dibujo y edición ---------- */
  // Cuántas capas dice tener un archivo de Photoshop. null si no se puede leer.
  async function capasPsd(f) {
    try {
      const v = async (p, n) => new DataView((await trozo(f, p, p + n)).buffer);
      const grande = (await v(4, 2)).getUint16(0) === 2;
      let p = 26;
      p += 4 + (await v(p, 4)).getUint32(0);
      p += 4 + (await v(p, 4)).getUint32(0);
      const n = grande ? 8 : 4, c = await v(p, n * 2 + 2);
      const largo = grande ? c.getUint32(8) * 4294967296 + c.getUint32(12) : c.getUint32(4);
      return largo ? Math.abs(c.getInt16(n * 2)) : 0;
    } catch (e) { return null; }
  }

  // Nombres de lo que hay dentro de un ZIP, leídos de su índice final.
  async function nombresZip(f) {
    const cola = await trozo(f, f.size - 66000, f.size), v = new DataView(cola.buffer), r = [];
    let e = cola.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) return r;
    const largo = v.getUint32(e + 12, true), ini = v.getUint32(e + 16, true);
    if (ini + largo > f.size || largo > 3e7) return r;
    const d = await trozo(f, ini, ini + largo), w = new DataView(d.buffer);
    for (let p = 0; p + 46 <= d.length && w.getUint32(p, true) === 0x02014b50;) {
      const n = w.getUint16(p + 28, true);
      r.push(new TextDecoder().decode(d.subarray(p + 46, p + 46 + n)));
      p += 46 + n + w.getUint16(p + 30, true) + w.getUint16(p + 32, true);
    }
    return r;
  }

  async function proyecto(f, cab) {
    const t = latin(cab), ext = (/\.([a-z0-9]+)$/i.exec(f.name) || ['', ''])[1].toLowerCase();
    if (t.startsWith('8BPS')) return { programa: 'Photoshop', capas: await capasPsd(f) };
    if (t.startsWith('gimp xcf')) return { programa: 'GIMP', capas: null };
    if (t.startsWith('CSFCHUNK')) return { programa: 'Clip Studio Paint', capas: null };
    if (t.startsWith('PK')) {
      const n = await nombresZip(f);
      if (t.includes('application/x-krita')) return { programa: 'Krita', capas: n.filter(k => /\/layers\/layer\d+$/.test(k)).length || null };
      if (n.includes('Document.archive')) return { programa: 'Procreate', capas: null, video: n.some(k => /^video\/segments\//.test(k)) };
      if (t.includes('image/openraster')) return { programa: 'OpenRaster', capas: n.filter(k => /^data\/layer[^/]*\.png$/.test(k)).length || null };
    }
    const otros = { afphoto: 'Affinity', afdesign: 'Affinity', af: 'Affinity', ai: 'Illustrator', sai: 'PaintTool SAI', sai2: 'PaintTool SAI', fresco: 'Adobe Fresco' };
    return otros[ext] ? { programa: otros[ext], capas: null } : null;
  }

  function deProyecto(p) {
    if (p.programa === 'Photoshop' && p.capas === null) return null;
    if (p.capas !== null && p.capas < 2) return { nivel: 'poco', titulo: 'Proyecto de ' + p.programa + ' con una sola capa', frases: ['Una imagen pegada en un proyecto se ve igual que esto. Busca una versión anterior con los pasos separados.'], resumen: '' };
    const con = p.capas ? ' con ' + p.capas + ' capas' : '';
    return {
      nivel: p.capas ? 'fuerte' : 'ayuda', etiqueta: p.capas ? '' : 'Prueba fuerte si tiene varias capas', titulo: 'Proyecto de ' + p.programa + con,
      frases: [...(p.capas ? [] : ['Aquí no podemos contar sus capas. Míralo tú: si solo tiene una, aporta poco.']), 'Ábrelo delante de quien duda y enciende y apaga las capas. Enseña también el boceto y las correcciones.', ...(p.video ? ['Lleva dentro la grabación del proceso. Se ve en Procreate, en «Acciones» y «Vídeo».'] : [])],
      resumen: 'El proyecto original de ' + p.programa + con + (p.video ? ', con la grabación del proceso' : '')
    };
  }

  /* ---------- Fotos ---------- */
  const dato = (r, grupo, nombre) => { const g = r && r.grupos.find(k => k.id === grupo), d = g && g.datos.find(k => k[0] === nombre); return d ? d[1] : ''; };
  function ficha(r) {
    const marca = dato(r, 'aparato', 'Marca'), modelo = dato(r, 'aparato', 'Modelo');
    return {
      camara: modelo ? (marca && !modelo.toLowerCase().startsWith(marca.split(' ')[0].toLowerCase()) ? marca + ' ' : '') + modelo : marca,
      fecha: dato(r, 'cuando', 'Foto hecha').split(' a las ')[0], programa: dato(r, 'aparato', 'Programa'),
      ajustes: !!(r && r.grupos.some(g => g.id === 'ajustes' && g.datos.some(d => /exposición|Apertura|Sensibilidad/.test(d[0]))))
    };
  }
  const hecha = (d, raw) => (d.camara ? (raw ? ', hecho con ' : ', hecha con ') + d.camara : '') + (d.fecha ? ' el ' + d.fecha : '');

  async function medidas(f) {
    try { const i = await createImageBitmap(f), t = i.width + ' × ' + i.height; i.close(); return t; } catch (e) { return ''; }
  }

  async function deRaw(b) {
    let r = null;
    try {
      if (latin(b.subarray(0, 8)) === 'FUJIFILM') { const v = new DataView(b.buffer, b.byteOffset), p = v.getUint32(84); r = await EscudoVisor.leer(b.subarray(p, p + v.getUint32(88))); }
      else r = await EscudoVisor.leer(b, { raw: true });
    } catch (e) { /* El RAW vale igual aunque no sepamos leer sus datos. */ }
    const d = ficha(r);
    return {
      nivel: 'fuerte', titulo: 'Archivo RAW' + hecha(d, true),
      frases: ['Es lo que guarda la cámara antes de hacer la foto normal. Los generadores de IA no suelen dar este tipo de archivo.', 'Ábrelo junto a la foto que publicaste, para que se vea que es la misma escena.'],
      resumen: 'El archivo RAW' + hecha(d, true)
    };
  }

  async function deFoto(f, b) {
    const r = await EscudoVisor.leer(b);
    if (!r) return null;
    const [a, m] = await Promise.all([EscudoDetector.analizar(b, f.name), medidas(f)]), d = ficha(r);
    if (a.tipo === 'ia') return {
      nivel: 'ojo', titulo: 'Este archivo dice que lleva IA',
      frases: ['Tiene una marca que declara que se hizo o se modificó con IA. Las redes leen marcas como esta para poner su etiqueta.', 'Si solo usaste una función de IA para retocar, dilo tal cual y enseña la foto de antes del retoque.'], resumen: ''
    };
    if (d.camara && d.ajustes) return {
      nivel: 'ayuda', titulo: 'Foto con datos de cámara' + hecha(d),
      frases: ['Estos datos ayudan, pero se pueden cambiar. Acompáñala con el RAW o con otras fotos del mismo momento.', ...(m ? ['Mide ' + m + ' píxeles. Si la copia publicada es más pequeña, tener la grande también cuenta a tu favor.'] : []), ...(r.ubicada ? ['Lleva el lugar exacto donde se hizo. No la publiques así.'] : [])],
      resumen: 'La foto original' + hecha(d) + (m ? ', de ' + m + ' píxeles' : '')
    };
    return { nivel: 'poco', titulo: 'Imagen sin datos de cámara', frases: ['Puede ser una copia de un chat, de una red social o una exportación. Busca el original en el teléfono, en la cámara o en el programa donde la hiciste.'], resumen: '' };
  }

  async function huella(f) {
    if (f.size > MAX_HUELLA || !global.crypto || !crypto.subtle) return '';
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
    return Array.from(h, n => n.toString(16).padStart(2, '0')).join('');
  }

  async function mirar(f) {
    let r = null;
    try {
      const cab = await trozo(f, 0, 200), p = await proyecto(f, cab);
      if (!f.size) r = null;
      else if (p) r = deProyecto(p);
      else if (VIDEO.test(f.name) || /^video\//.test(f.type)) r = {
        nivel: 'ayuda', titulo: 'Vídeo',
        frases: ['Si grabaste cómo lo hacías, ayuda. No basta solo: la IA ya puede imitar el vídeo de un dibujo.', 'Vale más si se te ve borrar, corregir y cambiar de idea.'], resumen: 'Un vídeo del proceso'
      };
      else if (RAW.test(f.name) && CABEZA_RAW.test(latin(cab.subarray(0, 16)))) r = await deRaw(await trozo(f, 0, Math.min(f.size, MAX_FOTO)));
      else if (f.size <= MAX_FOTO) r = await deFoto(f, new Uint8Array(await f.arrayBuffer()));
      if (!r) r = { nivel: 'error', titulo: 'No sabemos leer este archivo', frases: ['Prueba con la foto original, un RAW, un proyecto con capas o un vídeo del proceso.'], resumen: '' };
      r.huella = r.nivel === 'error' ? '' : await huella(f);
    } catch (e) {
      console.error(e);
      r = { nivel: 'error', titulo: 'No hemos podido abrir este archivo', frases: ['Puede estar dañado o ser demasiado grande. Prueba con otra copia.'], resumen: '', huella: '' };
    }
    r.nombre = f.name;
    return r;
  }

  global.EscudoPruebas = { mirar };
})(window);
