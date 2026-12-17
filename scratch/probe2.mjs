import { createExecutor } from '../lib/executor.js';
const ex = createExecutor();
console.log(await ex.run(`var o=[]; var L=app.languagesWithVendors; for(var i=0;i<L.length;i++){ if(/hebr|עבר/i.test(L[i].name)) o.push(L[i].name+" / "+L[i].icuLocaleName); } o.join(" ; ")`));
console.log(await ex.run(`var d=app.activeDocument; var t=d.textFrames[0].paragraphs[0]; t.composer="$ID/HL Composer Optyca"; t.paragraphDirection=ParagraphDirectionOptions.RIGHT_TO_LEFT_DIRECTION; t.composer + " | " + t.paragraphDirection + " | lang=" + t.appliedLanguage.name + " | font=" + t.appliedFont.name`));
