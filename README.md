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

## Street View

En cada ficha, «Ver Street View aquí» muestra la calle en 360° dentro de la app, gratis y sin clave ni tarjeta.
Usa la vista insertada de Google sin clave, que Google **no documenta**: puede dejar de funcionar sin aviso.
Si ocurre, queda el enlace «Abrir en Google Maps». La alternativa oficial es una clave de la Maps Embed API
(sin coste por ese uso, pero exige cuenta de facturación con tarjeta); se pega en ⚙, nunca en este repositorio.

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
npm run e2e     # recorrido en navegador (requiere Playwright instalado)
```

Se publica en Vercel desde `main`. Al publicar cambios, sube `VERSION` en `sw.js` y `APP_VERSION` en `js/version.js`
(deben coincidir; la app usa ese número en ⚙ → Buscar actualizaciones).

## Créditos

pdf.js (Apache-2.0), MapLibre GL (BSD-3), SortableJS (MIT), municipios de `spanish-cities-info` (ISC, datos INE),
mapa © OpenStreetMap · OpenMapTiles · OpenFreeMap, direcciones CartoCiudad © IGN.
