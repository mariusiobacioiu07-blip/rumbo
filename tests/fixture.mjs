// PDF inventado con la misma disposición que un albarán de reparto. Ningún dato es real.
const PAGE_H = 842;

const header = (y, cpTown, rest, below = '-') => [
  [20, y, cpTown], [113, y, rest], [113, y + 12, below], [433, y + 23, '*00000*'],
  [20, y + 36, 'EMPRESA DEMO'], [75, y + 36, '626WEB000001'], [147, y + 36, '100001'], [181, y + 36, 'PRODUCTO INVENTADO 20-24-26CM'], [458, y + 36, '0-0-1'], [529, y + 36, '1'],
];

export const pages = [
  [
    [20, 25, 'Turno: Todo el dia'], [20, 61, 'RUTA DE PRUEBA'],
    ...header(97, '45600 TALAVERA DE LA', 'MI ELECTRO - BAZAR EJEMPLO // 925 00 00 01 // C. Maestra Inventada Rosa Gonz //', '4294967295'),
    [75, 122, 'PARTE'],
    [181, 160, 'CLIENTE PRIVADO DNI : 00000000T'], [181, 172, '600999999'],
    ...header(230, '13700 TOMELLOSO', 'ESTABLECIMIENTOS PRUEBA,S.L. // 926 00 00 02 // LAS PRUEBAS,1 //', 'Mañana'),
    ...header(300, '13700 TOMELLOSO', 'ESTABLECIMIENTOS PRUEBA,S.L. // 926 00 00 02 // LAS PRUEBAS,1 //', 'Mañana'),
    ...header(370, '23400 UBEDA', 'PEREZ DEMO,ANA // 953000003/670000003 // RONDA INVENTADA,18 //'),
    ...header(440, '45600 TALAVERA DE LA', 'BAZAR EJEMPLO,S.A. BAZAR EJEMPLO,S.A. // 925 00 00 01 // MAESTRA INVENTADA ROSA GONZALEZ, Nº 3 //'),
    ...header(510, '45600 TALAVERA DE LA', 'BAZAR EJEMPLO,S.A. BAZAR EJEMPLO,S.A. // 925 00 00 01 // MAESTRA INVENTADA ROSA GONZALEZ, Nº 3 //'),
    // Misma población, otra tienda distinta.
    ...header(580, '45600 TALAVERA DE LA', 'CASA FICTICIA // 925 00 00 09 // PLAZA FALSA, 7 //'),
  ],
  [
    ...header(97, '13600 ALCAZAR DE SAN', 'RUIZ MUESTRA, LUIS // 926000004/600000004 // MOLINOS, 18 //'),
    [20, 200, 'H.Grande:'], [120, 200, '8'],
  ],
];

export function buildPdf(content = pages) {
  const esc = (s) => s.replace(/[\\()]/g, '\\$&');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const kids = [];
  for (const page of content) {
    const stream = page.map(([x, y, t]) => `BT /F1 ${t.startsWith('*') ? 30 : 7} Tf ${x} ${PAGE_H - y} Td (${esc(t)}) Tj ET`).join('\n');
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 ${PAGE_H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

/** PDF inventado con n tiendas distintas, 9 por página. */
export function manyStores(n) {
  const towns = ['45600 TALAVERA DE LA', '13700 TOMELLOSO', '23400 UBEDA', '13600 ALCAZAR DE SAN', '23700 LINARES'];
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i % 9 === 0) out.push([]);
    const id = String(i + 1).padStart(3, '0');
    out.at(-1).push(...header(97 + (i % 9) * 72, towns[i % towns.length], `TIENDA INVENTADA ${id} // 900 000 ${id} // CALLE SUPUESTA ${id}, ${i + 1} //`));
  }
  return out;
}
