import * as db from './db.js';
import { esc, norm } from './text.js';
import { parsePdf, resolveTown, provinceOf, parsePhones } from './parser.js';
import { createRoute, mergeStore, newId, whatsappNumber, intlPhone, formatPhone, makeBackup, readBackup } from './model.js';
import { routeLegs, linkMessage, listMessage, whatsappUrl, placeUrl, parseLocation, coords } from './maps.js';
import { geocodeAddress, searchPlaces, placeCoords, suggestOrder } from './geo.js';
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

const geoKey = (s) => `${s.address}|${s.cp}|${s.town}`;

/** Localiza en segundo plano las calles que faltan. Si no hay red, no pasa nada. */
async function locate(stores, onChange) {
  for (const s of stores) {
    if (s.location || !s.address || s.geoTried === geoKey(s)) continue;
    try {
      const geo = await geocodeAddress(s);
      s.geo = geo;
      s.geoTried = geoKey(s);
      await saveStore(s);
      if (geo) onChange();
    } catch {
      return;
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
            fail('No he podido leer tu posición. Revisa el permiso de ubicación en Ajustes del iPhone.');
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

async function importPdf(file) {
  const busy = document.createElement('div');
  busy.className = 'busy';
  busy.innerHTML = '<div class="spinner"></div><p>Leyendo el PDF…</p>';
  document.body.append(busy);
  try {
    const [pdfjs, table] = await Promise.all([import('../vendor/pdf.min.mjs'), cpTable()]);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
    const { stores, unreadable } = await parsePdf(pdfjs, new Uint8Array(await file.arrayBuffer()), table);
    if (!stores.length) throw new Error('empty');
    const { route, touched } = createRoute(state.stores, stores);
    route.unreadable = unreadable;
    await db.put('stores', ...touched);
    await saveRoute(route);
    state.routes.push(route);
    navigator.storage?.persist?.();
    go(`#/ruta/${route.id}`);
  } catch (err) {
    console.warn('No se pudo importar el PDF:', err?.message);
    toast(err?.message === 'empty' ? 'No he encontrado tiendas en este PDF. ¿Es una foto o un escaneo?' : 'No he podido abrir el PDF.');
  } finally {
    busy.remove();
  }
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
    ${last ? `<h3>Última ruta</h3>${routeCard(last)}` : ''}
  </main>${tabbar('home')}`;
  $('[data-pdf]').onchange = (e) => e.target.files[0] && importPdf(e.target.files[0]);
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
    <div class="map" data-map></div>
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
      <button class="btn link" data-add>${icon.plus()} Añadir parada</button>
    </section>
    <div class="actions">
      <div data-open></div>
      <div data-send></div>
    </div>
  </main>`;

  const map = routeMap($('[data-map]'));
  let alive = true;
  cleanup = () => ((alive = false), map.destroy());

  const refreshMap = () => {
    if (!alive) return;
    const start = startPoint();
    const pts = routeStores(route)
      .map((s, i) => {
        const p = pointOf(s);
        return p && { ...p, label: i + 1 };
      })
      .filter(Boolean);
    const lastTown = routeStores(route).at(-1)?.town;
    if (pts.length) pts.at(-1).name = lastTown;
    map.update(start ? [{ ...start, start: true }, ...pts] : pts, route.returnToStart && !!start);
  };

  const commit = () => {
    draw();
    return saveRoute(route);
  };

  const draw = () => {
    const stores = routeStores(route);
    $('[data-count]').textContent = plural(stores.length);
    app.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === route.mode));
    $('[data-return]').checked = route.returnToStart;

    const notices = [];
    if (!startPoint()) notices.push('<button class="notice" data-warehouse><strong>Guarda tu almacén</strong> para que la ruta salga desde allí. Solo una vez.</button>');
    if (route.unreadable) notices.push(`<p class="notice warn">${route.unreadable} cabecera(s) del PDF no se han podido leer. Revisa que no falte ninguna tienda.</p>`);
    $('[data-notices]').innerHTML = notices.join('');
    $('[data-warehouse]')?.addEventListener('click', warehouseSheet);

    $('[data-stops]').innerHTML = stores.length
      ? stores
          .map((s, i) => {
            const sch = route.stops.find((x) => x.storeId === s.id)?.schedule;
            return `<li class="swipe" data-id="${s.id}"><button class="swipe-del">Eliminar</button><div class="swipe-body">
              <span class="num">${i + 1}</span>
              <a class="grow" href="#/tienda/${s.id}/${route.id}"><strong>${esc(s.town)}</strong><span class="muted">${esc(s.name)}</span>${sch ? `<em class="badge">${esc(sch)}</em>` : ''}${s.review ? '<em class="badge warn">Revisar pueblo</em>' : ''}</a>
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

    const legs = routeLegs({ stores, mode: route.mode, start: state.settings.warehouse, returnToStart: route.returnToStart, compat: state.settings.compat });
    const open = $('[data-open]');
    const send = $('[data-send]');
    const openLabel = `${icon.nav(26)} Abrir en Google Maps`;
    const sendLabel = `${icon.share()} Enviar al almacén`;
    if (!legs.length) {
      open.innerHTML = `<button class="btn primary" disabled>${openLabel}</button>`;
      send.innerHTML = `<button class="btn secondary" disabled>${sendLabel}</button>`;
      return;
    }
    send.innerHTML = `<a class="btn secondary" target="_blank" rel="noopener noreferrer" href="${esc(whatsappUrl(linkMessage(route, legs), state.settings.warehousePhone && intlPhone(state.settings.warehousePhone)))}">${sendLabel}</a>`;
    if (legs.length === 1) {
      open.innerHTML = `<a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(legs[0].url)}">${openLabel}</a>`;
    } else {
      open.innerHTML = `<button class="btn primary">${openLabel} (${legs.length} tramos)</button>`;
      $('button', open).onclick = () =>
        sheet(
          `${sheetHead('Elige el tramo')}${legs
            .map((l, i) => `<a class="btn ${i ? 'secondary' : 'primary'}" target="_blank" rel="noopener noreferrer" href="${esc(l.url)}">Tramo ${i + 1} · ${plural(l.stops.length)}</a>`)
            .join('')}`,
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
  $('[data-return]').onchange = (e) => ((route.returnToStart = e.target.checked), commit().then(refreshMap));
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

  draw();
  cpTable()
    .then(() => {
      refreshMap();
      return locate(routeStores(route), refreshMap);
    })
    .catch(() => {});
}

function addStopSheet(route, done) {
  const free = state.stores.filter((s) => !route.stops.some((x) => x.storeId === s.id)).sort((a, b) => a.town.localeCompare(b.town, 'es'));
  const add = (id) => (route.stops.push({ storeId: id, schedule: '' }), done());
  sheet(
    `${sheetHead('Añadir parada')}
    <button class="btn secondary" data-new>${icon.plus()} Tienda nueva</button>
    ${free.length ? '<input data-filter placeholder="Buscar tienda o pueblo" autocomplete="off"><div class="results" data-results></div>' : ''}`,
    (w, close) => {
      $('[data-new]', w).onclick = () => (close(), editSheet(null, (s) => add(s.id)));
      const filter = $('[data-filter]', w);
      if (!filter) return;
      const list = () => {
        const q = norm(filter.value);
        $('[data-results]', w).innerHTML = free
          .filter((s) => norm(`${s.name} ${s.town}`).includes(q))
          .map((s) => `<button type="button" class="result" data-id="${s.id}">${esc(s.name)}<small>${esc(s.town)}</small></button>`)
          .join('');
        w.querySelectorAll('[data-results] [data-id]').forEach((b) => (b.onclick = () => (close(), add(b.dataset.id))));
      };
      filter.oninput = list;
      list();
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
      <div><h1>${esc(store.name)}</h1><p class="muted">${esc(store.town)}${index >= 0 ? ` · Parada ${index + 1}` : ''}</p></div>
      <button class="link" data-edit>Editar</button></header>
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
    ${schedule ? `<h3>Horario</h3><p class="card pad">${esc(schedule)}</p>` : ''}
    <h3>Datos</h3>
    <dl class="card data">
      <div><dt>Dirección</dt><dd>${esc(address)}</dd></div>
      <div><dt>Teléfono</dt><dd>${store.phones.map((p) => `<a href="tel:+34${p}">${formatPhone(p)}</a>`).join('<br>') || '—'}</dd></div>
    </dl>
    <h3>Notas</h3>
    <textarea class="card notes" rows="3" placeholder="Puerta azul detrás de la nave…">${esc(store.notes)}</textarea>
  </main>`;

  $('[data-edit]').onclick = () => editSheet(store, render);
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
  cpTable().catch(() => {});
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
    <h3>Copia de seguridad</h3>
    <p class="muted">Incluye teléfonos, ubicaciones, fotos y notas. Guárdala en un sitio privado.</p>
    <button class="btn secondary" data-export>Exportar copia</button>
    <label class="btn secondary">Importar copia<input type="file" accept="application/json,.json" hidden data-import></label>
    <p class="muted small">El PDF se lee en el iPhone y no se envía. Para el mapa y el orden se consultan CartoCiudad (IGN), OSRM y OpenFreeMap solo con direcciones o coordenadas. Mapa © OpenStreetMap. Municipios: INE.</p>
  </main>`;
  $('[data-warehouse]').onclick = warehouseSheet;
  $('[data-phone]').onchange = (e) => ((state.settings.warehousePhone = e.target.value.trim()), saveSettings());
  $('[data-compat]').onchange = (e) => ((state.settings.compat = e.target.checked), saveSettings());
  $('[data-export]').onclick = exportBackup;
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
  if (page === 'tienda' && storeById(id)) return storeScreen(storeById(id), routeById(extra));
  if (page === 'rutas') return routesScreen();
  if (page === 'tiendas') return storesScreen();
  if (page === 'ajustes') return settingsScreen();
  return homeScreen();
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
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

start();
