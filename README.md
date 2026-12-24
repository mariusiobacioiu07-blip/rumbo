# Rumbo

PWA personal para organizar la ruta de reparto del día: importa el PDF, ordena las paradas con el dedo y
abre o comparte la ruta en Google Maps.

## Instalar en el iPhone

1. Abre la dirección de la app en **Safari**.
2. Pulsa **Compartir** → **Añadir a pantalla de inicio** → **Añadir**.
3. Abre **Rumbo** desde el icono y haz allí toda la configuración. Lo guardado en Safari no pasa a la app instalada.
4. En ⚙ guarda la ubicación del almacén (búsqueda, GPS, mapa, coordenadas o enlace largo de Maps).

Exporta una copia de seguridad de vez en cuando (⚙ → Exportar copia).

## Uso

- Las tiendas llevan letra (A, B, C…); el punto de salida no lleva ninguna.
- **Ampliar mapa**: todas las tiendas a pantalla completa. «Ordenar tocando» asigna las letras en el orden en que tocas,
  con deshacer, reiniciar, invertir y cancelar. El borde discontinuo indica una posición aproximada.
- Cada tramo de Google Maps tiene un color y empieza donde acaba el anterior. «Enviar al almacén» manda todos los
  enlaces y la lista en un solo mensaje. Si un enlace pierde paradas en tu móvil, activa el modo compatible en ⚙.
- En cada tienda: dificultad de descarga, notas, foto, ubicación de descarga y Street View. Se recuerdan en los siguientes PDF.

## Importar desde WhatsApp (atajo de iPhone)

El iPhone no permite que una app web aparezca en el menú «Compartir», así que hace falta un atajo. Se crea una vez.
**Todavía no está probado en un iPhone**, y los nombres de las acciones pueden variar según la versión de iOS.

1. **Atajos** → **+** → nombre «PDF a Rumbo».
2. **ⓘ** → activa **Mostrar en hoja para compartir**. En «Recibir», solo **PDF** y **Archivos**.
3. Acción **Codificar en base64** sobre la «Entrada del atajo», con «Saltos de línea» en **Ninguno**.
4. Acción **Copiar al portapapeles**, con **Solo local** activado.
5. Acción **Mostrar notificación**: «Listo, abre Rumbo».

Cada noche: abre el PDF en WhatsApp → Compartir → «PDF a Rumbo» → abre Rumbo → «Pegar PDF de WhatsApp» → «Pegar».
El PDF no sale del teléfono ni viaja en ninguna dirección web. Alternativa sin atajo: guardar el PDF en Archivos y usar «Importar PDF».

## Instalar y compartir en Android

1. Abre la app en **Chrome** → **⋮** → **Instalar aplicación**.
2. En WhatsApp, abre el PDF → **Compartir** → **Rumbo**. La ruta se abre sola.

El service worker recibe el archivo en el propio teléfono; no se envía a Vercel. El mismo archivo no crea dos rutas.
Recibir archivos compartidos **no existe en iPhone**: allí se usa el atajo.

## Street View

«Ver Street View aquí» muestra la calle en 360° dentro de la app, gratis y sin clave. Usa la ubicación, en este orden:

1. El punto de descarga que guardaste (GPS o mapa).
2. La dirección que corregiste en la ficha.
3. La dirección completa del PDF.

Las direcciones solo valen si aparece **ese número en esa calle** (CartoCiudad). Si no, la app lo dice y no muestra nada:
corrige la dirección o marca el punto. El modo de ruta («Pueblos», «Direcc.», «Auto») no influye.

Sin clave, Google no informa de qué foto elige ni a qué distancia: comprueba la calle y el número que muestra. Rumbo solo
avisa si el punto está a más de 40 m de la calle más próxima. La vista sin clave **no está documentada** por Google y puede
dejar de funcionar; queda «Abrir en Google Maps».

## Añadir paradas

«Añadir parada» busca entre tus tiendas o por dirección (también coordenadas o un punto del mapa). Una parada buscada
por dirección va a ese punto en cualquier modo. **Volver al almacén (última parada)** lo pone al final de la ruta.

La vuelta al almacén es automática: se añade siempre, salvo cuando son justo 9 paradas (caben en un enlace y la vuelta
abriría un segundo tramo). Si la activas o la quitas tú en una ruta, se respeta.

## Privacidad

El PDF se lee en el propio teléfono y solo se extrae la cabecera de cada tienda. Para el mapa y el orden se
consultan CartoCiudad, OSRM y OpenFreeMap con direcciones o coordenadas, nunca con nombres ni teléfonos.
Street View envía a Google las coordenadas de la tienda que abres.
**No subas a este repositorio PDF, copias de seguridad ni datos reales.** Las pruebas usan un PDF inventado.

## Desarrollo

Sin compilación: son archivos estáticos.

```sh
npm start       # sirve en http://localhost:4173
npm test        # lógica: lectura del PDF, memoria, enlaces, orden, copias
npm run e2e     # recorrido como iPhone (requiere Playwright); DEVICE='Pixel 7' para Android. Solo Chromium
```

Se publica en Vercel desde `main`. Al publicar cambios, sube `VERSION` en `sw.js` y `APP_VERSION` en `js/version.js`
(deben coincidir; la app usa ese número en ⚙ → Buscar actualizaciones).

## Créditos

pdf.js (Apache-2.0), MapLibre GL (BSD-3), SortableJS (MIT), municipios de `spanish-cities-info` (ISC, datos INE),
mapa © OpenStreetMap · OpenMapTiles · OpenFreeMap, direcciones CartoCiudad © IGN.
