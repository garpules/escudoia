/* Los retos, el más nuevo arriba. Para añadir uno, solo hay que tocar este archivo y subir sus fotos o vídeos.
   Fotos en vertical (3 de ancho por 5 de alto); vídeos en horizontal (16:9), sin sonido y con su portada .jpg.
   El nombre del archivo no debe delatar la respuesta. Con «desde», el reto aparece solo a partir de esa hora. */
window.RETOS = [{
  id: 'ballenas',
  video: true,
  titulo: '¿Qué ballena es real?',
  texto: 'Una de estas ballenas no existe. Toca el vídeo que creas que es de verdad.',
  fotos: [
    {
      letra: 'A', src: 'reto-ballenas-a.mp4', portada: 'reto-ballenas-a.jpg', real: false,
      alt: 'Ballena que asoma medio cuerpo fuera del mar al atardecer',
      etiqueta: 'Hecho con IA',
      explica: 'Esta ballena no existe. La creó Veo 3, un programa de IA de Google. Una pista: fíjate en el agua que la rodea al subir, que forma un arco casi perfecto.'
    },
    {
      letra: 'B', src: 'reto-ballenas-b.mp4', portada: 'reto-ballenas-b.jpg', real: true,
      alt: 'Cola de una ballena que golpea el mar y levanta mucha espuma',
      etiqueta: 'Real',
      explica: 'Es una ballena jorobada golpeando el agua con la cola, grabada a cámara lenta en Islandia el 1 de agosto de 2023. Lo hacen para comunicarse o para buscar comida, según se cree. Sabemos que es real porque sabemos quién la grabó y dónde.',
      credito: {
        que: 'Vídeo',
        autor: 'Giles Laurent',
        licencia: 'CC BY-SA 4.0',
        licenciaUrl: 'https://creativecommons.org/licenses/by-sa/4.0/deed.es',
        url: 'https://commons.wikimedia.org/wiki/File:032_Humpback_whale_lobtailing_in_slow_motion_Video_by_Giles_Laurent.webm',
        cambios: 'recortado, acortado y sin sonido'
      }
    }
  ]
}, {
  id: 'lugares',
  desde: '2026-12-31T17:00:00+01:00',
  video: true,
  titulo: '¿Qué lugar es real?',
  texto: 'Uno de estos lugares no existe. Toca el vídeo que creas que es de verdad.',
  fotos: [
    {
      letra: 'A', src: 'reto-lugares-a.mp4', portada: 'reto-lugares-a.jpg', real: true,
      alt: 'Fachadas traseras de casas de ladrillo mientras anochece',
      etiqueta: 'Real',
      explica: 'Son casas de Woluwe-Saint-Lambert, en Bruselas, grabadas a cámara rápida mientras anochecía. EscudoIA miró la imagen y no encontró señales claras de IA. Eso no demuestra que sea real: aquí lo sabemos porque sabemos quién lo grabó y dónde.',
      credito: {
        que: 'Vídeo',
        autor: 'Trougnouf',
        licencia: 'CC BY 4.0',
        licenciaUrl: 'https://creativecommons.org/licenses/by/4.0/deed.es',
        url: 'https://commons.wikimedia.org/wiki/File:Sunset_on_Avenue_Marie-Jos%C3%A9,_Woluwe-Saint-Lambert_(DSC_1895_-_DSC_1926).webm',
        cambios: 'recortado y reducido'
      }
    },
    {
      letra: 'B', src: 'reto-lugares-b.mp4', portada: 'reto-lugares-b.jpg', real: false,
      alt: 'Mercado callejero lleno de gente mientras anochece',
      etiqueta: 'Hecho con IA',
      explica: 'Esta calle no existe. La creó Veo 2, un programa de IA de Google. Sus datos ocultos no lo dicen, pero al pulsar «Analizar también la imagen» EscudoIA respondió que parece hecha con IA.'
    }
  ]
}, {
  id: 'pajaros',
  titulo: '¿Cuál es la real?',
  texto: 'Uno de estos pájaros no existe. Toca la foto que creas que es de verdad.',
  fotos: [
    {
      letra: 'A', src: 'reto-pajaros-a.jpg', real: false,
      alt: 'Pájaro marrón de pico enorme mirando de frente, con hojas detrás',
      etiqueta: 'Hecha con IA',
      explica: 'Este pájaro no existe. El archivo original lleva dentro una ficha que declara el uso de IA y nombra a Google. No hay rastro de ninguna cámara.'
    },
    {
      letra: 'B', src: 'reto-pajaros-b.jpg', real: true,
      alt: 'Pájaro gris de pico enorme mirando de frente, con hierba detrás',
      etiqueta: 'Real',
      explica: 'Es un picozapato, un ave que vive en pantanos de África. El archivo original guarda la cámara, una Nikon D90, y la fecha: 3 de octubre de 2010. También pasó por Lightroom, un programa para retocar fotos, pero eso no es lo mismo que hecha con IA.',
      credito: {
        autor: 'Olaf Oliviero Riemer',
        licencia: 'CC BY-SA 3.0',
        licenciaUrl: 'https://creativecommons.org/licenses/by-sa/3.0/deed.es',
        url: 'https://commons.wikimedia.org/wiki/File:Balaeniceps_rex_(Schuhschnabel_-_Shoebill)_-_Weltvogelpark_Walsrode_2010-10.jpg',
        cambios: 'recortada'
      }
    }
  ]
}];
