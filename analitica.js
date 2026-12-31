/* EscudoIA: estadísticas de visitas. Google Analytics solo se carga si la persona acepta
   y solo en la web publicada, para que las pruebas locales no ensucien los datos. */
(function () {
  'use strict';
  const ID = 'G-EX9MNLHWH7', CLAVE = 'escudoia-estadisticas';
  const publicada = /(^|\.)escudoiapp\.com$/.test(location.hostname);
  let activa = false;

  const lee = () => { try { return localStorage.getItem(CLAVE); } catch (e) { return null; } };
  const guarda = v => { try { localStorage.setItem(CLAVE, v); } catch (e) { /* sin almacenamiento se vuelve a preguntar */ } };

  function carga() {
    if (activa || !publicada) return;
    activa = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    gtag('js', new Date());
    gtag('config', ID);
    const s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
    document.head.append(s);
    // Un robot no toca la pantalla ni el teclado: la primera acción de verdad cuenta como persona.
    const persona = e => {
      if (!e.isTrusted) return;
      ['pointerdown', 'keydown'].forEach(t => removeEventListener(t, persona));
      evento('humano_verificado');
    };
    ['pointerdown', 'keydown'].forEach(t => addEventListener(t, persona));
  }

  // Nunca se manda el nombre de la imagen ni ningún dato suyo.
  function evento(nombre, datos) { if (activa) gtag('event', nombre, datos || {}); }

  function borraCookies() {
    document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => /^_ga/.test(n)).forEach(n => {
      ['', '; domain=.escudoiapp.com'].forEach(d => { document.cookie = n + '=; max-age=0; path=/' + d; });
    });
  }

  function pregunta() {
    if (document.getElementById('aviso')) return;
    const a = document.createElement('div');
    a.id = 'aviso'; a.setAttribute('role', 'region'); a.setAttribute('aria-label', 'Estadísticas de visitas');
    a.innerHTML = '<style>#aviso{position:fixed;left:12px;right:12px;bottom:12px;z-index:9;max-width:560px;margin:0 auto;padding:16px;border-radius:14px;background:#121a2b;color:#eef2f9;font:15px/1.45 Inter,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.6)}#aviso p{margin:0 0 12px;color:#eef2f9}#aviso div{display:flex;gap:10px}#aviso button{flex:1;min-height:44px;border-radius:10px;border:1.5px solid #39FF88;background:#0a0e17;color:#eef2f9;font:600 15px Inter,system-ui,sans-serif;cursor:pointer}#aviso a{color:#39FF88}</style>' +
      '<p>¿Nos dejas contar tu visita con Google Analytics? Usa cookies. Tus archivos no se envían nunca. <a href="privacidad.html">Más información</a></p><div><button type="button" data-v="no">No</button><button type="button" data-v="si">Sí</button></div>';
    a.querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        const antes = activa;
        guarda(b.dataset.v); a.remove();
        if (b.dataset.v === 'si') carga(); else { borraCookies(); if (antes) location.reload(); }
      };
    });
    document.body.append(a);
  }

  window.EscudoAnalitica = { evento };
  document.querySelectorAll('[data-cookies]').forEach(b => { b.onclick = pregunta; });
  const v = lee();
  if (v === 'si') carga(); else if (v !== 'no') pregunta();
})();

/* Contador de personas (GoatCounter), sin cookies. La visita se manda una sola vez por página
   y solo cuando alguien toca, desliza o escribe: un robot que solo abre la página no cuenta.
   Para que no cuente un aparato: abrir escudoiapp.com/#no-contar. Para volver a contarlo: #si-contar. */
(function () {
  'use strict';
  const CODIGO = 'escudoia'; // el nombre de la cuenta en goatcounter.com; vacío = contador apagado
  const MARCA = 'escudoia-no-contar';
  const publicada = /(^|\.)escudoiapp\.com$/.test(location.hostname);
  const excluido = () => { try { return localStorage.getItem(MARCA) === '1'; } catch (e) { return false; } };

  function aviso(texto) {
    const a = document.createElement('div');
    a.setAttribute('role', 'status');
    a.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:10;max-width:560px;margin:0 auto;padding:16px;border-radius:14px;background:#39FF88;color:#07130c;font:600 16px/1.4 Inter,system-ui,sans-serif;text-align:center';
    a.textContent = texto;
    document.body.append(a);
    setTimeout(() => a.remove(), 8000);
  }

  if (location.hash === '#no-contar' || location.hash === '#si-contar') {
    const quitar = location.hash === '#no-contar';
    try {
      if (quitar) localStorage.setItem(MARCA, '1'); else localStorage.removeItem(MARCA);
      aviso(quitar ? 'Listo: las visitas desde este navegador ya no se cuentan.' : 'Listo: las visitas desde este navegador se vuelven a contar.');
    } catch (e) { aviso('Este navegador no deja guardar la elección.'); }
  }

  if (!CODIGO || !publicada || navigator.webdriver) return;

  // De dónde viene: solo el nombre de la web, nunca la dirección completa.
  function origen() {
    try {
      const u = new URL(document.referrer);
      return /(^|\.)escudoiapp\.com$/.test(u.hostname) ? '' : u.protocol + '//' + u.host;
    } catch (e) { return ''; }
  }

  const GESTOS = ['pointerdown', 'touchmove', 'wheel', 'keydown'];
  function persona(e) {
    if (!e.isTrusted) return;
    GESTOS.forEach(t => removeEventListener(t, persona, true));
    if (excluido()) return;
    const datos = new URLSearchParams({
      p: location.pathname.replace(/index\.html$/, ''),
      t: document.title, r: origen(), s: screen.width,
      rnd: Math.random().toString(36).slice(2, 7)
    });
    const url = 'https://' + CODIGO + '.goatcounter.com/count?' + datos;
    if (!navigator.sendBeacon || !navigator.sendBeacon(url)) new Image().src = url;
  }
  GESTOS.forEach(t => addEventListener(t, persona, { capture: true, passive: true }));
})();
