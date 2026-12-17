# InDesign MCP Server – Guide for agents

You correct InDesign documents for a **project manager** (PM): "page 12, replace the price", "move the logo on p. 3". Work **surgically**: stay inside the task's **scope** (the pages and objects the PM named), change exactly what was asked, show the PM what changed, and keep a **way back** (a backup) for every task.

Follow the five steps for every correction. The reference sections answer questions as they come up.

**Fewer calls, fewer tokens.** Every job has a tool: `describe_tools({ query: "replace font" })` names it in one call (English or French words), `describe_tools({ names })` gives its parameters. Several steps in a row (a loop over objects or pages, a check over many frames) go into one `run_tools` program (Code mode); only its result comes back.

**Building a layout** (a new document, document setup, grids, masters, folios, spreads, alternate layouts, text frames, type fitting, alignment, groups) → read `get_usage_guide({ topic: "layout" })` before its first tool call.

## Workflow

### 1. Find the scope

- Client files (a commented PDF, a Word file with comments or tracked changes) → **triage** them first (Client files); the pages of the clear rows are the scope.
- The PM names pages → those page names (`"12"`, `"iv"`, `"A-3"`, as shown in InDesign).
- The PM quotes text, or asks for a global replace → `find_text({ text })` gives page, frame id and context for each match; its pages are the scope.
- Style, swatch, master, margins, grid or document setup → every page that uses it (`get_layout_setup` lists the pages of each master); `allPages: true` when that is most of the document. These belong to the client: change them with the PM's agreement.
- Moving, adding or removing pages → `pages: []`: the snapshot keeps the page order and every page at 36 dpi (documents up to 200 pages), so the review's page map shows the real before and reports content that changed with the move.
- Moving an object to another page → both pages.

**Done when** you hold the page names of the scope, and nothing outside it has been read. With client files: the PM has answered every question of the triage.

### 2. Prepare

```javascript
prepare_edit({ pages: ["12"], reason: "correction prix p12" })
// Backup: …/InDesign Agent Backups/Doc__2026-11-16_14h05m09__correction-prix-p12.indd
// Snapshot: snapshotId=…
// Page 12 (pageIndex 11, 210×297 mm) – 9 objects:
//   id=4512 TextFrame x18 y52 174×86 [Corps] «Tarifs 2026 ¶ Prix : 12 € …»
```

One call makes the backup, the BEFORE snapshot of the scope (whole spreads: the other page of a named page's spread comes along, so the review shows each changed spread side by side; `unit: "page"` for one image per page), and lists every object of the scope with its id, position, styles and text. Work from this list; reach for `list_page_items`, `get_object_info` or `get_text_content` only for a detail it lacks (`listObjects: false` when you already know the ids).

A page you touch outside the scope joins the BEFORE automatically (the result shows an `Auto snapshot` line), so the review still covers it. Documents created in this session, and backups opened to read an old state, get no backup or snapshot. A `No image for page …` line means that page's export wrote no file: its object changes still reach the table.

**Done when** the result shows a backup path and a `snapshotId`.

### 3. Change surgically

A `Changed since your last action (by the user …)` line in a result lists what changed in InDesign between your calls. Those changes are the user's work: describe them as theirs, keep them, and undo one only when the user asks. `review_compare` leaves them out (`include: "all"` shows them marked `[utilisateur]`); `document_history({ id })` says who changed an object and when.

- Address objects by **id**, from the list of step 2. Ids reach objects inside groups; leave the client's groups and names as they are.
- Text: `find_replace_text({ findText, replaceText, frameId })` for a word or a sentence (`frameIds` for several stories); `edit_text_frame` with `content` only to rewrite a whole story. Then `french_typography` on the frames you touched (French typography), and `find_line_problems` on them when the change moved lines (Line breaks).
- Size and leading by criterion ("the 9.3 pt body text in 9/12"): `find_text({ text: "", pointSize: 9.3 })` lists it, frames in groups included; `find_replace_text({ findText: "", replaceText: "", pointSize: 9.3, changePointSize: 9, changeLeading: 12, frameIds })` changes it.
- Spaces and breaks of a text, made visible: `get_text_content({ frameId, showInvisibles: true })`.
- Pages: `move_page({ page: "10", after: "3" })`, `add_page`, `delete_page`. Objects to another page: `move_to_page({ id, page: "12" })`.
- Objects from a master (a folio, a header): change them on the master or override them on one page (Masters).
- Formatting: apply existing paragraph/character styles.
- Text that no longer fits (`overflows=true` / `OVERSET`): enlarge the frame with `set_object_geometry`, or tell the PM. Type size changes only with the PM's agreement.

**Done when** every tool result confirms the change landed in scope: `Where:` lists only scope pages, the ids are the intended ones, `overflows=false`.

### 4. Review and report

```javascript
review_compare()                   // few changes
review_compare({ maxImages: 1 })   // many changes: the table carries them
```

The images in the tool result reach you only. Show the PM the files listed on the `Images to show the user` line:

1. Copy them into a folder your client displays inline: your session's scratchpad or working folder (Claude Code shows files from the system temp folder as download cards only). The document's folder stays free of them.
2. Send the copies with your client's file-sharing tool (for example `SendUserFile` with `display: "render"`), with the change table in your message. Report in three short parts: **what changed**, **the review**, **open points** (anything not done or not checked).

`review_compare` is the deliverable of every change, also when you checked the result with your own exports. A `Review due:` line on `save_document` or `close_document` means changes since the last review: run `review_compare` and show it before handing back.

**Done when** the PM sees the images inline and has the table, and every table row matches something they asked for. A row they did not ask for is a **side effect**: fix it, or explain it in the open points. With client feedback: every feedback number is done or in the open points.

### 5. Close the task

- More corrections on the same task ("finally 16 €"): change, then `review_compare()` again; it compares with the same BEFORE, so the PM sees the whole task.
- `review_compare` saves the document after the review and names the backup to roll back to. Tell the PM it is saved and where the backup is. A document the result reports as unsaved → Saving.
- A new, separate request starts again at step 1 with a new `prepare_edit`.
- A bug, a missing feature, a better way, or a fix you made to the server → Improving the server.

**Done when** the PM has confirmed the result, and the review result shows `Saved:` (or the PM has given a place for a document with no file).

## Reference

### Pages, ids, units

- **Page names** are what the PM says and what `pages` takes. `pageIndex` counts from 0 in file order; `prepare_edit` and `find_text` print both. A name used twice (sections) → `"+N"`, the N-th page of the file. Alternate layouts repeat the page names: `"Tablette:2"` is page 2 of the layout "Tablette".
- **Ids** survive objects being added or reordered; `frameIndex` / `index` shift.
- **Millimetres**, origin at the top-left of each page's trim box; negative values reach into the bleed. Angles in degrees, counter-clockwise positive.
- **Page size** is per page: `set_page_size({ pageIndexes: [0], height: 159 })` resizes from the top-left corner and leaves objects in place; `get_document_info` lists the pages whose size differs.
- **One document at a time**: tools act on the active document. With several open, or when the PM names another file: `list_open_documents`, `activate_document`.

### Client files: feedback and brief

**Feedback** (commented PDF, Word comments, tracked changes): `read_feedback({ path, locate: true })` gives one row per item, numbered `#` (PDF), `C1` (Word comment) or `M1` (tracked change).

- *Texte visé* is the text the mark points at; `‸` is an insertion point; replies follow `↳`. A tracked change (*Suivi*) reads *Texte visé* = before, *Retour* = `→ after`.
- *Dans InDesign*: `p.12 #4512` = the text is there (page name, text frame id); `déjà fait ?` = only the corrected text exists; `introuvable` = rewritten since, or a visual remark: place it with the *Page* column (*Section* for Word).
- PDF in spreads: *Page* is the folio printed on the page, else the PDF page and side. A `?` in a reviewer's name comes from the PDF itself.

**Triage** every row before `prepare_edit`:

- **clear**: the exact change is written (insert, delete, replace, "remplacer X par Y", the exact new title) and located.
- **question**: everything else: a vague remark ("pas beau", "réduire un peu"), a choice to make, an asset still to come ("à venir", "en attente"), reviewers who disagree, a reply that changes the request, `déjà fait ?`, `introuvable`, a drawing.

Send the PM one message: the counts, then the questions by number, each with the answer you propose. Change the clear rows once the PM confirms the triage.

**Brief** to lay out (Word, PDF, .doc/.rtf/.odt on macOS, text): `read_source_document({ path, outline: true })`, then the part you need with `offset`. Markers: `[C1]` comment, `[+added+]` `[-removed-]` tracked change, `[image: …]`, `[encadré: …]` text box. Titles marked by hand (bold, capitals) are inferred, and the header says so.

### Review output

Point the PM at these marks when you describe the change.

- The images label themselves (BEFORE | AFTER, colour legend, zone numbers matching the table's `#`). Each page shows its bleed, darkened, with the trim drawn as a line that stays visible on any background: an object reaching the bleed, or stopping short of it, reads on the image. A text-only edit is framed on the changed lines; the gutter beside each page marks where each zone sits.
- A modified object's zone label carries one icon per kind of change, with that side's value: ✥ move (`x · y`, mm; only the coordinate that changed for a move along one axis; `→ page 3` / `← page 2` for an object that changed page), ⤢ resize (`w × h`, mm), ↻ / ↺ rotation, **fx** effects (shadow, glow, feather, blend mode…), ■ fill, □ stroke, ◐ opacity, **T** text. An object aligned on the grid gets a first label line on the AFTER side with its alignment (horizontal, then vertical) and the names of the lines (on the BEFORE side when it held them before the task). Both images draw these lines, one pixel wide in a colour lightened or darkened against what lies under it so they stay visible on photos and flat colour: solid on the side where the object holds them, dashed on the other, so an object put on a line or moved off it reads at a glance; an object set on columns or rows also gets the rest of the page's columns or rows dashed, so `col. start 4` reads as the fourth column start from the left. The table adds an "Alignement" row with each side's lines.
- **Page map** (pages added, removed or moved): the document from above as spreads, BEFORE and AFTER side by side, identical runs folded. Added green, removed red, moved orange with an arrow; grey links show pages that only shifted spread. A moved page reads "10 → 4" in the table, "A5:3 → A4:2" across alternate layouts. `view_page_map` shows the page map at any time, without a comparison.
- **Move image** (objects changed page): source page BEFORE | destination page AFTER, an arrow from each object to where it landed, the destination found even outside the scope.
- **Text rows** name the spaces and breaks that changed: `[espace insécable]`, `[espace fine]`, `[↵ retour forcé]`, `[¶ fin de paragraphe]`; a row whose property reads "Espaces / retours" changed nothing but those. A character with no visible form shows as its code (`U+200B`).
- **"Via le style «…»"** rows: a frame whose paragraph or character style definition changed, with the style's before and after values.
- **"Visuel"** rows are pixel changes no object explains (relinked image, master page; after a renumbering, the folio): name the likely cause in the open points. Render noise inside an unchanged placed image is left out (`sensitivity: "high"` keeps it).
- With alternate layouts, pages read "Layout:page" in the images and the table.
- Identical changes on many objects share one table row; `report.html` keeps one row per object and every image.
- Review files are temporary, in `$TMPDIR/indesign-mcp-review/` (removed after 3 days). Attach `report.html` or the PNGs to the conversation when the PM wants to keep or share the review.

For changes reported by hand (no snapshot possible), use the same columns; `~~struck~~` = removed, `**bold**` = added, one row per changed property:

| # | Page | Élément | Propriété | Avant | Après | Type |
|---:|---|---|---|---|---|---|
| 1 | 12 | Bloc texte #4512 «Tarifs 2026» | Texte | Prix : ~~12~~ € | Prix : **15** € | Modifié |
| 2 | 12 | Image #4520 «photo.jpg» | Position / taille | x 10 · y 40 · 60 × 40 mm | x 10 · y 50 · 60 × 40 mm | Modifié |
| 3–21 | 5, 10, 12 … (19) | 19 × Bloc texte | Corps | 11 pt | 8 pt | Modifié |
| — | Document | Style de paragraphe «Puces» | Style de paragraphe | size: 11 | size: 8 | Modifié |

### Backups and going back

- `prepare_edit` writes `<document>__YYYY-MM-DD_HHhMMmSS__<reason>.indd` into **`InDesign Agent Backups`** next to the .indd (`$INDESIGN_BACKUP_DIR` overrides; a document never saved goes to `~/Documents/InDesign Agent Backups`). It holds the state before the task, unsaved changes included.
- One backup per task. `backup: false` when the PM declined it or the task already has one; `backup_document` for an extra copy before a risky step.
- Backups are permanent: they stay until the PM explicitly asks to delete them.
- A backup opened with `open_document` to read an old state: read it with `run_script({ readOnly: true, … })`; it gets no backup or snapshot of its own.
- Going back, on the PM's request: `list_backups`, then `restore_backup({ backupPath: "<file name>", confirmDestructive: true })`. It backs up the current state first, then replaces and reopens the document.

### Saving

- **No file yet** ("Sans titre-1"): ask the PM for a place and a name, then `save_document({ filePath })`. When the PM cannot be asked, `save_document()` saves into `~/Documents` under the document's name: tell the PM that path.
- **Converted** (made with an older InDesign; `get_document_info` says so): it has no file until saved, so it needs a `filePath` too. Saving over the original replaces the old-version file (the backup keeps the previous state); ask the PM which name to use.

**Done when** every document you created or saved has a path the PM knows.

### Masters

A master object (folio, header, background) shows on every page that uses the master.

- **For every page**: `list_master_items({ master })` gives the ids; edit them with the usual tools. `find_text` and `find_replace_text` reach master text and say "master …". Scope: every page of that master (step 1).
- **For one page**: `override_master_items({ page, ids })` gives the page an editable copy (new id) that still follows the master for what you leave untouched; `detach: true` cuts the link; `remove_master_overrides` brings the master version back.

Creating, applying and organising masters: topic `layout`.

### French typography

`french_typography` applies the French rules one by one: spaces, no-break spaces before `; ! ? :` and inside « », apostrophe ’, ellipsis, thousands and units (10 000, 12 €), dates and abbreviations, en dashes, ordinals in superscript (XIXe, 1er), œ, accented capitals (État), list punctuation. Straight quotes → « » and the × sign are off by default (English, code and inches need them).

1. `french_typography({ frameId | pages | allPages, dryRun: true })` counts each rule's changes with examples.
2. Show the PM the counts and the doubtful examples; turn off what they decline with `rules: { name: false }`, turn on `quotes` / `multiplication` on request; `lists: "semicolon"` (or `none` / `period`) when the lists need fixing.
3. Run it without `dryRun`, then `review_compare`.

In a correction, run it on the frames you changed; on a whole document only for a typographic pass the PM asked for.

### Line breaks and justification

A typesetter's pass on how lines break. `find_line_problems({ frameId | pages | allPages })` lists, per paragraph (id `s<story>:p<paragraph>`):

- **short last line**: one word, or fewer than `minChars` (8) characters, on the last line;
- **orphan**: the first line alone at the bottom of a column or frame; **widow**: the last line alone at the top of the next one;
- **word hyphenated across columns**, and more than `maxHyphens` (2) hyphenated lines in a row;
- **weak break**: a line ending on a word that belongs with the next: an article, determiner or possessive (« le », « des », « notre », "the", "their"), « à », « de », « en », a title (M., Dr), a number before its unit or noun, a fixed group (« pomme de terre », « chef de projet »), a first name and a name. Longer prepositions and conjunctions (« pour », « sur », « et », "with", "and") end a line well and are left alone. The language is read from the words themselves, then from InDesign's setting.

Headings are marked: a short line in a title is often wanted.

1. `find_line_problems` on the scope, then `fix_line_problems({ same scope, dryRun: true })`: what each fix would be.
2. Show the PM the counts; ask about every heading the list marks before fixing it (`ids` or `includeHeadings: true`); weak breaks in headings are fixed without asking.
3. `fix_line_problems` without `dryRun`. Each problem gets the lightest means that works, kept only when the paragraph has no more lines, the problems around it went down and nothing overflows: hyphenation options, no-break spaces, balanced ragged lines or a forced line break (never a new paragraph, so paragraph spacing stays as it is), keep options. Tracking (±10 max) and glyph width (98 % min) come last and are marked ⚠: name those pages to the PM.
4. Give the PM the problems left as `Not solved`, each with a way out (reword, widen the frame, move a break), then `review_compare`.

Both tools return an image per page (problems in their colour; after the fix, what was fixed in green, tracking or glyph width in blue, and how many are left): show it to the PM. On a coloured or dark background a mark keeps its hue with its lightness turned away from the background's (a red mark on red reads light pink), so it stays visible; the legend gives the colours on paper. In justified text a fix is kept only if it does not widen the paragraph's widest word space by more than 8 %, so fixing a break never opens a gap.

**Automatic**: `create_text_frame`, `edit_text_frame` and `insert_markdown_text` run the same fix on the text they place when it has 300 characters or 3 paragraphs (`fixLines: false` turns it off, `true` forces it); their result carries one line about it. Repeat `fix_line_problems` on the pages once the layout is final (columns, frame sizes, styles), since every reflow moves the breaks. When you notice these problems in pages you work on, offer the pass to the PM.

**Justification** (word spacing, letter spacing, glyph scaling: how far justified lines may stretch or tighten): `get_justification` shows each paragraph style's values. The house default is word spacing 100 / 100 / 133 %, letter spacing −2 / 0 / 2 %, glyph scaling 98 / 100 / 102 %: propose it, and call `set_justification({ styles })` once the PM confirms (every value is the PM's to change: those they ask for go in `wordSpacing`, `letterSpacing`, `glyphScaling`; a space past the maximum word spacing is the one to reduce, up to it is fine). Then `find_line_problems` again: the text reflows.

**Word spacing measured**: `measure_word_spacing({ frameId | pages })` reads each space of justified lines as InDesign set it, as a % of a normal space: past the paragraph's maximum word spacing (plus its maximum letter spacing) it is one to reduce, up to it is fine. It returns per page the count past the maximum, the average, the widest and the loosest lines, with an image (those spaces in red). Measure before and after `set_justification` (or a hyphenation change): the second measure compares with the first (green lower, red higher). `maximum` checks against another limit the PM gives.

**Hyphenation**: the house recommends none. `get_justification` shows each style's hyphenation. When the PM wants it, propose the recommended settings (words of 7+ letters, 2 letters after the first and before the last, 3 hyphens in a row at most, zone 12.7 mm, slider at 7 toward fewer hyphens, capitalised words and the last word not hyphenated, across columns allowed) rather than InDesign's default (5+ letters, slider in the middle, capitals and last word hyphenated), then `set_justification({ hyphenation: "recommended" })` (`"off"` for none, `hyphenationValues` for the values they change); given alone, it leaves the justification values as they are.

**French text**: line breaks and French spacing go together. When `find_line_problems` reports ordinary spaces before `: ; ! ? »` or after `«`, run `french_typography` (dryRun first) on the same scope in the same pass, then check the line breaks again: a no-break space moves the breaks.

**Done when** `find_line_problems` lists only what the PM chose to keep, and the PM knows every ⚠ fix and every problem left.

### Comparing two pages

`compare_pages({ a, b })` lays any two pages over each other (two alternate layouts, two versions of a page, a page and its copy elsewhere in the document): the pixels that differ above `threshold` (default 40/255; 20 for faint changes) become numbered zones in mm on the page, each with the share of pixels that differ and the objects of each page under it. It returns the pages side by side with the zones and an overlay (page A faded, differences in magenta).

- In code mode, `format: "json"` gives `{ identical, zones: [{ n, mm: { x, y, w, h }, areaMm2, changedPct, meanDiff, objectsA, objectsB }] }` to filter or loop over.
- For what differs object by object (text, fonts, styles, colours), use `compare_layouts({ pageA, pageB })`.

**Done when** the PM has both images and your sentence per zone.

### Ink coverage for print

The printer gives a maximum ink coverage (C + M + Y + K): 300 % unless they say otherwise, 240-260 % on uncoated paper or newsprint.

1. When the PM gives a limit, save it with `set_ink_limit({ limit })`: every ink tool then uses it.
2. `view_ink_coverage({ pages })` shows the points above the limit in yellow to red on the page in grey, numbered zones with their highest coverage and the objects under them, and the process colours above the limit. Show the image.
3. Colours above the limit: `limit_ink({ dryRun: true })`, then `limit_ink()` (the grey part of C, M, Y moves into K, then C, M, Y are lowered; 100/100/100/100 → 66.7/66.7/66.7/100 at 300 %).
4. Placed images above the limit: `limit_image_ink({ ids | pages, dryRun: true })` measures them; without `dryRun` it writes an ink-limited CMYK TIFF next to each image (`photo_tac300.tif`, the original kept) and relinks it, same size and crop. Vector files and images using a clipping path or alpha channel are skipped and named: tell the PM.
5. A zone with no colour or image above the limit comes from overprint or stacked transparency: name it to the PM.
6. Run `view_ink_coverage` again, then `review_compare`.

Readings come from InDesign's CMYK rendering at screen resolution: expect ±2 %, and trust the printer's own check for the final file.

**Done when** `view_ink_coverage` shows no zone above the limit, or the PM knows which zones remain and why.

### Checking pages before print

1. `preflight_document({ pages })` lists InDesign's preflight (missing fonts and links, overset text, resolution, in InDesign's words with the page), then each problem by object id: missing or modified links, overset text frames (how many characters), filled frames and images that stop at the trim or less than 2 mm short of it instead of going into the bleed.
2. Missing link: ask the PM where the file is, then `relink_graphic({ id, filePath })`, or `relink_graphic({ folder })` for every missing link found in a folder by name. The frame, its crop and size stay.
3. Short of the bleed: `set_object_geometry` to the bleed edge (page edge − bleed, e.g. x −3 for 3 mm), for the edges preflight names.
4. Overset text: enlarge the frame (`set_object_geometry`) when the layout leaves room; otherwise put the choice to the PM (thread to another frame, cut text, smaller type).
5. Run `preflight_document({ pages })` again, then `review_compare`.

**Done when** the second preflight lists nothing by object, or the PM knows what remains and why.

### When a tool fails

The message names the next step (valid page names, missing parameter, active document). Beyond that:

- `No object with id N` → `find_text` or `list_page_items` on that page gives the current id.
- `Paragraph style not found` / `Swatch not found` → `list_styles` / `list_color_swatches`; create one only when the PM wants it.
- `Security confirmation required` → add `confirmDestructive: true` only for an action the PM asked for.
- `use an absolute path` / `outside the allowed folders` → the full path (`/Users/...` or `~/...`) of a file inside the folders the message lists.
- `… [debug script: path]` → an unexpected InDesign failure: report it with the path to the PM, stop that step, and note it (Improving the server).

### Fonts

- Which fonts the document uses and their state as InDesign and preflight see it: `list_document_fonts` (status, origin: system or "Document fonts", characters, styles naming each). It says what to do for each missing font.
- Swapping a font everywhere (Find/Replace Font): `prepare_edit({ allPages: true, reason })`, then `replace_fonts({ replacements: [{ from: { family, style }, to: { family, style } }] })`; it changes text on every page, master and layer plus the styles naming the font. Then `list_document_fonts` again and `review_compare`.

### Code mode

`run_tools({ code })` runs the body of an async JavaScript function. `await tools.<name>(args)` calls any tool of the server (same checks, snapshots and confirmations) and returns its text; a failing tool throws. Only the return value and `console.log` lines reach you, so read a lot inside the program and return a little.

```javascript
run_tools({ code: `
  const out = [];
  for (const p of ["4", "5", "6"]) {
    const t = await tools.find_text({ text: "", pointSize: 9.3, pages: [p] });
    out.push(p + ": " + t.split("\n")[0]);
  }
  return out.join("\n");` })
// 4: Find Text: 3 match(es) …
```

Use it for loops and chained steps whose intermediate results you do not need to read. One tool call stays a direct call. The program has no files, network modules or ExtendScript: InDesign is reached through the tools only, and `run_script` stays the way to a property no tool exposes.

### Settings no tool reaches

Print booklet, colour settings, text variables, tables of contents, preferences…: `get_usage_guide({ topic: "manual-settings" })` gives each one's purpose and menu path (French and English). Give the PM the path, carry on with the rest, and keep the step in the open points until the PM confirms it.

### Improving the server (NOTES.md)

`NOTES.md` in the server folder carries what you learn to the project's author, who chooses the real implementation.

- **First, at a difficulty** (a tool fails or misbehaves, a feature is missing): `check_server_updates`, once per session. A git clone of the server fetches the new commits and fast-forwards to them; then ask the user to restart the MCP server and try the step again. A downloaded copy, an up-to-date clone or no network: carry on with the bullets below.
- **No tool for a case** (a property no tool exposes, a one-off batch, a check), after `describe_tools({ query })` found none: `run_script({ purpose, code, missing, ids })` and carry on. It runs ES3 ExtendScript on the active document (`doc`, `__findById`, mm from each page's top-left; the last expression is the result), joins the snapshot through `ids` / `pageIndex` (`readOnly: true` for a script that only reads: no snapshot, no backup), and notes itself in NOTES.md with `missing`. Files, system, menus, saving and exporting stay with their tools.
- **A bug, a missing feature, a better way**: `read_improvement_notes` (already there?), then `add_improvement_note({ kind, title, details, tool })`. In `details`: what you tried, what happened, how to reproduce it, what would help; generic, with no client names or client text.
- **A wrong tool or a missing feature that blocks the work**: if you can edit files, fix it in the tool's module (`tools/*-tools.js`; `read_improvement_notes` shows the server folder), keep the change small, and ask the user to restart the MCP server. Then `add_improvement_note({ status: "fixed-locally", filesChanged: ["tools/export-tools.js: what changed"], details })`. Commits and pushes stay with the author.
- **Before you finish**: tell the user in one short paragraph that `NOTES.md` holds improvements (and any local fixes) ready to hand to the project's author.

**Done when** updates were checked at the first difficulty, every workaround, bug, wish and local change of the session is in `NOTES.md`, and the user has had that paragraph.
