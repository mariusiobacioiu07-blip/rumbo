import * as db from './db.js';
import { esc, norm } from './text.js';
import { parsePdf, resolveTown, provinceOf, parsePhones } from './parser.js';
import { createRoute, mergeStore, newId, whatsappNumber, intlPhone, formatPhone, makeBackup, readBackup } from './model.js';
import { routeLegs, legRange, linkMessage, listMessage, whatsappUrl, placeUrl, parseLocation, coords, streetViewUrl, streetViewEmbedUrl, mapsAppUrl, autoReturn } from './maps.js';
import { letter, legColor, pdfFromText } from './layout.js';
import { APP_VERSION } from './version.js';
import { geocodeAddress, nearestRoad, searchPlaces, placeCoords, suggestOrder } from './geo.js';
import { routeMap, pickerMap, sketch } from './map.js';
import { icon } from './icons.js';

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');

const state = { stores: [], routes: [], settings: { warehouse: null, warehousePhone: '', compat: false }, cp: null };
let cleanup = () => {};

const storeById = (id) => state.stores.find((s) => s.id === id);
const routeById = (id) => state.routes.find((r) => r.id === id);
const routeStores = (route) => route.stops.map((s) => storeById(s.storeId)).filter(Boolean);
const saveStore = (s) => db.put('stores', s);
const saveRoute = (r) => db.put('routes', r);
const saveSettings = () => db.putKv('settings', state.settings);
const sortedRoutes = () => [...state.routes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const go = (hash) => (location.hash === hash ? render() : (location.hash = hash));
const dayLabel = (iso) => new Date(iso).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

async function cpTable() {
  state.cp ??= await (await fetch('data/cp.json')).json();
  return state.cp;
}

/** Mejor posición conocida de una tienda, para el mapa. */
function pointOf(s) {
  if (s.location) return { ...s.location };
  if (s.geo) return { lat: s.geo.lat, lng: s.geo.lng, approx: s.geo.approx };
  const t = state.cp && resolveTown(s.cp, s.town, state.cp);
  return t?.lat != null ? { lat: t.lat, lng: t.lng, approx: true } : null;
}

const startPoint = () => {
  const w = state.settings.warehouse;
  return w && Number.isFinite(w.lat) ? { lat: w.lat, lng: w.lng } : null;
};

const LEVELS = [
  ['easy', 'Fácil', 'Descarga fácil'],
  ['hard', 'Complicada', 'Descarga complicada'],
  ['very', 'Muy difícil', 'Acceso muy difícil'],
  ['', 'Sin valorar', 'Descarga sin valorar'],
];
const ua = navigator.userAgent;
const OS = /android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : 'other';
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const levelLabel = (s) => (LEVELS.find(([k]) => k === (s.difficulty ?? '')) ?? LEVELS[3])[2];
const levelDot = (s) => `<u class="level ${s.difficulty || 'unknown'}" role="img" aria-label="${levelLabel(s)}"></u>`;
/** En la lista: círculo y palabra. */
const levelTag = (s) => `<span class="tag">${levelDot(s)}${LEVELS.find(([k]) => k === (s.difficulty ?? ''))[1]}</span>`;

/** Cómo de fiable es la posición de una tienda. */
function precision(s) {
  if (s.location) return { approx: false, text: 'Punto de descarga guardado' };
  if (s.geo && !s.geo.approx) return { approx: false, text: 'Dirección localizada' };
  if (s.geo) return { approx: true, text: 'Aproximada: número sin localizar' };
  return { approx: true, text: 'Aproximada: centro del pueblo' };
}

const legsOf = (route, stores = routeStores(route)) => {
  // La vuelta es automática hasta que tú la cambias en esa ruta.
  if (!route.returnManual) route.returnToStart = autoReturn(stores, route.mode);
  return routeLegs({ stores, mode: route.mode, start: state.settings.warehouse, returnToStart: route.returnToStart, compat: state.settings.compat });
};
const setReturn = (route, on) => ((route.returnManual = true), (route.returnToStart = on));

const legIndex = (legs, stop) => Math.max(0, legs.findIndex((l) => l.idx.includes(stop)));

/**
 * Chinchetas y trazado por tramos. Con `picked`, solo llevan letra las tiendas ya
 * elegidas y el trazado une únicamente esas.
 */
function mapData(route, { picked = null, selected = null } = {}) {
  const stores = routeStores(route);
  const legs = legsOf(route, stores);
  const start = startPoint();
  const points = stores.map(pointOf);
  // La última parada de cada tramo es la salida del siguiente.
  const joints = new Map(legs.slice(0, -1).map((l, i) => [l.idx.at(-1), legColor(i + 1)]));
  const pins = [];
  stores.forEach((s, i) => {
    if (!points[i]) return;
    const pending = picked && !picked.includes(s.id);
    pins.push({
      id: s.id, lat: points[i].lat, lng: points[i].lng, label: pending ? '' : letter(i), dim: pending,
      color: pending ? null : legColor(legIndex(legs, i)), approx: precision(s).approx, level: s.difficulty,
      joint: picked ? null : joints.get(i), selected: s.id === selected, title: `${s.name}, ${s.town}`,
    });
  });
  if (start) pins.unshift({ id: 'start', ...start, start: true, color: legColor(0), title: 'Almacén' });

  const lines = [];
  let from = start;
  if (picked) {
    const chosen = picked.map((id) => points[stores.findIndex((s) => s.id === id)]).filter(Boolean);
    lines.push({ color: legColor(0), points: [start, ...chosen].filter(Boolean) });
  } else {
    legs.forEach((l, i) => {
      const part = [from, ...l.idx.map((k) => points[k]), l.back ? start : null].filter(Boolean);
      lines.push({ color: legColor(i), points: part });
      from = part.at(-1);
    });
  }
  return { pins, lines, unlocated: stores.filter((_, i) => !points[i]) };
}

// El «2» obliga a volver a localizar lo guardado por versiones que daban por bueno otro número.
const geoKey = (s) => `2|${s.address}|${s.cp}|${s.town}`;

/** Localiza en segundo plano las calles que faltan. Si no hay red, no pasa nada. */
async function locate(stores, onChange) {
  let failures = 0;
  for (const s of stores) {
    if (!s.address || s.geoTried === geoKey(s)) continue;
    try {
      const geo = await geocodeAddress(s);
      s.geo = geo;
      s.geoTried = geoKey(s);
      await saveStore(s);
      failures = 0;
      if (geo) onChange();
    } catch {
      if (++failures === 3) return;
    }
  }
}

/* ---------- avisos y paneles ---------- */

let toastTimer;
function toast(text, action) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => (el.classList.remove('show'), action.run());
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 6000 : 3800);
}

function sheet(html, onReady, { full = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = `sheet-wrap${full ? ' full' : ''}`;
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  document.body.append(wrap);
  let onClose;
  const close = () => {
    onClose?.();
    onClose = null;
    wrap.classList.remove('show');
    setTimeout(() => wrap.remove(), 220);
  };
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close]')) close();
  });
  requestAnimationFrame(() => wrap.classList.add('show'));
  onReady?.(wrap, close, (fn) => (onClose = fn));
  return close;
}

const closeSheets = () => document.querySelectorAll('.sheet-wrap').forEach((e) => e.remove());

const sheetHead = (title) => `<header class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="link" data-close>Cerrar</button></header>`;

function confirmSheet(title, text, label, run, danger = true) {
  sheet(`${sheetHead(title)}<p class="muted">${esc(text)}</p><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(label)}</button>`, (w, close) => {
    $('[data-ok]', w).onclick = () => (close(), run());
  });
}

async function shareText(text) {
  if (navigator.share) {
    try {
      await navigator.share({ text });
    } catch {
      /* cancelado */
    }
    return;
  }
  await navigator.clipboard?.writeText(text);
  toast('Copiado al portapapeles');
}

/* ---------- ubicaciones ---------- */

function locationSheet({ title, current, near, search, onSave, onRemove }) {
  sheet(
    `${sheetHead(title)}
    ${
      search
        ? `<form data-search class="field-row"><input name="q" placeholder="Buscar dirección" autocomplete="off" enterkeyhint="search"><button class="btn small primary">Buscar</button></form><div data-results class="results"></div>`
        : ''
    }
    <button class="btn secondary" data-gps>${icon.target()} Usar mi posición actual</button>
    <button class="btn secondary" data-pick>${icon.map()} Elegir en el mapa</button>
    <form data-coords class="field-row"><input name="v" placeholder="Coordenadas o enlace de Maps" autocomplete="off" autocapitalize="off"><button class="btn small primary">Guardar</button></form>
    <p class="error" data-error hidden></p>
    ${current && onRemove ? '<button class="btn link danger-text" data-remove>Eliminar ubicación guardada</button>' : ''}`,
    (w, close) => {
      const fail = (msg) => {
        const e = $('[data-error]', w);
        e.textContent = msg;
        e.hidden = !msg;
      };
      const done = (p) => (close(), onSave({ lat: p.lat, lng: p.lng }));
      $('[data-coords]', w).onsubmit = (e) => {
        e.preventDefault();
        const p = parseLocation(e.target.v.value);
        p.error ? fail(p.error) : done(p);
      };
      $('[data-gps]', w).onclick = () => {
        if (!navigator.geolocation) return fail('Este dispositivo no da la posición.');
        fail('');
        $('[data-gps]', w).textContent = 'Buscando tu posición…';
        navigator.geolocation.getCurrentPosition(
          (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
          () => {
            $('[data-gps]', w).textContent = 'Usar mi posición actual';
            fail('No he podido leer tu posición. Revisa el permiso de ubicación en los ajustes del teléfono.');
          },
          { enableHighAccuracy: true, timeout: 15000 },
        );
      };
      $('[data-pick]', w).onclick = () => pickSheet(current ?? near ?? { lat: 37.33, lng: -5.95, zoom: 9 }, done);
      $('[data-remove]', w)?.addEventListener('click', () => (close(), onRemove()));
      const form = $('[data-search]', w);
      if (form)
        form.onsubmit = async (e) => {
          e.preventDefault();
          const out = $('[data-results]', w);
          out.textContent = 'Buscando…';
          fail('');
          try {
            const results = await searchPlaces(form.q.value);
            out.innerHTML = results.length
              ? results.map((r, i) => `<button type="button" class="result" data-i="${i}">${esc(r.label)}<small>${esc(r.muni)}</small></button>`).join('')
              : 'Sin resultados. Prueba con la calle y el pueblo, o elige en el mapa.';
            out.querySelectorAll('[data-i]').forEach((b) => {
              b.onclick = async () => {
                try {
                  const p = await placeCoords(results[b.dataset.i]);
                  if (!p) throw new Error();
                  // Se confirma sobre el mapa: la búsqueda puede no ser exacta.
                  pickSheet({ ...p, zoom: 16 }, done, p);
                } catch {
                  fail('No he podido obtener ese punto.');
                }
              };
            });
          } catch {
            out.textContent = '';
            fail('La búsqueda no está disponible ahora. Usa la posición, el mapa o un enlace.');
          }
        };
    },
  );
}

function pickSheet(center, onPick, direct) {
  sheet(
    `${sheetHead('Mueve el mapa')}<div class="picker"><div class="picker-map"></div><span class="crosshair">${icon.pin()}</span></div><button class="btn primary" data-ok>Guardar este punto</button>`,
    (w, close, onClose) => {
      let picker;
      let closed = false;
      onClose(() => ((closed = true), picker?.destroy()));
      pickerMap($('.picker-map', w), center)
        .then((p) => (closed ? p.destroy() : (picker = p)))
        .catch(() => {
          $('.picker-map', w).innerHTML = '<p class="muted pad">Mapa no disponible.</p>';
        });
      $('[data-ok]', w).onclick = () => {
        const p = picker?.center() ?? direct;
        if (!p) return toast('El mapa todavía no está listo');
        close();
        onPick(p);
      };
    },
    { full: true },
  );
}

const warehouseSheet = () =>
  locationSheet({
    title: 'Ubicación del almacén',
    current: startPoint(),
    search: true,
    onSave: async (p) => {
      state.settings.warehouse = p;
      await saveSettings();
      toast('Almacén guardado');
      render();
    },
    onRemove: async () => {
      state.settings.warehouse = null;
      await saveSettings();
      render();
    },
  });

/* ---------- importar ---------- */

const importing = new Set();

async function fingerprint(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** El mismo archivo no crea dos rutas: se abre la que ya salió de él. */
async function importPdf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = await fingerprint(bytes);
  const before = state.routes.find((r) => r.hash === hash);
  if (before) {
    toast('Ese PDF ya estaba importado. Abro su ruta.');
    return go(`#/ruta/${before.id}`);
  }
  if (importing.has(hash)) return;
  importing.add(hash);
  const busy = document.createElement('div');
  busy.className = 'busy';
  busy.innerHTML = '<div class="spinner"></div><p>Leyendo el PDF…</p>';
  document.body.append(busy);
  try {
    const [pdfjs, table] = await Promise.all([import('../vendor/pdf.min.mjs'), cpTable()]);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
    const { stores, unreadable } = await parsePdf(pdfjs, bytes, table);
    if (!stores.length) throw new Error('empty');
    const { route, touched } = createRoute(state.stores, stores);
    route.unreadable = unreadable;
    route.hash = hash;
    await db.put('stores', ...touched);
    await saveRoute(route);
    state.routes.push(route);
    navigator.storage?.persist?.();
    go(`#/ruta/${route.id}`);
  } catch (err) {
    console.warn('No se pudo importar el PDF:', err?.message);
    toast(err?.message === 'empty' ? 'No he encontrado tiendas en este PDF. ¿Es una foto o un escaneo?' : 'No he podido abrir el PDF.');
  } finally {
    importing.delete(hash);
    busy.remove();
  }
}

/** PDF recibido con «Compartir» en Android: lo dejó aquí el service worker. */
async function receiveShared() {
  const result = new URLSearchParams(location.search).get('compartido');
  if (result) history.replaceState(null, '', location.pathname + location.hash);
  if (result === 'error') return toast('No ha llegado ningún PDF. Compártelo otra vez o usa «Importar PDF».');
  if (!window.caches || !(await caches.has('compartido'))) return;
  const file = await (await caches.open('compartido')).match('pdf-compartido');
  try {
    if (file) await importPdf(await file.blob());
  } finally {
    await caches.delete('compartido');
  }
}

const SHORTCUT_STEPS = `<ol class="steps">
  <li>Abre <strong>Atajos</strong>, toca <strong>+</strong> y ponle de nombre «PDF a Rumbo».</li>
  <li>Toca <strong>ⓘ</strong> y activa <strong>Mostrar en hoja para compartir</strong>. En «Recibir», deja solo <strong>PDF</strong> y <strong>Archivos</strong>.</li>
  <li>Añade la acción <strong>Codificar en base64</strong> sobre la «Entrada del atajo». En sus opciones, pon «Saltos de línea» en <strong>Ninguno</strong>.</li>
  <li>Añade <strong>Copiar al portapapeles</strong> y activa <strong>Solo local</strong>.</li>
  <li>Añade <strong>Mostrar notificación</strong>: «Listo, abre Rumbo».</li>
</ol>
<p class="muted">Uso: en WhatsApp abre el PDF → Compartir → «PDF a Rumbo» → abre Rumbo → «Pegar PDF de WhatsApp» → «Pegar».</p>`;

const ANDROID_STEPS = `<ol class="steps">
  <li>Abre Rumbo en <strong>Chrome</strong> → menú <strong>⋮</strong> → <strong>Instalar aplicación</strong> (o «Añadir a pantalla de inicio» → «Instalar»). Solo una vez.</li>
  <li>En WhatsApp, abre el PDF y toca <strong>Compartir</strong>.</li>
  <li>Elige <strong>Rumbo</strong>. La ruta se abre sola.</li>
</ol>
<p class="muted">Si Rumbo no sale en la lista, desinstálala e instálala de nuevo desde Chrome (exporta antes una copia en ⚙). También puedes guardar el PDF y usar «Importar PDF».</p>`;

const shortcutSheet = () => sheet(`${sheetHead('Atajo para WhatsApp (iPhone)')}${SHORTCUT_STEPS}`);
const androidSheet = () => sheet(`${sheetHead('Desde WhatsApp (Android)')}${ANDROID_STEPS}`);

function manualPasteSheet() {
  sheet(
    `${sheetHead('Pegar PDF de WhatsApp')}<p class="muted">No he encontrado un PDF en el portapapeles. Compártelo antes con el atajo, o mantén pulsado el recuadro y elige «Pegar».</p>
    <textarea class="card notes" rows="3" data-paste></textarea><button class="btn link" data-help>Cómo crear el atajo</button>`,
    (w, close) => {
      $('[data-paste]', w).oninput = (e) => {
        const bytes = pdfFromText(e.target.value);
        if (bytes) (close(), importPdf(new Blob([bytes], { type: 'application/pdf' })));
      };
      $('[data-help]', w).onclick = () => (close(), shortcutSheet());
    },
  );
}

async function pasteImport() {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    /* sin permiso: se pega a mano */
  }
  const bytes = pdfFromText(text);
  if (!bytes) return manualPasteSheet();
  // El documento no se queda en el portapapeles.
  navigator.clipboard.writeText(' ').catch(() => {});
  importPdf(new Blob([bytes], { type: 'application/pdf' }));
}

/* ---------- pantallas ---------- */

const tabbar = (on) => `<nav class="tabs">
  <a href="#/" class="${on === 'home' ? 'on' : ''}">${icon.home()}<span>Inicio</span></a>
  <a href="#/rutas" class="${on === 'routes' ? 'on' : ''}">${icon.map()}<span>Rutas</span></a>
  <a href="#/tiendas" class="${on === 'stores' ? 'on' : ''}">${icon.shop()}<span>Tiendas</span></a>
</nav>`;

const routeTitle = (route) => {
  const last = routeStores(route).at(-1);
  return last ? `Almacén → ${last.town}` : 'Ruta vacía';
};

const thumb = (route) => {
  const pts = [startPoint(), ...routeStores(route).map(pointOf)].filter(Boolean);
  return sketch(pts.map((p, i) => ({ ...p, start: i === 0 && !!startPoint() })), { w: 132, h: 98, labels: false });
};

const plural = (n) => `${n} ${n === 1 ? 'parada' : 'paradas'}`;

const routeCard = (r, extra = '') => `<a class="route-card" href="#/ruta/${r.id}">
  <div class="thumb">${thumb(r)}</div>
  <div class="grow"><strong>${esc(routeTitle(r))}</strong><span class="muted">${icon.truck()} ${plural(routeStores(r).length)}${extra}</span></div>
  <span class="chev">${icon.chevron()}</span>
</a>`;

function homeScreen() {
  const last = sortedRoutes()[0];
  app.innerHTML = `<main class="page home">
    <header class="brand"><span class="logo">${icon.nav(34)}</span><h1>Rumbo</h1><a href="#/ajustes" class="icon-btn" aria-label="Ajustes">${icon.gear()}</a></header>
    <h2 class="hero-title">Prepara tu ruta</h2>
    <img class="hero" src="assets/furgoneta.webp" alt="" width="1200" height="760">
    <label class="btn primary big">${icon.file()} Importar PDF<input type="file" accept="application/pdf,.pdf" hidden data-pdf></label>
    ${
      OS === 'android'
        ? `<button class="btn link" data-android>${installed() ? 'O compártelo desde WhatsApp' : 'Instala Rumbo para compartir desde WhatsApp'}</button>`
        : '<button class="btn link" data-paste>Pegar PDF de WhatsApp</button>'
    }
    ${last ? `<h3>Última ruta</h3>${routeCard(last)}` : ''}
  </main>${tabbar('home')}`;
  $('[data-pdf]').onchange = (e) => e.target.files[0] && importPdf(e.target.files[0]);
  $('[data-paste]')?.addEventListener('click', pasteImport);
  $('[data-android]')?.addEventListener('click', androidSheet);
  cpTable().catch(() => {});
}

function routesScreen() {
  const list = sortedRoutes();
  app.innerHTML = `<main class="page"><header class="title"><h1>Rutas</h1></header>
    ${
      list.length
        ? list.map((r) => `<div class="swipe" data-id="${r.id}"><button class="swipe-del">Eliminar</button><div class="swipe-body">${routeCard(r, ` · ${esc(dayLabel(r.createdAt))}`)}</div></div>`).join('')
        : '<p class="empty">Aquí aparecerán tus rutas.</p>'
    }
    <button class="btn secondary" data-new>${icon.plus()} Ruta nueva sin PDF</button>
  </main>${tabbar('routes')}`;
  swipeable(app, async (id) => {
    state.routes = state.routes.filter((r) => r.id !== id);
    await db.del('routes', id);
    render();
  });
  $('[data-new]').onclick = async () => {
    const route = { id: newId(), createdAt: new Date().toISOString(), mode: 'towns', returnToStart: false, stops: [] };
    state.routes.push(route);
    await saveRoute(route);
    go(`#/ruta/${route.id}`);
  };
}

/** Deslizar a la izquierda para mostrar «Eliminar». */
function swipeable(root, onDelete) {
  root.querySelectorAll('.swipe').forEach((row) => {
    const body = $('.swipe-body', row);
    let start = null;
    let dx = 0;
    body.addEventListener('dragstart', (e) => e.preventDefault());
    body.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.grip')) return;
      start = { x: e.clientX, y: e.clientY, open: row.classList.contains('open') ? -96 : 0, moving: false };
    });
    body.addEventListener('pointermove', (e) => {
      if (!start) return;
      const x = e.clientX - start.x;
      if (!start.moving) {
        if (Math.abs(x) < 12 || Math.abs(x) < Math.abs(e.clientY - start.y)) return;
        start.moving = true;
        body.setPointerCapture(e.pointerId);
      }
      dx = Math.max(-96, Math.min(0, start.open + x));
      body.style.transition = 'none';
      body.style.transform = `translateX(${dx}px)`;
    });
    const end = () => {
      if (start?.moving) {
        body.style.transition = body.style.transform = '';
        row.classList.toggle('open', dx < -48);
        row.dataset.swiped = '1';
        setTimeout(() => delete row.dataset.swiped, 80);
      }
      start = null;
    };
    body.addEventListener('pointerup', end);
    body.addEventListener('pointercancel', end);
    body.addEventListener(
      'click',
      (e) => {
        if (row.dataset.swiped || row.classList.contains('open')) {
          e.preventDefault();
          e.stopPropagation();
          if (!row.dataset.swiped) row.classList.remove('open');
        }
      },
      true,
    );
    $('.swipe-del', row).onclick = () => onDelete(row.dataset.id);
  });
}

function routeScreen(route) {
  app.innerHTML = `<main class="route">
    <header class="nav"><a href="#/" class="icon-btn" aria-label="Volver">${icon.back()}</a><h1>Mi ruta</h1><button class="icon-btn" data-list aria-label="Compartir la lista">${icon.share()}</button></header>
    <div class="map"><div class="map-box" data-map></div><a class="expand" href="#/mapa/${route.id}">Ampliar mapa</a></div>
    <section class="panel">
      <div class="panel-head"><h2 data-count></h2><div><button class="link" data-optimize>Proponer orden</button><button class="link" data-reverse>Invertir</button></div></div>
      <div class="options">
        <div class="segmented" role="group" aria-label="Qué se envía a Google Maps">
          <button data-mode="towns">Pueblos</button><button data-mode="addresses" aria-label="Direcciones completas">Direcc.</button><button data-mode="auto" aria-label="Automático">Auto</button>
        </div>
        <label class="switch-row"><span>Volver</span><input type="checkbox" role="switch" data-return aria-label="Volver al almacén"></label>
      </div>
      <div data-notices></div>
      <ol class="card stops" data-stops></ol>
      <div data-home></div>
      <button class="btn link" data-add>${icon.plus()} Añadir parada</button>
      <div data-legs></div>
    </section>
    <div class="actions">
      <div data-open></div>
      <div data-send></div>
    </div>
  </main>`;

  const map = routeMap($('[data-map]'), { pinSize: 24, padding: 22, covered: 20, onTap: () => go(`#/mapa/${route.id}`) });
  let alive = true;
  cleanup = () => ((alive = false), map.destroy());

  const refreshMap = () => {
    if (!alive) return;
    const { pins, lines } = mapData(route);
    map.update(pins, lines);
  };

  // Los enlaces se regeneran y se guardan con cada cambio.
  const commit = () => {
    route.legs = legsOf(route).map((l) => ({ url: l.url, idx: l.idx }));
    draw();
    return saveRoute(route);
  };

  const draw = () => {
    const stores = routeStores(route);
    legsOf(route, stores);
    $('[data-count]').textContent = plural(stores.length);
    app.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === route.mode));
    $('[data-return]').checked = route.returnToStart;
    $('[data-home]').innerHTML =
      route.returnToStart && startPoint()
        ? `<div class="card home-stop">${icon.pin()}<span><strong>Almacén</strong><small>Última parada</small></span><button class="link" data-no-home>Quitar</button></div>`
        : '';
    $('[data-no-home]')?.addEventListener('click', () => {
      setReturn(route, false);
      commit().then(refreshMap);
    });

    const notices = [];
    if (!startPoint()) notices.push('<button class="notice" data-warehouse><strong>Guarda tu almacén</strong> para que la ruta salga desde allí. Solo una vez.</button>');
    if (route.unreadable) notices.push(`<p class="notice warn">${route.unreadable} cabecera(s) del PDF no se han podido leer. Revisa que no falte ninguna tienda.</p>`);
    $('[data-notices]').innerHTML = notices.join('');
    $('[data-warehouse]')?.addEventListener('click', warehouseSheet);

    const legs = legsOf(route, stores);
    $('[data-stops]').innerHTML = stores.length
      ? stores
          .map((s, i) => {
            const sch = route.stops.find((x) => x.storeId === s.id)?.schedule;
            return `<li class="swipe" data-id="${s.id}"><button class="swipe-del">Eliminar</button><div class="swipe-body">
              <span class="num" style="background:${legColor(legIndex(legs, i))}">${letter(i)}</span>
              <a class="grow" href="#/tienda/${s.id}/${route.id}"><strong>${esc(s.town)}</strong><span class="muted">${esc(s.name)}</span>${levelTag(s)}${sch ? `<em class="badge">${esc(sch)}</em>` : ''}${s.review ? '<em class="badge warn">Revisar pueblo</em>' : ''}</a>
              <span class="grip" aria-label="Arrastrar">${icon.grip()}</span></div></li>`;
          })
          .join('')
      : '<li class="empty">Sin paradas todavía.</li>';
    swipeable($('[data-stops]'), (id) => {
      const before = [...route.stops];
      route.stops = route.stops.filter((x) => x.storeId !== id);
      commit().then(refreshMap);
      toast('Parada eliminada', { label: 'Deshacer', run: () => ((route.stops = before), commit().then(refreshMap)) });
    });

    const legLink = (l, i, cls) =>
      `<a class="${cls}" target="_blank" rel="noopener noreferrer" href="${esc(l.url)}"><span class="swatch" style="background:${legColor(i)}"></span>Tramo ${i + 1} · ${legRange(l)}</a>`;
    $('[data-legs]').innerHTML = legs.length > 1 ? `<h3>Tramos de Google Maps</h3><div class="card">${legs.map((l, i) => legLink(l, i, 'leg-row')).join('')}</div>` : '';
    const open = $('[data-open]');
    const send = $('[data-send]');
    const openLabel = `${icon.nav(26)} Abrir en Google Maps`;
    const sendLabel = `${icon.share()} Enviar al almacén`;
    if (!legs.length) {
      open.innerHTML = `<button class="btn primary" disabled>${openLabel}</button>`;
      send.innerHTML = `<button class="btn secondary" disabled>${sendLabel}</button>`;
      return;
    }
    send.innerHTML = `<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="${esc(whatsappUrl(linkMessage(route, legs, stores), state.settings.warehousePhone && intlPhone(state.settings.warehousePhone)))}">${sendLabel}</a>`;
    if (legs.length === 1) {
      open.innerHTML = `<a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(legs[0].url)}">${openLabel}</a>`;
    } else {
      open.innerHTML = `<button class="btn primary">${openLabel} (${legs.length} tramos)</button>`;
      $('button', open).onclick = () =>
        sheet(
          `${sheetHead('Elige el tramo')}${legs.map((l, i) => legLink(l, i, 'btn secondary')).join('')}`,
        );
    }
  };

  new window.Sortable($('[data-stops]'), {
    handle: '.grip',
    animation: 180,
    forceFallback: true,
    fallbackTolerance: 3,
    ghostClass: 'ghost',
    chosenClass: 'chosen',
    scroll: true,
    scrollSensitivity: 170,
    scrollSpeed: 12,
    onEnd: () => {
      const ids = [...app.querySelectorAll('[data-stops] li[data-id]')].map((li) => li.dataset.id);
      route.stops = ids.map((id) => route.stops.find((s) => s.storeId === id));
      commit().then(refreshMap);
    },
  });

  app.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => ((route.mode = b.dataset.mode), commit())));
  $('[data-return]').onchange = (e) => (setReturn(route, e.target.checked), commit().then(refreshMap));
  $('[data-reverse]').onclick = () => (route.stops.reverse(), commit().then(refreshMap));
  $('[data-list]').onclick = () => shareText(listMessage(route, routeStores(route)));
  $('[data-add]').onclick = () => addStopSheet(route, () => commit().then(refreshMap));
  $('[data-optimize]').onclick = async (e) => {
    const stores = routeStores(route);
    if (stores.length < 2) return toast('Hacen falta al menos dos paradas');
    const start = startPoint();
    if (!start) return warehouseSheet();
    const points = stores.map(pointOf);
    if (points.some((p) => !p)) return toast('Hay tiendas sin situar en el mapa. Revisa su código postal.');
    const button = e.currentTarget;
    button.disabled = true;
    button.textContent = 'Calculando…';
    try {
      const snapshot = JSON.stringify(route.stops);
      const order = await suggestOrder(start, points, route.returnToStart);
      if (!alive || JSON.stringify(route.stops) !== snapshot) return;
      const before = route.stops;
      route.stops = order.map((i) => before[i]);
      await commit();
      refreshMap();
      const approx = points.filter((p) => p.approx).length;
      toast(approx ? `Orden propuesto (${approx} tienda(s) situadas solo aproximadamente)` : 'Orden propuesto', {
        label: 'Deshacer',
        run: () => ((route.stops = before), commit().then(refreshMap)),
      });
    } catch {
      toast('El optimizador no está disponible. Puedes ordenar a mano.');
    } finally {
      button.disabled = false;
      button.textContent = 'Proponer orden';
    }
  };

  commit();
  cpTable()
    .then(() => {
      refreshMap();
      return locate(routeStores(route), refreshMap);
    })
    .catch(() => {});
}

function mapScreen(route) {
  app.innerHTML = `<main class="fullmap">
    <header class="nav"><a href="#/ruta/${route.id}" class="icon-btn" aria-label="Volver">${icon.back()}</a><h1 data-title></h1><span></span></header>
    <div class="fullmap-box" data-map></div>
    <section class="fullmap-panel" data-panel></section>
  </main>`;
  let alive = true;
  let selected = null;
  let picked = null; // ids en el orden en que se tocan las chinchetas
  let original = null;

  const ordered = () => {
    const rest = original.filter((s) => !picked.includes(s.storeId));
    return [...picked.map((id) => original.find((s) => s.storeId === id)), ...rest];
  };
  const save = () => {
    route.legs = legsOf(route).map((l) => ({ url: l.url, idx: l.idx }));
    return saveRoute(route);
  };
  const onTap = (id) => {
    if (id === 'start') return;
    if (picked) {
      if (picked.includes(id)) return toast('Esa tienda ya tiene letra. Usa «Deshacer» para cambiarla.');
      picked.push(id);
      route.stops = ordered();
      save();
    } else selected = id;
    draw();
  };
  const map = routeMap($('[data-map]'), { onTap, pinSize: 30, padding: 48 });
  cleanup = () => ((alive = false), map.destroy());

  const draw = () => {
    if (!alive) return;
    const stores = routeStores(route);
    const { pins, lines, unlocated } = mapData(route, { picked, selected });
    $('[data-title]').textContent = plural(stores.length);
    map.update(pins, lines);
    const panel = $('[data-panel]');
    const loose = unlocated.length
      ? `<p class="muted">Sin situar en el mapa:</p><div class="chips">${unlocated.map((s) => `<button data-pick="${s.id}">${esc(s.name)}</button>`).join('')}</div>`
      : '';
    if (picked) {
      panel.innerHTML = `<p><strong>${picked.length} de ${stores.length}</strong> · Toca las tiendas en el orden que quieras</p>${loose}
        <div class="tools"><button data-undo ${picked.length ? '' : 'disabled'}>Deshacer</button><button data-reset ${picked.length ? '' : 'disabled'}>Reiniciar</button><button data-invert>Invertir</button><button data-cancel>Cancelar</button></div>
        <button class="btn primary" data-done>Listo</button>`;
      $('[data-undo]', panel).onclick = () => (picked.pop(), (route.stops = ordered()), save(), draw());
      $('[data-reset]', panel).onclick = () => ((picked = []), (route.stops = [...original]), save(), draw());
      // Invierte lo ya elegido; sin nada elegido, la ruta entera.
      $('[data-invert]', panel).onclick = () => {
        if (picked.length) picked.reverse();
        else original.reverse();
        route.stops = ordered();
        save();
        draw();
      };
      $('[data-cancel]', panel).onclick = () => ((route.stops = before), (picked = null), save(), draw());
      $('[data-done]', panel).onclick = () => ((picked = null), draw());
    } else {
      const i = stores.findIndex((s) => s.id === selected);
      const s = stores[i];
      panel.innerHTML = `${
        s
          ? `<a class="info" href="#/tienda/${s.id}/${route.id}"><span class="num" style="background:${legColor(legIndex(legsOf(route, stores), i))}">${letter(i)}</span><span class="grow"><strong>${esc(s.name)}</strong><span class="muted">${esc(s.town)} · ${precision(s).text}</span><span class="muted">${levelLabel(s)}${levelDot(s)}</span></span>${icon.chevron()}</a>`
          : '<p class="muted">Toca una tienda para ver quién es. Los marcadores con borde discontinuo son posiciones aproximadas.</p>'
      }${loose}<div class="tools"><button data-order ${stores.length > 1 ? '' : 'disabled'}>Ordenar tocando</button><button data-invert ${stores.length > 1 ? '' : 'disabled'}>Invertir</button></div>`;
      $('[data-order]', panel).onclick = () => {
        before = [...route.stops];
        original = [...route.stops];
        picked = [];
        selected = null;
        draw();
      };
      $('[data-invert]', panel).onclick = () => (route.stops.reverse(), save(), draw());
    }
    panel.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => (picked ? onTap(b.dataset.pick) : go(`#/tienda/${b.dataset.pick}/${route.id}`))));
  };
  let before = null;

  draw();
  cpTable()
    .then(() => {
      draw();
      return locate(routeStores(route), draw);
    })
    .catch(() => {});
}

function addStopSheet(route, done) {
  const free = state.stores.filter((s) => !route.stops.some((x) => x.storeId === s.id)).sort((a, b) => a.town.localeCompare(b.town, 'es'));
  const add = (id) => {
    if (!route.stops.some((x) => x.storeId === id)) route.stops.push({ storeId: id, schedule: '' });
    done();
  };
  // Parada que no viene de ningún PDF: va siempre al punto elegido.
  const addPlace = async (point, { name, address = '', cp = '', town }) => {
    const location = { lat: point.lat, lng: point.lng };
    let store = state.stores.find((s) => s.direct && coords(s.location ?? { lat: 0, lng: 0 }) === coords(location));
    if (!store) {
      store = {
        id: newId(), name, address, cp, town, province: cp ? provinceOf(cp) : '', phones: [], aliases: [],
        locked: ['name', 'address', 'cp', 'town', 'phones'], whatsapp: false, location, photo: null, notes: '', geo: null, direct: true,
      };
      state.stores.push(store);
      await saveStore(store);
    }
    add(store.id);
  };
  const back = startPoint() && !route.returnToStart;
  sheet(
    `${sheetHead('Añadir parada')}
    ${back ? `<button class="btn secondary" data-back-home>${icon.pin()} Volver al almacén (última parada)</button>` : ''}
    <form class="field-row" data-find><input name="q" data-filter placeholder="Tienda, pueblo o dirección" autocomplete="off" enterkeyhint="search"><button class="btn small primary">Buscar</button></form>
    <div class="results" data-places></div>
    <div class="results" data-results></div>
    <button class="btn secondary" data-new>${icon.plus()} Tienda nueva</button>`,
    (w, close) => {
      $('[data-back-home]', w)?.addEventListener('click', () => {
        setReturn(route, true);
        close();
        done();
      });
      $('[data-new]', w).onclick = () => (close(), editSheet(null, (s) => add(s.id)));
      const form = $('[data-find]', w);
      const filter = $('[data-filter]', w);
      const places = $('[data-places]', w);
      const list = () => {
        const q = norm(filter.value);
        places.innerHTML = '';
        $('[data-results]', w).innerHTML = free
          .filter((s) => norm(`${s.name} ${s.town} ${s.address}`).includes(q))
          .map((s) => `<button type="button" class="result" data-id="${s.id}">${esc(s.name)}<small>${esc(s.town)}</small></button>`)
          .join('');
        w.querySelectorAll('[data-results] [data-id]').forEach((b) => (b.onclick = () => (close(), add(b.dataset.id))));
      };
      filter.oninput = list;
      list();
      const onMap = () =>
        pickSheet(startPoint() ?? { lat: 37.33, lng: -5.95, zoom: 9 }, (p) => (close(), addPlace(p, { name: coords(p), town: 'Punto marcado' })));
      form.onsubmit = async (e) => {
        e.preventDefault();
        const q = filter.value.trim();
        if (!q) return;
        // También valen coordenadas o un enlace largo de Maps.
        const typed = parseLocation(q);
        if (!typed.error) return close(), addPlace(typed, { name: coords(typed), town: 'Punto marcado' });
        places.innerHTML = '<p class="muted">Buscando direcciones…</p>';
        let results;
        try {
          results = await searchPlaces(q);
        } catch {
          results = null;
        }
        places.innerHTML = `<h3>Direcciones</h3>${
          results?.length
            ? results.map((r, i) => `<button type="button" class="result" data-i="${i}">${esc(r.label)}<small>${esc(r.muni)}</small></button>`).join('')
            : `<p class="muted">${results ? 'Sin resultados. Prueba con calle, número y pueblo.' : 'La búsqueda no está disponible ahora.'}</p>`
        }<button type="button" class="btn link" data-on-map>Elegir en el mapa</button>`;
        $('[data-on-map]', places).onclick = onMap;
        places.querySelectorAll('[data-i]').forEach((b) => {
          b.onclick = async () => {
            const r = results[b.dataset.i];
            const info = { name: r.street.split(',')[0] || r.label, address: r.street.split(',')[0], cp: r.cp.split(' ')[0], town: r.muni || 'Punto marcado' };
            try {
              const p = await placeCoords(r);
              if (!p) throw new Error();
              const ok = (point) => (close(), addPlace(point, info));
              // Sin número de portal el punto es orientativo: se confirma en el mapa.
              r.type === 'portal' ? ok(p) : pickSheet({ ...p, zoom: 16 }, ok, p);
            } catch {
              toast('No he podido obtener ese punto.');
            }
          };
        });
      };
    },
  );
}

function editSheet(store, onSaved) {
  const s = store ?? { name: '', address: '', cp: '', town: '', phones: [], whatsapp: null };
  const wa = whatsappNumber(s);
  sheet(
    `${sheetHead(store ? 'Editar tienda' : 'Tienda nueva')}
    <form class="form">
      <label>Nombre<input name="name" required value="${esc(s.name)}"></label>
      <label>Calle y número<input name="address" value="${esc(s.address)}"></label>
      <div class="two"><label>Código postal<input name="cp" inputmode="numeric" pattern="\\d{5}" required value="${esc(s.cp)}"></label><label>Población<input name="town" required value="${esc(s.town)}"></label></div>
      <label>Teléfonos (separados por /)<input name="phones" inputmode="tel" value="${esc(s.phones.map(formatPhone).join(' / '))}"></label>
      <label class="switch-row"><span>Tiene WhatsApp</span><input type="checkbox" role="switch" name="wa" ${wa ? 'checked' : ''}></label>
      <label data-wa-number>Número de WhatsApp<input name="waNumber" inputmode="tel" value="${esc(wa ? formatPhone(wa) : '')}"></label>
      <button class="btn primary">Guardar</button>
      ${store ? '<button type="button" class="btn link danger-text" data-delete>Eliminar tienda</button>' : ''}
    </form>`,
    (w, close) => {
      const form = $('form', w);
      const toggle = () => ($('[data-wa-number]', w).hidden = !form.wa.checked);
      form.wa.onchange = toggle;
      toggle();
      form.cp.onchange = async () => {
        const list = (await cpTable())[form.cp.value];
        if (list?.length === 1 && !form.town.value) form.town.value = resolveTown(form.cp.value, list[0][0], state.cp).town;
      };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const next = {
          name: form.name.value.trim(), address: form.address.value.trim(), cp: form.cp.value.trim(), town: form.town.value.trim(),
          phones: parsePhones(form.phones.value),
        };
        next.province = provinceOf(next.cp);
        const number = parsePhones(form.waNumber.value)[0];
        const whatsappChanged = form.wa.checked !== !!wa || (form.wa.checked && (number ?? null) !== wa);
        if (form.wa.checked && !number) return toast('Escribe el número de WhatsApp');
        let target = store;
        if (!target) {
          ({ store: target } = mergeStore(state.stores, { ...next, review: false }));
          Object.assign(target, next);
          target.locked = Object.keys(next);
        } else {
          for (const [k, v] of Object.entries(next)) {
            if (JSON.stringify(v) === JSON.stringify(target[k] ?? '')) continue;
            target[k] = v;
            if (!target.locked.includes(k)) target.locked.push(k);
            if (['address', 'cp', 'town'].includes(k)) target.geo = target.geoTried = null;
          }
        }
        target.review = false;
        if (whatsappChanged) target.whatsapp = form.wa.checked ? number : false;
        await saveStore(target);
        close();
        onSaved?.(target);
      };
      $('[data-delete]', w)?.addEventListener('click', () =>
        confirmSheet('Eliminar tienda', 'Se borran sus datos, ubicación, foto y notas, y sale de todas las rutas.', 'Eliminar tienda', async () => {
          close();
          state.stores = state.stores.filter((x) => x !== store);
          await db.del('stores', store.id);
          for (const r of state.routes) {
            if (!r.stops.some((x) => x.storeId === store.id)) continue;
            r.stops = r.stops.filter((x) => x.storeId !== store.id);
            await saveRoute(r);
          }
          go('#/tiendas');
        }),
      );
    },
  );
}

async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function storeScreen(store, route) {
  const index = route?.stops.findIndex((x) => x.storeId === store.id) ?? -1;
  const schedule = index >= 0 ? route.stops[index].schedule : '';
  const wa = whatsappNumber(store);
  const address = [store.address, `${store.cp} ${store.town}`, store.province].filter(Boolean).join(', ');
  const note = store.notes.trim().split('\n')[0];
  app.innerHTML = `<main class="page store">
    <header class="nav tall"><a href="${route ? `#/ruta/${route.id}` : '#/tiendas'}" class="icon-btn" aria-label="Volver">${icon.back()}</a>
      <div><h1>${esc(store.name)}</h1><p class="muted">${esc(store.town)}${index >= 0 ? ` · Parada ${letter(index)}` : ''}</p></div>
      <button class="link" data-edit>Editar</button></header>
    <h3>Dificultad de descarga</h3>
    <div class="levels" role="group" aria-label="Dificultad de descarga">${LEVELS.map(
      ([k, label]) => `<button data-level="${k}" aria-pressed="${(store.difficulty ?? '') === k}"><u class="level ${k || 'unknown'}"></u>${label}</button>`,
    ).join('')}</div>
    <h3>Observaciones</h3>
    <textarea class="card notes" rows="2" placeholder="Aparcar 50 m más adelante, entrar de frente…">${esc(store.notes)}</textarea>
    ${
      store.photo
        ? `<button class="photo" data-photo aria-label="Foto de la descarga"><img src="${esc(store.photo)}" alt="Entrada de descarga"></button>`
        : `<label class="photo empty-photo">${icon.camera()}<span>Añadir foto de la entrada</span><input type="file" accept="image/*" hidden data-file></label>`
    }
    <button class="place ${store.location ? 'saved' : ''}" data-location>
      <span class="place-title">${icon.pin()} ${store.location ? 'Descarga guardada' : 'Guardar ubicación de descarga'}</span>
      <strong>${esc(store.address || store.town)}</strong>
      <span class="muted">${esc(store.location && note ? note : `${store.cp} ${store.town}, ${store.province}`)}</span>
    </button>
    <a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(placeUrl(store))}">${icon.nav(26)} ${store.location ? 'Ir a la descarga' : 'Abrir en Google Maps'}</a>
    <div class="contact">
      ${
        store.phones.length === 1
          ? `<a class="btn outline" href="tel:+34${store.phones[0]}">${icon.phone()} Llamar</a>`
          : `<button class="btn outline" data-call ${store.phones.length ? '' : 'disabled'}>${icon.phone()} Llamar</button>`
      }
      ${wa ? `<a class="btn whatsapp" target="_blank" rel="noopener noreferrer" href="https://wa.me/${intlPhone(wa)}">${icon.whatsapp()} WhatsApp</a>` : ''}
    </div>
    <h3>Calle y accesos</h3>
    <div data-street></div>
    ${schedule ? `<h3>Horario</h3><p class="card pad">${esc(schedule)}</p>` : ''}
    <h3>Datos</h3>
    <dl class="card data">
      <div><dt>Dirección</dt><dd>${esc(address)}</dd></div>
      <div><dt>Teléfono</dt><dd>${store.phones.map((p) => `<a href="tel:+34${p}">${formatPhone(p)}</a>`).join('<br>') || '—'}</dd></div>
    </dl>
  </main>`;

  $('[data-edit]').onclick = () => editSheet(store, render);
  app.querySelectorAll('[data-level]').forEach((b) => {
    b.onclick = () => {
      store.difficulty = b.dataset.level || null;
      saveStore(store);
      app.querySelectorAll('[data-level]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    };
  });
  // Street View: nunca depende del modo de ruta ni usa puntos aproximados.
  let view = null; // 'unload' | 'shop'
  let open = false;
  const manual = store.locked.some((k) => ['address', 'cp', 'town'].includes(k));
  const fullAddress = [store.address, `${store.cp} ${store.town}`, store.province].filter(Boolean).join(', ');
  const why = () => {
    if (!store.address) return 'La tienda no tiene dirección.';
    if (store.geoTried !== geoKey(store)) return navigator.onLine ? 'Buscando la dirección exacta…' : 'Sin conexión: no puedo buscar la dirección.';
    if (store.geo?.status === 'number') return 'No encuentro ese número en esa calle.';
    if (store.geo?.status === 'nonumber') return 'La dirección no tiene número, así que no puedo saber en qué punto de la calle está.';
    return 'No encuentro esta calle en esa población.';
  };
  const streetView = () => {
    const box = $('[data-street]');
    if (!box) return;
    const exact = store.geo?.v === 2 && !store.geo.approx && store.geoTried === geoKey(store);
    const targets = [
      store.location && { key: 'unload', tab: 'Descarga', point: store.location, what: 'Punto de descarga guardado por ti' },
      exact && { key: 'shop', tab: 'Tienda', point: store.geo, what: `${manual ? 'Dirección corregida por ti' : 'Dirección del PDF'}: ${fullAddress}` },
    ].filter(Boolean);
    const fix = `<div class="tools"><button data-sv-map>Marcar en el mapa</button><button data-sv-edit>Corregir dirección</button></div>`;
    const bind = () => {
      $('[data-sv-map]', box)?.addEventListener('click', () => $('[data-location]').click());
      $('[data-sv-edit]', box)?.addEventListener('click', () => editSheet(store, render));
    };
    if (!targets.length) {
      box.innerHTML = `<div class="card pad"><p><strong>Dirección sin localizar.</strong> ${why()}</p><p class="muted">${esc(fullAddress)}</p></div>${fix}`;
      return bind();
    }
    const target = targets.find((t) => t.key === view) ?? targets[0];
    const key = state.settings.googleKey;
    const outside = `<a class="btn link" target="_blank" rel="noopener noreferrer" href="${esc(streetViewUrl(target.point))}">${open ? '¿No se ve? Abrir' : 'Abrir'} en Google Maps</a>`;
    box.innerHTML = `${
      targets.length > 1
        ? `<div class="segmented">${targets.map((t) => `<button data-view="${t.key}" aria-pressed="${t === target}">${t.tab}</button>`).join('')}</div>`
        : ''
    }<p class="muted" data-what>${esc(target.what)}</p>${
      open
        ? `<iframe class="street" title="Street View" allow="accelerometer; gyroscope; fullscreen" allowfullscreen referrerpolicy="origin" src="${esc(streetViewEmbedUrl(target.point, key))}"></iframe>
           <p class="muted">Google elige la foto más cercana y sin clave no dice a qué distancia está: comprueba la calle y el número que muestra arriba a la izquierda.</p>
           <p class="warn" data-far hidden></p>`
        : '<button class="btn secondary" data-embed>Ver Street View aquí</button>'
    }${outside}${store.location && !exact ? `<p class="muted">Dirección de la tienda sin localizar. ${why()}</p>` : ''}${exact ? '' : fix}`;
    bind();
    box.querySelectorAll('[data-view]').forEach((b) => {
      b.onclick = () => {
        view = b.dataset.view;
        streetView();
      };
    });
    // Solo al tocar: hasta entonces no se envía nada a Google ni se gastan datos.
    $('[data-embed]', box)?.addEventListener('click', () => {
      if (!navigator.onLine) return toast('Sin conexión: Street View necesita internet.');
      open = true;
      streetView();
    });
    if (open) {
      const note = $('[data-far]', box);
      nearestRoad(target.point)
        .then((road) => {
          if (road.meters <= 40 || !note.isConnected) return;
          note.textContent = `Atención: el punto está a unos ${road.meters} m de la calle más próxima${road.name ? ` (${road.name})` : ''}. La imagen puede no ser de este sitio.`;
          note.hidden = false;
        })
        .catch(() => {});
    }
  };
  streetView();
  let timer;
  const notes = $('textarea');
  const saveNotes = () => {
    clearTimeout(timer);
    if (store.notes === notes.value) return;
    store.notes = notes.value;
    saveStore(store);
  };
  notes.oninput = () => (clearTimeout(timer), (timer = setTimeout(saveNotes, 400)));
  notes.onblur = saveNotes;
  cleanup = saveNotes;

  const setPhoto = async (file) => {
    if (!file) return;
    try {
      store.photo = await shrinkPhoto(file);
      await saveStore(store);
      render();
    } catch {
      toast('No he podido leer esa imagen.');
    }
  };
  $('[data-file]')?.addEventListener('change', (e) => setPhoto(e.target.files[0]));
  $('[data-photo]')?.addEventListener('click', () =>
    sheet(
      `${sheetHead('Foto de la descarga')}<img class="full-photo" src="${esc(store.photo)}" alt="Entrada de descarga">
      <label class="btn secondary">Cambiar foto<input type="file" accept="image/*" hidden data-change></label>
      <button class="btn link danger-text" data-drop>Quitar foto</button>`,
      (w, close) => {
        $('[data-change]', w).onchange = (e) => (close(), setPhoto(e.target.files[0]));
        $('[data-drop]', w).onclick = async () => {
          close();
          store.photo = null;
          await saveStore(store);
          render();
        };
      },
    ),
  );
  $('[data-call]')?.addEventListener('click', () =>
    sheet(`${sheetHead('Llamar')}${store.phones.map((p) => `<a class="btn secondary" href="tel:+34${p}">${icon.phone()} ${formatPhone(p)}</a>`).join('')}`),
  );
  $('[data-location]').onclick = () =>
    locationSheet({
      title: 'Ubicación de descarga',
      current: store.location,
      near: pointOf(store),
      onSave: async (p) => {
        store.location = p;
        await saveStore(store);
        toast(`Ubicación guardada: ${coords(p)}`);
        render();
      },
      onRemove: async () => {
        store.location = null;
        await saveStore(store);
        render();
      },
    });
  cpTable()
    .then(() => locate([store], () => {}))
    .then(streetView)
    .catch(() => {});
}

function storesScreen() {
  app.innerHTML = `<main class="page"><header class="title"><h1>Tiendas</h1></header>
    <input class="search" type="search" placeholder="Buscar tienda o pueblo" autocomplete="off">
    <ul class="card stops" data-list></ul>
    <button class="btn secondary" data-new>${icon.plus()} Añadir tienda</button>
  </main>${tabbar('stores')}`;
  const input = $('.search');
  const draw = () => {
    const q = norm(input.value);
    const list = state.stores
      .filter((s) => norm(`${s.name} ${s.town}`).includes(q))
      .sort((a, b) => a.town.localeCompare(b.town, 'es') || a.name.localeCompare(b.name, 'es'));
    $('[data-list]').innerHTML = list.length
      ? list.map((s) => `<li><a class="store-row" href="#/tienda/${s.id}"><span class="num soft">${icon.shop()}</span><span class="grow"><strong>${esc(s.name)}</strong><span class="muted">${esc(s.town)}${s.location ? ' · descarga guardada' : ''}</span></span><span class="chev">${icon.chevron()}</span></a></li>`).join('')
      : `<li class="empty">${state.stores.length ? 'Sin coincidencias.' : 'Las tiendas se guardan solas al importar un PDF.'}</li>`;
  };
  input.oninput = draw;
  draw();
  $('[data-new]').onclick = () => editSheet(null, (s) => go(`#/tienda/${s.id}`));
}

async function exportBackup() {
  const name = `rumbo-copia-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(makeBackup(state))], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch {
      /* cancelado */
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importBackup(file) {
  try {
    const data = readBackup(await file.text());
    confirmSheet(
      'Restaurar copia',
      `La copia tiene ${data.stores.length} tiendas y ${data.routes.length} rutas. Sustituirá todo lo guardado ahora en la app.`,
      'Sustituir mis datos',
      async () => {
        const settings = { ...state.settings, ...data.settings };
        await db.replaceAll({ ...data, settings });
        Object.assign(state, { stores: data.stores, routes: data.routes, settings });
        toast('Copia restaurada');
        go('#/');
      },
    );
  } catch (err) {
    toast(err.message);
  }
}

/** Versión publicada: sw.js no está en la caché, así que llega del servidor. */
async function publishedVersion() {
  const r = await fetch('sw.js', { cache: 'no-store' });
  const version = r.ok && (await r.text()).match(/VERSION = 'rumbo-(\d+)'/)?.[1];
  if (!version) throw new Error('sin versión');
  return version;
}

const activated = (worker) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(reject, 60000);
    const check = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      clearTimeout(timer);
      (worker.state === 'activated' ? resolve : reject)();
    };
    worker.addEventListener('statechange', check);
    check();
  });

// Solo se renueva la app guardada; tiendas, rutas y ajustes (IndexedDB) no se tocan.
async function checkUpdate(button) {
  button.disabled = true;
  try {
    const latest = await publishedVersion();
    if (latest === APP_VERSION) return toast('Ya tienes la última versión.');
    toast(`Actualizando a la versión ${latest}…`);
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.update();
      const worker = registration.installing ?? registration.waiting;
      if (worker) await activated(worker);
    }
    location.reload();
  } catch {
    toast('No se ha podido actualizar. Revisa la conexión e inténtalo de nuevo.');
  } finally {
    button.disabled = false;
  }
}

function settingsScreen() {
  const w = startPoint();
  app.innerHTML = `<main class="page">
    <header class="nav"><a href="#/" class="icon-btn" aria-label="Volver">${icon.back()}</a><h1>Ajustes</h1><span></span></header>
    <h3>Almacén (punto de salida)</h3>
    <button class="place ${w ? 'saved' : ''}" data-warehouse><span class="place-title">${icon.pin()} ${w ? 'Almacén guardado' : 'Guardar ubicación'}</span><span class="muted">${w ? coords(w) : 'Búsqueda, GPS, mapa, coordenadas o enlace'}</span></button>
    <h3>WhatsApp del almacén</h3>
    <input class="card pad wide" inputmode="tel" placeholder="Opcional: se abrirá su chat" value="${esc(state.settings.warehousePhone)}" data-phone>
    <h3>Google Maps</h3>
    <label class="card pad switch-row"><span>Modo compatible<small>4 paradas por tramo en lugar de 9</small></span><input type="checkbox" role="switch" data-compat ${state.settings.compat ? 'checked' : ''}></label>
    <h3>WhatsApp → Rumbo</h3>
    ${OS !== 'android' ? '<button class="btn secondary" data-help>Cómo crear el atajo (iPhone)</button>' : ''}
    ${OS !== 'ios' ? '<button class="btn secondary" data-android>Cómo compartir el PDF (Android)</button>' : ''}
    <h3>Clave de Street View</h3>
    <input class="card pad wide" placeholder="Clave de Google (opcional)" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(state.settings.googleKey ?? '')}" data-key>
    <p class="muted">No hace falta. Sin clave se usa la vista gratuita de Google; si algún día deja de funcionar, puedes poner una clave aquí.</p>
    <h3>Copia de seguridad</h3>
    <p class="muted">Incluye teléfonos, ubicaciones, fotos y notas. Guárdala en un sitio privado.</p>
    <button class="btn secondary" data-export>Exportar copia</button>
    <label class="btn secondary">Importar copia<input type="file" accept="application/json,.json" hidden data-import></label>
    <h3>Aplicación</h3>
    <p class="card pad">Versión ${APP_VERSION}</p>
    <button class="btn secondary" data-update>Buscar actualizaciones</button>
    <p class="muted small">El PDF se lee en el iPhone y no se envía. Para el mapa y el orden se consultan CartoCiudad (IGN), OSRM y OpenFreeMap solo con direcciones o coordenadas. Mapa © OpenStreetMap. Municipios: INE.</p>
  </main>`;
  $('[data-warehouse]').onclick = warehouseSheet;
  $('[data-phone]').onchange = (e) => ((state.settings.warehousePhone = e.target.value.trim()), saveSettings());
  $('[data-compat]').onchange = (e) => ((state.settings.compat = e.target.checked), saveSettings());
  $('[data-export]').onclick = exportBackup;
  $('[data-help]')?.addEventListener('click', shortcutSheet);
  $('[data-android]')?.addEventListener('click', androidSheet);
  $('[data-update]').onclick = (e) => checkUpdate(e.currentTarget);
  $('[data-key]').onchange = (e) => ((state.settings.googleKey = e.target.value.trim()), saveSettings());
  $('[data-import]').onchange = (e) => e.target.files[0] && importBackup(e.target.files[0]);
}

/* ---------- navegación ---------- */

function render() {
  cleanup();
  cleanup = () => {};
  closeSheets();
  const [, page = '', id, extra] = location.hash.split('/');
  window.scrollTo(0, 0);
  if (page === 'ruta' && routeById(id)) return routeScreen(routeById(id));
  if (page === 'mapa' && routeById(id)) return mapScreen(routeById(id));
  if (page === 'tienda' && storeById(id)) return storeScreen(storeById(id), routeById(extra));
  if (page === 'rutas') return routesScreen();
  if (page === 'tiendas') return storesScreen();
  if (page === 'ajustes') return settingsScreen();
  return homeScreen();
}

// Una app instalada en el iPhone abre los enlaces de Maps en un navegador interno, no en Google Maps.
function openInMapsApp(e) {
  const link = e.target.closest?.('a[href^="https://www.google.com/maps/dir/"]');
  if (!link || OS !== 'ios' || !installed()) return;
  e.preventDefault();
  location.href = mapsAppUrl(link.href);
  // Si no pasa nada (no está instalada), queda el navegador.
  setTimeout(() => {
    if (!document.hidden) toast('¿No se abre Google Maps?', { label: 'Abrir en el navegador', run: () => window.open(link.href, '_blank', 'noopener') });
  }, 1500);
}

async function start() {
  try {
    const [stores, routes, settings] = await Promise.all([db.getAll('stores'), db.getAll('routes'), db.getKv('settings')]);
    Object.assign(state, { stores, routes, settings: { ...state.settings, ...settings } });
  } catch {
    app.innerHTML = '<p class="empty">Este navegador no permite guardar datos. Sal del modo privado.</p>';
    return;
  }
  window.addEventListener('hashchange', render);
  document.addEventListener('click', openInMapsApp);
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  await receiveShared();
}

start();
