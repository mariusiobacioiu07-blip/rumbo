import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from '../vendor/pdf.min.mjs';
import { parsePdf, parsePhones, resolveTown, sameStore } from '../js/parser.js';
import { createRoute, mergeStore, whatsappNumber, intlPhone, makeBackup, readBackup } from '../js/model.js';
import { mapPoints, routeLegs, parseLocation, linkMessage, listMessage } from '../js/maps.js';
import { solveOrder, geocodeAddress, geomPoint, splitAddress } from '../js/geo.js';
import { buildPdf, manyStores } from './fixture.mjs';
import { letter, spread, pdfFromText, LEG_COLORS } from '../js/layout.js';
import { legRange, streetViewUrl, MAX_URL } from '../js/maps.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
const cp = JSON.parse(readFileSync(new URL('../data/cp.json', import.meta.url)));
const parsed = await parsePdf(pdfjs, new Uint8Array(buildPdf()), cp);

test('extrae cada tienda una vez y completa pueblo y provincia', () => {
  assert.equal(parsed.unreadable, 0);
  assert.deepEqual(parsed.stores.map((s) => `${s.cp} ${s.town} (${s.province})`), [
    '45600 Talavera de la Reina (Toledo)', '13700 Tomelloso (Ciudad Real)', '23400 Úbeda (Jaén)',
    '45600 Talavera de la Reina (Toledo)', '13600 Alcázar de San Juan (Ciudad Real)',
  ]);
  const [bazar, olivares, , casa] = parsed.stores;
  assert.equal(bazar.name, 'Bazar Ejemplo, S.A.');
  assert.equal(bazar.address, 'Maestra Inventada Rosa Gonzalez, Nº 3');
  assert.deepEqual(bazar.phones, ['925000001']);
  assert.equal(olivares.schedule, 'Mañana');
  assert.equal(casa.name, 'Casa Ficticia');
});

test('no extrae productos ni datos de clientes', () => {
  const out = JSON.stringify(parsed);
  for (const secret of ['PRIVADO', '00000000T', '600999999', 'PRODUCTO', '4294967295']) assert.ok(!out.includes(secret), secret);
});

test('teléfonos y pueblos', () => {
  assert.deepEqual(parsePhones('953000003/670000003'), ['953000003', '670000003']);
  assert.deepEqual(parsePhones('+34 600 00 00 04'), ['600000004']);
  assert.equal(resolveTown('23400', 'UBEDA', cp).town, 'Úbeda');
  assert.equal(resolveTown('23400', 'ALDEA RARA', cp).review, true);
});

test('dos tiendas distintas no se unen aunque compartan pueblo o centralita', () => {
  const a = { cp: '41800', name: 'Electro Uno', address: 'Calle Alfa, 1', phones: ['955000001'] };
  assert.equal(sameStore(a, { ...a, name: 'Muebles Dos', address: 'Calle Beta, 9' }), false);
  assert.equal(sameStore(a, { ...a, phones: ['955000002'], address: 'Calle Beta, 9' }), false);
  assert.equal(sameStore(a, { ...a, cp: '41804' }), false);
});

test('recuerda ubicación, foto, notas y teléfono corregido al reimportar', () => {
  const stores = [];
  const first = createRoute(stores, parsed.stores);
  assert.equal(first.route.stops.length, 5);
  assert.equal(first.route.mode, 'towns');
  Object.assign(stores[0], { location: { lat: 37.1, lng: -6.1 }, photo: 'data:image/jpeg;base64,AA', notes: 'Puerta azul', phones: ['699000000'], locked: ['phones', 'name'], name: 'Mi alias' });
  const second = createRoute(stores, parsed.stores);
  assert.equal(stores.length, 5);
  assert.equal(second.route.stops[0].storeId, stores[0].id);
  assert.equal(stores[0].location.lat, 37.1);
  assert.equal(stores[0].notes, 'Puerta azul');
  assert.equal(stores[0].name, 'Mi alias');
  assert.deepEqual(stores[0].phones, ['699000000']);
  assert.equal(second.route.stops[1].schedule, 'Mañana');
  // El horario es del día: si mañana no viene, no se arrastra.
  const third = createRoute(stores, parsed.stores.map((s) => ({ ...s, schedule: '' })));
  assert.equal(third.route.stops[1].schedule, '');
});

test('una tienda nueva del PDF se añade sin pisar las conocidas', () => {
  const stores = [];
  createRoute(stores, parsed.stores);
  const r = mergeStore(stores, { ...parsed.stores[0], name: 'Otra Cosa', address: 'Calle Nueva, 2', phones: ['955111111'] });
  assert.equal(r.isNew, true);
  assert.equal(stores.length, 6);
});

test('WhatsApp: móviles sí, fijos no, y se puede corregir', () => {
  assert.equal(whatsappNumber({ phones: ['955000001'], whatsapp: null }), null);
  assert.equal(whatsappNumber({ phones: ['959000003', '670000003'], whatsapp: null }), '670000003');
  assert.equal(whatsappNumber({ phones: ['670000003'], whatsapp: false }), null);
  assert.equal(whatsappNumber({ phones: ['955000001'], whatsapp: '955000001' }), '955000001');
  assert.equal(intlPhone('670 000 003'), '34670000003');
});

const s = (town, address, extra = {}) => ({ id: address, name: address, town, address, cp: '41800', province: 'Sevilla', ...extra });
const list = [s('Olivares', 'A'), s('Olivares', 'B'), s('Tomelloso', 'C'), s('Olivares', 'D')];

test('modo pueblos une solo tiendas consecutivas y respeta el orden', () => {
  assert.deepEqual(mapPoints(list, 'towns').map((p) => p.q.split(',')[0]), ['Olivares', 'Tomelloso', 'Olivares']);
  assert.equal(mapPoints(list, 'addresses').length, 4);
  assert.deepEqual(mapPoints(list, 'auto').map((p) => p.q.split(',')[0]), ['A', 'B', 'Tomelloso', 'D']);
});

test('tramos de 9 (o 4), encadenados, con regreso opcional', () => {
  const many = Array.from({ length: 20 }, (_, i) => s(`Pueblo ${i}`, `Calle ${i}`));
  const start = { lat: 37.3, lng: -5.9 };
  const legs = routeLegs({ stores: many, mode: 'towns', start, returnToStart: false, compat: false });
  assert.deepEqual(legs.map((l) => l.stops.length), [9, 9, 2]);
  assert.equal(legs[1].origin, legs[0].stops.at(-1));
  const url = new URL(legs[0].url);
  assert.equal(url.searchParams.get('origin'), '37.300000,-5.900000');
  assert.equal(url.searchParams.get('waypoints').split('|').length, 8);
  assert.equal(url.searchParams.get('destination'), 'Pueblo 8, Sevilla, España');
  assert.ok(legs.every((l) => l.url.length < 2048));
  const compat = routeLegs({ stores: many, mode: 'towns', start, returnToStart: true, compat: true });
  assert.ok(compat.every((l) => l.stops.length <= 4));
  assert.equal(compat.at(-1).stops.at(-1), '37.300000,-5.900000');
  assert.equal(compat.flatMap((l) => l.stops).length, 21);
  assert.ok(!routeLegs({ stores: many, mode: 'towns', start: null, returnToStart: true }).at(0).url.includes('origin='));
});

test('la ubicación guardada manda en direcciones y los textos para compartir', () => {
  const stores = [s('Olivares', 'A', { location: { lat: 37.5, lng: -6.2 } })];
  assert.equal(mapPoints(stores, 'addresses')[0].q, '37.500000,-6.200000');
  const route = { createdAt: '2026-12-24T10:00:00Z', stops: [{ storeId: 'A', schedule: 'Mañana' }] };
  assert.match(listMessage(route, stores), /A\. Olivares – A \(Mañana\)/);
  const legs = routeLegs({ stores, mode: 'towns' });
  assert.ok(linkMessage(route, legs, stores).includes(legs[0].url));
});

test('coordenadas y enlaces de Google Maps', () => {
  assert.deepEqual(parseLocation('37.2830, -5.9300'), { lat: 37.283, lng: -5.93 });
  assert.deepEqual(parseLocation('https://www.google.com/maps/place/X/@37.1,-5.1,17z/data=!3d37.2835!4d-5.9312'), { lat: 37.2835, lng: -5.9312 });
  assert.deepEqual(parseLocation('https://maps.google.com/?q=37.5%2C-6.5'), { lat: 37.5, lng: -6.5 });
  assert.deepEqual(parseLocation('https://www.google.com/maps/@37.4,-6.4,15z'), { lat: 37.4, lng: -6.4 });
  assert.match(parseLocation('https://maps.app.goo.gl/abc').error, /cortos/);
  assert.ok(parseLocation('calle tal 5').error);
});

test('orden propuesto: recorre en línea, con y sin regreso, también con muchas paradas', () => {
  for (const n of [5, 16]) {
    const pos = [0, ...Array.from({ length: n }, (_, i) => ((i * 7) % n) + 1)];
    const matrix = pos.map((a) => pos.map((b) => Math.abs(a - b) * 60));
    const order = solveOrder(matrix, false);
    assert.equal(new Set(order).size, n);
    assert.deepEqual(order.map((i) => pos[i + 1]), Array.from({ length: n }, (_, i) => i + 1));
    assert.equal(new Set(solveOrder(matrix, true)).size, n);
  }
});

test('el geocodificador solo acepta el mismo código postal o pueblo y no envía nombres', async () => {
  const urls = [];
  const reply = (body) => async (u) => (urls.push(u), { ok: true, json: async () => body });
  const store = { name: 'Secreto SL', phones: ['600000000'], address: 'Molinos, 18', cp: '13600', town: 'Alcázar de San Juan' };
  const far = { id: '1', type: 'portal', portalNumber: 18, address: 'CALLE MOLINOS 18', postalCode: '30000', muni: 'Murcia', lat: 1, lng: 1 };
  assert.equal(await geocodeAddress(store, reply([far])), null);
  const near = { ...far, postalCode: '13600', muni: 'Alcázar de San Juan', lat: 37.2, lng: -6.3 };
  assert.deepEqual(await geocodeAddress(store, reply([far, near])), { lat: 37.2, lng: -6.3, approx: false, status: 'exact', v: 2 });
  assert.ok(urls.every((u) => !/Secreto|600000000/.test(decodeURIComponent(u))));
  assert.deepEqual(geomPoint('MULTILINESTRING((-5.1 37.1,-5.2 37.2))'), { lat: 37.2, lng: -5.2 });
});

test('copia de seguridad: ida y vuelta, y rechazo de archivos ajenos', () => {
  const stores = [];
  const { route } = createRoute(stores, parsed.stores);
  const back = readBackup(JSON.stringify(makeBackup({ stores, routes: [route], settings: { compat: true } })));
  assert.equal(back.stores.length, 5);
  assert.equal(back.settings.compat, true);
  assert.throws(() => readBackup('{"a":1}'));
  assert.throws(() => readBackup('hola'));
});

test('letras: la primera tienda es A y sigue más allá de la Z', () => {
  assert.deepEqual([0, 1, 19, 25, 26].map(letter), ['A', 'B', 'T', 'Z', 'AA']);
});

for (const n of [6, 9, 10, 15, 20]) {
  test(`ruta de ${n} tiendas: ninguna desaparece, se respeta el orden y los tramos se encadenan`, async () => {
    const { stores: read, unreadable } = await parsePdf(pdfjs, new Uint8Array(buildPdf(manyStores(n))), cp);
    assert.equal(unreadable, 0);
    assert.equal(read.length, n);
    const stores = [];
    const { route } = createRoute(stores, read);
    const ordered = route.stops.map((x) => stores.find((s) => s.id === x.storeId)).reverse();
    for (const mode of ['towns', 'addresses', 'auto'])
      for (const compat of [false, true]) {
        const legs = routeLegs({ stores: ordered, mode, start: { lat: 39, lng: -4 }, returnToStart: false, compat });
        assert.deepEqual(legs.flatMap((l) => l.idx), [...Array(n).keys()], `${mode} ${compat}`);
        legs.forEach((l, i) => {
          assert.ok(l.stops.length <= (compat ? 4 : 9));
          assert.ok(l.url.length <= MAX_URL);
          if (i) assert.equal(l.origin, legs[i - 1].stops.at(-1));
        });
      }
    const legs = routeLegs({ stores: ordered, mode: 'addresses', start: { lat: 39, lng: -4 } });
    assert.equal(legs.length, Math.ceil(n / 9));
    const message = linkMessage(route, legs, ordered);
    legs.forEach((l) => assert.ok(message.includes(l.url)));
    ordered.forEach((s, i) => assert.ok(message.includes(`\n${letter(i)}. ${s.town} – ${s.name}`)));
  });
}

test('15 puntos contando el almacén: del 1 al 10 y del 10 al 15', () => {
  const stores = Array.from({ length: 14 }, (_, i) => s(`Pueblo ${i}`, `Calle ${i}`));
  const legs = routeLegs({ stores, mode: 'addresses', start: { lat: 39, lng: -4 } });
  assert.deepEqual(legs.map((l) => 1 + l.stops.length), [10, 6]);
  assert.equal(legs[1].origin, legs[0].stops.at(-1));
  assert.deepEqual(legs.map(legRange), ['paradas A–I', 'paradas J–N']);
});

test('los marcadores se separan aunque coincidan; la salida no se mueve', () => {
  const points = [...Array.from({ length: 20 }, () => ({ x: 100, y: 100 })), { x: 100, y: 100, fixed: true }];
  const out = spread(points, 32).map((o, i) => [points[i].x + o.dx, points[i].y + o.dy]);
  assert.deepEqual(out.at(-1), [100, 100]);
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) assert.ok(Math.hypot(out[i][0] - out[j][0], out[i][1] - out[j][1]) > 26, `${i}-${j}`);
});

test('al separarlos, los marcadores no se salen del mapa', () => {
  const points = Array.from({ length: 20 }, (_, i) => ({ x: i % 2 ? 358 : 2, y: i % 4 < 2 ? 4 : 168 }));
  spread(points, 26, { w: 360, h: 172 }).forEach((o, i) => {
    const x = points[i].x + o.dx;
    const y = points[i].y + o.dy;
    assert.ok(x >= 13 && x <= 347 && y >= 13 && y <= 159, `${i}: ${x},${y}`);
  });
});

test('portapapeles: solo acepta un PDF en base64', () => {
  const pdf = buildPdf();
  const text = pdf.toString('base64').replace(/(.{76})/g, '$1\r\n');
  assert.deepEqual(Buffer.from(pdfFromText(text)), pdf);
  assert.equal(pdfFromText('hola'), null);
  assert.equal(pdfFromText(''), null);
  assert.equal(pdfFromText('JVBERi!!'), null);
});

test('Street View y colores de tramo sin verde, naranja ni rojo', () => {
  assert.equal(new URL(streetViewUrl({ lat: 37.1, lng: -6.2 })).searchParams.get('viewpoint'), '37.100000,-6.200000');
  for (const c of LEG_COLORS) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    assert.ok(!(g > r + 40 && g > b + 20) && !(r > 200 && b < 80), c);
  }
});

test('la dificultad y las notas sobreviven a otro PDF', () => {
  const stores = [];
  createRoute(stores, parsed.stores);
  Object.assign(stores[1], { difficulty: 'very', notes: 'Calle demasiado estrecha', location: { lat: 1, lng: 2 } });
  createRoute(stores, parsed.stores);
  assert.equal(stores[1].difficulty, 'very');
  assert.equal(stores[1].notes, 'Calle demasiado estrecha');
  assert.deepEqual(stores[1].location, { lat: 1, lng: 2 });
});

test('la versión que muestra la app es la que publica sw.js', async () => {
  const { readFileSync } = await import('node:fs');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const { APP_VERSION } = await import('../js/version.js');
  assert.ok(sw.includes(`const VERSION = 'rumbo-${APP_VERSION}';`));
  assert.ok(sw.includes("'js/version.js'"));
});

test('Street View dentro de la app: sin clave, vista gratuita; con clave, la oficial', async () => {
  const { streetViewEmbedUrl } = await import('../js/maps.js');
  const p = { lat: 37.418414, lng: -6.151991 };
  assert.equal(streetViewEmbedUrl(p), 'https://www.google.com/maps?q=&layer=c&cbll=37.418414,-6.151991&cbp=11,0,0,0,0&output=svembed');
  assert.ok(streetViewEmbedUrl(p, 'K').startsWith('https://www.google.com/maps/embed/v1/streetview?key=K&'));
});

test('separa calle y número; un km, una nave o «s/n» no son portal', () => {
  const n = (a) => [splitAddress(a).street, splitAddress(a).number, splitAddress(a).ext];
  assert.deepEqual(n('Maestra Inventada Rosa, Nº 3'), ['Maestra Inventada Rosa', 3, '']);
  assert.deepEqual(n('Calle 28 de Febrero, 5'), ['Calle 28 de Febrero', 5, '']);
  assert.deepEqual(n('Supuesta, 83 A'), ['Supuesta', 83, 'A']);
  assert.deepEqual(n('San Ejemplo 18-20'), ['San Ejemplo', 18, '']);
  for (const a of ['Plaza Falsa s/n', 'Ctra. Inventada km 3', 'Poligono Demo Nave 4', 'Las Pruebas']) assert.equal(splitAddress(a).number, null, a);
});

test('solo da por exacta la calle y el número pedidos; nunca el centro del pueblo', async () => {
  const shop = { address: 'Real, 3', cp: '41804', town: 'Olivares' };
  const reply = (list) => async () => ({ ok: true, json: async () => list });
  const portal = (n, extra) => ({ id: `${n}`, type: 'portal', portalNumber: n, address: `CALLE REAL ${n}, Olivares`, postalCode: '41804', muni: 'Olivares', lat: 37 + n / 1000, lng: -6, ...extra });
  assert.equal((await geocodeAddress(shop, reply([portal(2), portal(3)]))).lat, 37.003);
  const other = await geocodeAddress(shop, reply([portal(2), portal(4)]));
  assert.deepEqual([other.status, other.approx], ['number', true]);
  assert.equal((await geocodeAddress(shop, reply([portal(3, { extension: 'A' })]))).status, 'number');
  assert.equal(await geocodeAddress(shop, reply([portal(3, { address: 'CALLE MAYOR 3, Olivares' })])), null);
  assert.equal(await geocodeAddress(shop, reply([portal(3, { postalCode: '21000', muni: 'Huelva' })])), null);
  assert.equal(await geocodeAddress(shop, reply([])), null);
  assert.equal((await geocodeAddress({ ...shop, address: 'Real s/n' }, reply([portal(3)]))).status, 'nonumber');
  // Dos calles igual de parecidas con ese número: no se elige al azar.
  const twins = [portal(3, { address: 'CALLE REAL ALTA 3, Olivares' }), portal(3, { address: 'CALLE REAL BAJA 3, Olivares' })];
  assert.equal((await geocodeAddress(shop, reply(twins)))?.status === 'exact', false);
});

test('otro PDF no pisa la dirección corregida ni el punto de descarga', () => {
  const stores = [];
  createRoute(stores, parsed.stores);
  const shop = stores[0];
  Object.assign(shop, { address: 'Calle Corregida, 7', location: { lat: 1, lng: 2 } });
  shop.locked.push('address');
  createRoute(stores, parsed.stores);
  createRoute(stores, parsed.stores);
  assert.equal(stores.length, 5);
  assert.equal(shop.address, 'Calle Corregida, 7');
  assert.deepEqual(shop.location, { lat: 1, lng: 2 });
});

test('el manifest recibe PDF compartidos y el service worker atiende esa dirección', async () => {
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url)));
  const t = manifest.share_target;
  assert.deepEqual([t.method, t.enctype, t.params.files[0].name], ['POST', 'multipart/form-data', 'pdf']);
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("endsWith('/share-target')") && t.action.endsWith('share-target'));
});

test('iPhone: el enlace para la app de Google Maps conserva origen, destino y paradas', async () => {
  const { mapsAppUrl } = await import('../js/maps.js');
  const url = 'https://www.google.com/maps/dir/?api=1&origin=1,2&destination=C&waypoints=A%7CB';
  assert.equal(mapsAppUrl(url), 'comgooglemapsurl://www.google.com/maps/dir/?api=1&origin=1,2&destination=C&waypoints=A%7CB');
});

test('una parada buscada por dirección va a su punto también en modo Pueblos', () => {
  const home = { town: 'Dos Hermanas', province: 'Sevilla', address: 'Calle X', cp: '41703', location: { lat: 37.2, lng: -5.9 }, direct: true };
  for (const mode of ['towns', 'auto', 'addresses']) assert.equal(mapPoints([home], mode)[0].q, '37.200000,-5.900000', mode);
});

test('vuelta al almacén: 8 paradas en un enlace con vuelta, 9 sin ella, 10 u 11 en dos con vuelta', async () => {
  const { autoReturn, routeLegs } = await import('../js/maps.js');
  const start = { lat: 37.2, lng: -5.9 };
  for (const [n, legs, back] of [[1, 1, true], [8, 1, true], [9, 1, false], [10, 2, true], [11, 2, true]]) {
    const stores = Array.from({ length: n }, (_, i) => ({ town: `Pueblo ${i}`, province: 'Sevilla', address: 'x', cp: '41000' }));
    const returnToStart = autoReturn(stores, 'towns');
    const out = routeLegs({ stores, mode: 'towns', start, returnToStart });
    assert.equal(returnToStart, back, `${n}`);
    assert.equal(out.length, legs, `${n}`);
    assert.equal(out.at(-1).back, back, `${n}`);
    if (legs === 2) assert.equal(out[1].origin, out[0].stops.at(-1));
  }
});
