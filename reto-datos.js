/* El reto de la semana. Para cambiarlo, solo hay que tocar este archivo y subir las fotos nuevas.
   Las fotos van en vertical (3 de ancho por 5 de alto) y su nombre no debe delatar la respuesta. */
window.RETO = {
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
};
