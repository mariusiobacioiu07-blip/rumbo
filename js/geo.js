// Consultas geográficas. Solo salen calle, código postal, pueblo o coordenadas:
// nunca nombres, teléfonos ni documentos.
import { norm, tokens, similarity } from './text.js';

const CARTO = 'https://www.cartociudad.es/geocoder/api/geocoder';
const OSRM = 'https://router.project-osrm.org';

async function getJson(url, fetchFn = fetch) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(9000), referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Punto medio de una calle devuelta como «MULTILINESTRING((lng lat, …))». */
export function geomPoint(geom) {
  const pairs = [...String(geom ?? '').matchAll(/(-?\d+\.\d+) (-?\d+\.\d+)/g)];
  if (!pairs.length) return null;
  const m = pairs[Math.floor(pairs.length / 2)];
  return { lat: Number(m[2]), lng: Number(m[1]) };
}

export async function searchPlaces(query, fetchFn) {
  const list = await getJson(`${CARTO}/candidates?limit=6&q=${encodeURIComponent(query)}`, fetchFn);
  return list.map((r) => ({
    id: r.id,
    type: r.type,
    portal: r.portalNumber,
    ext: String(r.extension ?? '').trim(),
    lat: r.lat,
    lng: r.lng,
    cp: String(r.postalCode ?? ''),
    muni: r.muni ?? '',
    street: r.address ?? '',
    label: [r.tip_via && !norm(r.address).startsWith(norm(r.tip_via)) ? r.tip_via : '', r.address, r.postalCode].filter(Boolean).join(' '),
  }));
}

export async function placeCoords(r, fetchFn) {
  if (r.lat && r.lng) return { lat: r.lat, lng: r.lng };
  const d = await getJson(`${CARTO}/find?id=${encodeURIComponent(r.id)}&type=${encodeURIComponent(r.type)}${r.portal ? `&portal=${r.portal}` : ''}`, fetchFn);
  if (d.lat && d.lng) return { lat: d.lat, lng: d.lng };
  return geomPoint(d.geom);
}

/** Separa calle y número de portal. Un km, una nave o «s/n» no son un número de portal. */
export function splitAddress(address) {
  const clean = String(address ?? '')
    .replace(/\bs\s*\/\s*n\b\.?/gi, ' ')
    .replace(/(^|[\s,])n(?:[ºª°]|o\.|úm(?:ero)?\.?|um\.)\s*(?=\d)/gi, '$1')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = clean.match(/^(.*\S)\s+(\d{1,4})(?:\s*-\s*\d{1,4})?\s*([a-z])?(?:\s+(?:local|bajo|bis|izq|izda|dcha|piso)\b.*)?$/i);
  if (!m || /\b(km|nave|local|parcela|sector|fase|kil[oó]metro)\.?$/i.test(m[1])) return { street: clean, number: null, ext: '' };
  return { street: m[1], number: Number(m[2]), ext: (m[3] ?? '').toUpperCase() };
}

const streetName = (r) => r.street.split(',')[0].replace(/\s+\d+\s*[a-z]?$/i, '');
const closeness = (a, b) => {
  const x = new Set(tokens(a));
  const y = new Set(tokens(b));
  const both = [...x].filter((t) => y.has(t)).length;
  return both / (x.size + y.size - both || 1);
};

/**
 * Posición de la dirección de una tienda. `status` dice cuánto vale:
 *  exact    → existe ese número en esa calle y población
 *  number   → está la calle, pero no el número (punto solo orientativo)
 *  nonumber → la dirección no lleva número
 * Devuelve null si ni siquiera aparece la calle. Nunca devuelve el centro del pueblo.
 */
export async function geocodeAddress(s, fetchFn) {
  if (!s.address) return null;
  const { street, number, ext } = splitAddress(s.address);
  const inTown = (r) => r.cp.split(' ').includes(s.cp) || norm(r.muni) === norm(s.town);
  const sameStreet = (r) => inTown(r) && similarity(streetName(r), street) >= 0.8;
  const queries = [`${street}${number ? ` ${number}${ext}` : ''}, ${s.town}`];
  if (!/^(c\/|calle|avda|avenida|av\.|plaza|pza|ctra|carretera|camino|paseo|pol)/i.test(street)) queries.push(`Calle ${queries[0]}`);
  let near = null;
  for (const q of queries) {
    const results = (await searchPlaces(q, fetchFn)).filter(sameStreet);
    near ??= results[0] ?? null;
    if (!number) continue;
    const found = results
      .filter((r) => r.type === 'portal' && Number(r.portal) === number && r.ext.toUpperCase() === ext)
      .map((r) => ({ r, score: closeness(streetName(r), street) }))
      .sort((a, b) => b.score - a.score);
    if (!found.length) continue;
    // Dos calles distintas igual de parecidas: no se elige al azar.
    if (found[1]?.score === found[0].score && norm(streetName(found[1].r)) !== norm(streetName(found[0].r))) break;
    const point = await placeCoords(found[0].r, fetchFn);
    if (point) return { ...point, approx: false, status: 'exact', v: 2 };
  }
  const point = near && (await placeCoords(near, fetchFn));
  return point ? { ...point, approx: true, status: number ? 'number' : 'nonumber', v: 2 } : null;
}

/** Distancia del punto a la calle más próxima del mapa (OSRM). */
export async function nearestRoad(point, fetchFn) {
  const d = await getJson(`${OSRM}/nearest/v1/driving/${point.lng.toFixed(6)},${point.lat.toFixed(6)}?number=1`, fetchFn);
  if (d.code !== 'Ok') throw new Error(d.code);
  return { meters: Math.round(d.waypoints[0].distance), name: d.waypoints[0].name ?? '' };
}

const lonlat = (pts) => pts.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');

export async function roadLine(points, fetchFn) {
  const d = await getJson(`${OSRM}/route/v1/driving/${lonlat(points)}?overview=full&geometries=geojson`, fetchFn);
  if (d.code !== 'Ok') throw new Error(d.code);
  return d.routes[0].geometry.coordinates;
}

/** Orden de las paradas (índices 0…n-1) que minimiza el tiempo desde la salida. */
export async function suggestOrder(start, points, returnToStart, fetchFn) {
  const d = await getJson(`${OSRM}/table/v1/driving/${lonlat([start, ...points])}?annotations=duration`, fetchFn);
  if (d.code !== 'Ok') throw new Error(d.code);
  return solveOrder(d.durations, returnToStart);
}

/** matrix[0] es la salida. Exacto hasta 12 paradas; con más, mejora iterativa. */
export function solveOrder(matrix, returnToStart) {
  const n = matrix.length - 1;
  const t = (a, b) => matrix[a][b] ?? 1e9;
  const cost = (order) => {
    let sum = 0;
    let at = 0;
    for (const i of order) {
      sum += t(at, i + 1);
      at = i + 1;
    }
    return returnToStart ? sum + t(at, 0) : sum;
  };
  if (n <= 1) return [...Array(n).keys()];
  if (n <= 12) {
    const size = 1 << n;
    const best = Array.from({ length: size }, () => new Array(n).fill(Infinity));
    const prev = Array.from({ length: size }, () => new Array(n).fill(-1));
    for (let i = 0; i < n; i++) best[1 << i][i] = t(0, i + 1);
    for (let mask = 1; mask < size; mask++)
      for (let last = 0; last < n; last++) {
        if (best[mask][last] === Infinity) continue;
        for (let next = 0; next < n; next++) {
          if (mask & (1 << next)) continue;
          const m = mask | (1 << next);
          const c = best[mask][last] + t(last + 1, next + 1);
          if (c < best[m][next]) {
            best[m][next] = c;
            prev[m][next] = last;
          }
        }
      }
    let last = 0;
    const end = (i) => best[size - 1][i] + (returnToStart ? t(i + 1, 0) : 0);
    for (let i = 1; i < n; i++) if (end(i) < end(last)) last = i;
    const order = [];
    for (let mask = size - 1; last >= 0; ) {
      order.unshift(last);
      const p = prev[mask][last];
      mask &= ~(1 << last);
      last = p;
    }
    return order;
  }
  // Vecino más cercano y después mover o invertir tramos mientras mejore.
  let order = [];
  const left = new Set(Array(n).keys());
  for (let at = 0; left.size; ) {
    let pick = -1;
    for (const i of left) if (pick < 0 || t(at, i + 1) < t(at, pick + 1)) pick = i;
    order.push(pick);
    left.delete(pick);
    at = pick + 1;
  }
  for (let improved = true; improved; ) {
    improved = false;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const moved = [...order];
        moved.splice(j, 0, ...moved.splice(i, 1));
        const flipped = i < j ? [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)] : order;
        for (const c of [moved, flipped])
          if (cost(c) < cost(order) - 1) {
            order = c;
            improved = true;
          }
      }
  }
  return order;
}
