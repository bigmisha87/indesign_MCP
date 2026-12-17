#!/usr/bin/env node
/**
 * README images and results that only InDesign can make, made by the server's own tools on
 * scratch documents in a running InDesign (nothing is saved):
 *
 *   line-breaks(.fr).png    find_line_problems, then fix_line_problems, on a page of text
 *   justification(.fr).png  measure_word_spacing with InDesign's default justification, then again
 *                           after set_justification with the house settings
 *   ink-coverage(.fr).png   view_ink_coverage on a night poster (rich black ground, dark photo)
 *   scripts/readme-live.json
 *     french                what french_typography made of the French example's texts (job-french.png)
 *     grid                  where snap_to_grid put the grid example's photos, and the lines it used (job-grid.png)
 *
 *   npm run screenshots:live    (INDESIGN_APP_NAME when InDesign is not the default version)
 *   node scripts/readme-live.mjs [scene ...]   scenes: lines, justification, ink, french, grid
 *
 * Then npm run screenshots draws the other images, job-french and job-grid from readme-live.json.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { decodePng, encodePng } from '../lib/png.js';
import { sideBySide } from '../lib/review-diff.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'assets', 'readme');
const RESULTS = path.join(ROOT, 'scripts', 'readme-live.json');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-readme-'));

const transport = new StdioClientTransport({
  command: 'node',
  args: [path.join(ROOT, 'index.js')],
  env: { ...process.env, INDESIGN_ALLOWED_DIRS: TMP, INDESIGN_AUTO_SNAPSHOT: '0' },
  stderr: 'inherit',
});
const client = new Client({ name: 'readme-live', version: '1' });
await client.connect(transport);

// a tool call: its text and its images (PNG buffers); a tool error stops the script
async function call(name, args) {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 600000 });
  const text = r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (r.isError) throw new Error(`${name}: ${text}`);
  return { text, images: r.content.filter((c) => c.type === 'image').map((c) => Buffer.from(c.data, 'base64')) };
}
const idOf = (text) => Number((/id=(\d+)/.exec(text) || [])[1]);
const write = (file, png) => { fs.writeFileSync(path.join(OUT, file), png); console.log(`assets/readme/${file}`); };
const pair = (a, b) => encodePng(sideBySide([decodePng(a), decodePng(b)]));
async function newDoc() { await call('create_document', { preset: 'A5', pages: 1, facingPages: false, bleed: 3 }); }
async function closeDoc() { await call('close_document', { save: false, confirmDestructive: true }); }

// The text of the studio, ten-odd short paragraphs, French and English
const COPY = {
  en: [
    'The studio has printed on demand for twenty years. Files arrive in the morning, proofs leave in the evening, and every sheet is checked by hand before it leaves the hall on the quay.',
    'Small runs are the rule: fifty posters, two hundred cards, a single book for a wedding or a thesis. A correction stays a correction: one word changes, and nothing else moves on the page of the brochure.',
    'The paper is chosen with you, at the press, from the samples of the swatch book. We keep every proof in the drawer of the press, in case you want to go back to an earlier version of the job.',
    'The layout follows the grid of the document. Anna Berg, our project manager, reads every page of the catalogue of the local makers before it goes to the plate maker in New York.',
    'Inks are mixed by hand for the spot colours, and the process colours follow the profiles of the printer. The bleed is three millimetres on each side of the page, and the trim marks sit outside it.',
    'On Saturdays the hall opens to the public. Visitors watch the presses run, choose a print from the racks and take it home rolled in a tube, signed by the person who pulled it.',
    'Every order ends the same way: a last look at the sheet under the lamp, a note in the log of the day, and the parcel on the cart by the door.',
    'In winter the studio slows down and the team repairs the presses. Rollers are cleaned, the type cases are sorted again, and the old blocks of the shop signs are printed for the archive of the town.',
    'Students come for a week of practice. They learn to set a page by hand, to lock it in the chase and to read a proof upside down, as printers have done for five hundred years in every port of the coast.',
    'At the end of the week, each of them leaves with a small book of their own, folded and sewn in the hall, with their name on the last page and the date of the day it was printed.',
    'The studio also keeps a library of the jobs it has printed since it opened: a copy of each poster, each card and each book, filed by year in the boxes of the long room upstairs.',
    'Clients often come back to it. A shop wants the same card as ten years ago, a choir the poster of its first concert, a family the menu of a wedding. The proof is found, the file is checked, and the job runs again on the same paper.',
    'When the last press stops in the evening, the lights of the hall go out one by one. Only the lamp above the proof table stays on, for the sheet of the next morning, laid out and ready to be read by the first person in.',
  ],
  fr: [
    'L’atelier imprime à la demande depuis vingt ans. Les fichiers arrivent le matin, les épreuves partent le soir, et chaque feuille est vérifiée à la main avant de quitter le hall du port.',
    'Les petites séries sont la règle : cinquante affiches, deux cents cartes, un seul livre pour un mariage ou une thèse. Une correction reste une correction : un mot change, et rien d’autre ne bouge sur la page de la brochure.',
    'Le papier est choisi avec vous, sur place, parmi les références du nuancier. Nous gardons toutes les épreuves dans le tiroir de la presse, au cas où vous voudriez revenir à une version précédente du travail.',
    'La mise en page suit la grille du document. Anna Berg, notre chef de projet, relit chaque page du catalogue des producteurs locaux avant son envoi chez le graveur.',
    'Les encres sont mélangées à la main pour les tons directs, et les couleurs de quadrichromie suivent les profils de l’imprimeur. Les fonds perdus font trois millimètres sur chaque côté de la page.',
    'Le samedi, le hall ouvre au public. Les visiteurs regardent tourner les presses, choisissent une affiche dans les casiers et repartent avec, roulée dans un tube et signée par la personne qui l’a tirée.',
    'Chaque commande finit de la même façon : un dernier regard sur la feuille sous la lampe, une note dans le cahier du jour, et le colis sur le chariot près de la porte.',
    'L’hiver, l’atelier ralentit et l’équipe répare les presses. Les rouleaux sont nettoyés, les casses sont triées à nouveau, et les vieux clichés des enseignes sont tirés pour les archives de la ville.',
    'Des étudiants viennent pour une semaine de pratique. Ils apprennent à composer une page à la main, à la serrer dans la forme et à lire une épreuve à l’envers, comme les imprimeurs le font depuis cinq cents ans dans tous les ports de la côte.',
    'À la fin de la semaine, chacun repart avec un petit livre à lui, plié et cousu dans le hall, avec son nom sur la dernière page et la date du jour où il a été imprimé.',
    'L’atelier garde aussi une bibliothèque des travaux imprimés depuis son ouverture : un exemplaire de chaque affiche, de chaque carte et de chaque livre, classé par année dans les boîtes de la grande salle du haut.',
    'Les clients y reviennent souvent. Une boutique veut la même carte qu’il y a dix ans, une chorale l’affiche de son premier concert, une famille le menu d’un mariage. L’épreuve est retrouvée, le fichier vérifié, et le travail repart sur le même papier.',
    'Quand la dernière presse s’arrête le soir, les lumières du hall s’éteignent une à une. Seule la lampe au-dessus de la table des épreuves reste allumée, pour la feuille du lendemain, posée et prête à être lue par la première personne arrivée.',
  ],
};
const TITLE = { en: 'The studio', fr: 'L’atelier du port' };

// A page of the studio's text: the title, then the copy in a frame of `columns` columns
async function textPage(lang, alignment, columns) {
  await newDoc();
  await call('create_text_frame', { content: TITLE[lang], x: 12, y: 12, width: 124, height: 18, pageIndex: 0, fontFamily: 'Helvetica Neue', fontStyle: 'Bold', fontSize: 30, leading: 34, fixLines: false });
  await call('create_paragraph_style', { name: 'Body', fontFamily: 'Helvetica Neue', fontStyle: 'Regular', fontSize: 8.5, leading: 12, firstLineIndent: 4, alignment, hyphenation: false });
  const frame = idOf((await call('create_text_frame', { content: COPY[lang].join('\n'), x: 12, y: 36, width: 124, height: 162, pageIndex: 0, paragraphStyle: 'Body', fixLines: false })).text);
  if (columns > 1) await call('set_text_frame_options', { id: frame, columns, columnGutter: 4 });
  return frame;
}

// find_line_problems, then fix_line_problems: ragged right, no hyphenation (the house default)
async function lines(lang) {
  const frame = await textPage(lang, 'LEFT_ALIGN', 2);
  const found = await call('find_line_problems', { frameId: frame, language: lang });
  const fixed = await call('fix_line_problems', { frameId: frame, language: lang });
  console.log(found.text.split('\n')[0].slice(0, 160), found.images.length, '|', fixed.text.split('\n')[0].slice(0, 160), fixed.images.length);
  write(`line-breaks${lang === 'fr' ? '.fr' : ''}.png`, pair(found.images[0], fixed.images[0]));
  await closeDoc();
}

// measure_word_spacing with InDesign's default justification, then with the house settings
async function justification(lang) {
  const frame = await textPage(lang, 'JUSTIFY', 1);
  await call('set_justification', { wordSpacing: [80, 100, 133], letterSpacing: [0, 0, 0], glyphScaling: [100, 100, 100], hyphenation: 'off', clearOverrides: true });
  const a = await call('measure_word_spacing', { frameId: frame, language: lang });
  await call('set_justification', { clearOverrides: true });
  const b = await call('measure_word_spacing', { frameId: frame, language: lang });
  console.log(a.text.split('\n')[0].slice(0, 200), '|', b.text.split('\n')[0].slice(0, 240));
  write(`justification${lang === 'fr' ? '.fr' : ''}.png`, pair(a.images[0], b.images[0]));
  await closeDoc();
}

// A dark photo for the poster: a dusk sky over a harbour, as an RGB PNG
function duskPhoto(w = 1240, h = 620) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h, sea = y > h * 0.62, glow = Math.exp(-(((x - w * 0.7) / (w * 0.25)) ** 2) - (((y - h * 0.6) / (h * 0.18)) ** 2));
    let r = 20 + 60 * (1 - t) + 150 * glow, g = 24 + 50 * (1 - t) + 110 * glow, b = 60 + 70 * (1 - t) + 60 * glow;
    if (sea) { const k = 0.35 + 0.1 * Math.sin(x / 9 + y / 3); r *= k; g *= k; b *= k * 1.3; }
    if (y > h * 0.5 && y < h * 0.62 && (x % 160) < 70 && y > h * 0.62 - ((x * 7) % 40) - 10) { r = 8; g = 8; b = 14; }   // quay buildings
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return encodePng({ width: w, height: h, data });
}

// view_ink_coverage on a night poster: a rich black ground, white title, a dark photo
async function ink(lang) {
  await newDoc();
  const photo = path.join(TMP, 'quay-dusk.png');
  fs.writeFileSync(photo, duskPhoto());
  await call('create_color_swatch', { name: 'Night', colorModel: 'CMYK', colorValues: [100, 85, 35, 90] });
  await call('create_rectangle', { x: -3, y: -3, width: 154, height: 126, pageIndex: 0, fillColor: 'Night', strokeWidth: 0 });
  await call('create_text_frame', { content: lang === 'fr' ? 'nuit\nd’atelier' : 'night\nprint', x: 12, y: 18, width: 124, height: 80, pageIndex: 0, fontFamily: 'Helvetica Neue', fontStyle: 'Bold', fontSize: 72, leading: 66, textColor: 'Paper', fixLines: false });
  await call('place_image', { imagePath: photo, x: 12, y: 128, width: 124, height: 62, pageIndex: 0, fitOption: 'FILL_PROPORTIONALLY' });
  await call('create_text_frame', { content: lang === 'fr' ? 'Ouverture tardive, chaque vendredi jusqu’à 22 h.' : 'Late opening, every Friday until ten.', x: 12, y: 193, width: 100, height: 6, pageIndex: 0, fontFamily: 'Helvetica Neue', fontStyle: 'Italic', fontSize: 8, fixLines: false });
  const r = await call('view_ink_coverage', { pages: ['1'], limit: 300, language: lang });
  console.log(r.text.split('\n')[0].slice(0, 200));
  write(`ink-coverage${lang === 'fr' ? '.fr' : ''}.png`, r.images[0]);
  await closeDoc();
}

// french_typography on the French example's texts (job-french.png draws its before and after)
const FRENCH_BEFORE = {
  quote: '"Un livre, c\'est un objet - pas un fichier..."',
  body: 'L\'édition fictive revient: trois jours pour lire, relier et imprimer. Le "salon" ouvre le 12 mars: entrée libre, 10000 visiteurs l\'an dernier! Les ateliers - reliure, gravure, typographie - sont ouverts à tous. Vous venez?',
  hours: '10h-19h, vendredi\n10h-22h, samedi\n10h-18h, dimanche\nAtelier: 12€',
};
async function french() {
  await newDoc();
  const out = {};
  let y = 12;
  for (const [key, text] of Object.entries(FRENCH_BEFORE)) {
    const id = idOf((await call('create_text_frame', { content: text, x: 12, y, width: 124, height: 40, pageIndex: 0, fontSize: 9, fixLines: false })).text);
    y += 45;
    await call('french_typography', { frameId: id, rules: { quotes: true } });
    const raw = (await call('get_text_content', { frameId: id, normalizeSpaces: false })).text;
    out[key] = { before: text, after: raw.slice(raw.indexOf('TEXT:\n') + 6).replace(/\r/g, '\n').replace(/\n$/, '') };
  }
  await closeDoc();
  return out;
}

// snap_to_grid on the grid example (job-grid.png): 6 columns, gutter 4, margins 12, a guide at 80 mm,
// baseline grid 12 pt; two photos a few mm off
async function grid() {
  await newDoc();
  await call('set_margins_columns', { masters: ['A'], pages: ['1'], top: 12, bottom: 12, inside: 12, outside: 12, columns: 6, gutter: 4 });
  await call('add_guides', { pages: ['1'], horizontal: [80] });
  await call('set_grids', { baselineIncrement: 12, baselineStart: 12, baselineRelativeTo: 'margin' });
  const portrait = idOf((await call('create_rectangle', { x: 15, y: 82.5, width: 53, height: 41, pageIndex: 0, fillColor: 'None' })).text);
  const facade = idOf((await call('create_rectangle', { x: 80, y: 137, width: 54, height: 44, pageIndex: 0, fillColor: 'None' })).text);
  const r = await call('snap_to_grid', { ids: [portrait, facade], tolerance: 5, targets: ['margin', 'column', 'guide', 'baseline'], format: 'json' });
  const snapped = JSON.parse(r.text);
  await closeDoc();
  return { tolerance: 5, portrait: snapped.objects[0], facade: snapped.objects[1] };
}

const SCENES = { lines, justification, ink };
const want = process.argv.slice(2);
const run = (name) => !want.length || want.includes(name);
try {
  for (const [name, fn] of Object.entries(SCENES)) if (run(name)) for (const lang of ['en', 'fr']) await fn(lang);
  const results = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, 'utf8')) : {};
  if (run('french')) results.french = await french();
  if (run('grid')) results.grid = await grid();
  if (run('french') || run('grid')) { fs.writeFileSync(RESULTS, `${JSON.stringify(results, null, 2)}\n`); console.log('scripts/readme-live.json'); }
} finally {
  await client.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
