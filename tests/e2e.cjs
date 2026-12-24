// Recorrido completo en Chromium con tamaño de iPhone 13 Pro Max. Servicios externos simulados.
const { chromium, devices } = require('playwright');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = 4179;
const BASE = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS;
const step = (m) => console.log('✓', m);

async function mockNetwork(page, seen, down = false) {
  await page.route(/cartociudad|project-osrm|openfreemap/, async (route) => {
    const url = new URL(route.request().url());
    seen.push(decodeURIComponent(url.href));
    if (down || url.host.includes('openfreemap')) return route.abort();
    const json = (body) => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
    if (url.pathname.includes('/table/')) {
      const n = url.pathname.split('/').at(-1).split(';').length;
      // Cuanto mayor el índice, más cerca de la salida: el orden óptimo es el inverso.
      const pos = Array.from({ length: n }, (_, i) => (i ? n - i : 0));
      return json({ code: 'Ok', durations: pos.map((a) => pos.map((b) => Math.abs(a - b) * 60)) });
    }
    if (url.pathname.includes('/route/')) return json({ code: 'Ok', routes: [{ geometry: { coordinates: [[-4, 39.3], [-4.1, 39.4]] } }] });
    return json([]);
  });
}

(async () => {
  const { buildPdf } = await import('./fixture.mjs');
  const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  try {
    const { defaultBrowserType, ...iphone } = devices['iPhone 13 Pro Max'];
    const context = await browser.newContext({ ...iphone, locale: 'es-ES', serviceWorkers: 'block', acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    const seen = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text()) && errors.push(m.text()));
    await mockNetwork(page, seen);
    const shot = async (name) => SHOTS && (await page.waitForTimeout(350), await page.screenshot({ path: `${SHOTS}/${name}.png` }));
    const towns = () => page.locator('[data-stops] li strong').allTextContents();
    const mapsHref = () => page.locator('[data-open] a').getAttribute('href');
    const param = async (p) => new URL(await mapsHref()).searchParams.get(p);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

    await page.goto(BASE);
    await page.getByText('Prepara tu ruta').waitFor();
    assert.equal(await overflow(), 0);
    await shot('0-inicio-vacio');

    const pdf = { name: 'reparto.pdf', mimeType: 'application/pdf', buffer: buildPdf() };
    await page.locator('[data-pdf]').setInputFiles(pdf);
    await page.locator('[data-stops] li[data-id]').first().waitFor();
    assert.deepEqual(await towns(), ['Talavera de la Reina', 'Tomelloso', 'Úbeda', 'Talavera de la Reina', 'Alcázar de San Juan']);
    assert.equal(await param('origin'), null);
    assert.ok((await param('destination')).startsWith('Alcázar'));
    step('importa el PDF y abre directamente la ruta, sin almacén ni formularios');

    await page.getByText('Guarda tu almacén').click();
    await page.locator('[data-coords] input').fill('39.9000, -4.8000');
    await page.locator('[data-coords] button').click();
    await page.locator('.sheet-wrap').waitFor({ state: 'detached' });
    assert.equal(await param('origin'), '39.900000,-4.800000');
    step('guarda el almacén con coordenadas y la ruta sale de allí');

    await page.locator('[data-return]').check();
    assert.equal(await param('destination'), '39.900000,-4.800000');
    await page.locator('[data-return]').uncheck();
    await page.locator('[data-mode=addresses]').click();
    assert.ok((await param('destination')).startsWith('Molinos, 18, 13600'));
    await page.locator('[data-mode=auto]').click();
    const way = (await param('waypoints')).split('|');
    assert.ok(way[0].startsWith('Maestra Inventada') && way[1].startsWith('Tomelloso') && way[3].startsWith('Plaza Falsa'));
    await page.locator('[data-mode=towns]').click();
    step('regreso opcional y las tres modalidades de Maps');

    await page.locator('[data-reverse]').click();
    assert.equal((await towns())[0], 'Alcázar de San Juan');
    await page.locator('[data-reverse]').click();
    await page.evaluate(() => scrollTo(0, 300));
    const grip = await page.locator('[data-stops] li .grip').nth(0).boundingBox();
    const target = await page.locator('[data-stops] li').nth(2).boundingBox();
    await page.mouse.move(grip.x + 20, grip.y + 20);
    await page.mouse.down();
    await page.mouse.move(grip.x + 20, target.y + target.height * 0.8, { steps: 25 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.deepEqual((await towns()).slice(0, 3), ['Tomelloso', 'Úbeda', 'Talavera de la Reina']);
    await page.reload();
    await page.locator('[data-stops] li[data-id]').first().waitFor();
    assert.equal((await towns())[0], 'Tomelloso');
    step('invertir, arrastrar y conservar el orden al recargar');

    const row = await page.locator('[data-stops] li .swipe-body').nth(0).boundingBox();
    await page.mouse.move(row.x + 250, row.y + 30);
    await page.mouse.down();
    await page.mouse.move(row.x + 80, row.y + 32, { steps: 10 });
    await page.mouse.up();
    await page.locator('[data-stops] li.open .swipe-del').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-stops] li[data-id]').length === 4);
    await page.locator('#toast button').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-stops] li[data-id]').length === 5);
    step('eliminar deslizando y deshacer');

    await page.locator('[data-add]').click();
    await page.getByRole('button', { name: 'Tienda nueva' }).click();
    for (const [k, v] of Object.entries({ name: 'Tienda Manual', address: 'Calle Nueva, 1', cp: '23700', town: 'Linares', phones: '611 000 111' })) await page.locator(`.form [name=${k}]`).fill(v);
    await page.locator('.form .btn.primary').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-stops] li[data-id]').length === 6);
    step('añadir una parada a mano');

    const before = await towns();
    await page.locator('[data-optimize]').click();
    await page.getByText(/Orden propuesto/).waitFor();
    assert.deepEqual(await towns(), [...before].reverse());
    await page.locator('#toast button').click();
    await page.waitForTimeout(200);
    assert.deepEqual(await towns(), before);
    step('proponer orden y deshacer');

    const send = new URL(await page.locator('[data-send] a').getAttribute('href'));
    assert.equal(send.host, 'wa.me');
    assert.ok(send.searchParams.get('text').includes(await mapsHref()));
    await page.evaluate(() => scrollTo(0, 0));
    for (const sel of ['[data-open]', '[data-send]']) {
      const box = await page.locator(sel).boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, `${sel} fuera de pantalla`);
    }
    await shot('1-mi-ruta');
    assert.equal(await overflow(), 0);
    step('«Enviar al almacén» lleva el mismo enlace por WhatsApp');

    await page.locator('[data-stops] a', { hasText: 'Úbeda' }).click();
    await page.getByRole('heading', { name: 'Perez Demo, Ana' }).waitFor();
    assert.equal(await page.locator('.contact .whatsapp').getAttribute('href'), 'https://wa.me/34670000003');
    await page.locator('[data-location]').click();
    await page.locator('[data-coords] input').fill('https://www.google.com/maps/@38.0100,-3.3700,18z');
    await page.locator('[data-coords] button').click();
    await page.getByText('Descarga guardada').waitFor();
    const jpg = await page.screenshot({ type: 'jpeg' });
    await page.locator('[data-file]').setInputFiles({ name: 'entrada.jpg', mimeType: 'image/jpeg', buffer: jpg });
    await page.locator('button.photo img').waitFor();
    await page.locator('textarea').fill('Puerta azul detrás de la nave');
    await page.locator('textarea').blur();
    assert.ok((await page.locator('a.btn.primary').getAttribute('href')).includes('38.010000%2C-3.370000'));
    await page.locator('[data-edit]').click();
    await page.locator('.form [name=wa]').uncheck();
    await page.locator('.form .btn.primary').click();
    await page.locator('.contact .whatsapp').waitFor({ state: 'detached' });
    await page.locator('[data-edit]').click();
    await page.locator('.form [name=wa]').check();
    await page.locator('.form [name=waNumber]').fill('670 000 003');
    await page.locator('.form .btn.primary').click();
    await page.locator('.contact .whatsapp').waitFor();
    assert.equal(await overflow(), 0);
    await page.evaluate(() => scrollTo(0, 0));
    await shot('2-ficha');
    step('ficha: ubicación, foto, notas y corrección de WhatsApp');

    await page.goto(BASE);
    await page.locator('[data-pdf]').setInputFiles(pdf);
    await page.locator('[data-stops] a', { hasText: 'Úbeda' }).click();
    await page.getByText('Descarga guardada').waitFor();
    assert.equal(await page.locator('textarea').inputValue(), 'Puerta azul detrás de la nave');
    assert.equal(await page.locator('button.photo img').count(), 1);
    step('al importar otro PDF recupera ubicación, foto y notas');

    await page.goto(`${BASE}#/`);
    await page.locator('.route-card').waitFor();
    await shot('3-inicio');
    await page.goto(`${BASE}#/tiendas`);
    await page.locator('.search').fill('ubeda');
    assert.equal(await page.locator('.store-row').count(), 1);
    await page.goto(`${BASE}#/ajustes`);
    await page.locator('[data-compat]').check();
    await page.locator('[data-phone]').fill('600 111 222');
    await page.locator('[data-phone]').blur();
    await page.goto(`${BASE}#/rutas`);
    await page.locator('.route-card').first().click();
    await page.locator('[data-open] button').click();
    assert.equal(await page.locator('.sheet a.btn').count(), 2);
    await page.locator('.sheet [data-close]').click();
    assert.ok((await page.locator('[data-send] a').getAttribute('href')).startsWith('https://wa.me/34600111222?'));
    step('modo compatible en tramos y número del almacén');

    await page.goto(`${BASE}#/ajustes`);
    const download = page.waitForEvent('download');
    await page.evaluate(() => { navigator.canShare = undefined; });
    await page.locator('[data-export]').click();
    const backup = fs.readFileSync(await (await download).path());
    await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('rumbo'); q.onsuccess = () => { const t = q.result.transaction(['stores', 'routes'], 'readwrite'); t.objectStore('stores').clear(); t.objectStore('routes').clear(); t.oncomplete = r; }; }));
    await page.reload();
    await page.locator('[data-import]').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: backup });
    await page.locator('.sheet [data-ok]').click();
    await page.locator('.route-card').waitFor();
    await page.goto(`${BASE}#/tiendas`);
    assert.equal(await page.locator('.store-row').count(), 6);
    step('exportar, borrar y restaurar la copia de seguridad');

    for (const secret of ['Bazar', 'Perez', '925000001', '670000003', 'PRIVADO', 'Tienda Manual', 'Puerta azul'])
      assert.ok(!seen.some((u) => u.includes(secret)), `ha salido «${secret}»`);
    assert.ok(seen.some((u) => u.includes('cartociudad')));
    step('a los servicios externos no salen nombres, teléfonos ni notas');
    assert.deepEqual(errors, []);
    step('sin errores de consola ni de política de seguridad');

    // Sin conexión y con los servicios caídos: importar, ordenar y enlazar.
    const offline = await browser.newContext({ ...iphone, locale: 'es-ES' });
    const p2 = await offline.newPage();
    await p2.goto(BASE);
    await p2.evaluate(() => navigator.serviceWorker.ready);
    await p2.waitForTimeout(500);
    await offline.setOffline(true);
    server.kill();
    await p2.reload();
    await p2.locator('[data-pdf]').setInputFiles(pdf);
    await p2.locator('[data-stops] li[data-id]').first().waitFor();
    await p2.locator('[data-reverse]').click();
    assert.ok((await p2.locator('[data-open] a').getAttribute('href')).includes('destination='));
    await p2.getByText('Mapa no disponible').waitFor({ timeout: 20000 });
    step('sin conexión: abre, importa, ordena y genera el enlace');
  } finally {
    await browser.close();
    server.kill();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
