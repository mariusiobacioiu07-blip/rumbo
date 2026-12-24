// Cálculos del mapa sin DOM.

/** Colores de tramo: sin verde, naranja ni rojo, que se reservan para la dificultad. */
export const LEG_COLORS = ['#0259e4', '#7b3fe4', '#00808c', '#b5197a', '#6d4c41', '#26327f'];
export const legColor = (i) => LEG_COLORS[i % LEG_COLORS.length];

/** 0 → A, 25 → Z, 26 → AA… La salida no lleva letra. */
export function letter(i) {
  let out = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

/** Separa puntos (en píxeles) para que ninguno tape a otro. Devuelve el desplazamiento de cada uno. Con `box`, sin salirse de él. */
export function spread(points, min, box) {
  const pos = points.map((p) => ({ x: p.x, y: p.y }));
  // Coincidentes: se abren en espiral para que la repulsión tenga dirección.
  pos.forEach((p, i) => {
    const same = pos.slice(0, i).filter((q, j) => Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y) < 1).length;
    if (same && !points[i].fixed) {
      const a = same * 2.39996; // ángulo áureo
      const r = min * 0.6 * Math.sqrt(same);
      p.x += Math.cos(a) * r;
      p.y += Math.sin(a) * r;
    }
  });
  for (let pass = 0; pass < 600; pass++) {
    let moved = false;
    for (let i = 0; i < pos.length; i++)
      for (let j = i + 1; j < pos.length; j++) {
        const dx = pos[j].x - pos[i].x;
        const dy = pos[j].y - pos[i].y;
        const d = Math.hypot(dx, dy);
        if (d >= min - 0.5) continue;
        const push = (min - d) / 2;
        const ux = d > 0.01 ? dx / d : Math.cos(j);
        const uy = d > 0.01 ? dy / d : Math.sin(j);
        if (!points[i].fixed) (pos[i].x -= ux * push), (pos[i].y -= uy * push);
        if (!points[j].fixed) (pos[j].x += ux * push), (pos[j].y += uy * push);
        moved = true;
      }
    // Los que estaban dentro del recuadro no salen de él.
    if (box)
      pos.forEach((p, i) => {
        const o = points[i];
        if (o.fixed || o.x < 0 || o.y < 0 || o.x > box.w || o.y > box.h) return;
        p.x = Math.min(Math.max(p.x, min / 2), box.w - min / 2);
        p.y = Math.min(Math.max(p.y, min / 2), box.h - min / 2);
      });
    if (!moved) break;
  }
  return pos.map((p, i) => ({ dx: p.x - points[i].x, dy: p.y - points[i].y }));
}

/** Proyección sencilla para dibujar sin mapa base. */
export function fitProjection(points, w, h, pad) {
  if (!points.length) return () => [w / 2, h / 2];
  const k = Math.cos((points[0].lat * Math.PI) / 180);
  const xs = points.map((p) => p.lng * k);
  const ys = points.map((p) => -p.lat);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((w - pad * 2) / (x1 - x0 || 1e-9), (h - pad * 2) / (y1 - y0 || 1e-9), 1e5);
  return (p) => [w / 2 + (p.lng * k - (x0 + x1) / 2) * scale, h / 2 + (-p.lat - (y0 + y1) / 2) * scale];
}

/** Base64 de un PDF (lo que copia el atajo) → bytes. Devuelve null si no es un PDF. */
export function pdfFromText(text) {
  const clean = String(text ?? '').replace(/^\s*data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  if (!clean.startsWith('JVBERi') || clean.length > 30e6 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  try {
    return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
