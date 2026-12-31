(function () {
  // [fuerte, explicación, patrones]. Se buscan sin tildes y en minúsculas.
  const REGLAS = [
    [1, 'Te amenaza. No pagues: guarda las pruebas y pide ayuda en el 017 o en la Policía.', [
      /\bsi no (me )?(pagas|mandas|envias|haces lo que)\b/,
      /\b(envi\w+|mand\w+|public\w+|sub\w+|difund\w+|compart\w+|ense\w+)\b[^.!?\n]{0,25}\btus (fotos?|videos?)\b[^.!?\n]{0,30}\b(contactos|amigos|familia|internet|todos|redes|trabajo)\b/]],
    [1, 'Te manda a un enlace. No entres ni pongas tus datos.', [
      /\b(enlace|link|web|pagina)\b[^.!?\n]{0,60}\b(verific\w+|registr\w+|pincha\w*|tarjeta|gratis)\b/,
      /\b(verific\w+|registr\w+)\b[^.!?\n]{0,30}\b(pagina|web)\b/,
      /\b(verific\w+|registr\w+|pincha\w*|entra|dale)\b[^.!?\n]{0,60}\b(enlace|link)\b/,
      /\bhttps?:\/\/\S+/]],
    [1, 'Pide dinero. No se lo mandes, aunque prometa devolverlo.', [
      /\b(prestame|prestarme|me prest\w+|me dejas|dejarme|mandame|mandarme|me mand\w+|enviame|enviarme|me envi\w+|hazme|hacerme|me haces|ingresame|ingresarme|pagame|pagarme|me pag\w+|ayudame|ayudarme|me ayud\w+|transfiereme|necesito|me faltan?|me hacen? falta)\b[^.!?\n]{0,60}(\bdinero|\d ?(euros?|€|dolares|eur\b)|\bbizum|\btransferencia|\bplata\b)/,
      /(\bdinero|\d ?(euros?|€|dolares))[^.!?\n]{0,50}(te l[oa]s? devuelv\w+|te l[oa]s? devolver\w*|prestad[oa]s?)/,
      /\b(me puedes|me podrias|puedes|podrias)\b[^.!?\n]{0,20}\b(hacer|mandar|enviar|dejar|prestar|pagar|ingresar|transferir)\w*[^.!?\n]{0,40}(\bdinero|\d ?(euros?|€|dolares)|\bbizum|\btransferencia|\bplata\b)/,
      /\b(pagame|me pagas|me puedes pagar|paga tu)\b[^.!?\n]{0,30}\b(taxi|uber|gasolina|billetes?|vuelos?|viaje|visado|hotel|recarga|alquiler)\b/,
      /\bsin (pagar|abonar)\b[^.!?\n]{0,25}\d ?(euros?|€|dolares)/,
      /\b(compr|pag|prest|mand|envi|dej|hac|ingres|transf|ayud|recarg|adelant|cubr)\w*me\b[^.!?\n]{0,50}(\bdinero|\d ?(euros?|€|dolares)|\bbizum|\btransferencia|\bingreso|\bpago|\brecarga|\bsaldo|\bbilletes?|\bvuelos?|\btaxi|\bgasolina|\balquiler|\bvisado|\btarjetas?)\b/,
      /\bme (haces|mandas|envias|pagas|dejas|prestas|adelantas|compras|cubres)\b[^.!?\n]{0,50}(\bdinero|\d ?(euros?|€|dolares)|\bbizum|\btransferencia|\bingreso|\brecarga|\bsaldo|\bbilletes?|\bvuelos?|\btaxi|\bgasolina|\balquiler|\bvisado)\b/,
      /\b(transfiereme|un (pequeno )?prestamo)\b/,
      /\bte (pedira|pediran|cobraran?)\b[^.!?\n]{0,20}\d ?(euros?|€|dolares)/,
      /\b(tarjetas? (de )?regalo|gift ?cards?|western union|moneygram)\b/]],
    [1, 'Te pide mover dinero o usar una cuenta. Puede ser para blanquear dinero, y el problema sería tuyo.', [
      /\b(recib\w+|mand\w+|envi\w+|transfier\w+|transferir\w*|ingres\w+|usar|pasar\w*|dejarme)\b[^.!?\n]{0,40}\btu cuenta\b(?! de (insta|tik|spoti|netf|face|goo))/,
      /\b(hacer|hagas|haces|haz) (una|la|esta) transferencia\b/,
      /\b(entrar?|entres|acceder|accedas|accede)\b[^.!?\n]{0,30}\b(mi|el|la web del?) (cuenta|banco)\b/]],
    [1, 'Habla de invertir. Los beneficios que te enseñan suelen ser inventados.', [
      /\b(invertir(?! (tiempo|energia|esfuerzo|mi tiempo))|invierte\w*|invierto|invertimos|inviertas|inversion(es)?|cripto\w*|bitcoins?|trading|forex)\b/,
      /\b(pon|pones|mete|metes|ingresa|deposita)\b[^.!?\n]{0,15}\d ?(euros?|€|dolares)/,
      /\b(doble|duplic\w+|triplic\w+|multiplic\w+|ganancias|beneficios)\b[^.!?\n]{0,50}\b(dinero|euros?|dolares|semanas?|dias?|ahorros|mes)\b/,
      /\b(abre|abrir|crea|crear)\b[^.!?\n]{0,15}\bcuenta\b[^.!?\n]{0,20}\bplataforma\b/,
      /\bganar? (mucho )?dinero (facil|rapido|desde casa)\b/]],
    [1, 'Un paquete parado por el que hay que pagar. Es un engaño muy conocido.', [
      /\baduanas?\b/,
      /\b(pagar|tasas?|gastos|liberar|retenido)\b[^.!?\n]{0,60}\b(paquete|envio)\b/,
      /\b(paquete|regalo)\b[^.!?\n]{0,60}\b(pag\w+|tasas?|gastos|liberar|retenido)\b/]],
    [1, 'Una herencia o un premio que hay que desbloquear pagando. No existe.', [
      /\b(herencia|premio|loteria)\b[^.!?\n]{0,60}\b(abogad[oa]|adelanto|liberar|desbloquear|tasas?|impuestos?|pagar)\b/,
      /\b(abogad[oa]|adelanto|liberar|desbloquear|tasas?|impuestos?|pagar)\b[^.!?\n]{0,60}\b(herencia|premio|loteria)\b/]],
    [1, 'Pide un código, una clave o un documento. No se lo des a nadie.', [
      /\bnumeros?\b[^.!?\n]{0,40}\b(sms|te acaba de llegar|te ha llegado|te va a llegar)\b/,
      /\bcodigo\b(?! (postal|de descuento))[^.!?\n]{0,40}\b(sms|mensaje|llega\w*|llegado|enviado|pasa\w*|dime|dame)\b/,
      /\b(pasame|dime|dame|mandame|enviame|reenviame|necesito)\b[^.!?\n]{0,30}\b(codigo(?! postal)|clave|contrasena|pin|iban|dni|pasaporte|numero de (tu |la )?(cuenta|tarjeta))\b/]],
    [1, 'Pide fotos íntimas. Pueden usarlas para amenazarte.', [
      /\b(fotos?|videos?)\b[^.!?\n]{0,25}\b(intim[oa]s?|desnud[oa]s?|sin ropa|subid[oa]s? de tono|hot|picantes?)\b/,
      /\b(nudes?|tu pack|verte desnud[oa]|desnudate)\b/]],
    [0, 'Una excusa para no veros. Una vez le pasa a cualquiera. Si pasa siempre, desconfía.', [
      /\b(plataforma petrol\w+|plataforma de petroleo|base militar|mision (militar|de paz)|en alta mar|capitan[a]? de (un )?barco)\b/,
      /\b(camara|microfono|videollamadas?)\b[^.!?\n]{0,40}\b(rot[oa]|no (me )?(funciona|va)|no puedo|estropead[oa]|averiad[oa])\b/,
      /\b(no puedo|no me funciona|no me va|no podemos)\b[^.!?\n]{0,40}\b(videollamadas?|camara|vernos|verte|quedar|conocernos)\b/]],
    [0, 'Quiere seguir fuera de la aplicación. Es normal, pero también es de los primeros pasos del engaño.', [
      /\b(whats ?app|wasap|guasap|telegram|google chat)\b/]],
    [0, 'Una historia triste. Puede ser verdad. Si después viene el dinero, para.', [
      /\b(accidente|cancer|enfermedad|operacion|operarme|operarl[eoa]|en la carcel|detenid[oa]|muy enferm[oa]|esta en el hospital|esta ingresad[oa])\b/]],
    [0, 'Mucho amor. Si os conocéis desde hace pocos días y no os habéis visto, ve despacio.', [
      /\b(te amo|mi amor|mi reina|mi rey|alma gemela|amor de mi vida|casarnos|casarme contigo|nos ha unido el destino|nunca (he|habia) sentido (esto|algo asi))\b/]]
  ];
  // Quita tildes letra a letra para que las posiciones coincidan con el texto original.
  const llano = s => Array.from({ length: s.length }, (_, i) => { const c = s[i].normalize('NFD')[0].toLowerCase(); return c.length === 1 ? c : s[i]; }).join('');

  function mirar(original) {
    const t = llano(original), hallazgos = [];
    REGLAS.forEach(([fuerte, porque, pats]) => {
      for (const p of pats) {
        const m = p.exec(t);
        if (m) { hallazgos.push({ fuerte, porque, frase: original.slice(m.index, m.index + m[0].length).trim() }); break; }
      }
    });
    return hallazgos;
  }
  function titulo(h) {
    const f = h.filter(x => x.fuerte).length;
    if (f) return ['Encontramos señales de engaño', 'No mandes nada hasta hablarlo con alguien de confianza.'];
    if (h.length > 1) return ['Encontramos varias cosas para vigilar', 'Ninguna es una prueba. Juntas, piden cuidado.'];
    if (h.length) return ['Encontramos una cosa para vigilar', 'Sola no demuestra nada.'];
    return ['No encontramos señales en este mensaje', 'No significa que sea de fiar. Prueba con otros mensajes y sigue los pasos de abajo.'];
  }
  const caja = document.getElementById('respuesta'), campo = document.getElementById('mensaje');
  const crea = (t, x) => { const e = document.createElement(t); if (x) e.textContent = x; return e; };
  document.getElementById('mirar').onclick = () => {
    if (campo.value.trim().length < 3) { caja.replaceChildren(crea('p', 'Pega primero el mensaje.')); campo.focus(); return; }
    const h = mirar(campo.value), [a, b] = titulo(h), l = crea('ul');
    h.forEach(x => { const li = crea('li'); li.append(crea('q', x.frase), document.createTextNode(x.porque)); l.append(li); });
    caja.replaceChildren(crea('h3', a), crea('p', b), ...(h.length ? [l] : []));
    caja.scrollIntoView({ block: 'nearest' });
  };
  campo.oninput = () => caja.replaceChildren();
  window.EscudoMensaje = mirar;
})();