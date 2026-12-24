// Memoria de establecimientos y rutas. Sin DOM.
import { sameStore, isMobile } from './parser.js';

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Huella de lo que decía el PDF: permite reconocer la tienda aunque la edites. */
const alias = (s) => ({ cp: s.cp, name: s.name, address: s.address, phones: [...s.phones] });

export function findKnown(stores, incoming) {
  return stores.find((s) => [alias(s), ...(s.aliases ?? [])].some((a) => sameStore(a, incoming)));
}

const PDF_FIELDS = ['name', 'address', 'cp', 'town', 'province', 'phones'];

/**
 * Incorpora una tienda leída del PDF. Lo que el usuario haya corregido
 * (marcado en `locked`), la ubicación, la foto y las notas se conservan.
 */
export function mergeStore(stores, incoming) {
  const { schedule, ...data } = incoming;
  const known = findKnown(stores, data);
  if (!known) {
    const store = {
      id: newId(), ...data, phones: [...data.phones], aliases: [alias(data)], locked: [],
      whatsapp: null, location: null, photo: null, notes: '', geo: null,
    };
    stores.push(store);
    return { store, isNew: true };
  }
  const before = `${known.address}|${known.cp}|${known.town}`;
  for (const f of PDF_FIELDS) {
    if (known.locked.includes(f)) continue;
    if (f === 'phones') known.phones = [...new Set([...data.phones, ...known.phones])];
    else if (data[f]) known[f] = data[f];
  }
  known.review = data.review && !known.locked.includes('town');
  if (`${known.address}|${known.cp}|${known.town}` !== before) known.geo = null;
  const a = alias(data);
  if (!known.aliases.some((x) => JSON.stringify(x) === JSON.stringify(a))) known.aliases = [...known.aliases, a].slice(-8);
  return { store: known, isNew: false };
}

export function createRoute(stores, parsed, now = new Date()) {
  const touched = [];
  const stops = [];
  for (const p of parsed) {
    const { store } = mergeStore(stores, p);
    if (!touched.includes(store)) touched.push(store);
    const same = stops.find((s) => s.storeId === store.id);
    if (same) same.schedule = [same.schedule, p.schedule].filter(Boolean).join(' · ');
    else stops.push({ storeId: store.id, schedule: p.schedule ?? '' });
  }
  const route = { id: newId(), createdAt: now.toISOString(), mode: 'towns', returnToStart: false, stops };
  return { route, touched };
}

export function whatsappNumber(store) {
  if (store.whatsapp === false) return null;
  if (store.whatsapp && typeof store.whatsapp === 'string') return store.whatsapp;
  return store.phones.find(isMobile) ?? null;
}

export const intlPhone = (p) => {
  const d = String(p ?? '').replace(/\D/g, '').replace(/^00/, '');
  return d.length === 9 ? `34${d}` : d;
};

export const formatPhone = (p) => String(p).replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3');

const BACKUP_VERSION = 1;

export const makeBackup = ({ stores, routes, settings }) => ({
  app: 'rumbo', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), settings, stores, routes,
});

/** Valida una copia antes de sustituir nada. Lanza un Error con mensaje para el usuario. */
export function readBackup(json) {
  let b;
  try {
    b = JSON.parse(json);
  } catch {
    throw new Error('El archivo no es una copia de Rumbo.');
  }
  if (b?.app !== 'rumbo' || !Array.isArray(b.stores) || !Array.isArray(b.routes)) throw new Error('El archivo no es una copia de Rumbo.');
  if (b.version > BACKUP_VERSION) throw new Error('La copia es de una versión más nueva de Rumbo.');
  const str = (v) => typeof v === 'string';
  for (const s of b.stores) {
    if (!str(s?.id) || !str(s.name) || !Array.isArray(s.phones)) throw new Error('La copia está dañada.');
    if (s.photo && !/^data:image\/(jpeg|png|webp);base64,/.test(s.photo)) s.photo = null;
    s.aliases ??= [];
    s.locked ??= [];
  }
  for (const r of b.routes) if (!str(r?.id) || !Array.isArray(r.stops)) throw new Error('La copia está dañada.');
  return { stores: b.stores, routes: b.routes, settings: b.settings ?? {} };
}
