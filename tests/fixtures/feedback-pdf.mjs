// A minimal PDF with review annotations, as a client sends them: "12" struck out in « Le prix est de
// 12 euros » (printed page 4), « TTC » inserted after it, a note by Chloé with Bob's reply, and a link
// (skipped). Used by test/sources.test.mjs and by scripts/readme-live.mjs (the README's table).
const hex16 = (s) => `<FEFF${Buffer.from(s, 'utf16le').swap16().toString('hex').toUpperCase()}>`;
export function samplePdf({ spread = false } = {}) {
  const w = spread ? 1190 : 595, x0 = 72;
  const content = `BT /F1 12 Tf ${x0} 700 Td (Le prix est de 12 euros) Tj ET BT /F1 9 Tf ${spread ? 290 : x0} 30 Td (4) Tj ET`;
  const annots = [
    `<< /Type /Annot /Subtype /StrikeOut /Rect [146 697 162 711] /QuadPoints [146 711 162 711 146 697 162 697] /T (Alice) /Contents () /M (D:20260626115329+02'00') >>`,
    `<< /Type /Annot /Subtype /Caret /Rect [162 692 166 700] /T (Alice) /Contents (TTC) >>`,
    `<< /Type /Annot /Subtype /Text /Rect [300 690 320 710] /T ${hex16('Chloé')} /Contents ${hex16('Vérifier le prix')} /NM (n1) >>`,
    `<< /Type /Annot /Subtype /Text /Rect [300 690 320 710] /T (Bob) /Contents (OK) /IRT 7 0 R /RT /R >>`,
    `<< /Type /Annot /Subtype /Link /Rect [0 0 10 10] >>`,
  ];
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 9 0 R 7 0 R 8 0 R 10 0 R] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    annots[0], annots[2], annots[3], annots[1], annots[4],
  ];
  let pdf = '%PDF-1.7\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
