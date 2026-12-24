// Enlaces de Google Maps y textos para compartir. Sin DOM.
import { norm } from './text.js';

export const MAX_PER_LEG = 9;
export const MAX_PER_LEG_COMPAT = 4;

export const coords = (p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

export const addressQuery = (s) =>
  [s.address, `${s.cp} ${s.town}`.trim(), s.province, 'España'].filter(Boolean).join(', ');

export const townQuery = (s) => [s.town, s.province, 'España'].filter(Boolean).join(', ');

export const storeQuery = (s) => (s.location ? coords(s.location) : addressQuery(s));

const townKey = (s) => norm(`${s.town} ${s.province}`);

/**
 * Puntos de Maps en el orden de la ruta.
 * towns: una parada por cada tramo de tiendas CONSECUTIVAS del mismo pueblo.
 * auto: pueblo si solo hay una tienda allí en toda la ruta; si hay varias, cada dirección.
 */
export function mapPoints(stores, mode) {
  const count = new Map();
  for (const s of stores) count.set(townKey(s), (count.get(townKey(s)) ?? 0) + 1);
  const out = [];
  for (const s of stores) {
    const byTown = mode === 'towns' || (mode === 'auto' && count.get(townKey(s)) === 1);
    const q = byTown ? townQuery(s) : storeQuery(s);
    if (out.at(-1)?.q !== q) out.push({ q });
  }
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

/** Divide la ruta en tramos; cada uno empieza donde acabó el anterior. */
export function routeLegs({ stores, mode, start, returnToStart, compat }) {
  const points = mapPoints(stores, mode).map((p) => p.q);
  if (!points.length) return [];
  const origin = originQuery(start);
  if (returnToStart && origin) points.push(origin);
  const max = compat ? MAX_PER_LEG_COMPAT : MAX_PER_LEG;
  const legs = [];
  let from = origin;
  for (let i = 0; i < points.length; i += max) {
    const stops = points.slice(i, i + max);
    legs.push({ url: dirUrl({ origin: from, stops }), origin: from, stops });
    from = stops.at(-1);
  }
  return legs;
}

const dateLabel = (iso) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });

export function linkMessage(route, legs) {
  const head = `Ruta ${dateLabel(route.createdAt)}`;
  if (legs.length === 1) return `${head}\n${legs[0].url}`;
  return [head, ...legs.map((l, i) => `Tramo ${i + 1}: ${l.url}`)].join('\n\n');
}

export function listMessage(route, stores) {
  const lines = stores.map((s, i) => {
    const sch = route.stops.find((x) => x.storeId === s.id)?.schedule;
    return `${i + 1}. ${s.town} – ${s.name}${sch ? ` (${sch})` : ''}`;
  });
  return `Ruta ${dateLabel(route.createdAt)}\n${lines.join('\n')}`;
}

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
