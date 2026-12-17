// set_effects: the whole Effects panel in one tool (opacity, blend mode and the nine effects),
// on the object, its fill, its stroke or its content
import { jsStr, jsJson, jsNum } from '../lib/script-runtime.js';
import { has } from '../lib/tool-context.js';

const OBJECT_PROPS = {
  id: { type: 'number', description: 'Stable object id (returned by every create_* tool, place_image and list_page_items)' },
  ids: { type: 'array', items: { type: 'number' }, description: 'Several objects, the same effects on each' },
  pageIndex: { type: 'number', description: 'Page index (0-based); only used with index' },
  index: { type: 'number', description: 'Position in list_page_items for that page (shifts when objects are added or reordered)' },
};

const LEVELS = { object: 'transparencySettings', fill: 'fillTransparencySettings', stroke: 'strokeTransparencySettings', content: 'contentTransparencySettings' };

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'soft_light', 'hard_light', 'color_dodge', 'color_burn',
  'darken', 'lighten', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];

// Field kinds: mm (document units are mm), pct (0-100), deg, bool, swatch, blend, or an enum map (word -> InDesign enum)
const COLOUR = {
  color: { prop: 'effectColor', kind: 'swatch', doc: 'Swatch of the effect' },
  opacity: { prop: 'opacity', kind: 'pct', doc: 'Opacity of the effect, 0-100' },
  blendMode: { prop: 'blendMode', kind: 'blend' },
};
const NOISE = { noise: { prop: 'noise', kind: 'pct', doc: 'Noise, 0-100' } };
const SHADOW = {
  ...COLOUR,
  angle: { prop: 'angle', kind: 'deg', light: true, doc: 'Direction of the light, degrees (135 = light from the top left); sets the object\'s own light instead of the global light' },
  distance: { prop: 'distance', kind: 'mm', doc: 'Offset of the shadow, mm' },
  size: { prop: 'size', kind: 'mm', doc: 'Blur, mm' },
};
const GLOW_TECHNIQUE = { softer: 'GlowTechnique.SOFTER', precise: 'GlowTechnique.PRECISE' };

export const EFFECTS = {
  dropShadow: {
    label: 'drop shadow', prop: 'dropShadowSettings', mode: ['ShadowMode.DROP', 'ShadowMode.NONE'],
    fields: { ...SHADOW, spread: { prop: 'spread', kind: 'pct', doc: 'Spread, 0-100' }, ...NOISE },
  },
  innerShadow: {
    label: 'inner shadow', prop: 'innerShadowSettings',
    fields: { ...SHADOW, choke: { prop: 'chokeAmount', kind: 'pct', doc: 'Choke, 0-100' }, ...NOISE },
  },
  outerGlow: {
    label: 'outer glow', prop: 'outerGlowSettings',
    fields: { ...COLOUR, technique: { prop: 'technique', kind: GLOW_TECHNIQUE }, size: { prop: 'size', kind: 'mm', doc: 'Size, mm' }, spread: { prop: 'spread', kind: 'pct', doc: 'Spread, 0-100' }, ...NOISE },
  },
  innerGlow: {
    label: 'inner glow', prop: 'innerGlowSettings',
    fields: {
      ...COLOUR, technique: { prop: 'technique', kind: GLOW_TECHNIQUE },
      source: { prop: 'source', kind: { center: 'InnerGlowSource.CENTER_SOURCED', edge: 'InnerGlowSource.EDGE_SOURCED' } },
      size: { prop: 'size', kind: 'mm', doc: 'Size, mm' }, choke: { prop: 'spread', kind: 'pct', doc: 'Choke, 0-100' }, ...NOISE,
    },
  },
  bevelEmboss: {
    label: 'bevel and emboss', prop: 'bevelAndEmbossSettings',
    fields: {
      style: { prop: 'style', kind: { inner_bevel: 'BevelAndEmbossStyle.INNER_BEVEL', outer_bevel: 'BevelAndEmbossStyle.OUTER_BEVEL', emboss: 'BevelAndEmbossStyle.EMBOSS', pillow_emboss: 'BevelAndEmbossStyle.PILLOW_EMBOSS' } },
      technique: { prop: 'technique', kind: { smooth: 'BevelAndEmbossTechnique.SMOOTH_CONTOUR', chisel_hard: 'BevelAndEmbossTechnique.CHISEL_HARD', chisel_soft: 'BevelAndEmbossTechnique.CHISEL_SOFT' } },
      direction: { prop: 'direction', kind: { up: 'BevelAndEmbossDirection.UP', down: 'BevelAndEmbossDirection.DOWN' } },
      depth: { prop: 'depth', kind: 'num', doc: 'Depth, % (1-1000)' },
      size: { prop: 'size', kind: 'mm', doc: 'Size, mm' }, soften: { prop: 'soften', kind: 'mm', doc: 'Soften, mm' },
      angle: { prop: 'angle', kind: 'deg', light: true, doc: 'Direction of the light, degrees' },
      altitude: { prop: 'altitude', kind: 'deg', light: true, doc: 'Altitude of the light, degrees (0-90)' },
      highlightColor: { prop: 'highlightColor', kind: 'swatch' }, highlightOpacity: { prop: 'highlightOpacity', kind: 'pct' }, highlightBlendMode: { prop: 'highlightBlendMode', kind: 'blend' },
      shadowColor: { prop: 'shadowColor', kind: 'swatch' }, shadowOpacity: { prop: 'shadowOpacity', kind: 'pct' }, shadowBlendMode: { prop: 'shadowBlendMode', kind: 'blend' },
    },
  },
  satin: {
    label: 'satin', prop: 'satinSettings',
    fields: {
      ...COLOUR, angle: { prop: 'angle', kind: 'deg', doc: 'Angle, degrees' }, distance: { prop: 'distance', kind: 'mm', doc: 'Distance, mm' },
      size: { prop: 'size', kind: 'mm', doc: 'Size, mm' }, invert: { prop: 'invertEffect', kind: 'bool' },
    },
  },
  feather: {
    label: 'feather', prop: 'featherSettings', mode: ['FeatherMode.STANDARD', 'FeatherMode.NONE'],
    fields: {
      width: { prop: 'width', kind: 'mm', doc: 'Feather width, mm' },
      corners: { prop: 'cornerType', kind: { sharp: 'FeatherCornerType.SHARP', rounded: 'FeatherCornerType.ROUNDED', diffusion: 'FeatherCornerType.DIFFUSION' } },
      choke: { prop: 'chokeAmount', kind: 'pct', doc: 'Choke, 0-100' }, ...NOISE,
    },
  },
  directionalFeather: {
    label: 'directional feather', prop: 'directionalFeatherSettings',
    fields: {
      top: { prop: 'topWidth', kind: 'mm', doc: 'Top width, mm' }, left: { prop: 'leftWidth', kind: 'mm', doc: 'Left width, mm' },
      bottom: { prop: 'bottomWidth', kind: 'mm', doc: 'Bottom width, mm' }, right: { prop: 'rightWidth', kind: 'mm', doc: 'Right width, mm' },
      angle: { prop: 'angle', kind: 'deg', doc: 'Angle, degrees' },
      // the panel's Shape menu: First Edge Only (scripting's NONE: the rectangular bounds), Leading Edges, All Edges
      shape: { prop: 'followShapeMode', kind: { first_edge_only: 'FollowShapeModeOptions.NONE', leading_edges: 'FollowShapeModeOptions.LEADING_EDGE', all_edges: 'FollowShapeModeOptions.ALL_EDGES' } },
      choke: { prop: 'chokeAmount', kind: 'pct', doc: 'Choke, 0-100' }, ...NOISE,
    },
  },
  gradientFeather: {
    label: 'gradient feather', prop: 'gradientFeatherSettings',
    fields: {
      type: { prop: 'type', kind: { linear: 'GradientType.LINEAR', radial: 'GradientType.RADIAL' } },
      angle: { prop: 'angle', kind: 'deg', doc: 'Angle, degrees (90 = fades upwards)' },
      startOpacity: { stop: 'first', kind: 'pct', doc: 'Opacity at the start, 0-100' },
      endOpacity: { stop: 'last', kind: 'pct', doc: 'Opacity at the end, 0-100' },
    },
  },
};

const fieldSchema = (f) => {
  if (f.kind === 'bool') return { type: 'boolean' };
  if (typeof f.kind === 'object') return { type: 'string', enum: Object.keys(f.kind) };
  if (f.kind === 'swatch') return { type: 'string', description: f.doc || 'Swatch name' };
  if (f.kind === 'blend') return { type: 'string', enum: BLEND_MODES };
  return { type: 'number', ...(f.doc ? { description: f.doc } : {}) };
};

const effectSchema = (e) => ({
  description: `${e.label[0].toUpperCase()}${e.label.slice(1)}: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off`,
  type: ['object', 'boolean'],
  properties: Object.fromEntries(Object.entries(e.fields).map(([k, f]) => [k, fieldSchema(f)])),
  additionalProperties: false,
});

const blendEnum = (v, label) => {
  const k = String(v).toLowerCase();
  if (!BLEND_MODES.includes(k)) throw new Error(`${label} must be one of ${BLEND_MODES.join(', ')}`);
  return `BlendMode.${k.toUpperCase()}`;
};

// The ExtendScript value of one setting, checked before anything reaches InDesign
export function effectValue(f, v, label) {
  if (f.kind === 'bool') { if (typeof v !== 'boolean') throw new Error(`${label} must be true or false`); return String(v); }
  if (typeof f.kind === 'object') {
    if (!(v in f.kind)) throw new Error(`${label} must be one of ${Object.keys(f.kind).join(', ')}`);
    return f.kind[v];
  }
  if (f.kind === 'blend') return blendEnum(v, label);
  if (f.kind === 'swatch') return null; // resolved in the script (swatch lookup)
  const n = jsNum(v, label);
  if (f.kind === 'pct' && (n < 0 || n > 100)) throw new Error(`${label} must be 0-100`);
  if (f.kind === 'mm' && n < 0) throw new Error(`${label} must be 0 mm or more`);
  return String(n);
}

export function createEffectsTools(ctx) {
  const { run, respond } = ctx;

  const definitions = [
    {
      name: 'set_effects',
      modifies: true,
      description: 'Effects panel on one or more objects: opacity and blend mode, and the nine effects (dropShadow, innerShadow, outerGlow, innerGlow, bevelEmboss, satin, feather, directionalFeather, gradientFeather). level: the whole object (default), its fill, its stroke or its content (the text of a frame, the image of a graphic frame). Each effect: an object of settings switches it on and sets only those settings ({} = as InDesign has it), false switches it off; clear: true switches every effect of that level off first. Distances and sizes in mm, angles in degrees, opacities 0-100; an angle or altitude sets the object\'s own light instead of the global light. The result reads back every effect now on, with its settings.',
      inputSchema: {
        type: 'object',
        properties: {
          ...OBJECT_PROPS,
          level: { type: 'string', enum: Object.keys(LEVELS), description: 'Which part the settings apply to (the Settings for: menu of the Effects panel)', default: 'object' },
          opacity: { type: 'number', description: 'Opacity of that level, 0-100' },
          blendMode: { type: 'string', enum: BLEND_MODES, description: 'Blend mode of that level' },
          isolateBlending: { type: 'boolean', description: 'Isolate blending (level object)' },
          knockoutGroup: { type: 'boolean', description: 'Knockout group (level object, groups)' },
          clear: { type: 'boolean', description: 'Switch every effect of that level off before applying the ones given', default: false },
          ...Object.fromEntries(Object.entries(EFFECTS).map(([k, e]) => [k, effectSchema(e)])),
        },
      },
    },
  ];

  const handlers = {};

  handlers.set_effects = async (args) => {
    const level = args.level || 'object';
    if (!LEVELS[level]) throw new Error(`Invalid level: ${level} (use ${Object.keys(LEVELS).join(', ')})`);
    if (level !== 'object' && (has(args.isolateBlending) || has(args.knockoutGroup))) throw new Error('isolateBlending and knockoutGroup belong to level object');
    const given = Object.keys(EFFECTS).filter((k) => has(args[k]));
    if (!given.length && !has(args.opacity) && !has(args.blendMode) && !has(args.isolateBlending) && !has(args.knockoutGroup) && !args.clear) {
      throw new Error(`Pass opacity, blendMode, clear or an effect (${Object.keys(EFFECTS).join(', ')})`);
    }
    const ids = Array.isArray(args.ids) && args.ids.length ? args.ids.map((v, i) => jsNum(v, `ids[${i}]`)) : null;
    const num = (v, label) => (has(v) ? jsNum(v, label) : 'null');

    // swatches are checked before any change, so a wrong name changes nothing
    const swatches = new Set();
    const lines = [];
    const effectOff = (k) => {
      const e = EFFECTS[k];
      return e.mode ? `__set(ts.${e.prop}, "mode", ${e.mode[1]}, "${k}");` : `__set(ts.${e.prop}, "applied", false, "${k}");`;
    };
    if (args.clear) for (const k of Object.keys(EFFECTS)) lines.push(`try { ${effectOff(k)} } catch (e) {}`);
    for (const k of given) {
      const e = EFFECTS[k], v = args[k];
      if (v === false) { lines.push(effectOff(k)); continue; }
      if (v === true || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${k} must be an object of settings, or false`);
      const unknown = Object.keys(v).filter((f) => !e.fields[f]);
      if (unknown.length) throw new Error(`${k}: unknown setting ${unknown.join(', ')} (use ${Object.keys(e.fields).join(', ')})`);
      lines.push(`var s = ts.${e.prop};`);
      lines.push(e.mode ? `__set(s, "mode", ${e.mode[0]}, "${k}");` : `__set(s, "applied", true, "${k}");`);
      if (Object.keys(v).some((f) => e.fields[f].light)) lines.push(`__set(s, "useGlobalLight", false, "${k}");`);
      for (const [f, val] of Object.entries(v)) {
        const spec = e.fields[f], label = `${k}.${f}`;
        if (spec.kind === 'swatch') { swatches.add(String(val)); lines.push(`__set(s, "${spec.prop}", __sw(${jsStr(val)}), ${jsStr(label)});`); continue; }
        const js = effectValue(spec, val, label);
        if (spec.stop) lines.push(`__set(s.opacityGradientStops[${spec.stop === 'first' ? '0' : 's.opacityGradientStops.length - 1'}], "opacity", ${js}, ${jsStr(label)});`);
        else lines.push(`__set(s, "${spec.prop}", ${js}, ${jsStr(label)});`);
      }
    }
    if (has(args.opacity)) lines.push(`__set(ts.blendingSettings, "opacity", ${effectValue({ kind: 'pct' }, args.opacity, 'opacity')}, "opacity");`);
    if (has(args.blendMode)) lines.push(`__set(ts.blendingSettings, "blendMode", ${blendEnum(args.blendMode, 'blendMode')}, "blendMode");`);
    if (has(args.isolateBlending)) lines.push(`__set(ts.blendingSettings, "isolateBlending", ${args.isolateBlending ? 'true' : 'false'}, "isolateBlending");`);
    if (has(args.knockoutGroup)) lines.push(`__set(ts.blendingSettings, "knockoutGroup", ${args.knockoutGroup ? 'true' : 'false'}, "knockoutGroup");`);

    // read-back: every effect on at that level, with its settings (the same names as the arguments)
    const readBack = Object.entries(EFFECTS).map(([k, e]) => {
      const on = e.mode ? `s.mode != ${e.mode[1]}` : 's.applied';
      const parts = Object.entries(e.fields).map(([f, spec]) => {
        if (spec.stop) return `try { p.push("${f} " + __r(s.opacityGradientStops[${spec.stop === 'first' ? '0' : 's.opacityGradientStops.length - 1'}].opacity) + " %"); } catch (e) {}`;
        let fmt = `__r(s.${spec.prop})`;
        if (spec.kind === 'swatch') fmt = `s.${spec.prop}.name`;
        else if (spec.kind === 'bool') fmt = `String(s.${spec.prop})`;
        else if (spec.kind === 'blend') fmt = `String(s.${spec.prop}).toLowerCase()`;
        else if (typeof spec.kind === 'object') fmt = `${jsJson(Object.fromEntries(Object.entries(spec.kind).map(([w, v]) => [v.split('.')[1], w])))}[String(s.${spec.prop})]`;
        const unit = spec.kind === 'mm' ? ' + " mm"' : spec.kind === 'deg' ? ' + "°"' : spec.kind === 'pct' ? ' + " %"' : '';
        return `try { p.push("${f} " + ${fmt}${unit}); } catch (e) {}`;
      }).join('\n');
      return `try { var s = ts.${e.prop}; if (${on}) { var p = []; ${parts} fx.push("${k} (" + p.join(", ") + ")"); } } catch (e) {}`;
    }).join('\n');

    const script = `
      var doc = __requireDoc();
      function __sw(n) { var w = doc.swatches.itemByName(n); if (!w.isValid) throw new Error("No swatch named " + n); return w; }
      // every change is journaled, so a value InDesign refuses puts back what was already changed
      var __journal = [];
      function __set(o, k, v, label) { var old = o[k]; try { o[k] = v; } catch (e) { throw new Error(label + ": InDesign refused " + v + " (" + e.message + ")"); } __journal.push([o, k, old]); }
      ${[...swatches].map((n) => `__sw(${jsStr(n)});`).join('\n')}
      var items = [];
      ${ids ? `var ids = [${ids.join(',')}]; for (var n = 0; n < ids.length; n++) items.push(__resolve(doc, ids[n], null, null));`
        : `items.push(__resolve(doc, ${num(args.id, 'id')}, ${num(args.pageIndex, 'pageIndex')}, ${num(args.index, 'index')}));`}
      var out = [];
      try {
      for (var it = 0; it < items.length; it++) {
        var item = items[it], ts;
        try { ts = item.${LEVELS[level]}; ts.blendingSettings.opacity; } catch (e) { throw new Error("${level} effects are not available on " + __describe(item)); }
        ${lines.join('\n        ')}
        out.push(item);
      }
      } catch (err) {
        for (var j = __journal.length - 1; j >= 0; j--) { try { __journal[j][0][__journal[j][1]] = __journal[j][2]; } catch (e) {} }
        throw err;
      }
      var done = out; out = [];
      for (var it = 0; it < done.length; it++) {
        var item = done[it], ts = item.${LEVELS[level]};
        var fx = [];
        ${readBack}
        var b = ts.blendingSettings;
        out.push(__describe(item) + "\\n  ${level}: opacity " + __r(b.opacity) + " %, blend " + String(b.blendMode).toLowerCase() + "\\n  effects: " + (fx.length ? fx.join("\\n           ") : "none"));
      }
      "Effects set (" + items.length + " object" + (items.length > 1 ? "s" : "") + "):\\n" + out.join("\\n");
    `;
    return respond(await run(script), 'Set Effects');
  };

  return { definitions, handlers };
}
