// Mapa (MapLibre + OpenFreeMap). Si falla, la app sigue funcionando con un esquema.
import { roadLine } from './geo.js';
import { esc } from './text.js';

export const STYLE_URL = 'https://tiles.openfreemap.org/styles/bright';

let loading;
function loadLib() {
  loading ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'vendor/maplibre-gl.css';
    const js = document.createElement('script');
    js.src = 'vendor/maplibre-gl.js';
    js.onload = () => resolve(window.maplibregl);
    js.onerror = () => {
      loading = null;
      reject(new Error('maplibre'));
    };
    document.head.append(css, js);
  });
  return loading;
}

/** Dibujo sin conexión: paradas numeradas unidas en orden. */
export function sketch(points, { w = 400, h = 230, labels = true } = {}) {
  if (!points.length) return `<svg class="sketch" viewBox="0 0 ${w} ${h}"></svg>`;
  const k = Math.cos((points[0].lat * Math.PI) / 180);
  const xs = points.map((p) => p.lng * k);
  const ys = points.map((p) => -p.lat);
  const pad = Math.min(w, h) * 0.18;
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((w - pad * 2) / (x1 - x0 || 1e-9), (h - pad * 2) / (y1 - y0 || 1e-9));
  const at = (i) => [w / 2 + (xs[i] - (x0 + x1) / 2) * scale, h / 2 + (ys[i] - (y0 + y1) / 2) * scale];
  const path = points.map((_, i) => at(i).map((v) => v.toFixed(1)).join(',')).join(' ');
  const r = labels ? 11 : Math.min(w, h) * 0.08;
  const dots = points
    .map((p, i) => {
      const [x, y] = at(i);
      return `<circle cx="${x}" cy="${y}" r="${r}" fill="${p.start ? '#fff' : '#0259e4'}" stroke="${p.start ? '#0259e4' : '#fff'}" stroke-width="${p.start ? 4 : 2}"/>${
        labels && !p.start ? `<text x="${x}" y="${y + 4}" text-anchor="middle" fill="#fff" font-size="12" font-weight="700">${esc(p.label)}</text>` : ''
      }`;
    })
    .join('');
  return `<svg class="sketch" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice"><polyline points="${path}" fill="none" stroke="#0259e4" stroke-width="${labels ? 5 : 7}" stroke-linecap="round" stroke-linejoin="round"/>${dots}</svg>`;
}

const marker = (p) => {
  const el = document.createElement('div');
  el.className = p.start ? 'marker marker-start' : 'marker';
  if (p.start) el.innerHTML = '<i></i><b>Almacén</b>';
  else el.style.zIndex = String(p.label).includes('·') ? 2 : 1;
  if (!p.start) el.innerHTML = `<i>${esc(p.label)}</i>${p.name ? `<b>${esc(p.name)}</b>` : ''}`;
  return el;
};

/** Paradas en el mismo punto (mismo pueblo aún sin localizar) comparten chincheta: «1·4». */
export function mergePins(points) {
  const out = [];
  for (const p of points) {
    const same = !p.start && out.find((o) => !o.start && Math.abs(o.lat - p.lat) < 1e-4 && Math.abs(o.lng - p.lng) < 1e-4);
    if (!same) out.push({ ...p });
    else {
      same.label = `${same.label}·${p.label}`;
      same.name ||= p.name;
    }
  }
  return out;
}

/** Nombres de lugares en español. */
function spanishLabels(map) {
  for (const layer of map.getStyle().layers) {
    const field = layer.layout?.['text-field'];
    if (field && JSON.stringify(field).includes('name')) {
      map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name']]);
    }
  }
}

/** points: [{lat,lng,label,name?,start?}] en orden. */
export function routeMap(container) {
  let map;
  let lib;
  let markers = [];
  let points = [];
  let loop = false;
  let dead = false;
  let turn = 0;
  const fallback = () => {
    if (dead) return;
    map?.remove();
    map = null;
    container.innerHTML = `${sketch(points)}<span class="map-note">Mapa no disponible</span>`;
  };

  const draw = () => {
    if (!map) return;
    markers.forEach((m) => m.remove());
    markers = mergePins(points).map((p) => new lib.Marker({ element: marker(p), anchor: 'center' }).setLngLat([p.lng, p.lat]).addTo(map));
    if (!points.length) return;
    const fit = (coordinates) => {
      const bounds = new lib.LngLatBounds();
      [...coordinates, ...points.map((p) => [p.lng, p.lat])].forEach((c) => bounds.extend(c));
      map.fitBounds(bounds, { padding: { top: 44, bottom: 52, left: 40, right: 40 }, maxZoom: 13, duration: 0 });
    };
    fit([]);
    const path = loop && points[0].start ? [...points, points[0]] : points;
    const setLine = (coordinates) =>
      map?.getSource('route')?.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates } });
    setLine(path.map((p) => [p.lng, p.lat]));
    const mine = ++turn;
    if (path.length > 1) roadLine(path).then((c) => mine === turn && map && (setLine(c), fit(c))).catch(() => {});
  };

  loadLib()
    .then((l) => {
      if (dead) return;
      lib = l;
      map = new lib.Map({ container, style: STYLE_URL, center: [-6, 37.4], zoom: 8, attributionControl: { compact: true }, dragRotate: false });
      const timer = setTimeout(fallback, 12000);
      let styled = false;
      map.once('styledata', () => (styled = true));
      // Sin el estilo no hay mapa; los fallos sueltos de una tesela se ignoran.
      map.on('error', () => {
        if (styled) return;
        clearTimeout(timer);
        setTimeout(fallback);
      });
      map.on('load', () => {
        clearTimeout(timer);
        if (!map) return;
        spanishLabels(map);
        map.addSource('route', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } } });
        const layout = { 'line-cap': 'round', 'line-join': 'round' };
        map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout, paint: { 'line-color': '#fff', 'line-width': 8 } });
        map.addLayer({ id: 'route', type: 'line', source: 'route', layout, paint: { 'line-color': '#0259e4', 'line-width': 5 } });
        map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
        draw();
      });
    })
    .catch(fallback);

  return {
    update(next, returnToStart = false) {
      points = next;
      loop = returnToStart;
      if (map?.getSource('route')) draw();
      else if (!map && container.querySelector('.sketch')) container.innerHTML = `${sketch(points)}<span class="map-note">Mapa no disponible</span>`;
    },
    destroy() {
      dead = true;
      map?.remove();
      map = null;
    },
  };
}

/** Mapa para elegir un punto: la cruz del centro es la ubicación elegida. */
export async function pickerMap(container, center) {
  const lib = await loadLib();
  const map = new lib.Map({ container, style: STYLE_URL, center: [center.lng, center.lat], zoom: center.zoom ?? 15, attributionControl: { compact: true }, dragRotate: false });
  return {
    center: () => ({ lat: map.getCenter().lat, lng: map.getCenter().lng }),
    destroy: () => map.remove(),
  };
}
