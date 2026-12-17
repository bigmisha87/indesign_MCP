// Tool search: which tools do a job, from words an agent uses (English or French). Used by
// describe_tools and by run_script, which names the tools that may already cover a script's purpose.

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// French words agents write in purposes -> the words tool descriptions use
const SYNONYMS = {
  police: 'font', polices: 'font', fonte: 'font', fontes: 'font', nuance: 'swatch', nuances: 'swatch', nuancier: 'swatch', couleur: 'colour color swatch', couleurs: 'colour color swatch',
  planche: 'spread', planches: 'spread', masquee: 'hidden', masquees: 'hidden', masquer: 'hide hidden', corps: 'size point', interlignage: 'leading', gabarit: 'master', gabarits: 'master',
  calque: 'layer', calques: 'layer', texte: 'text', textes: 'text', tableau: 'table', groupe: 'group', grouper: 'group', deplacer: 'move', dupliquer: 'duplicate', copier: 'duplicate copy',
  remplacer: 'replace', supprimer: 'delete', lister: 'list', inventaire: 'list', lien: 'link', liens: 'link', espace: 'space', espaces: 'space', insecable: 'no-break', retour: 'break', retours: 'break',
  orpheline: 'orphan line', orphelines: 'orphan line', veuve: 'widow line', veuves: 'widow line', coupure: 'line break hyphen', coupures: 'line break hyphen', cesure: 'hyphen', cesures: 'hyphen', insecable: 'no-break line', insecables: 'no-break line', justification: 'justification', approche: 'tracking', interlettrage: 'letter spacing justification', espacement: 'spacing justification', espaces: 'word spacing', lezarde: 'word spacing river', lezardes: 'word spacing river', riviere: 'word spacing river', rivieres: 'word spacing river', mesurer: 'measure', guillemet: 'quote', guillemets: 'quote', typographie: 'typography', exporter: 'export', objet: 'object', objets: 'object', bloc: 'frame', blocs: 'frame', cadre: 'frame', debord: 'overset overflow',
  aligner: 'align', grille: 'grid', repere: 'guide', reperes: 'guide', marge: 'margin', marges: 'margin', colonne: 'column', colonnes: 'column', sauvegarde: 'backup', enregistrer: 'save',
  ouvrir: 'open', fermer: 'close', commentaire: 'comment feedback', commentaires: 'comment feedback', retours_client: 'feedback', forme: 'shape', courbe: 'path curve', trace: 'path',
  encre: 'ink coverage', encres: 'ink coverage', encrage: 'ink coverage limit', couverture: 'coverage ink', tac: 'ink coverage limit', imprimeur: 'print ink coverage', impression: 'print ink',
  comparer: 'compare', comparaison: 'compare', superposer: 'compare overlay pages', superposition: 'overlay compare', difference: 'compare differ', differences: 'compare differ', perdu: 'bleed', fond_perdu: 'bleed',
  controle: 'preflight check', amont: 'preflight', preflight: 'preflight check', manquant: 'missing', manquants: 'missing', manquante: 'missing', relier: 'relink link', reediter: 'relink', reedite: 'relink', portee: 'drop shadow',
  opacite: 'opacity effects', transparence: 'opacity effects', effet: 'effects', effets: 'effects', ombre: 'shadow effects drop', lueur: 'glow effects', biseau: 'bevel effects', estampage: 'emboss effects', satin: 'satin effects', progressif: 'feather effects', fondu: 'feather effects', degrade: 'gradient', contour: 'stroke', fond: 'fill', remplissage: 'fill', mise_en_page: 'layout', version: 'layout alternate', versions: 'layout alternate', diagnostic: 'check',
};
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'les', 'des', 'une', 'pour', 'avec', 'dans', 'sur', 'par', 'qui', 'que', 'est', 'aux', 'du', 'de', 'la', 'le', 'un', 'en', 'et', 'ou', 'all', 'every', 'tous', 'toutes', 'chaque', 'page', 'pages', 'document', 'read', 'only', 'lecture', 'seule']);

const words = (text) => norm(text).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));

// defs: tool definitions; -> [{ name, score, summary }] best first
export function searchTools(defs, query, { limit = 8, exclude = [] } = {}) {
  const q = words(query).flatMap((w) => [w, ...(SYNONYMS[w] ? SYNONYMS[w].split(' ') : [])]);
  if (!q.length) return [];
  const out = [];
  for (const d of defs) {
    if (exclude.includes(d.name)) continue;
    const name = norm(d.name).replace(/_/g, ' ');
    const desc = norm(d.description);
    let score = 0;
    for (const w of new Set(q)) {
      const stem = w.length > 4 ? w.replace(/(es|s)$/, '') : w;
      if (name.includes(stem)) score += 3;
      else if (desc.includes(stem)) score += 1;
    }
    if (score >= 2) out.push({ name: d.name, score, summary: firstSentence(d.description) });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}

export const firstSentence = (s) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{20,220}?\.)(\s|$)/) || t.match(/^(.{40,220}?[:;])(\s|$)/);
  return m ? m[1] : t.slice(0, 220);
};

// One tool as a compact signature: name({ a*: string, b: number = 3 }) and one line per parameter
export function toolSignature(def) {
  const props = def.inputSchema?.properties || {};
  const req = new Set(def.inputSchema?.required || []);
  const type = (p) => (p.enum ? p.enum.map((v) => JSON.stringify(v)).join(' | ') : p.type === 'array' ? `${p.items?.type || 'any'}[]` : p.type || 'any');
  const params = Object.entries(props).map(([k, p]) => `${k}${req.has(k) ? '*' : ''}: ${type(p)}${p.default !== undefined ? ` = ${JSON.stringify(p.default)}` : ''}`);
  const lines = [`${def.name}({ ${params.join(', ')} })${def.modifies ? '  [changes the document]' : ''}`, `  ${def.description}`];
  for (const [k, p] of Object.entries(props)) if (p.description) lines.push(`  - ${k}: ${p.description}`);
  return lines.join('\n');
}
