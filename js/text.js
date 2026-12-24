// Utilidades de texto compartidas. Sin dependencias ni DOM.

export const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();

const STOP = new Set(
  'c calle avda avd avenida plaza pza ctra carretera n no num numero sl sa slu sll cb de del la las el los y s l a'.split(' '),
);

export const tokens = (s) => norm(s).split(' ').filter((t) => t && !STOP.has(t));

/** Proporción de palabras del texto más corto que aparecen en el otro. */
export function similarity(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.length || !y.length) return 0;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // Las palabras cortadas por el ancho de columna («Gonz») cuentan como coincidencia.
  const hit = short.filter((t) => long.some((u) => u === t || (t.length >= 4 && u.startsWith(t)) || (u.length >= 4 && t.startsWith(u))));
  return hit.length / short.length;
}

const LOWER = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'en']);

/** «MUEBLES DEL NORTE,S.L.» → «Muebles del Norte, S.L.» */
export function titleCase(s) {
  const clean = String(s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/,(?=\S)/g, ', ')
    .trim();
  if (clean !== clean.toUpperCase()) return clean;
  return clean
    .split(' ')
    .map((w, i) => {
      if (/^(\p{L}\.){2,},?$/u.test(w)) return w; // S.L., S.A.
      const low = w.toLowerCase();
      if (i > 0 && LOWER.has(low)) return low;
      return low.replace(/(^|[-/(.])(\p{L})/gu, (_, p, c) => p + c.toUpperCase());
    })
    .join(' ');
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
