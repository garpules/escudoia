/* EscudoIA: busca en una foto señales de que se retocó. No envía nada a ningún sitio.
   Necesita detector.js, limpiador.js y visor.js.
   Uso: const r = await EscudoRetoque.mirar(bytes, nombre)
   r = { nivel: 'ia' | 'editada' | 'dudas' | 'limpia' | 'sindatos', titulo, nota, pistas: [{ t, d, lista? }], miniatura } o null si no es una foto que sepamos leer.
   No mira si la imagen «parece» retocada: solo lo que el archivo dice y si la miniatura guardada coincide con la foto. */
(function (global) {
  'use strict';

  const utf8 = b => new TextDecoder().decode(b);
  const MAX_LEE = 60 * 1024 * 1024;

  // Los que ya conoce detector.js no se repiten aquí.
  const OTROS = [
    [/windows photo editor|microsoft (windows )?photos?\b/i, 'Fotos de Windows'], [/^paint$|microsoft paint/i, 'Paint'], [/polarr/i, 'Polarr'], [/photodirector/i, 'PhotoDirector'],
    [/paint ?shop/i, 'PaintShop Pro'], [/acdsee/i, 'ACDSee'], [/\bdxo\b/i, 'DxO'], [/luminar/i, 'Luminar'], [/meitu|beautyplus/i, 'BeautyPlus'], [/youcam/i, 'YouCam'],
    [/remini/i, 'Remini'], [/faceapp/i, 'FaceApp'], [/inshot/i, 'InShot'], [/rawtherapee/i, 'RawTherapee'], [/\bon1\b/i, 'ON1'], [/photo ?editor/i, 'un editor de fotos'], [/pixlr/i, 'Pixlr']
  ];

  /* ---------- Lo que dejó escrito el programa ---------- */
  function textoXmp(b) {
    try {
      if (EscudoLimpiador.formato(b)) return EscudoLimpiador.piezas(b).filter(p => p.clase === 'xmp').map(p => utf8(p.datos)).join('\n');
    } catch (e) { return ''; }
    const t = new TextDecoder('latin1').decode(b.length > MAX_LEE ? b.subarray(0, MAX_LEE) : b), i = t.indexOf('<x:xmpmeta'), f = i < 0 ? -1 : t.indexOf('</x:xmpmeta>', i);
    return f < 0 ? '' : utf8(b.subarray(i, f));
  }

  const LUZ = /^(Exposure|Contrast|Highlights|Shadows|Whites|Blacks|Brightness|Dehaze|FillLight|HighlightRecovery)(2012)?$/;
  const COLOR = /^(Vibrance|Saturation|(Hue|Saturation|Luminance)Adjustment\w+|IncrementalTemperature|IncrementalTint|SplitToning\w+Saturation|ColorGrade\w+Sat)$/;
  const DETALLE = /^(Clarity|Clarity2012|Texture)$/;
  // En la versión antigua de Lightroom, estos valores ya venían puestos sin tocar nada.
  const DE_SERIE = { Brightness: 50, Contrast: 25, Shadows: 5 };

  function ajustes(xmp) {
    const hay = new Set(), v = {};
    for (const m of xmp.matchAll(/\bcrs:(\w+)\s*=\s*["']([^"']*)["']/g)) v[m[1]] = m[2];
    for (const m of xmp.matchAll(/<crs:(\w+)>([^<]*)<\/crs:\1>/g)) v[m[1]] = m[2];
    if (/^false$/i.test(v.HasSettings || '')) return [];
    for (const k in v) {
      const n = parseFloat(v[k]);
      if (!n || n === DE_SERIE[k]) continue;
      if (LUZ.test(k)) hay.add('La luz: brillo, contraste o sombras');
      else if (COLOR.test(k)) hay.add('Los colores');
      else if (DETALLE.test(k)) hay.add('La nitidez o la textura');
    }
    if (/^true$/i.test(v.ConvertToGrayscale || '')) hay.add('La pasó a blanco y negro');
    if (/^true$/i.test(v.HasCrop || '')) hay.add('El encuadre: está recortada o enderezada');
    const con = re => { const m = re.exec(xmp); return !!m && /<rdf:li/.test(m[0]); };
    if (con(/<crs:(RetouchAreas|RetouchInfo)>[\s\S]*?<\/crs:\1>/)) hay.add('Borró o tapó alguna zona');
    if (con(/<crs:(\w+BasedCorrections)>[\s\S]*?<\/crs:\1>/)) hay.add('Una zona concreta de la foto, no toda');
    return [...hay];
  }

  const dia = t => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(t || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  function historia(xmp) {
    const pasos = [];
    for (const m of xmp.matchAll(/<rdf:li\b[^>]*?(?:\/>|>[\s\S]*?<\/rdf:li>)/g)) {
      const lee = k => { const f = new RegExp('stEvt:' + k + '(?:\\s*=\\s*["\']([^"\']*)|>([^<]*))').exec(m[0]); return f ? (f[1] || f[2] || '').trim() : ''; };
      if (lee('action') === 'saved') pasos.push({ cuando: dia(lee('when')), con: lee('softwareAgent').replace(/\s*\((Windows|Macintosh)\)/, '') });
    }
    return pasos;
  }

  const FICHA = [['cropped', 'El encuadre: está recortada'], ['resized', 'El tamaño'], ['color_adjustments', 'Los colores o la luz'], ['filtered', 'Le puso un filtro'], ['drawing', 'Dibujó o pintó encima'], ['placed', 'Añadió otra imagen'], ['edited(?!\\.metadata)', 'Otros cambios']];
  function ficha(b) {
    try {
      if (!EscudoLimpiador.formato(b)) return [];
      const t = EscudoLimpiador.piezas(b).filter(p => p.clase === 'ficha').map(p => new TextDecoder('latin1').decode(p.datos)).join('');
      return FICHA.filter(([k]) => new RegExp('c2pa\\.' + k).test(t)).map(([, d]) => d);
    } catch (e) { return []; }
  }

  /* ---------- La miniatura guardada, ¿es la misma foto? ---------- */
  const N = 24;
  // Pasa a N×N una zona de la imagen, girada en cuartos de vuelta. Devuelve grises, cuánto color hay y cuánta luz.
  function cuadro(im, z, giro) {
    const c = document.createElement('canvas'); c.width = c.height = N * 4;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.translate(N * 2, N * 2); g.rotate(giro * Math.PI / 2);
    g.drawImage(im, z.x, z.y, z.w, z.h, -N * 2, -N * 2, N * 4, N * 4);
    const d = g.getImageData(0, 0, N * 4, N * 4).data, gris = new Float64Array(N * N);
    let color = 0;
    for (let y = 0; y < N * 4; y++) for (let x = 0; x < N * 4; x++) {
      const i = (y * N * 4 + x) * 4, r = d[i], v = d[i + 1], a = d[i + 2];
      gris[(y >> 2) * N + (x >> 2)] += (r * .3 + v * .59 + a * .11) / 16;
      color += (Math.max(r, v, a) - Math.min(r, v, a)) / (N * N * 16);
    }
    return { gris, color };
  }
  function parecido(a, b) {
    const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < n; i++) { const p = a[i] - ma, q = b[i] - mb; ab += p * q; aa += p * p; bb += q * q; }
    // Con una imagen casi lisa no hay nada que comparar.
    return aa / n < 20 || bb / n < 20 ? null : ab / Math.sqrt(aa * bb);
  }
  const centro = (w, h, prop) => w / h > prop ? { x: (w - h * prop) / 2, y: 0, w: h * prop, h } : { x: 0, y: (h - w / prop) / 2, w, h: w / prop };
  // Las cámaras rellenan con negro los bordes de la miniatura. Solo se quitan si de verdad son negros.
  function bordesNegros(im, z) {
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let s = 0, n = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if (x >= z.x - 1 && x < z.x + z.w + 1 && y >= z.y - 1 && y < z.y + z.h + 1) continue;
      const i = (y * c.width + x) * 4; s += (d[i] + d[i + 1] + d[i + 2]) / 3; n++;
    }
    return n > 0 && s / n < 20;
  }

  async function miraMiniatura(b, mini) {
    let foto, peque;
    try { [foto, peque] = await Promise.all([createImageBitmap(new Blob([b])), createImageBitmap(new Blob([mini], { type: 'image/jpeg' }))]); } catch (e) { return null; }
    const pf = foto.width / foto.height, entera = im => ({ x: 0, y: 0, w: im.width, h: im.height });
    let mejor = null, forma = false, a = null;
    const base = cuadro(foto, entera(foto), 0);
    // La foto puede verse girada y su miniatura no: se prueban los cuatro lados.
    for (let giro = 0; giro < 4; giro++) {
      const prop = giro % 2 ? 1 / pf : pf, pm = peque.width / peque.height, casos = [];
      if (Math.abs(pm / prop - 1) < .05) casos.push([base, entera(peque)]);
      else {
        const z = centro(peque.width, peque.height, prop);
        if (bordesNegros(peque, z)) casos.push([base, z]);
        // Hay móviles que guardan la miniatura cuadrada, cortada por el centro.
        const pmg = giro % 2 ? 1 / pm : pm;
        if (Math.abs(pm - 1) < .02) casos.push([cuadro(foto, centro(foto.width, foto.height, pmg), 0), entera(peque)]);
      }
      for (const [f, z] of casos) {
        forma = true;
        const m = cuadro(peque, z, giro), p = parecido(f.gris, m.gris);
        if (p !== null && (mejor === null || p > mejor)) { mejor = p; a = m; }
      }
    }
    // Sin una forma que encaje, se mira si el contenido tampoco: así un relleno raro no da la alarma por sí solo.
    if (!forma) return { distinta: true, motivo: 'forma' };
    if (mejor !== null && mejor < .7) return { distinta: true, motivo: 'contenido', valor: mejor };
    if (a && a.color > 14 && base.color < 3) return { distinta: true, motivo: 'color', valor: mejor };
    return { distinta: false, valor: mejor };
  }

  /* ---------- Todo junto ---------- */
  const enSegundos = t => { const m = /^(\d\d)\/(\d\d)\/(\d{4}) a las (\d\d):(\d\d)(?::(\d\d))?$/.exec(t || ''); return m ? Date.UTC(m[3], m[2] - 1, m[1], m[4], m[5], m[6] || 0) / 1000 : null; };

  async function mirar(b, nombre) {
    const v = await EscudoVisor.leer(b);
    if (!v) return null;
    const d = await EscudoDetector.analizar(b, nombre), xmp = textoXmp(b), pistas = [];
    const valor = (id, n) => ((v.grupos.find(g => g.id === id) || { datos: [] }).datos.find(x => x[0] === n) || [])[1];
    const deEdicion = d.pruebas.filter(p => /^(Programa de edición|Ediciones declaradas)$/.test(p.t));
    const firmas = [valor('aparato', 'Programa'), valor('xmp', 'Programa'), valor('persona', 'Software')].filter(Boolean);
    const otro = OTROS.find(([re]) => firmas.some(f => re.test(f)));

    if (d.tipo === 'ia') d.pruebas.filter(p => /IA|Credenciales|Etiqueta de origen|Instrucciones|Midjourney/.test(p.t)).forEach(p => pistas.push({ t: p.t, d: p.d }));
    const programa = deEdicion.find(p => p.t === 'Programa de edición');
    if (programa) pistas.push({ t: 'Pasó por un programa', d: programa.d });
    else if (otro) pistas.push({ t: 'Pasó por un programa', d: 'El archivo guarda el nombre de ' + otro[1] + '. Puede ser solo un recorte o un giro.' });

    const cambios = ajustes(xmp), enFicha = ficha(b);
    if (cambios.length) pistas.push({ t: 'Qué cambió', d: 'El programa dejó apuntado esto:', lista: cambios });
    if (enFicha.length) pistas.push({ t: 'Cambios en su ficha de origen', d: 'La ficha del archivo registra esto:', lista: enFicha });

    // Si sabemos qué cambió, sobra decir que no lo sabemos.
    if (cambios.length || enFicha.length) pistas.forEach(p => { if (p.t === 'Pasó por un programa') p.d = p.d.replace(/ (No sabemos qué se cambió|Puede ser solo)[\s\S]*$/, ''); });

    const pasos = historia(xmp);
    if (pasos.length) {
      const lista = pasos.map(p => [p.cuando, p.con].filter(Boolean).join(', ')).filter(Boolean);
      const sin = [...new Set(lista)];
      pistas.push({ t: pasos.length === 1 ? 'Se guardó 1 vez' : 'Se guardó ' + pasos.length + ' veces', d: 'Es lo que cuenta su historial.', lista: sin.length > 6 ? [...sin.slice(0, 5), 'y ' + (sin.length - 5) + ' más'] : sin });
    }
    const fuerte = !!(programa || otro || cambios.length || enFicha.length || pasos.length);

    const hecha = enSegundos(valor('cuando', 'Foto hecha')), guardada = enSegundos(valor('cuando', 'Archivo guardado'));
    let debil = false;
    if (hecha !== null && guardada !== null && guardada - hecha > 120) {
      debil = true;
      pistas.push({ t: 'Se guardó otra vez después', d: 'Se hizo el ' + valor('cuando', 'Foto hecha') + ' y se guardó el ' + valor('cuando', 'Archivo guardado') + '. A veces basta con girarla.' });
    }

    const mini = v.miniatura ? await miraMiniatura(b, v.miniatura) : null;
    if (mini && mini.distinta) {
      debil = true;
      pistas.push({ t: 'La miniatura no coincide', d: mini.motivo === 'color' ? 'La foto está en blanco y negro, pero su miniatura guarda el color.' : mini.motivo === 'forma' ? 'Tiene otra forma: puede que la recortaran después. Compáralas abajo.' : 'Se ve distinta a la foto: puede que la cambiaran después. Compáralas abajo.' });
    }

    const r = { pistas, miniatura: v.miniatura, distinta: !!(mini && mini.distinta) };
    if (d.tipo === 'ia') { r.nivel = 'ia'; r.titulo = d.veredicto; r.nota = 'Lo declara el propio archivo.'; }
    else if (fuerte) { r.nivel = 'editada'; r.titulo = 'Sí, la editaron'; r.nota = 'Editar no es engañar: casi todas las fotos profesionales pasan por un programa.'; }
    else if (debil) { r.nivel = 'dudas'; r.titulo = r.distinta ? 'Hay algo que no cuadra' : 'Se guardó después de hacerla'; r.nota = r.distinta ? 'Es una pista, no una prueba.' : 'Eso solo no demuestra que la retocaran.'; }
    else if (d.tipo === 'real') { r.nivel = 'limpia'; r.titulo = 'No encontramos señales de retoque'; r.nota = 'Conserva los datos de la cámara y no nombra ningún programa. Aun así, alguien pudo borrar el rastro.'; }
    else { r.nivel = 'sindatos'; r.titulo = 'Este archivo no lo dice'; r.nota = 'No guarda el rastro de ningún programa, pero tampoco los datos completos de una cámara. Es lo normal si viene de un chat, de una red social o de una captura. Pide el original.'; }
    return r;
  }

  global.EscudoRetoque = { mirar };
})(window);
