// Mapa (MapLibre + OpenFreeMap). Si falla, la app sigue funcionando con un esquema.
import { roadLine } from './geo.js';
import { esc } from './text.js';
import { spread, fitProjection } from './layout.js';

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

/**
 * pins: [{id, lat, lng, label, color, approx, level, joint, dim, start, title}]
 * lines: [{color, points:[{lat,lng}]}]
 */
function pinElement(p, onTap) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = ['marker', p.start && 'marker-start', p.approx && 'approx', p.dim && 'dim', p.joint && 'joint', p.selected && 'selected'].filter(Boolean).join(' ');
  el.dataset.id = p.id;
  el.setAttribute('aria-label', p.title ?? '');
  if (p.color) el.style.setProperty('--pin', p.color);
  if (p.joint) el.style.setProperty('--joint', p.joint);
  el.innerHTML = `<span class="lead"></span><i>${p.start ? '' : esc(p.label)}</i>${p.level ? `<u class="level ${p.level}"></u>` : ''}${p.start ? '<b>Almacén</b>' : ''}`;
  el.onclick = (e) => {
    e.stopPropagation();
    onTap?.(p.id);
  };
  return el;
}

/** Desplaza el marcador y deja una línea hasta su sitio real. */
function lead(el, { dx, dy }) {
  const line = el.querySelector('.lead');
  const d = Math.hypot(dx, dy);
  line.style.width = d > 6 ? `${d}px` : '0';
  line.style.transform = `rotate(${Math.atan2(-dy, -dx)}rad)`;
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

/** `covered`: píxeles que la hoja de paradas tapa por abajo. */
export function routeMap(container, { onTap, pinSize = 30, padding = 40, covered = 0 } = {}) {
  let map;
  let lib;
  let markers = [];
  let pins = [];
  let lines = [];
  let dead = false;
  let offline = false;
  let fitted = '';
  let turn = 0;
  let timer;
  const roads = new Map(); // geometrías ya pedidas, para no repetir consultas

  const stage = document.createElement('div');
  stage.className = 'stage';
  container.prepend(stage);

  const separate = (pixels) =>
    spread(pixels.map((px, i) => ({ x: px[0], y: px[1], fixed: pins[i].start })), pinSize + 2, { w: stage.clientWidth || container.clientWidth, h: (stage.clientHeight || container.clientHeight) - covered });

  /* --- sin mapa base --- */
  const drawOffline = () => {
    const w = container.clientWidth || 400;
    const h = container.clientHeight || 230;
    const at = fitProjection(pins, w, h - covered, padding + 8);
    const pixels = pins.map(at);
    stage.innerHTML = `<svg width="${w}" height="${h}">${lines
      .map((l) => `<polyline points="${l.points.map((p) => at(p).map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${l.color}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`)
      .join('')}</svg><span class="map-note">Mapa no disponible</span>`;
    separate(pixels).forEach((o, i) => {
      const el = pinElement(pins[i], onTap);
      el.style.left = `${pixels[i][0] + o.dx}px`;
      el.style.top = `${pixels[i][1] + o.dy}px`;
      lead(el, o);
      stage.append(el);
    });
  };
  const fallback = () => {
    if (dead || offline) return;
    offline = true;
    map?.remove();
    map = null;
    markers = [];
    stage.className = 'stage offline';
    drawOffline();
  };

  /* --- con mapa --- */
  const relax = () => {
    if (!map || markers.length !== pins.length) return;
    const pixels = pins.map((p) => {
      const q = map.project([p.lng, p.lat]);
      return [q.x, q.y];
    });
    separate(pixels).forEach((o, i) => {
      markers[i].setOffset([o.dx, o.dy]);
      lead(markers[i].getElement(), o);
    });
  };

  const features = () => ({
    type: 'FeatureCollection',
    features: lines
      .filter((l) => l.points.length > 1)
      .map((l) => ({
        type: 'Feature',
        properties: { color: l.color },
        geometry: { type: 'LineString', coordinates: roads.get(lineKey(l)) ?? l.points.map((p) => [p.lng, p.lat]) },
      })),
  });
  const lineKey = (l) => l.points.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');

  const draw = () => {
    if (offline) return drawOffline();
    if (!map) return;
    markers.forEach((m) => m.remove());
    markers = pins.map((p) => new lib.Marker({ element: pinElement(p, onTap), anchor: 'center' }).setLngLat([p.lng, p.lat]).addTo(map));
    const key = pins.map((p) => `${p.id}:${p.lat},${p.lng}`).sort().join('|');
    if (pins.length && key !== fitted) {
      fitted = key;
      const bounds = new lib.LngLatBounds();
      pins.forEach((p) => bounds.extend([p.lng, p.lat]));
      map.fitBounds(bounds, { padding: { top: padding, left: padding, right: padding, bottom: padding + covered }, maxZoom: 13, duration: 0 });
    }
    relax();
    // Los marcadores salen ya; el trazado, cuando el estilo del mapa esté listo.
    if (!map.getSource('route')) return;
    map.getSource('route').setData(features());
    clearTimeout(timer);
    const mine = ++turn;
    timer = setTimeout(async () => {
      for (const l of lines) {
        if (mine !== turn || !map) return;
        if (l.points.length < 2 || roads.has(lineKey(l))) continue;
        try {
          roads.set(lineKey(l), await roadLine(l.points));
        } catch {
          return;
        }
        if (mine === turn && map) map.getSource('route').setData(features());
      }
    }, 500);
  };

  loadLib()
    .then((l) => {
      if (dead) return;
      lib = l;
      map = new lib.Map({ container: stage, style: STYLE_URL, center: [-6, 37.4], zoom: 8, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
      map.touchZoomRotate.disableRotation();
      let styled = false;
      // Solo se renuncia al mapa si no llega ni el estilo; las teselas lentas se esperan.
      const wait = setTimeout(() => styled || fallback(), 12000);
      map.once('styledata', () => (styled = true));
      // Sin el estilo no hay mapa; los fallos sueltos de una tesela se ignoran.
      map.on('error', () => {
        if (styled) return;
        clearTimeout(wait);
        setTimeout(fallback);
      });
      // Los créditos llegan con los datos y se abren solos: se pliegan una vez en su botón.
      const collapse = () => {
        const credits = stage.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
        if (!credits) return;
        credits.classList.remove('maplibregl-compact-show');
        credits.removeAttribute('open');
        map.off('sourcedata', collapse);
        map.off('idle', collapse);
      };
      map.on('sourcedata', collapse);
      map.on('idle', collapse);
      map.on('zoomend', relax);
      map.on('resize', relax);
      draw();
      // Con el estilo basta: el trazado no espera a que bajen todas las teselas.
      map.once('style.load', () => {
        clearTimeout(wait);
        if (!map) return;
        spanishLabels(map);
        map.addSource('route', { type: 'geojson', data: features() });
        const layout = { 'line-cap': 'round', 'line-join': 'round' };
        map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout, paint: { 'line-color': '#fff', 'line-width': 8 } });
        map.addLayer({ id: 'route', type: 'line', source: 'route', layout, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
        stage.dataset.route = 'ready';
        draw();
      });
    })
    .catch(fallback);

  return {
    update(nextPins, nextLines) {
      pins = nextPins;
      lines = nextLines;
      draw();
    },
    destroy() {
      dead = true;
      clearTimeout(timer);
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
