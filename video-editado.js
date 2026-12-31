/* EscudoIA: busca saltos bruscos de imagen en un vídeo. No decide si hay engaño. */
(function () {
  const $ = id => document.getElementById(id), v = $('video');
  const W = 32, H = 32, PASO = .25, FINO = 1 / 30, TRAMO = 60, MUESTRA = 24, MINIMO = 6, VECES = 2.3, FUERTE = 45;
  const mini = document.createElement('canvas'); mini.width = W; mini.height = H;
  const g = mini.getContext('2d', { willReadFrequently: true });
  let turno = 0, url = null, dura = 0, hasta = 0, total = 0;

  const ir = (o, t) => new Promise((si, no) => {
    const fin = f => { clearTimeout(r); o.removeEventListener('seeked', bien); o.removeEventListener('error', mal); f(); };
    const bien = () => fin(si), mal = () => fin(() => no(new Error('video'))), r = setTimeout(mal, 8000);
    o.addEventListener('seeked', bien); o.addEventListener('error', mal); o.currentTime = t;
  });
  async function foto(o, t) {
    await ir(o, t); g.drawImage(o, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data, r = new Float32Array(W * H * 3);
    for (let i = 0, j = 0; i < d.length; i += 4) { r[j++] = d[i]; r[j++] = d[i + 1]; r[j++] = d[i + 2]; }
    return r;
  }
  function distancia(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }

  // Entre dos imágenes distintas, busca el instante exacto. Un movimiento se reparte; un corte cae todo en un fotograma.
  async function afina(o, a, fa, b, fb) {
    while (b - a > FINO * 1.3) {
      const m = (a + b) / 2, fm = await foto(o, m);
      const d1 = distancia(fa, fm), d2 = distancia(fm, fb);
      if (Math.max(d1, d2) <= MINIMO) return null;
      if (d1 >= d2) { b = m; fb = fm; } else { a = m; fa = fm; }
    }
    const golpe = distancia(fa, fb);
    const antes = distancia(await foto(o, Math.max(0, a - FINO * 1.5)), fa), luego = distancia(fb, await foto(o, Math.min(o.duration - .01, b + FINO * 1.5)));
    return { t: b, a, golpe, normal: Math.max(antes, luego) };
  }

  async function saltos(o, ini, fin, avisa, vivo) {
    const lista = []; let ta = ini, fa = await foto(o, ini);
    for (let t = ini + PASO; ta < fin - .02; t += PASO) {
      const tb = Math.min(t, fin - .01), fb = await foto(o, tb);
      if (!vivo()) return null;
      if (distancia(fa, fb) > MINIMO) {
        const s = await afina(o, ta, fa, tb, fb);
        if (s && s.golpe > MINIMO && (s.golpe > s.normal * VECES || s.golpe > FUERTE)) lista.push(s);
      }
      ta = tb; fa = fb; avisa((tb - ini) / (fin - ini));
      if (tb >= fin - .011) break;
    }
    return lista;
  }
  window.EscudoSaltos = { saltos, ir };

  const reloj = s => Math.floor(s / 60) + ':' + (s % 60 < 9.95 ? '0' : '') + (s % 60).toFixed(1).replace('.', ',');
  const evento = r => { if (window.EscudoAnalitica) EscudoAnalitica.evento('video_editado', { resultado: r }); };
  async function dibuja(o, t, texto) {
    await ir(o, t);
    const c = document.createElement('canvas'), k = Math.min(1, 360 / Math.max(o.videoWidth, o.videoHeight));
    c.width = Math.round(o.videoWidth * k); c.height = Math.round(o.videoHeight * k); c.getContext('2d').drawImage(o, 0, 0, c.width, c.height);
    const d = document.createElement('span'), s = document.createElement('small'); s.textContent = texto; d.append(c, s); return d;
  }

  async function tramo(mio, ini) {
    const vivo = () => mio === turno, fin = Math.min(dura, ini + TRAMO), b = $('elegir');
    v.pause(); v.muted = true; b.disabled = $('mas').disabled = true;
    const l = await saltos(v, ini, fin, p => { b.textContent = 'Mirando… ' + Math.round(p * 100) + ' %'; }, vivo);
    if (!l) return;
    for (const s of l.slice(0, MUESTRA)) {
      const li = document.createElement('li'), k = document.createElement('button'), par = document.createElement('span');
      k.type = 'button'; k.textContent = 'Salto en ' + reloj(s.t) + ' ▶'; par.className = 'par';
      par.append(await dibuja(v, s.a, 'Antes'), await dibuja(v, s.t, 'Después')); k.append(par);
      k.onclick = () => { v.muted = false; v.currentTime = Math.max(0, s.t - 1.5); v.scrollIntoView({ block: 'center' }); v.play().catch(() => {}); };
      li.append(k); $('saltos').append(li);
      if (!vivo()) return;
    }
    await ir(v, 0);
    hasta = fin; total += l.length;
    const parte = fin >= dura - .05 ? 'en todo el vídeo' : 'hasta ' + reloj(fin);
    $('titulo').textContent = total === 0 ? 'No encontramos saltos' : total === 1 ? 'Encontramos 1 salto' : 'Encontramos ' + total + ' saltos';
    $('explica').textContent = total === 0 ? 'Hemos mirado ' + parte + '. Puede haber cortes suaves o pequeños que no vemos.'
      : 'Hemos mirado ' + parte + '. Un salto suele ser un corte o un cambio de plano. Es normal en muchos vídeos y no indica engaño. Toca uno para verlo.'
        + (l.length > MUESTRA ? ' Enseñamos los primeros ' + MUESTRA + ' de este trozo.' : '');
    $('mas').hidden = fin >= dura - .05; b.disabled = $('mas').disabled = false; b.textContent = 'Elegir otro vídeo';
    return l.length;
  }

  async function mira(f) {
    if (!f) return;
    const mio = ++turno;
    $('elegir').disabled = true; $('elegir').textContent = 'Abriendo…'; $('saltos').textContent = ''; $('resultado').hidden = true; total = 0;
    $('nota').textContent = 'El vídeo no sale de tu dispositivo. Usa el original si lo tienes.';
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(f);
    try {
      await new Promise((si, no) => { const r = setTimeout(no, 15000); v.onloadeddata = () => { clearTimeout(r); si(); }; v.onerror = () => { clearTimeout(r); no(); }; v.muted = true; v.src = url; v.load(); v.play().catch(() => {}); }); // iPhone no carga la imagen hasta reproducir
      if (!v.videoWidth || !isFinite(v.duration)) throw 0;
      dura = v.duration;
      const n = await tramo(mio, 0);
      if (mio !== turno) return;
      $('resultado').hidden = false; $('resultado').scrollIntoView({ behavior: 'instant' }); $('resultado').focus({ preventScroll: true });
      evento(n ? 'saltos' : 'sin');
    } catch (e) { if (mio === turno) falla(); }
  }
  function falla() {
    $('nota').textContent = 'No hemos podido leer este vídeo. Prueba con otro navegador o con otra copia.';
    $('elegir').disabled = $('mas').disabled = false; $('elegir').textContent = 'Elegir otro vídeo'; $('resultado').hidden = true; evento('error');
  }
  $('mas').onclick = async () => {
    const mio = turno; $('mas').textContent = 'Mirando…';
    try { await tramo(mio, hasta - .01); } catch (e) { if (mio === turno) falla(); }
    $('mas').textContent = 'Mirar el minuto siguiente';
  };
  $('elegir').onclick = () => $('archivo').click();
  $('archivo').onchange = e => { mira(e.target.files[0]); e.target.value = ''; };
  addEventListener('dragover', e => { e.preventDefault(); $('panel').classList.add('sobre'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) $('panel').classList.remove('sobre'); });
  addEventListener('drop', e => { e.preventDefault(); $('panel').classList.remove('sobre'); if (!$('elegir').disabled) mira(e.dataTransfer.files[0]); });
})();