/* EscudoIA: dibuja un audio para mirarlo despacio. No decide si está editado. */
(function () {
  const $ = id => document.getElementById(id), a = $('audio');
  const HZ = 8000, VENTANA = 3, MAX = 60 * 1024 * 1024;
  const PROGRAMAS = [
    [/audacity/i, 'Audacity'], [/adobe audition/i, 'Adobe Audition'], [/adobe premiere/i, 'Adobe Premiere'], [/garageband/i, 'GarageBand'],
    [/logic pro/i, 'Logic Pro'], [/wavepad/i, 'WavePad'], [/lexis audio/i, 'Lexis Audio Editor'], [/capcut/i, 'CapCut'],
    [/elevenlabs/i, 'ElevenLabs, una IA que crea voces', true]
  ];
  let datos = null, dura = 0, url = null, turno = 0, cuadro = 0, picos = null;

  // Nombres de programas escritos en el principio o el final del archivo.
  async function programas(f) {
    const n = 200000, leer = async (i, j) => new TextDecoder('latin1').decode(await f.slice(i, j).arrayBuffer());
    const t = await leer(0, n) + (f.size > n ? '\n' + await leer(Math.max(n, f.size - n), f.size) : '');
    return { lista: PROGRAMAS.filter(p => p[0].test(t)), convertido: /Lavf\d|Lavc\d/.test(t) };
  }

  // Se baja a 8 kHz y un canal: basta para dibujarlo y gasta poca memoria.
  async function abrir(f) {
    const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const b = await new C(1, 1, HZ).decodeAudioData(await f.arrayBuffer());
    const s = new Float32Array(b.length);
    for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) s[i] += d[i] / b.numberOfChannels; }
    return { s, hz: b.sampleRate, dura: b.duration };
  }

  function altura(d, ini, fin) {
    let m = 0;
    for (let i = Math.max(0, ini); i < Math.min(d.s.length, fin); i++) { const v = Math.abs(d.s[i]); if (v > m) m = v; }
    return m;
  }
  function lienzo(c) {
    const r = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * r)) c.width = Math.round(w * r);
    if (c.height !== Math.round(h * r)) c.height = Math.round(h * r);
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
    return { g, w, h };
  }
  // La raíz cuadrada agranda lo flojo: así se ve el ruido de fondo.
  const alto = (v, h) => Math.max(1, Math.sqrt(v / datos.max) * (h - 12));

  function pinta() {
    if (!datos) return;
    const t = a.currentTime || 0;
    let { g, w, h } = lienzo($('todo'));
    if (!picos || picos.length !== w) { const paso = datos.s.length / w; picos = Array.from({ length: w }, (_, x) => altura(datos, Math.floor(x * paso), Math.ceil((x + 1) * paso))); }
    const ini = Math.max(0, Math.min(t - VENTANA / 2, dura - VENTANA));
    g.fillStyle = '#16331f'; g.fillRect(ini / dura * w, 0, Math.min(1, VENTANA / dura) * w, h);
    g.fillStyle = '#b9c3d4'; picos.forEach((v, x) => { const y = alto(v, h); g.fillRect(x, (h - y) / 2, 1, y); });
    g.fillStyle = '#39FF88'; g.fillRect(t / dura * w - 1, 0, 2, h);

    ({ g, w, h } = lienzo($('cerca')));
    const paso = VENTANA * datos.hz / w;
    g.fillStyle = '#b9c3d4';
    for (let x = 0; x < w; x++) {
      const i = Math.floor(ini * datos.hz + x * paso);
      if (i >= datos.s.length) break;
      const y = alto(altura(datos, i, i + Math.ceil(paso)), h); g.fillRect(x, (h - y) / 2, 1, y);
    }
    g.fillStyle = '#39FF88'; g.fillRect((t - ini) / VENTANA * w - 1, 0, 2, h);
    $('cerca').dataset.ini = ini;
    $('tiempo').textContent = reloj(t) + ' de ' + reloj(dura);
  }
  const reloj = s => Math.floor(s / 60) + ':' + (s % 60 < 9.95 ? '0' : '') + (s % 60).toFixed(1).replace('.', ',');
  const sigue = () => { cancelAnimationFrame(cuadro); pinta(); if (!a.paused) cuadro = requestAnimationFrame(sigue); };
  const ir = t => { a.currentTime = Math.max(0, Math.min(dura - .01, t)); pinta(); };
  const evento = r => { if (window.EscudoAnalitica) EscudoAnalitica.evento('audio_editado', { resultado: r }); };

  async function mira(f) {
    if (!f) return;
    const mio = ++turno;
    a.pause(); $('elegir').disabled = true; $('elegir').textContent = 'Abriendo…';
    let fallo = '', d, p;
    try {
      if (f.size > MAX) fallo = 'Este archivo pasa de 60 MB. Prueba con uno más pequeño.';
      else { [d, p] = await Promise.all([abrir(f), programas(f)]); if (!(d.dura > .2)) fallo = 'Este audio es demasiado corto.'; }
    } catch (e) { fallo = 'No hemos podido abrir este archivo. Prueba con otro navegador o con otra copia.'; }
    if (mio !== turno) return;
    $('elegir').disabled = false; $('elegir').textContent = 'Elegir otro audio';
    if (fallo) { $('nota').textContent = fallo; $('resultado').hidden = true; datos = null; evento('error'); return; }
    $('nota').textContent = 'El audio no sale de tu dispositivo. Usa el original si lo tienes.';
    d.max = altura(d, 0, d.s.length) || 1; datos = d; dura = d.dura; picos = null;
    if (url) URL.revokeObjectURL(url);
    a.src = url = URL.createObjectURL(f); ponLento(false);
    $('titulo').textContent = 'Míralo y escúchalo';
    const ia = p.lista.filter(x => x[2]), ed = p.lista.filter(x => !x[2]);
    $('programa').textContent = ia.length ? 'El archivo guarda el nombre de ' + ia[0][1] + '. Es una señal importante.'
      : ed.length ? 'El archivo guarda el nombre de ' + ed.map(x => x[1]).join(' y ') + ', un programa para editar. No sabemos qué se cambió: puede ser solo un corte al principio.'
      : p.convertido ? 'Un programa volvió a guardar este archivo. Es muy común y no indica engaño.'
      : 'El archivo no nombra ningún programa de edición de los que conocemos. Casi nunca queda escrito, así que no demuestra nada.';
    $('resultado').hidden = false; pinta();
    $('resultado').scrollIntoView({ behavior: 'instant' }); $('resultado').focus({ preventScroll: true });
    evento(ia.length ? 'ia' : ed.length ? 'editor' : 'sin');
  }

  const ponLento = si => { a.defaultPlaybackRate = a.playbackRate = si ? .5 : 1; $('lento').setAttribute('aria-pressed', si); };
  $('lento').onclick = () => ponLento($('lento').getAttribute('aria-pressed') !== 'true');
  $('play').onclick = () => { if (a.paused) a.play().catch(() => { $('tiempo').textContent = 'Este navegador no puede reproducirlo, pero el dibujo sí vale.'; }); else a.pause(); };
  a.onplay = () => { $('play').textContent = '❚❚ Parar'; sigue(); };
  a.onpause = a.onended = () => { $('play').textContent = '▶ Escuchar'; pinta(); };
  a.onseeked = pinta;
  $('atras').onclick = () => ir(a.currentTime - 1);
  $('adelante').onclick = () => ir(a.currentTime + 1);
  const donde = (c, e) => { const r = c.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
  $('todo').onclick = e => ir(donde($('todo'), e) * dura);
  $('cerca').onclick = e => ir(+$('cerca').dataset.ini + donde($('cerca'), e) * VENTANA);
  addEventListener('resize', () => { picos = null; pinta(); });

  $('elegir').onclick = () => $('archivo').click();
  $('archivo').onchange = e => { mira(e.target.files[0]); e.target.value = ''; };
  addEventListener('dragover', e => { e.preventDefault(); $('panel').classList.add('sobre'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) $('panel').classList.remove('sobre'); });
  addEventListener('drop', e => { e.preventDefault(); $('panel').classList.remove('sobre'); mira(e.dataTransfer.files[0]); });
})();