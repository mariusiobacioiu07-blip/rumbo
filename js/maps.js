// Enlaces de Google Maps y textos para compartir. Sin DOM.
import { norm } from './text.js';
import { letter } from './layout.js';

export const MAX_PER_LEG = 9;
export const MAX_PER_LEG_COMPAT = 4;

export const coords = (p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

export const addressQuery = (s) =>
  [s.address, `${s.cp} ${s.town}`.trim(), s.province, 'España'].filter(Boolean).join(', ');

export const townQuery = (s) => [s.town, s.province, 'España'].filter(Boolean).join(', ');

export const storeQuery = (s) => (s.location ? coords(s.location) : addressQuery(s));

const townKey = (s) => norm(`${s.town} ${s.province}`);

/**
 * Puntos de Maps en el orden de la ruta. Cada uno recuerda qué paradas cubre (idx).
 * towns: una parada por cada tramo de tiendas CONSECUTIVAS del mismo pueblo.
 * auto: pueblo si solo hay una tienda allí en toda la ruta; si hay varias, cada dirección.
 */
export function mapPoints(stores, mode) {
  const count = new Map();
  for (const s of stores) count.set(townKey(s), (count.get(townKey(s)) ?? 0) + 1);
  const out = [];
  stores.forEach((s, i) => {
    // Una parada buscada por dirección va siempre a su punto, en cualquier modo.
    const byTown = !s.direct && (mode === 'towns' || (mode === 'auto' && count.get(townKey(s)) === 1));
    const q = byTown ? townQuery(s) : storeQuery(s);
    if (out.at(-1)?.q === q) out.at(-1).idx.push(i);
    else out.push({ q, idx: [i] });
  });
  return out;
}

export const originQuery = (start) => {
  if (!start) return null;
  if (Number.isFinite(start.lat)) return coords(start);
  return start.query || null;
};

export function dirUrl({ origin, stops }) {
  const enc = encodeURIComponent;
  const destination = stops.at(-1);
  const way = stops.slice(0, -1);
  let url = 'https://www.google.com/maps/dir/?api=1&travelmode=driving';
  if (origin) url += `&origin=${enc(origin)}`;
  url += `&destination=${enc(destination)}`;
  if (way.length) url += `&waypoints=${way.map(enc).join('%7C')}`;
  return url;
}

export const MAX_URL = 2048;

/**
 * Divide la ruta en tramos; cada uno empieza donde acabó el anterior.
 * stops: destinos del enlace; idx: paradas de la lista que cubre el tramo.
 */
/**
 * El enlace admite 9 paradas después de la salida. Se vuelve al almacén salvo que las paradas
 * llenen justo un enlace: entonces la vuelta obligaría a abrir un segundo tramo solo para ella.
 */
export const autoReturn = (stores, mode) => mapPoints(stores, mode).length !== MAX_PER_LEG;

export function routeLegs({ stores, mode, start, returnToStart, compat }) {
  const points = mapPoints(stores, mode);
  if (!points.length) return [];
  const origin = originQuery(start);
  if (returnToStart && origin) points.push({ q: origin, idx: [], back: true });
  const max = compat ? MAX_PER_LEG_COMPAT : MAX_PER_LEG;
  const legs = [];
  let from = origin;
  for (let i = 0; i < points.length; ) {
    let part = points.slice(i, i + max);
    // Con direcciones muy largas el tramo se acorta para no pasar del límite de Google.
    while (part.length > 1 && dirUrl({ origin: from, stops: part.map((p) => p.q) }).length > MAX_URL) part = part.slice(0, -1);
    const stops = part.map((p) => p.q);
    legs.push({ url: dirUrl({ origin: from, stops }), origin: from, stops, idx: part.flatMap((p) => p.idx), back: part.some((p) => p.back) });
    from = stops.at(-1);
    i += part.length;
  }
  return legs;
}

/** «paradas 10–14», según la numeración de la lista. */
export function legRange(leg) {
  if (!leg.idx.length) return 'regreso al almacén';
  const a = letter(leg.idx[0]);
  const b = letter(leg.idx.at(-1));
  return `${a === b ? `parada ${a}` : `paradas ${a}–${b}`}${leg.back ? ' y regreso' : ''}`;
}

const dateLabel = (iso) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });

const numbered = (route, stores) =>
  stores
    .map((s, i) => {
      const sch = route.stops.find((x) => x.storeId === s.id)?.schedule;
      return `${letter(i)}. ${s.town} – ${s.name}${sch ? ` (${sch})` : ''}`;
    })
    .join('\n');

/** Mensaje único para el almacén: todos los enlaces y la lista numerada. */
export function linkMessage(route, legs, stores) {
  const links = legs.length === 1 ? legs[0].url : legs.map((l, i) => `Tramo ${i + 1} (${legRange(l)}):\n${l.url}`).join('\n\n');
  return `Ruta ${dateLabel(route.createdAt)}\n\n${links}\n\n${numbered(route, stores)}`;
}

export const listMessage = (route, stores) => `Ruta ${dateLabel(route.createdAt)}\n${numbered(route, stores)}`;

/** Street View gratuito (sin clave): abre Google Maps en ese punto. */
export const streetViewUrl = (p) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(coords(p))}`;

/**
 * Street View dentro de la app. Con clave usa la Maps Embed API (oficial); sin ella,
 * la vista insertada de Google sin clave: gratuita, pero no documentada por Google.
 */
export const streetViewEmbedUrl = (p, key) =>
  key
    ? `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(key)}&location=${encodeURIComponent(coords(p))}`
    : `https://www.google.com/maps?q=&layer=c&cbll=${coords(p)}&cbp=11,0,0,0,0&output=svembed`;

export const whatsappUrl = (text, phone) =>
  `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`;

export const placeUrl = (s) =>
  `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(storeQuery(s))}`;

/** Acepta «37.28, -5.93» o un enlace largo de Google Maps. */
export function parseLocation(input) {
  const s = String(input ?? '').trim();
  if (!s) return { error: 'Escribe unas coordenadas o pega un enlace.' };
  if (/(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(s)) {
    return { error: 'Los enlaces cortos no se pueden leer desde la app. Ábrelo en Safari y copia el enlace largo de la barra, o usa las coordenadas.' };
  }
  let text = s;
  try {
    text = decodeURIComponent(s);
  } catch {
    /* se usa tal cual */
  }
  const num = '(-?\\d{1,3}\\.\\d+)';
  const patterns = /^https?:/i.test(text)
    ? [`!3d${num}!4d${num}`, `[?&](?:q|query|destination|ll|daddr)=(?:loc:)?${num},\\s*${num}`, `/(?:search|place|dir)/${num},\\+?${num}`, `@${num},${num}`]
    : [`^${num}\\s*[,; ]\\s*${num}$`];
  for (const p of patterns) {
    const m = text.match(new RegExp(p));
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  return { error: 'No encuentro coordenadas ahí. Ejemplo: 37.2830, -5.9300' };
}

/** iPhone: el mismo enlace, pero directo a la app de Google Maps (esquema documentado por Google). */
export const mapsAppUrl = (url) => url.replace(/^https:\/\//, 'comgooglemapsurl://');
