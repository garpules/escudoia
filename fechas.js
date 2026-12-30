/* EscudoIA: reúne todas las fechas de una foto y dice cuál es la más fiable. No envía nada a ningún sitio.
   Necesita detector.js, limpiador.js y visor.js.
   Uso: const r = await EscudoFechas.mirar(bytes, nombre, fechaDelArchivo)
   r = { nivel: 'hecha' | 'dudosa' | 'pista' | 'tope' | 'sinfecha', titulo, nota, avisos: [texto], fechas: [{ t, v, d }] } o null si no es una foto que sepamos leer. */
(function (global) {
  'use strict';

  const DIA = 86400000;
  const dos = n => String(n).padStart(2, '0');
  // Las fechas se guardan como si fueran hora universal para que el huso del visitante no las mueva.
  const crea = (a, m, d, h, mi, s) => {
    const conHora = h !== undefined, f = new Date(Date.UTC(+a, m - 1, +d, +(h || 0), +(mi || 0), +(s || 0)));
    return f.getUTCFullYear() === +a && f.getUTCMonth() === m - 1 && f.getUTCDate() === +d && +(h || 0) < 24 && +(mi || 0) < 60 && +(s || 0) < 60 ? { ms: f.getTime(), conHora } : null;
  };
  const deLocal = ms => { const f = new Date(ms); return crea(f.getFullYear(), f.getMonth() + 1, f.getDate(), f.getHours(), f.getMinutes(), f.getSeconds()); };
  const ahora = () => deLocal(Date.now()).ms;
  const deVisor = t => { const m = /^(\d\d)\/(\d\d)\/(\d{4})(?: a las (\d\d):(\d\d)(?::(\d\d))?)?/.exec(t || ''); return m ? crea(m[3], +m[2], m[1], m[4], m[5], m[6]) : null; };
  const deIso = t => { const m = /(\d{4})[-:](\d\d)[-:](\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?/.exec(t || ''); return m ? crea(m[1], +m[2], m[3], m[4], m[5], m[6]) : null; };

  const largo = f => new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(f.ms).replace(/^(\S+), /, '$1 ');
  const hora = f => { const x = new Date(f.ms); return dos(x.getUTCHours()) + ':' + dos(x.getUTCMinutes()); };
  const corto = f => { const x = new Date(f.ms); return dos(x.getUTCDate()) + '/' + dos(x.getUTCMonth() + 1) + '/' + x.getUTCFullYear() + (f.conHora ? ' a las ' + hora(f) : ''); };
  function hace(f) {
    const a = new Date(ahora()), b = new Date(f.ms);
    let meses = (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + a.getUTCMonth() - b.getUTCMonth();
    if (a.getUTCDate() < b.getUTCDate()) meses--;
    if (meses >= 12) { const n = Math.floor(meses / 12); return 'Hace ' + n + (n === 1 ? ' año' : ' años'); }
    if (meses >= 1) return 'Hace ' + meses + (meses === 1 ? ' mes' : ' meses');
    const d = Math.floor(a / DIA) - Math.floor(b / DIA);
    return d <= 0 ? 'Hoy' : d === 1 ? 'Ayer' : 'Hace ' + d + ' días';
  }

  /* ---------- La fecha escondida en el nombre ---------- */
  function delNombre(nombre) {
    const n = (nombre || '').replace(/\.[a-z0-9]+$/i, ''), vale = f => f && f.ms > Date.UTC(1995, 0) && f.ms < ahora() + DIA;
    const captura = /screenshot|captura|screen shot/i.test(n), wa = /-WA\d+/i.test(n) || /whatsapp/i.test(n);
    const m = /(?:^|\D)((?:19|20)\d\d)([-_.]?)(0[1-9]|1[0-2])\2([0-2]\d|3[01])(?:(?:[-_. T]|\s?(?:at|a las)\s?)+([01]\d|2[0-3])[-_.:h]?([0-5]\d)(?:[-_.:]?([0-5]\d))?)?(?!\d{4,}$)/i.exec(n);
    let f = null, tipo = captura ? 'captura' : wa ? 'whatsapp' : 'nombre';
    if (m) {
      // «WA0012» no es una hora: en esos nombres solo vale el día.
      f = /-WA\d+/i.test(n) ? crea(m[1], +m[3], m[4]) : crea(m[1], +m[3], m[4], m[5], m[6], m[7]);
      // Los Pixel ponen la hora universal en el nombre.
      if (f && f.conHora && /^PXL_/i.test(n)) f = deLocal(f.ms);
    } else {
      const e = /(?:^|\D)(1\d{12})(?:\D|$)/.exec(n);
      if (e) { f = deLocal(+e[1]); tipo = captura ? 'captura' : 'guardada'; }
    }
    return vale(f) ? { f, tipo } : null;
  }

  async function mirar(b, nombre, modificado) {
    const v = await EscudoVisor.leer(b);
    if (!v) return null;
    const d = await EscudoDetector.analizar(b, nombre), hoy = ahora();
    const valor = (id, n) => ((v.grupos.find(g => g.id === id) || { datos: [] }).datos.find(x => x[0] === n) || [])[1];
    const fechas = [], avisos = [], pon = (t, f, d) => { if (f && !fechas.some(x => x.t === t)) fechas.push({ t, f, v: corto(f), d }); return f; };

    const zona = valor('cuando', 'Zona horaria');
    const hecha = pon('La apuntó la cámara', deVisor(valor('cuando', 'Foto hecha')) || deVisor(valor('xmp', 'exif:DateTimeOriginal')) || deVisor(valor('xmp', 'Fecha')), 'El momento de hacer la foto, según el reloj de la cámara' + (zona && /^[+-]\d\d:\d\d$/.test(zona) ? ' (' + zona + ' respecto a la hora universal).' : '.'));
    const sat = pon('La dio el satélite', deVisor(valor('lugar', 'Hora del satélite')), 'Viene del GPS, en hora universal: no depende del reloj del móvil.');
    const nom = delNombre(nombre);
    if (nom) pon('Está en el nombre', nom.f, { captura: 'El día en que se hizo la captura, no la foto que sale en ella.', whatsapp: 'El día en que pasó por WhatsApp. La foto puede ser más antigua.', guardada: 'El momento en que se guardó en un teléfono. La foto puede ser más antigua.', nombre: 'Muchos móviles y cámaras ponen la fecha en el nombre. Se puede cambiar escribiendo otro.' }[nom.tipo]);
    const digital = deVisor(valor('cuando', 'Pasada a digital'));
    if (digital && (!hecha || Math.abs(digital.ms - hecha.ms) > 60000)) pon('Pasada a digital', digital, 'En una foto de papel, el día en que se escaneó.');
    const creada = deVisor(valor('xmp', 'Creada')) || deIso(valor('persona', 'Creation Time') || valor('persona', 'date:create'));
    if (creada && (!hecha || Math.abs(creada.ms - hecha.ms) > DIA)) pon('Archivo creado', creada, 'Cuándo se creó este archivo. No siempre es cuando se hizo la foto.');
    const guardada = deVisor(valor('cuando', 'Archivo guardado')) || deVisor(valor('xmp', 'Modificada'));
    if (guardada && (!hecha || Math.abs(guardada.ms - hecha.ms) > 60000)) pon('Guardada por última vez', guardada, 'La última vez que la guardó una cámara o un programa.');
    // La fecha del archivo cambia al descargarlo o copiarlo; si es de ahora mismo no aporta nada.
    const copia = modificado && Date.now() - modificado > 120000 && modificado > Date.UTC(1995, 0) ? deLocal(modificado) : null;
    if (copia) pon('Esta copia', copia, 'Cuándo llegó el archivo a tu dispositivo. Cambia al descargarlo o copiarlo.');

    /* Lo que no cuadra */
    const reloj = f => { const x = new Date(f.ms); return f.ms > hoy + DIA ? 'La fecha es del futuro: el reloj de la cámara estaba mal o alguien la cambió.' : x.getUTCFullYear() < 1990 ? 'Es anterior a las cámaras digitales: puede ser un reloj sin poner en hora o una foto escaneada.' : x.getUTCMonth() === 0 && x.getUTCDate() === 1 && x.getUTCHours() < 1 && f.conHora ? 'Es un 1 de enero a medianoche: muchas cámaras ponen esa fecha cuando nadie las puso en hora.' : ''; };
    let mala = hecha ? reloj(hecha) : '';
    if (mala) avisos.push(mala);
    // Los husos horarios van de 12 horas menos a 14 más que la hora universal: fuera de ahí, un reloj está mal.
    const dif = hecha && hecha.conHora && sat && sat.conHora ? (hecha.ms - sat.ms) / 3600000 : null;
    if (dif !== null && (dif < -12.5 || dif > 14.5)) { mala = mala || 'x'; avisos.push('La hora de la cámara y la del satélite están demasiado lejos: ningún país explica esa diferencia. El reloj de la cámara estaba mal, o alguien cambió una de las dos.'); }
    else if (dif !== null && Math.abs(dif) >= .9) fechas.find(x => x.f === sat).d += ' La diferencia con la cámara es normal: cada país tiene su hora.';
    if (hecha && nom && nom.tipo === 'nombre' && Math.abs(Math.floor(hecha.ms / DIA) - Math.floor(nom.f.ms / DIA)) > 1) avisos.push('El nombre dice otro día. Puede ser el día en que se copió o se editó.');
    if (hecha && guardada && hecha.ms - guardada.ms > 1.2 * DIA) { mala = mala || 'x'; avisos.push('Según el archivo, se guardó antes de hacerse. Alguna de las dos fechas está mal.'); }
    if (d.tipo === 'ia' && fechas.length) avisos.push('El archivo dice que se usó IA: la fecha es la de la imagen, no la de algo que ocurrió.');

    /* Resultado */
    const r = { avisos };
    const cuando = f => 'El ' + largo(f), detalle = f => (f.conHora ? 'A las ' + hora(f) + '. ' : '') + hace(f) + '.';
    const topes = [nom && nom.f, digital, creada, guardada, copia].filter(f => f && f.ms <= hoy + DIA).sort((a, z) => a.ms - z.ms);
    if (hecha && !mala) { r.nivel = 'hecha'; r.titulo = cuando(hecha); r.nota = detalle(hecha) + ' Lo apuntó la cámara al hacerla.'; }
    else if (sat && sat.ms <= hoy + DIA) { r.nivel = 'hecha'; r.titulo = cuando(sat); r.nota = hace(sat) + '. Lo dice el satélite, que no depende del reloj de la cámara.'; }
    else if (hecha) { r.nivel = 'dudosa'; r.titulo = 'La fecha no es de fiar'; r.nota = 'La cámara apuntó el ' + corto(hecha) + ', pero hay algo que no cuadra.'; }
    else if (nom && nom.tipo === 'nombre') { r.nivel = 'pista'; r.titulo = 'Seguramente, ' + cuando(nom.f).replace(/^E/, 'e'); r.nota = detalle(nom.f) + ' Solo lo dice el nombre del archivo.'; }
    else if (nom && nom.tipo === 'captura') { r.nivel = 'pista'; r.titulo = 'Captura hecha ' + cuando(nom.f).replace(/^E/, 'e'); r.nota = 'Lo que se ve en ella puede ser de mucho antes.'; }
    else if (topes.length) { r.nivel = 'tope'; r.titulo = 'Como muy tarde, ' + cuando(topes[0]).replace(/^E/, 'e'); r.nota = 'Ese día el archivo ya existía. La foto es de entonces o de antes, pero no guarda cuándo se hizo.'; }
    else { r.nivel = 'sinfecha'; r.titulo = 'No guarda ninguna fecha'; r.nota = d.tipo === 'ia' ? 'El archivo dice que se usó IA, y esas imágenes muchas veces no la llevan.' : 'Es lo normal si viene de un chat, de una red social o de una captura. Pide el original.'; }
    r.fechas = fechas.map(({ t, v, d }) => ({ t, v, d }));
    return r;
  }

  global.EscudoFechas = { mirar, delNombre };
})(window);
