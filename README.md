# Rumbo

PWA personal para organizar la ruta de reparto del día: importa el PDF, ordena las paradas con el dedo y
abre o comparte la ruta en Google Maps.

## Instalar en el iPhone

1. Abre la dirección de la app en **Safari**.
2. Pulsa **Compartir** → **Añadir a pantalla de inicio** → **Añadir**.
3. Abre **Rumbo** desde el icono y haz allí toda la configuración. Lo guardado en Safari no pasa a la app instalada.
4. En ⚙ guarda la ubicación del almacén (búsqueda, GPS, mapa, coordenadas o enlace largo de Maps).

Exporta una copia de seguridad de vez en cuando (⚙ → Exportar copia).

## Privacidad

El PDF se lee en el propio teléfono y solo se extrae la cabecera de cada tienda. Para el mapa y el orden se
consultan CartoCiudad, OSRM y OpenFreeMap con direcciones o coordenadas, nunca con nombres ni teléfonos.
**No subas a este repositorio PDF, copias de seguridad ni datos reales.** Las pruebas usan un PDF inventado.

## Desarrollo

Sin compilación: son archivos estáticos.

```sh
npm start       # sirve en http://localhost:4173
npm test        # lógica: lectura del PDF, memoria, enlaces, orden, copias
npm run e2e     # recorrido en navegador (requiere Playwright instalado)
```

Al publicar cambios, sube `VERSION` en `sw.js`.

## Créditos

pdf.js (Apache-2.0), MapLibre GL (BSD-3), SortableJS (MIT), municipios de `spanish-cities-info` (ISC, datos INE),
mapa © OpenStreetMap · OpenMapTiles · OpenFreeMap, direcciones CartoCiudad © IGN.
