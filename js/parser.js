// Lee SOLO la cabecera de cada tienda (código postal, pueblo, nombre, teléfonos,
// calle) y la línea de horario que va debajo. Las líneas de productos, partes y
// notas de clientes no se leen ni se devuelven.
import { norm, similarity, titleCase } from './text.js';

const PROVINCES = [
  'Álava', 'Albacete', 'Alicante', 'Almería', 'Ávila', 'Badajoz', 'Illes Balears', 'Barcelona', 'Burgos', 'Cáceres',
  'Cádiz', 'Castellón', 'Ciudad Real', 'Córdoba', 'A Coruña', 'Cuenca', 'Girona', 'Granada', 'Guadalajara', 'Gipuzkoa',
  'Huelva', 'Huesca', 'Jaén', 'León', 'Lleida', 'La Rioja', 'Lugo', 'Madrid', 'Málaga', 'Murcia', 'Navarra', 'Ourense',
  'Asturias', 'Palencia', 'Las Palmas', 'Pontevedra', 'Salamanca', 'Santa Cruz de Tenerife', 'Cantabria', 'Segovia',
  'Sevilla', 'Soria', 'Tarragona', 'Teruel', 'Toledo', 'Valencia', 'Valladolid', 'Bizkaia', 'Zamora', 'Zaragoza', 'Ceuta',
  'Melilla',
];

export const provinceOf = (cp) => PROVINCES[Number(String(cp).slice(0, 2)) - 1] ?? '';

/** «Palacios y Villafranca, Los» → «Los Palacios y Villafranca» */
const officialName = (n) => {
  const m = n.split('/')[0].match(/^(.*), (El|La|Los|Las|L'|A|O)$/);
  return m ? `${m[2]} ${m[1]}` : n.split('/')[0];
};

/** El PDF corta el pueblo a unos 14 caracteres; se completa con el código postal. */
export function resolveTown(cp, raw, cpTable) {
  const wanted = norm(raw);
  const list = cpTable?.[cp] ?? [];
  const found = list.find(([n]) => norm(officialName(n)).startsWith(wanted) || norm(n).startsWith(wanted));
  if (found) return { town: officialName(found[0]), lat: found[1], lng: found[2], review: false };
  const only = list[0];
  return { town: titleCase(raw), lat: only?.[1] ?? null, lng: only?.[2] ?? null, review: true };
}

export function parsePhones(s) {
  const out = [];
  for (const part of String(s ?? '').split(/[/,;]| - /)) {
    const digits = part.replace(/\D/g, '').replace(/^(00)?34(?=\d{9}$)/, '');
    if (/^[5-9]\d{8}$/.test(digits) && !out.includes(digits)) out.push(digits);
  }
  return out;
}

export const isMobile = (p) => /^[67]/.test(p);

/** «BAZAR SOL,S.A. BAZAR SOL,S.A.» → «BAZAR SOL,S.A.» */
function dedupeName(name) {
  const w = name.trim().split(/\s+/);
  if (w.length % 2 === 0) {
    const a = w.slice(0, w.length / 2).join(' ');
    if (a === w.slice(w.length / 2).join(' ')) return a;
  }
  return w.join(' ');
}

const cleanAddress = (s) =>
  titleCase(s).replace(/[\s,]+$/, '');

/** items: [{x, y, str, h}] de una página, con «y» creciendo hacia abajo. */
export function parsePage(items) {
  const headers = [];
  let unreadable = 0;
  const text = items.filter((i) => i.str.trim() && !(i.h > 20)); // fuera códigos de barras
  for (const left of text) {
    const m = left.str.match(/^\s*(\d{5})\s+(.+?)\s*$/);
    if (!m || left.x > 80) continue;
    const rest = text
      .filter((i) => i !== left && Math.abs(i.y - left.y) < 3 && i.x > left.x)
      .sort((a, b) => a.x - b.x);
    let line = rest.map((i) => i.str).join(' ');
    let town = m[2];
    if (town.includes('//')) {
      // Cabecera en un solo fragmento: no se puede separar pueblo y nombre con seguridad.
      unreadable++;
      continue;
    }
    if (!line.includes('//')) continue;
    const [name, phones, address] = line.split('//').map((p) => p.trim());
    if (!name) {
      unreadable++;
      continue;
    }
    const nameX = rest[0].x;
    const below = text
      .filter((i) => i.y - left.y > 3 && i.y - left.y < 17 && Math.abs(i.x - nameX) < 3)
      .map((i) => i.str.trim())
      .filter((s) => !/^[-–\d\s.]*$/.test(s) && !/^(parte|recogida|vale)\b/i.test(s));
    headers.push({
      cp: m[1],
      town,
      name: dedupeName(name),
      phones: parsePhones(phones),
      address: cleanAddress(address ?? ''),
      schedule: below[0] ?? '',
    });
  }
  return { headers, unreadable };
}

export function sameStore(a, b) {
  if (a.cp !== b.cp) return false;
  const name = similarity(a.name, b.name);
  const addr = similarity(a.address, b.address);
  const phone = a.phones.some((p) => b.phones.includes(p));
  if (phone) return name >= 0.6 || addr >= 0.6;
  // Sin teléfono común hace falta que coincidan nombre y calle.
  return name >= 0.8 && addr >= 0.8;
}

/** Une las cabeceras repetidas en una tienda, conservando el orden del PDF. */
export function groupHeaders(headers, cpTable) {
  const groups = [];
  for (const h of headers) {
    const g = groups.find((list) => list.some((o) => sameStore(o, h)));
    if (g) g.push(h);
    else groups.push([h]);
  }
  return groups.map((list) => {
    const count = new Map();
    for (const h of list) {
      const k = `${h.name}|${h.address}`;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    const best = list.reduce((a, b) => (count.get(`${b.name}|${b.address}`) > count.get(`${a.name}|${a.address}`) ? b : a));
    const t = resolveTown(best.cp, best.town, cpTable);
    return {
      name: titleCase(best.name),
      address: best.address,
      cp: best.cp,
      town: t.town,
      province: provinceOf(best.cp),
      review: t.review,
      phones: [...new Set([best, ...list].flatMap((h) => h.phones))],
      schedule: [...new Set(list.map((h) => h.schedule).filter(Boolean))].join(' · '),
    };
  });
}

/** Lee el PDF con pdf.js (ya cargado) sin salir del dispositivo. */
export async function parsePdf(pdfjs, data, cpTable) {
  const task = pdfjs.getDocument({ data, isEvalSupported: false });
  const doc = await task.promise;
  const headers = [];
  let unreadable = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const height = page.getViewport({ scale: 1 }).height;
    const { items } = await page.getTextContent();
    const r = parsePage(items.map((i) => ({ x: i.transform[4], y: height - i.transform[5], h: i.height, str: i.str })));
    headers.push(...r.headers);
    unreadable += r.unreadable;
  }
  await task.destroy();
  return { stores: groupHeaders(headers, cpTable), unreadable };
}
