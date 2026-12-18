# Tool reference

Conventions shared by every tool, then each tool with its parameters, then the known limits. For the correction workflow an agent follows, see [GUIDE.md](../GUIDE.md).

## Concepts

### Coordinate system and units
- All positions and sizes are in **millimetres**; font sizes, leading and stroke weights are in **points**; angles in **degrees**.
- **Origin: the top-left corner of the page's trim area.** `x` grows to the right, `y` grows downwards. Every page of a spread has its own origin, so `x: 5` is always 5 mm from that page's left edge (also for the right-hand page of a facing-pages spread).
- **Negative values reach into the bleed** (for a full-bleed background of a document with 3 mm bleed use `x: -3, y: -3, width: page + 6, height: page + 6`).
- Rotation: positive angles turn **counter-clockwise**, as in the InDesign UI. For rotated objects, `x/y/w/h` reported by `list_page_items` describe the bounding box.
- The server switches the active document to millimetres and per-page ruler origin while a tool runs and restores your settings afterwards.

### Addressing objects
Every `create_*` tool and `place_image` returns the object's **id**. Use it with any tool that takes an object (`id`, or `frameId` for text tools). ids are stable: they do not change when objects are added, deleted or reordered. Two tools re-create objects and print the new ids: `paste_into` (every object put in the shape) and `move_into_group` (the group). `pageIndex` + `index` (or `frameIndex`) are accepted as a fallback but **shift when the stacking order changes**: index 0 is the *frontmost* object, not the oldest. `list_text_frames` and `list_page_items` show both id and index.

### Text
- In `content`, `\n` makes a **paragraph break** by default. Pass `lineBreak: "forced"` to make every `\n` a forced line break (Shift+Enter), or use `<br>` inside the text for individual forced breaks.
- Local formatting is applied **only for parameters you pass** (plus the documented defaults when no `paragraphStyle` is given), so paragraph styles are never overridden by hidden defaults.
- `create_text_frame`, `edit_text_frame`, `apply_paragraph_style`, `insert_markdown_text` and `get_text_content` report `overflows=true` when the text does not fit its frame.
- `insert_markdown_text` maps Markdown to existing styles: `#`..`######` to paragraph styles `Heading 1`..`Heading 6` (also tried: `Header N`, `HN`, `Ueberschrift N`), `**bold**` to character style `Bold` (or `Strong`, `Fett`), `*italic*` to `Italic` (or `Emphasis`, `Kursiv`), `***both***` to `Bold Italic`. Normal paragraphs get `bodyStyle` if given. Override any name with `styleMap`. If a needed style is missing the tool fails with a list of the missing styles and changes nothing. Each non-blank line is one paragraph; lists, links and tables are not interpreted.

### Colour
New swatches default to **CMYK** (0-100). `hex` or RGB values are converted to CMYK in print documents **with InDesign's own colour management** (sRGB to the CMYK profile of the document, e.g. PSO Coated v3), so hues stay where they should; use `keepRgb: true` to keep RGB, or `conversion: "simple"` for the profile-free formula, which shifts hues (greens toward blue). `convert_rgb_to_cmyk` shows the converted values and tells you when a colour is outside the print gamut and how it will really look. SVG artwork is converted through the same profile at output. Presets: `rich_black`, `overprint_black`. Overprint is a property of objects (`set_object_overprint`), not of swatches.

### Export
- `export_pdf` uses a temporary copy of the chosen PDF preset so that `includeBleed` / `includeSlug` really take effect (InDesign presets otherwise override them). Preset aliases: `Print` / `HighQualityPrint` = `[High Quality Print]`, `Web` / `SmallestFileSize` = `[Smallest File Size]`, `PressQuality`, `PDFX1a`, `PDFX3`, `PDFX4`; any other value is looked up as the exact preset name (your own presets work too). The output folder is created if missing.
- **Page numbers are positions.** In `pageRange` (`export_images`, `export_pdf`) and `pageIndex`, page 1 is the first page of the document, whatever the page *names* are. Custom numbering (starting at 5), sections that restart numbering and repeated page names cannot change the meaning: positions are sent to InDesign as absolute page numbers (`+2`, `+1-+3`). Notations: `all`, `2`, `2-3`, `1,3-5`.
- `export_images` writes `<document>_page<N>.png|jpg` per page (N = the position) at the requested dpi and lists every file it wrote and the pages it exported.
- Writing over an existing file (or into a folder that already holds files) needs `confirmDestructive: true`; a new file does not.

### Files and confirmations
One policy (`lib/policy.js`) checks every file argument before a tool runs: paths are absolute (or `~/...`), inside your home folder, the shared folder or `INDESIGN_ALLOWED_DIRS`, never a system folder, with symlinks resolved. A tool that deletes (`delete_page`, `delete_object`, `delete_color_swatch`, `restore_backup`) always needs `confirmDestructive: true`; a tool that writes files needs it only when the target already exists.

### Saving
- `review_compare` ends a task by saving the reviewed document; its backup (named in the result) is the way back with `restore_backup`. A document with no file yet, or converted from an older InDesign version, stays unsaved and the result asks for a place. `INDESIGN_AUTO_SAVE=0` turns this off.
- `save_document` without `filePath` is a plain save of the active document (or of the one named by `name`). A document that was never saved ("Sans titre-1") is saved into `~/Documents` under its own name (`-2`, `-3`… when taken; `INDESIGN_DEFAULT_SAVE_DIR` changes the folder), and the result gives the path so the user can be told; `close_document({ save: true })` does the same. A converted document still asks for `filePath`.
- `create_document({ filePath })` saves the new document there right away: ask the user where first.
- With `filePath` it is Save As: the same document is renamed and stays open. If the path is the document's own file, it is just a plain save (no confirmation, no failure). Overwriting a *different* existing file needs `confirmDestructive: true`; saving onto the file of another open document is refused. New files need no confirmation.
- "Has a file" is decided from the document's file name, not from `doc.saved`; `list_open_documents`, `get_document_info`, `close_document` and `package_document` use the same test, so they also work for documents that were reopened or have unsaved changes.

## Vector shapes

Shapes are native, editable Bezier paths (not pictures). The quickest way for an agent to describe a curve is SVG path data, scaled from a `viewBox` into a target rectangle in mm:

```javascript
// A green band with a gently curved (S-shaped) top edge across the bottom of an A5 page with 3 mm bleed
create_color_swatch({ name: "Green", colorValues: [85, 10, 100, 20] })
create_path_from_svg({
  d: "M0 8 C40 0 80 14 120 8 S190 0 216 6 L216 50 L0 50 Z",
  viewBox: "0 0 216 50",          // the coordinate system the path data was written in
  x: -3, y: 55, width: 216, height: 48,   // where it goes: mm, negative values reach into the bleed
  fill: "Green", opacity: 85
})
// -> "Path created from SVG data: Polygon id=223 ... points=5 paths=1 closed=true opacity=85"
```

- `create_path` takes anchor points with optional handles (`leftDirection`, `rightDirection`, `pointType`); `edit_path_points` reads and edits them (add, move, delete, set_type, reverse, set_closed), so paths round-trip exactly.
- `create_line` (curves, dashes, arrowheads), `create_polygon` (regular polygons, stars, rounded corners), `convert_shape`, `set_corner_options`, `pathfinder`, `set_object_fill`, `set_object_stroke`, `create_gradient_swatch`, `set_effects`, `place_image_in_shape`, `duplicate_object`, `align_objects`, `distribute_objects` and `get_object_info` complete the set.
- `set_object_fill` / `set_object_stroke` change an object in place, so its stacking order is kept (no delete and recreate).
- `set_effects` is the Effects panel: opacity, blend mode and the nine effects, on the object, its fill, its stroke or its content. An effect given as an object switches it on and changes only the settings named; `false` switches it off. Every change is journaled in the script, so a value InDesign refuses puts back what the call had already changed.
- **Colour:** paths use swatches, so CMYK values are exact. **Fallbacks** when a native path cannot express something: `create_cmyk_pdf_shape` (exact CMYK, not editable) and `create_graphic_from_svg` (SVG string; not editable as paths; its RGB colours are converted to CMYK at output through the document profile).
- **Pathfinder semantics:** `union`, `intersect` and `exclude_overlap` combine all shapes; `subtract` keeps the first id and cuts the others out of it; `minus_back` keeps the frontmost shape and cuts the shapes behind it out of it.

## Before print

`preflight_document` gives InDesign's preflight (in InDesign's words, with the page) and then each problem by object id, so the fix tools can act on it: missing or modified links (`relink_graphic` relinks one graphic by id, or every missing link found by name in a folder), overset text frames with the number of characters that do not fit, and filled frames or images that stop at the trim or less than 2 mm short of it on an edge that needs bleed (not the spine of facing pages). A link whose file is gone counts as missing even before InDesign updates its status. `pages` limits both parts to some pages.

## Seeing and measuring

`render_preview` returns a page (or a single object) as an image directly in the tool result, and `view_document` includes a picture of the current page. `measure_text` gives the line count, the text and width (mm) of every line and the overflow state without exporting anything. Forced line breaks (`<br>` or `lineBreak: "forced"`) are real Shift+Enter breaks; `get_text_content` shows them as an arrow.

## Tools

<!-- TOOLS:START -->
_167 tools. Generated from the server's tool schemas by `npm run docs`._

### Other

#### `indclaude_get_usage_guide`

Workflow guide: read once per session, before the first change to a document. Five steps (scope, indclaude_prepare_edit, surgical change, indclaude_review_compare, close), page names, ids, client files, review output, backups, saving, errors, improvement notes. topic "layout": building a layout (new document kickstart, setup, grids, masters, folios, spreads, text frames, alignment, groups, alternate layouts). topic "manual-settings": settings no tool reaches, with the menu path to give the user.

| Parameter | Type | Description |
|---|---|---|
| `topic` | `workflow` \| `layout` \| `manual-settings` | workflow (default): the correction workflow; layout: building a layout; manual-settings: settings the user changes by hand, with their menu path Default: `"workflow"`. |

#### `indclaude_find_text`

Locate text without reading whole stories: returns each match with page name, pageIndex, text frame id and a short context. Use it when the user quotes text instead of a page, and before a indclaude_find_replace_text you are not sure about.

| Parameter | Type | Description |
|---|---|---|
| `text` *(required)* | string | Text (or GREP with useGrep) to find |
| `useGrep` | boolean | text is a GREP expression Default: `false`. |
| `caseSensitive` | boolean | Case-sensitive search (plain text) Default: `false`. |
| `pointSize` | number | Only text at this point size; with text "" it lists every such text (e.g. the body text still at 9.3 pt) |
| `pages` | any[] | Pages as the user names them (page name shown in InDesign, e.g. ["12", "13"]); "+N" = N-th page of the file; [] = page order only (moving, adding, removing pages) |
| `pageIndexes` | number[] | Alternative: 0-based page indexes |
| `limit` | number | Maximum matches listed (1-100) Default: `20`. |

#### `indclaude_prepare_edit`

ONE CALL BEFORE CHANGING A DOCUMENT. For the pages the task touches: (1) backup copy in "InDesign Agent Backups", (2) BEFORE snapshot of those pages only (temp folder), (3) shows the first page in InDesign, (4) returns one line per object of those pages (id, type, position, text excerpt) so you can act without indclaude_list_page_items. Then make the changes and call indclaude_review_compare.

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages as the user names them (page name shown in InDesign, e.g. ["12", "13"]); "+N" = N-th page of the file; [] = page order only (moving, adding, removing pages) |
| `pageIndexes` | number[] | Alternative: 0-based page indexes |
| `allPages` | boolean | Snapshot every page: only for document-wide changes (styles, swatches, global replace) Default: `false`. |
| `reason` *(required)* | string | What the task is, for the backup name, e.g. "correction prix p12" |
| `backup` | boolean | false = no backup (only if the user declined it or one was made for this task already) Default: `true`. |
| `listObjects` | boolean | Return the object list of the pages (off when you already know the ids) Default: `true`. |
| `resolution` | number | Snapshot resolution in dpi (36-150) Default: `96`. |
| `unit` | `spread` \| `page` | spread (default): the review shows each changed spread whole, its pages side by side (the other pages of the named pages' spreads join the snapshot); page: one image per page Default: `"spread"`. |

#### `indclaude_review_compare`

AFTER the changes: compares the snapshot pages with the current state. Returns only the changed pages, as BEFORE \| AFTER images with numbered dotted zones (orange modified, green added, red removed; text edits framed on the changed lines) and a side gutter minimap, cropped to the changed area, plus a Markdown change table (# \| Page \| Element \| Property \| Before \| After \| Change). Show both to the user. Then saves the reviewed document, since its backup is the way back (a document with no file yet is left for the user to name; INDESIGN_AUTO_SAVE=0 turns saving off). Can be called again after further corrections (always against the same BEFORE).

| Parameter | Type | Description |
|---|---|---|
| `snapshotId` | string | From prepare_edit (default: the latest of this session) |
| `language` | `fr` \| `en` | Language of image labels and table Default: `"fr"`. |
| `maxImages` | number | Page images returned inline (0-10; all are saved to files). Many changes: lower it and rely on the table Default: `3`. |
| `crop` | boolean | Crop images to the changed area Default: `true`. |
| `sensitivity` | `low` \| `normal` \| `high` | Pixel sensitivity for changes no object explains Default: `"normal"`. |
| `include` | `agent` \| `all` | agent (default): only changes made by your tools; all: also the changes the user made between your calls, marked [user] Default: `"agent"`. |

#### `indclaude_document_history`

Who changed what in the active document, newest first: each change by your tools (tool, objects, what changed) and each change found between your calls (the user, or another source), from the moment a snapshot covered the pages. Filter by object id or source. Answers "where does this change come from?".

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Only entries touching this object id |
| `source` | `agent` \| `user` \| `all` |  Default: `"all"`. |
| `limit` | number | Entries shown (1-200) Default: `30`. |

#### `indclaude_move_page`

Move a page within the document, by page name as the user says it ("+N" = N-th page): after or before another page, or to the start / end. A page alone in its spread moves with its spread, so objects bleeding off the page go along; facing-page spreads reflow around it.

| Parameter | Type | Description |
|---|---|---|
| `page` *(required)* | string | Page to move (page name, or "+N") |
| `after` | string | Put it after this page |
| `before` | string | Put it before this page |
| `position` | `start` \| `end` | Or: first / last page of the document |

#### `indclaude_move_to_page`

Move an object (by id) to another page, by page name ("+N" = N-th page). It keeps its position on the page unless x / y (mm) are given.

| Parameter | Type | Description |
|---|---|---|
| `id` *(required)* | number | Object id |
| `page` *(required)* | string | Destination page (page name, or "+N") |
| `x` | number | New left edge in mm (default: unchanged) |
| `y` | number | New top edge in mm (default: unchanged) |

#### `indclaude_backup_document`

Extra backup outside indclaude_prepare_edit (e.g. before a risky step): dated, named copy of the active document in "InDesign Agent Backups" next to the .indd. The open document is not changed. Backups are never deleted by the server.

| Parameter | Type | Description |
|---|---|---|
| `reason` *(required)* | string | Short description, used in the file name |
| `backupDir` | string | Optional: another backup folder (inside the allowed directories) |

#### `indclaude_list_backups`

Backups of the active document (newest first) with date, reason and path, for indclaude_restore_backup.

| Parameter | Type | Description |
|---|---|---|
| `backupDir` | string | Optional: another backup folder |

#### `indclaude_restore_backup`

Go back to a backup, only when the user asks: backs up the current state, closes the document WITHOUT saving, copies the backup over the .indd and reopens it. Needs confirmDestructive: true. The backup is kept.

| Parameter | Type | Description |
|---|---|---|
| `backupPath` *(required)* | string | Backup file name from list_backups (or its full path) |
| `confirmDestructive` | boolean | Must be true: the open document is replaced Default: `false`. |

#### `indclaude_read_source_document`

Read a client file (Word .docx, PDF, .doc/.rtf/.odt on macOS, .txt/.md) as Markdown: headings, lists, tables, links, images, comment markers [C1] and tracked changes [+added+] [-removed-]. Long files come in slices: start with outline: true, then read the part you need with offset.

| Parameter | Type | Description |
|---|---|---|
| `path` *(required)* | string | Absolute path of the file |
| `outline` | boolean | Only the outline (headings with their offsets; PDF: pages with their first line) Default: `false`. |
| `offset` | number | Start of the slice (characters, from the outline or the previous slice) Default: `0`. |
| `maxChars` | number | Slice length (1000-60000) Default: `15000`. |
| `pages` | number[] | PDF: page numbers of the PDF file (1-based) to read |

#### `indclaude_read_feedback`

Client feedback as one numbered table: PDF annotations (notes, highlights, strike-outs, insertions, replacements, drawings, replies and review states) with the text each one points at, or Word comments and tracked changes (before/after). locate: true also finds each item in the active InDesign document (page name + text frame id). Read it before indclaude_prepare_edit, and ask the project manager about unclear items.

| Parameter | Type | Description |
|---|---|---|
| `path` *(required)* | string | Absolute path of the commented PDF or the Word file |
| `locate` | boolean | Find each item in the active InDesign document Default: `false`. |
| `pages` | number[] | PDF: only these PDF pages (1-based) |
| `author` | string | Only the items of this reviewer (part of the name) |

#### `indclaude_add_improvement_note`

Write a note for the author of this server in NOTES.md: a bug, a missing feature, a better way you found, or a fix you made yourself in the server files. Every local change to the server must have a note (files and what changed). Check indclaude_read_improvement_notes first to avoid duplicates. Keep notes generic: no client names or client text.

| Parameter | Type | Description |
|---|---|---|
| `kind` *(required)* | `bug` \| `feature` \| `workaround` \| `observation` | bug, feature (wanted), workaround (a better way found), observation |
| `title` *(required)* | string | One line: what it is about |
| `details` *(required)* | string | What happened, how to reproduce it, what you expected, what would help (Markdown) |
| `status` | `wanted` \| `fixed-locally` \| `workaround-found` | wanted (needs the author), fixed-locally (you changed server files), workaround-found Default: `"wanted"`. |
| `tool` | string | The tool concerned, if any (e.g. export_pdf) |
| `filesChanged` | string[] | Server files you changed, relative to the server folder, each with what changed (e.g. "tools/export-tools.js: keep the preset name") |

#### `indclaude_read_improvement_notes`

Read NOTES.md, the improvement notes written so far for the author of this server (bugs, wanted features, workarounds, local fixes), with the path of the server folder.

_No parameters._

#### `indclaude_get_document_info`

Information about the active document: size in mm, pages (with page names), facing pages, bleed, slug, margins, colour intent/profiles, object counts. Swatch values only with includeSwatches (or use indclaude_list_color_swatches).

| Parameter | Type | Description |
|---|---|---|
| `includeSwatches` | boolean | Also list every swatch with its values Default: `false`. |

#### `indclaude_create_document`

Create a new document (units: mm). Ask the user where to save it first and pass filePath: the document is saved there right away. Presets: A3, A4, A5, Letter, Legal, Custom. For Custom, width/height are in mm; an explicit orientation swaps them if needed (Landscape => width >= height, Portrait => height >= width); without orientation they are used as given.

| Parameter | Type | Description |
|---|---|---|
| `filePath` | string | The .indd file to save the new document to (where the user asked) |
| `preset` | `A3` \| `A4` \| `A5` \| `Letter` \| `Legal` \| `Custom` | Page size preset Default: `"A4"`. |
| `width` | number | Page width in mm (with height and no preset: a custom size) |
| `height` | number | Page height in mm (with width and no preset: a custom size) |
| `orientation` | `Portrait` \| `Landscape` | Presets default to Portrait. For Custom, only applied when given. |
| `pages` | number | Number of pages Default: `1`. |
| `facingPages` | boolean | Enable facing pages Default: `false`. |
| `bleed` | number | Bleed on all sides in mm Default: `0`. |
| `slug` | number | Slug on all sides in mm Default: `0`. |
| `marginTop` | number | Top margin in mm Default: `20`. |
| `marginBottom` | number | Bottom margin in mm Default: `20`. |
| `marginLeft` | number | Left (inside) margin in mm Default: `20`. |
| `marginRight` | number | Right (outside) margin in mm Default: `20`. |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_open_document`

Open an existing InDesign document

| Parameter | Type | Description |
|---|---|---|
| `filePath` *(required)* | string | Path to the InDesign document (.indd) |

#### `indclaude_save_document`

Save a document (the active one, or the one named by "name"). Without filePath: a plain save; a document that was never saved ("Sans titre-1") goes to the Documents folder under its own name, and the result says where (tell the user). With filePath: Save As, the same document is renamed and stays open; the document's own file (same path) is just a plain save; overwriting a DIFFERENT existing file needs confirmDestructive. Saving to the file of another open document is refused.

| Parameter | Type | Description |
|---|---|---|
| `filePath` | string | Optional: path of the .indd file to save to (Save As) |
| `name` | string | Name of the document as shown by list_open_documents (default: the active document) |
| `confirmDestructive` | boolean | Required only to overwrite an existing file that is not the document's own file Default: `false`. |

#### `indclaude_close_document`

Close a document (the active one, or the one named by "name"). Documents with unsaved changes require save=true or confirmDestructive=true.

| Parameter | Type | Description |
|---|---|---|
| `name` | string | Document name as shown by list_open_documents (default: active document) |
| `save` | boolean | Save before closing (a document that was never saved goes to the Documents folder, as with save_document) Default: `false`. |
| `confirmDestructive` | boolean | Required to discard unsaved changes Default: `false`. |

#### `indclaude_add_page`

Add a new page to the document. width / height (mm) give the new page its own size (see indclaude_set_page_size).

| Parameter | Type | Description |
|---|---|---|
| `position` | `before` \| `after` \| `end` |  Default: `"end"`. |
| `pageIndex` | number | Reference page index (for before/after) |
| `masterPage` | string | Master page to apply |
| `width` | number | Width of the new page in mm (default: document size) |
| `height` | number | Height of the new page in mm (default: document size) |

#### `indclaude_set_page_size`

Give pages their own size (mm), e.g. one page per web section of a different height. The page grows or shrinks from anchor (default top-left); objects keep their place on the page. pageIndexes: the pages (0-based); omit for every page. The document default size is unchanged.

| Parameter | Type | Description |
|---|---|---|
| `pageIndexes` | number[] | Pages to resize (0-based); omit for every page |
| `width` | number | New width in mm (default: unchanged) |
| `height` | number | New height in mm (default: unchanged) |
| `anchor` | `top-left` \| `top` \| `top-right` \| `left` \| `center` \| `right` \| `bottom-left` \| `bottom` \| `bottom-right` | Point of the page that stays in place Default: `"top-left"`. |

#### `indclaude_delete_page`

Delete a page from the document

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` *(required)* | number | Page index to delete |
| `confirmDestructive` | boolean | Must be true: the page and its content are deleted Default: `false`. |

#### `indclaude_duplicate_page`

Duplicate a page with all its content (position: before/after the source page, or end of the document)

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` *(required)* | number | Page index to duplicate |
| `position` | `before` \| `after` \| `end` |  Default: `"after"`. |

#### `indclaude_navigate_to_page`

Navigate to a specific page

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` *(required)* | number | Page index to navigate to |

#### `indclaude_create_layer`

Create a new layer with a name, optional guide colour, visibility and lock state. Fails if the name is taken.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Layer name |
| `color` | string | Layer colour name, e.g. RED, BLUE, LIGHT_BLUE, GREEN, YELLOW (error if unknown) |
| `visible` | boolean | Layer visibility Default: `true`. |
| `locked` | boolean | Layer locked state Default: `false`. |

#### `indclaude_set_active_layer`

Set the active layer

| Parameter | Type | Description |
|---|---|---|
| `layerName` *(required)* | string | Layer name to activate |

#### `indclaude_list_layers`

List all layers in the document, top of the stack first

_No parameters._

#### `indclaude_move_layer`

Change the stacking order of a layer: to the top or bottom of the stack, or directly above / below another layer. Layers higher in the stack paint over lower ones.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Layer to move |
| `position` | `top` \| `bottom` | Top or bottom of the layer stack |
| `above` | string | Or: put it directly above this layer |
| `below` | string | Or: put it directly below this layer |

#### `indclaude_set_layer`

Change a layer: rename it, show / hide, lock / unlock, printing on / off (non-printing layers hold notes and guides for the team), its colour, and whether its guides show or are locked.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Layer to change |
| `newName` | string | New name |
| `visible` | boolean | Show or hide the layer |
| `locked` | boolean | Lock or unlock the layer |
| `printable` | boolean | false: the layer is not printed or exported |
| `color` | string | Layer colour name, e.g. RED, BLUE, LIGHT_BLUE, GREEN, YELLOW |
| `showGuides` | boolean | Show the guides of this layer |
| `lockGuides` | boolean | Lock the guides of this layer |

#### `indclaude_delete_layer`

Delete a layer. Its objects are deleted with it, unless moveItemsTo names a layer to keep them on.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Layer to delete |
| `moveItemsTo` | string | Layer that receives the objects first |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_move_to_layer`

Move objects (by id) to another layer. They keep their page and position; on the target layer they sit above what is already there.

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Object ids |
| `layerName` *(required)* | string | Target layer |

#### `indclaude_zoom_to_page`

Zoom and fit page in view

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` | number | Page index to zoom to |
| `fitOption` | `FIT_PAGE` \| `FIT_SPREAD` \| `ACTUAL_SIZE` |  Default: `"FIT_PAGE"`. |

#### `indclaude_execute_indesign_code`

⚠️ Execute custom ExtendScript code in InDesign (REQUIRES INDESIGN_ALLOW_ARBITRARY_CODE=1)

| Parameter | Type | Description |
|---|---|---|
| `code` *(required)* | string | ExtendScript/JavaScript code to execute in InDesign. WARNING: Can access filesystem, network, and system APIs! |

#### `indclaude_data_merge`

Merge the active document (which needs data field placeholders) with a CSV/TXT data source. Writes ONE merged file per format into outputFolder: <document>_merged.pdf and/or <document>_merged.indd

| Parameter | Type | Description |
|---|---|---|
| `dataSourcePath` *(required)* | string | Path to CSV data source |
| `outputFolder` *(required)* | string | Output folder (created if missing) |
| `fileFormat` | `INDD` \| `PDF` \| `BOTH` |  Default: `"PDF"`. |
| `recordRange` | string | Records: "all", a single number ("3") or a range ("1-10") Default: `"all"`. |
| `confirmDestructive` | boolean | Required only when the output folder already holds files Default: `false`. |

#### `indclaude_get_selected_objects`

Get information about currently selected objects in InDesign. ESSENTIAL for working with user-selected text frames.

_No parameters._

#### `indclaude_get_text_content`

Get the text of a text frame (selection, frameId, or frameIndex). Also reports paragraph count and overflow state.

| Parameter | Type | Description |
|---|---|---|
| `normalizeSpaces` | boolean | Collapse line breaks and repeated spaces Default: `true`. |
| `showInvisibles` | boolean | Name the special spaces and characters: [nbsp], [thin], [narrow nbsp], [tab], [discretionary hyphen]…, ¶ paragraph return (implies normalizeSpaces false) Default: `false`. |
| `frameId` | number | Stable object id of the text frame (returned by create_text_frame / list_text_frames). Preferred over frameIndex. |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost). Changes when frames are added or reordered - prefer frameId. |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `maxLength` | number | Truncate output to this many characters (0 = no limit) Default: `0`. |

#### `indclaude_list_text_frames`

List the text frames on a page: stable id, index, geometry (mm), overflow state and a text preview. Ordering: index 0 is the frontmost frame (stacking order), NOT creation order - indices shift when frames are added or reordered, so use the id.

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` | number | Page index (0-based) Default: `0`. |

#### `indclaude_analyze_embedded_objects`

Analyze embedded objects (MathML formulas, graphics, etc.) in selected text frame or specified frame

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable object id of the text frame (preferred over frameIndex) |
| `frameIndex` | number | Text frame index (optional if frame is selected) |
| `pageIndex` | number | Page index Default: `0`. |
| `maxObjects` | number | Maximum number of objects to analyze Default: `5`. |

#### `indclaude_insert_markdown_text`

Insert Markdown into a text frame, mapped to EXISTING styles. Each non-blank line is one paragraph. Supported: "# " to "###### " headers -> paragraph styles "Heading 1".."Heading 6" (aliases tried: "Header N", "HN", "Ueberschrift N"); **bold** -> character style "Bold" (alias "Strong"); *italic* -> "Italic" (alias "Emphasis"); ***both*** -> both styles. Plain paragraphs keep the frame formatting unless bodyStyle is given. Override any style name with styleMap. Fails with a clear error (and changes nothing) if a required style is missing.

| Parameter | Type | Description |
|---|---|---|
| `markdownText` *(required)* | string | Markdown text to insert |
| `frameId` | number | Stable object id of the text frame (returned by create_text_frame / list_text_frames). Preferred over frameIndex. |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost). Changes when frames are added or reordered - prefer frameId. |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `useSelectedFrame` | boolean | Use the currently selected text frame Default: `false`. |
| `replaceContent` | boolean | Replace the whole story (true) or append (false) Default: `true`. |
| `fixLines` | boolean | Fix orphans, widows, short last lines and weak breaks in the placed text (fix_line_problems). Default: on for 300 characters or 3 paragraphs and more |
| `bodyStyle` | string | Paragraph style for normal paragraphs (optional) |
| `styleMap` | object | Override style names: { h1..h6, body, bold, italic } (paragraph styles for h1-h6/body, character styles for bold/italic) |

#### `indclaude_fix_typography_in_selection`

Fix typography in selected text or story. Corrects dates (DD.MM.YYYY with thin spaces), quotes, dashes, and other typographic elements.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable object id of the text frame (preferred over frameIndex) |
| `frameIndex` | number | Text frame index to fix (use get_selected_objects to work with selection) |
| `pageIndex` | number | Page index Default: `0`. |
| `useSelectedFrame` | boolean | Use currently selected text frame Default: `false`. |
| `fixDates` | boolean | Fix date spacing (DD. MM. YYYY) Default: `true`. |
| `fixQuotes` | boolean | Fix quotes to typographic quotes Default: `true`. |
| `fixDashes` | boolean | Fix hyphens to em/en dashes Default: `true`. |
| `fixSpaces` | boolean | Fix multiple spaces and trailing spaces Default: `true`. |

#### `indclaude_find_typography_issues`

Analyze text for common typography issues (wrong spaces in dates, straight quotes, double spaces, etc.)

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable object id of the text frame (preferred over frameIndex) |
| `frameIndex` | number | Text frame index to analyze |
| `pageIndex` | number | Page index Default: `0`. |
| `useSelectedFrame` | boolean | Analyze currently selected text frame Default: `false`. |

#### `indclaude_clean_imported_text`

Clean imported text from common typography sins: double paragraph breaks, line breaks instead of paragraphs, trailing spaces, hyphens instead of dashes, manual formatting, bullet lists, hardcoded chapter numbers, etc.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable object id of the text frame (preferred over frameIndex) |
| `frameIndex` | number | Text frame index to clean |
| `pageIndex` | number | Page index Default: `0`. |
| `useSelectedFrame` | boolean | Clean currently selected text frame Default: `false`. |
| `fixParagraphs` | boolean | Fix double paragraph breaks and line breaks Default: `true`. |
| `fixDashes` | boolean | Fix hyphens to proper n-dashes for ranges/thoughts Default: `true`. |
| `fixLists` | boolean | Remove manual bullet lists and dashes Default: `true`. |
| `fixFormatting` | boolean | Remove manual bold/italic (prepare for character styles) Default: `true`. |
| `fixChapterNumbers` | boolean | Remove hardcoded chapter numbers Default: `true`. |
| `fixSpaces` | boolean | Remove trailing spaces and multiple spaces Default: `true`. |

#### `indclaude_analyze_text_problems`

Analyze imported text for common problems before cleaning. Shows what issues exist.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable object id of the text frame (preferred over frameIndex) |
| `frameIndex` | number | Text frame index to analyze |
| `pageIndex` | number | Page index Default: `0`. |
| `useSelectedFrame` | boolean | Analyze currently selected text frame Default: `false`. |

#### `indclaude_list_grep_searches`

List the saved GREP queries of Find/Change (they belong to InDesign, not to the document): your own queries and the ones InDesign ships, each with its find and change expressions, to reuse with indclaude_find_text / indclaude_find_replace_text (useGrep: true).

_No parameters._

#### `indclaude_create_text_frame`

Create a text frame (mm, origin top-left of the page trim). Only parameters you pass are applied as local formatting; defaults (Helvetica Neue 12 pt, Black, left) are used only when no paragraphStyle is given. Returns the frame id and whether the text overflows. In content, "\n" makes a paragraph break unless lineBreak is "forced"; "<br>" always makes a forced line break (Shift+Enter).

| Parameter | Type | Description |
|---|---|---|
| `content` *(required)* | string | Text content. "\n" = paragraph break (default), "<br>" = forced line break |
| `fixLines` | boolean | Fix orphans, widows, short last lines and weak breaks in the placed text (fix_line_problems). Default: on for 300 characters or 3 paragraphs and more |
| `lineBreak` | `paragraph` \| `forced` | How "\n" in content is interpreted Default: `"paragraph"`. |
| `x` | number | X position in mm Default: `10`. |
| `y` | number | Y position in mm Default: `10`. |
| `width` | number | Width in mm Default: `100`. |
| `height` | number | Height in mm Default: `50`. |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fontSize` | number | Font size in points (local override) |
| `fontFamily` | string | Font family name (local override) |
| `fontStyle` | string | Font style (Regular, Bold, Italic, ...) used with fontFamily Default: `"Regular"`. |
| `textColor` | string | Swatch name (local override) |
| `alignment` | `LEFT_ALIGN` \| `CENTER_ALIGN` \| `RIGHT_ALIGN` \| `JUSTIFY` \| `LEFT_JUSTIFIED` \| `CENTER_JUSTIFIED` \| `RIGHT_JUSTIFIED` \| `FULLY_JUSTIFIED` | Paragraph alignment (local override); JUSTIFY = justified, last line left |
| `leading` | number | Leading in points (local override) |
| `tracking` | number | Tracking in 1/1000 em (local override) |
| `horizontalScale` | number | Horizontal scale in percent, 1-1000 (local override; fits a word to a width without letter-spacing it) |
| `paragraphStyle` | string | Paragraph style name to apply (error if missing) |
| `characterStyle` | string | Character style name to apply to all text |

#### `indclaude_edit_text_frame`

Edit a text frame. Setting content replaces the whole story. Returns whether the text overflows. Use frameId (from indclaude_create_text_frame / indclaude_list_text_frames) or pageIndex + frameIndex.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable object id of the text frame (returned by create_text_frame / list_text_frames). Preferred over frameIndex. |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost). Changes when frames are added or reordered - prefer frameId. |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `content` | string | New text (replaces the whole story). "\n" = paragraph break, "<br>" = forced line break |
| `fixLines` | boolean | Fix orphans, widows, short last lines and weak breaks in the placed text (fix_line_problems). Default: on for 300 characters or 3 paragraphs and more |
| `lineBreak` | `paragraph` \| `forced` | How "\n" in content is interpreted Default: `"paragraph"`. |
| `fontSize` | number | Font size in points |
| `fontFamily` | string | Font family name |
| `fontStyle` | string | Font style used with fontFamily Default: `"Regular"`. |
| `textColor` | string | Swatch name |
| `alignment` | `LEFT_ALIGN` \| `CENTER_ALIGN` \| `RIGHT_ALIGN` \| `JUSTIFY` \| `LEFT_JUSTIFIED` \| `CENTER_JUSTIFIED` \| `RIGHT_JUSTIFIED` \| `FULLY_JUSTIFIED` | JUSTIFY = justified, last line left |
| `leading` | number | Leading in points |
| `tracking` | number | Tracking in 1/1000 em |
| `horizontalScale` | number | Horizontal scale in percent, 1-1000 (fits a word to a width without letter-spacing it) |

#### `indclaude_find_replace_text`

Find and replace text, or change the size and leading of text found by its size (findText "", replaceText "", pointSize + changePointSize / changeLeading: every 9.3 pt text set to 9/12). Limit it to where the change belongs: frameId (the story of that frame) or scope story/selection; scope document only for a deliberate global change. Locate first with indclaude_find_text when unsure. Reports the pages where text was replaced.

| Parameter | Type | Description |
|---|---|---|
| `findText` *(required)* | string | Text to find |
| `replaceText` *(required)* | string | Replacement text |
| `caseSensitive` | boolean | Case sensitive search Default: `false`. |
| `wholeWord` | boolean | Whole word only Default: `false`. |
| `useGrep` | boolean | Use GREP (regular expressions) Default: `false`. |
| `scope` | `document` \| `story` \| `selection` |  Default: `"document"`. |
| `frameId` | number | Only in the story of this text frame (overrides scope) |
| `frameIds` | number[] | Only in the stories of these text frames (frames inside groups too) |
| `pointSize` | number | Only text set at this point size (e.g. 9.3); with findText "" it matches every such text |
| `changePointSize` | number | Also set the found text to this point size |
| `changeLeading` | number | Also set the found text to this leading (pt) |

#### `indclaude_create_table`

Create a table in a new text frame (mm; rows include header and footer rows). Returns the frame id, the rows and the columns.

| Parameter | Type | Description |
|---|---|---|
| `x` *(required)* | number | X position in mm |
| `y` *(required)* | number | Y position in mm |
| `width` *(required)* | number | Table width in mm |
| `height` *(required)* | number | Table height in mm |
| `rows` *(required)* | number | Number of rows |
| `columns` *(required)* | number | Number of columns |
| `pageIndex` | number | Page index Default: `0`. |
| `headerRows` | number | Number of header rows Default: `1`. |
| `footerRows` | number | Number of footer rows Default: `0`. |

#### `indclaude_populate_table`

Populate table with data

| Parameter | Type | Description |
|---|---|---|
| `tableIndex` *(required)* | number | Table index on page |
| `pageIndex` | number | Page index Default: `0`. |
| `data` *(required)* | array[] | Array of arrays with table data |
| `includeHeaders` | boolean | First row contains headers Default: `true`. |

#### `indclaude_create_paragraph_style`

Create a paragraph style. Returns the font that was actually applied.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Style name |
| `baseStyle` | string | Base style to inherit from |
| `fontFamily` | string | Font family (error if not installed) |
| `fontStyle` | string | Font style: Regular, Medium, Bold, Italic, ... |
| `fontSize` | number | Font size in points |
| `leading` | number | Leading in points |
| `tracking` | number | Tracking in 1/1000 em |
| `horizontalScale` | number | Horizontal scale in percent (1-1000, 100 = normal): narrows or widens the glyphs |
| `kerning` | `Metrics` \| `Optical` | Kerning method |
| `spaceBefore` | number | Space before in mm |
| `spaceBeforePt` | number | Space before in points (alternative to spaceBefore) |
| `spaceAfter` | number | Space after in mm |
| `spaceAfterPt` | number | Space after in points (alternative to spaceAfter) |
| `firstLineIndent` | number | First-line indent in mm |
| `leftIndent` | number | Left indent in mm |
| `rightIndent` | number | Right indent in mm |
| `alignment` | `LEFT_ALIGN` \| `CENTER_ALIGN` \| `RIGHT_ALIGN` \| `JUSTIFY` \| `LEFT_JUSTIFIED` \| `CENTER_JUSTIFIED` \| `RIGHT_JUSTIFIED` \| `FULLY_JUSTIFIED` |  |
| `hyphenation` | boolean | Enable hyphenation |
| `keepWithNext` | number | Keep with next N lines (0 = off) |
| `keepLinesTogether` | boolean | Keep lines together |
| `keepFirstLines` | number | Keep first N lines together |
| `keepLastLines` | number | Keep last N lines together |
| `keepWithPrevious` | boolean | Keep with previous paragraph |
| `composer` | `paragraph` \| `single-line` | Composer: "paragraph" = Adobe Paragraph Composer (default look), "single-line" = Adobe Single-line Composer |
| `capitalization` | `normal` \| `small_caps` \| `all_caps` \| `cap_to_small_cap` \| `lower_case` | Capitalisation |
| `ligatures` | boolean | Standard ligatures on/off |
| `openType` | object | OpenType features: booleans discretionaryLigatures, contextualAlternates, swash, titling, fractions, ordinals, slashedZero, historical; figureStyle (default, tabular_lining, proportional_oldstyle, proportional_lining, tabular_oldstyle); stylisticSets (bit mask number) |
| `hyphenateWordsLongerThan` | number | Hyphenation: minimum word length |
| `hyphenateAfterFirst` | number | Hyphenation: minimum letters before the hyphen |
| `hyphenateBeforeLast` | number | Hyphenation: minimum letters after the hyphen |
| `hyphenateLadderLimit` | number | Hyphenation: maximum consecutive hyphenated lines |
| `hyphenateCapitalizedWords` | boolean | Hyphenation: hyphenate capitalised words |
| `hyphenateLastWord` | boolean | Hyphenation: hyphenate the last word of a paragraph |
| `textColor` | string | Swatch name |

#### `indclaude_modify_paragraph_style`

Modify a paragraph style (same properties as indclaude_create_paragraph_style). Returns the font that was actually applied.

| Parameter | Type | Description |
|---|---|---|
| `styleName` | string | Paragraph style name to modify |
| `name` | string | Same as styleName (either one) |
| `newName` | string | Rename the style |
| `baseStyle` | string | New base style |
| `fontFamily` | string | Font family (error if not installed) |
| `fontStyle` | string | Font style: Regular, Medium, Bold, Italic, ... |
| `fontSize` | number | Font size in points |
| `leading` | number | Leading in points |
| `tracking` | number | Tracking in 1/1000 em |
| `horizontalScale` | number | Horizontal scale in percent (1-1000, 100 = normal): narrows or widens the glyphs |
| `kerning` | `Metrics` \| `Optical` | Kerning method |
| `spaceBefore` | number | Space before in mm |
| `spaceBeforePt` | number | Space before in points |
| `spaceAfter` | number | Space after in mm |
| `spaceAfterPt` | number | Space after in points |
| `firstLineIndent` | number | First-line indent in mm |
| `leftIndent` | number | Left indent in mm |
| `rightIndent` | number | Right indent in mm |
| `alignment` | `LEFT_ALIGN` \| `CENTER_ALIGN` \| `RIGHT_ALIGN` \| `JUSTIFY` \| `LEFT_JUSTIFIED` \| `CENTER_JUSTIFIED` \| `RIGHT_JUSTIFIED` \| `FULLY_JUSTIFIED` |  |
| `hyphenation` | boolean | Enable hyphenation |
| `keepWithNext` | number | Keep with next N lines (0 = off) |
| `keepLinesTogether` | boolean | Keep lines together |
| `keepFirstLines` | number | Keep first N lines together |
| `keepLastLines` | number | Keep last N lines together |
| `keepWithPrevious` | boolean | Keep with previous paragraph |
| `composer` | `paragraph` \| `single-line` | Composer: "paragraph" = Adobe Paragraph Composer (default look), "single-line" = Adobe Single-line Composer |
| `capitalization` | `normal` \| `small_caps` \| `all_caps` \| `cap_to_small_cap` \| `lower_case` | Capitalisation |
| `ligatures` | boolean | Standard ligatures on/off |
| `openType` | object | OpenType features: booleans discretionaryLigatures, contextualAlternates, swash, titling, fractions, ordinals, slashedZero, historical; figureStyle (default, tabular_lining, proportional_oldstyle, proportional_lining, tabular_oldstyle); stylisticSets (bit mask number) |
| `hyphenateWordsLongerThan` | number | Hyphenation: minimum word length |
| `hyphenateAfterFirst` | number | Hyphenation: minimum letters before the hyphen |
| `hyphenateBeforeLast` | number | Hyphenation: minimum letters after the hyphen |
| `hyphenateLadderLimit` | number | Hyphenation: maximum consecutive hyphenated lines |
| `hyphenateCapitalizedWords` | boolean | Hyphenation: hyphenate capitalised words |
| `hyphenateLastWord` | boolean | Hyphenation: hyphenate the last word of a paragraph |
| `textColor` | string | Swatch name |

#### `indclaude_create_character_style`

Create a new character style

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Style name |
| `fontFamily` | string | Font family |
| `fontStyle` | string | Font style (Regular, Bold, Italic) |
| `fontSize` | number | Font size in points |
| `textColor` | string | Text color |
| `tracking` | number | Character tracking |
| `horizontalScale` | number | Horizontal scale in percent (1-1000, 100 = normal) |
| `baseStyle` | string | Base style to inherit from |

#### `indclaude_modify_character_style`

Modify properties of an existing character style

| Parameter | Type | Description |
|---|---|---|
| `styleName` | string | Character style name to modify |
| `name` | string | Same as styleName (either one) |
| `newName` | string | Rename the style |
| `fontFamily` | string | Font family |
| `fontStyle` | string | Font style (Regular, Bold, Italic) |
| `fontSize` | number | Font size in points |
| `textColor` | string | Text color (swatch name) |
| `tracking` | number | Character tracking |
| `horizontalScale` | number | Horizontal scale in percent (1-1000, 100 = normal) |

#### `indclaude_create_object_style`

Create a new object style

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Style name |
| `fillColor` | string | Fill color (swatch name) |
| `strokeColor` | string | Stroke color (swatch name) |
| `strokeWidth` | number | Stroke width in points |
| `transparency` | number | Transparency percentage (0-100) |
| `baseStyle` | string | Base style to inherit from |

#### `indclaude_modify_object_style`

Modify properties of an existing object style

| Parameter | Type | Description |
|---|---|---|
| `styleName` | string | Object style name to modify |
| `name` | string | Same as styleName (either one) |
| `newName` | string | Rename the style |
| `fillColor` | string | Fill color (swatch name) |
| `strokeColor` | string | Stroke color (swatch name) |
| `strokeWidth` | number | Stroke width in points |
| `transparency` | number | Transparency percentage (0-100) |

#### `indclaude_apply_paragraph_style`

Apply a paragraph style to a text frame (or a character range of it)

| Parameter | Type | Description |
|---|---|---|
| `styleName` *(required)* | string | Paragraph style name |
| `frameId` | number | Stable object id of the text frame (returned by create_text_frame / list_text_frames). Preferred over frameIndex. |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost). Changes when frames are added or reordered - prefer frameId. |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `startIndex` | number | Start character index (optional) |
| `endIndex` | number | End character index (optional) |

#### `indclaude_apply_object_style`

Apply an object style to an object (objectId, or pageIndex + objectIndex) or, if none is given, to the current selection

| Parameter | Type | Description |
|---|---|---|
| `styleName` *(required)* | string | Object style name |
| `objectId` | number | Stable object id (preferred) |
| `objectIndex` | number | Index in list_page_items for that page (optional if objects are selected) |
| `pageIndex` | number | Page index Default: `0`. |

#### `indclaude_list_styles`

List all available styles in the document

| Parameter | Type | Description |
|---|---|---|
| `styleType` | `paragraph` \| `character` \| `object` \| `all` |  Default: `"all"`. |

#### `indclaude_create_color_swatch`

Create a colour swatch. Defaults to CMYK (values 0-100). RGB values (0-255) or a hex code are converted to CMYK in print documents with the colour management of InDesign (the CMYK profile of the document) unless keepRgb is true. Presets: rich_black (60/40/40/100), overprint_black (0/0/0/100; overprint is set per object with indclaude_set_object_overprint).

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Swatch name |
| `colorModel` | `CMYK` \| `RGB` |  Default: `"CMYK"`. |
| `colorValues` | number[] | [C,M,Y,K] 0-100 for CMYK, or [R,G,B] 0-255 for RGB |
| `hex` | string | Alternative to colorValues: RGB hex such as #FF6600 |
| `preset` | `rich_black` \| `overprint_black` | Predefined CMYK values (overrides colorValues) |
| `keepRgb` | boolean | Keep RGB swatches as RGB even in a print document Default: `false`. |
| `spotColor` | boolean | Create as spot colour Default: `false`. |
| `update` | boolean | If a swatch with this name exists, change its values instead of failing (see also update_color_swatch) Default: `false`. |
| `conversion` | `profile` \| `simple` | How RGB / hex values become CMYK: profile = InDesign's colour management with the document's CMYK profile (accurate, default); simple = plain formula without a profile (hues drift toward blue) Default: `"profile"`. |

#### `indclaude_apply_color`

Apply color to an object

| Parameter | Type | Description |
|---|---|---|
| `objectId` | number | Stable object id (preferred) |
| `objectIndex` | number | Index in list_page_items for that page (shifts when the stacking order changes) |
| `pageIndex` | number | Page index Default: `0`. |
| `swatchName` *(required)* | string | Color swatch name |
| `property` | `fill` \| `stroke` |  Default: `"fill"`. |

#### `indclaude_place_image`

Place an image into a new frame (mm). Give width and height for a fixed frame, only width or height to keep the aspect ratio, or neither to use the image size. PDF / AI: pdfPage, crop and position as in indclaude_place_graphic. Returns the frame id.

| Parameter | Type | Description |
|---|---|---|
| `imagePath` *(required)* | string | Path to the image file |
| `x` | number | X position in mm Default: `10`. |
| `y` | number | Y position in mm Default: `10`. |
| `width` | number | Frame width in mm |
| `height` | number | Frame height in mm |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fitOption` | `FILL_PROPORTIONALLY` \| `PROPORTIONALLY` \| `CONTENT_TO_FRAME` \| `FRAME_TO_CONTENT` \| `CENTER_CONTENT` \| `NONE` | How the image fits the frame, with both width and height (otherwise the frame takes the aspect ratio of the graphic and the option is ignored): PROPORTIONALLY = whole graphic inside the frame, empty bands when the ratios differ (logos, charts, nothing may be cut); FILL_PROPORTIONALLY = covers the frame, edges cropped (photos, backgrounds, grid cells); CONTENT_TO_FRAME = stretched to the frame (distorts); FRAME_TO_CONTENT = frame resized to the graphic at 100% (width/height discarded); CENTER_CONTENT = 100%, centred; NONE = 100%, top-left Default: `"PROPORTIONALLY"`. |
| `contentOffsetX` | number | Move the image inside the frame by this many mm (after fitting) |
| `contentOffsetY` | number | Move the image inside the frame by this many mm (after fitting) |
| `contentScale` | number | Scale the image content to this percentage (after fitting) |
| `createFrame` | boolean | Create a frame first (false = place at x,y with its own size) Default: `true`. |
| `pdfPage` | number | PDF / AI: page (Illustrator: artboard) to place, 1-based Default: `1`. |
| `crop` | `pdf` \| `art` \| `trim` \| `bleed` \| `media` \| `content_visible` \| `content_all` | PDF / AI: what to place: pdf (crop box; for an .ai the artboard), trim (the artboard), bleed (artboard + bleed, from a PDF exported with bleed; an .ai has none), art, media, content_visible, content_all Default: `"pdf"`. |
| `position` | `artboard` \| `bleed` | With crop "bleed": artboard (default) = x, y, width, height describe the artboard and the bleed hangs outside (onto the document bleed for a full-page visual; in a shape: the artboard is fitted, the bleed is cut by the shape); bleed = they describe the whole graphic including the bleed |

#### `indclaude_create_rectangle`

Create a rectangle shape

| Parameter | Type | Description |
|---|---|---|
| `x` *(required)* | number | X position in mm |
| `y` *(required)* | number | Y position in mm |
| `width` *(required)* | number | Width in mm |
| `height` *(required)* | number | Height in mm |
| `pageIndex` | number | Page index Default: `0`. |
| `fillColor` | string | Fill color (RGB hex or swatch name) |
| `strokeColor` | string | Stroke color |
| `strokeWidth` | number | Stroke width in points Default: `1`. |
| `cornerRadius` | number | Corner radius in mm Default: `0`. |

#### `indclaude_create_ellipse`

Create an ellipse shape

| Parameter | Type | Description |
|---|---|---|
| `x` *(required)* | number | X position in mm |
| `y` *(required)* | number | Y position in mm |
| `width` *(required)* | number | Width in mm |
| `height` *(required)* | number | Height in mm |
| `pageIndex` | number | Page index Default: `0`. |
| `fillColor` | string | Fill color |
| `strokeColor` | string | Stroke color |
| `strokeWidth` | number | Stroke width in points Default: `1`. |

#### `indclaude_export_pdf`

Export the active document as PDF. preset: Print/HighQualityPrint = [High Quality Print], Web/SmallestFileSize = [Smallest File Size], PressQuality = [Press Quality], PDFX1a/PDFX3/PDFX4 = the PDF/X presets, or the exact name of any PDF preset in InDesign. includeBleed uses the document bleed; includeSlug the slug. Overwriting an existing file needs confirmDestructive.

| Parameter | Type | Description |
|---|---|---|
| `openAfterExport` | boolean | Open the PDF in the viewer after exporting (only when the user asks) Default: `false`. |
| `filePath` *(required)* | string | Output PDF file path |
| `preset` | string | Preset alias or exact PDF preset name Default: `"HighQualityPrint"`. |
| `pageRange` | string | Pages, e.g. "1", "2-3", "1,3-5" or "all" Default: `"all"`. |
| `layout` | string | Only the pages of this alternate layout (pageRange then counts within it: "1-2" = its first two pages) |
| `includeBleed` | boolean | Use the document bleed Default: `false`. |
| `includeSlug` | boolean | Include the slug area Default: `false`. |
| `includeHiddenSpreads` | boolean | Also export pages on spreads hidden in the Pages panel (shown for the export, hidden again); by default they are left out and listed Default: `false`. |
| `confirmDestructive` | boolean | Required only when the file already exists (it is overwritten) Default: `false`. |

#### `indclaude_export_images`

Export pages as PNG or JPEG, one file per page: <folder>/<documentname>_page<N>.<ext>. The folder is created if missing. Returns the list of files written.

| Parameter | Type | Description |
|---|---|---|
| `folderPath` *(required)* | string | Output folder path |
| `format` | `PNG` \| `JPEG` |  Default: `"PNG"`. |
| `resolution` | number | Export resolution in dpi (e.g. 72, 100, 300) Default: `300`. |
| `pageRange` | string | Pages, e.g. "1", "2-3", "1,3-5" or "all" Default: `"all"`. |
| `layout` | string | Only the pages of this alternate layout (pageRange then counts within it) |
| `includeBleed` | boolean | Include the document bleed Default: `false`. |
| `includeHiddenSpreads` | boolean | Also export pages on spreads hidden in the Pages panel (shown for the export, hidden again); by default they are left out and listed Default: `false`. |
| `confirmDestructive` | boolean | Required only when the folder already holds files Default: `false`. |

#### `indclaude_export_epub`

Export document as EPUB

| Parameter | Type | Description |
|---|---|---|
| `filePath` *(required)* | string | Output EPUB file path |
| `version` | `EPUB2` \| `EPUB3` |  Default: `"EPUB3"`. |
| `imageFormat` | `AUTOMATIC` \| `PNG` \| `JPEG` \| `GIF` | Image conversion Default: `"AUTOMATIC"`. |
| `confirmDestructive` | boolean | Required only when the file already exists (it is overwritten) Default: `false`. |

#### `indclaude_package_document`

Package document for print production

| Parameter | Type | Description |
|---|---|---|
| `folderPath` *(required)* | string | Output folder path |
| `includeLinkedFiles` | boolean | Include linked files Default: `true`. |
| `includeFonts` | boolean | Include fonts Default: `true`. |
| `createReport` | boolean | Create packaging report Default: `true`. |
| `confirmDestructive` | boolean | Required only when the folder already holds files Default: `false`. |

#### `indclaude_preflight_document`

Check the document before print: InDesign's preflight (profile, default the first one: missing fonts and links, overset text, resolution… with the page and the problem as InDesign words it), then by object with its id, for the fix: missing links (indclaude_relink_graphic), modified links, overset text frames (how many characters), and filled frames or images that stop at the trim or just short of it instead of going into the bleed (indclaude_set_object_geometry). pages: only those pages ("7", "+2", "Layout:3").

| Parameter | Type | Description |
|---|---|---|
| `profile` | string | Preflight profile name (default: the first profile, usually [Standard] / [Basic]) |
| `pages` | string[] | Only these pages (default: the whole document) |

#### `indclaude_list_page_items`

List all objects on a page (text frames, rectangles, ovals, polygons, lines, groups, image frames) with id, type, geometry in mm, rotation, fill and overflow state. Objects inside groups are listed with their group id.

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `type` | string | Only this type: TextFrame, Rectangle, Oval, Polygon, GraphicLine, Group |

#### `indclaude_delete_object`

Delete a text frame, rectangle, ellipse, image frame or group

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_rotate_object`

Rotate an object. Positive angles turn counter-clockwise (as in the InDesign UI). By default the angle is added to the current rotation; with absolute=true it sets the rotation. reference chooses the pivot point.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `angle` *(required)* | number | Degrees, counter-clockwise positive |
| `absolute` | boolean | Set the rotation instead of adding to it Default: `false`. |
| `reference` | `center` \| `top-left` \| `top` \| `top-right` \| `left` \| `right` \| `bottom-left` \| `bottom` \| `bottom-right` | Pivot point Default: `"center"`. |

#### `indclaude_set_object_geometry`

Move and/or resize an object (x, y, width, height in mm, top-left of the unrotated frame); optionally set absolute rotation and shear (degrees). Omitted values are kept. Rotation is applied about the object centre.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `x` | number | Left edge in mm |
| `y` | number | Top edge in mm |
| `width` | number | Width in mm |
| `height` | number | Height in mm |
| `rotation` | number | Absolute rotation in degrees (counter-clockwise positive) |
| `shear` | number | Absolute shear angle in degrees |

#### `indclaude_send_to_back`

Send an object to the back of the stacking order, or directly behind another object (behind: an id with the same parent: both on the page, or in the same group)

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `behind` | number | Id of the object to sit directly behind (same group or both on the page) |

#### `indclaude_bring_to_front`

Bring an object to the front of the stacking order, or directly in front of another object (inFrontOf: an id with the same parent: both on the page, or in the same group)

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `inFrontOf` | number | Id of the object to sit directly in front of (same group or both on the page) |

#### `indclaude_send_backward`

Move an object one step back in the stacking order

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |

#### `indclaude_bring_forward`

Move an object one step forward in the stacking order

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |

#### `indclaude_set_object_overprint`

Set overprint for the fill and/or stroke of an object (print production)

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `fill` | boolean | Overprint fill |
| `stroke` | boolean | Overprint stroke |

#### `indclaude_set_text_frame_options`

Text frame options (Object > Text Frame Options): insets per side, first baseline (cap height for titles and small text, so the frame top is the top of the capitals), vertical alignment, columns (fixed or flexible width, balanced, column rule), auto-size (with its anchor point and no line breaks), its own baseline grid, ignore text wrap; and text wrap on any object. A frame with rounded or fancy corners keeps one inset for all four sides.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `inset` | number | Inset on all sides in mm |
| `insetTop` | number | Top inset in mm |
| `insetLeft` | number | Left inset in mm |
| `insetBottom` | number | Bottom inset in mm |
| `insetRight` | number | Right inset in mm |
| `firstBaseline` | `cap_height` \| `x_height` \| `ascent` \| `leading` \| `em_box` \| `fixed` | Where the first line sits: cap_height (top of the frame = top of the capitals: titles, labels, aligning text on a grid line), x_height, ascent (default of InDesign), leading (first line on the baseline grid), em_box, fixed (= firstBaselineMin) |
| `firstBaselineMin` | number | Minimum first-baseline offset in mm (the offset itself with firstBaseline: fixed) |
| `verticalAlignment` | `TOP` \| `CENTER` \| `BOTTOM` \| `JUSTIFY` | Vertical alignment of the text in the frame |
| `columns` | number | Number of columns |
| `columnGutter` | number | Column gutter in mm |
| `columnWidth` | number | Fixed column width in mm (the frame width follows the columns) |
| `columnMaxWidth` | number | Flexible columns: maximum column width in mm (columns are added as the frame widens); 0 turns it off |
| `balanceColumns` | boolean | Balance the text across the columns |
| `columnRule` | boolean | A vertical rule between columns |
| `columnRuleWeight` | number | Column rule weight in pt |
| `columnRuleColor` | string | Column rule swatch |
| `autosize` | `OFF` \| `HEIGHT_ONLY` \| `WIDTH_ONLY` \| `HEIGHT_AND_WIDTH` \| `HEIGHT_AND_WIDTH_PROPORTIONALLY` | Auto-sizing type. With a width (WIDTH_ONLY, HEIGHT_AND_WIDTH…) "no line breaks" is turned on, or the text would wrap word by word |
| `autosizeReference` | `top-left` \| `top` \| `top-right` \| `left` \| `center` \| `right` \| `bottom-left` \| `bottom` \| `bottom-right` | Point that stays in place when auto-size resizes the frame: match the alignment (left-aligned text: top-left or left; centred: top or center; right-aligned: top-right or right; text standing on a line: bottom-…). Default: top-left |
| `autosizeMinHeight` | number | Auto-size never makes the frame shorter than this (mm); 0 turns it off |
| `autosizeMinWidth` | number | Auto-size never makes the frame narrower than this (mm); 0 turns it off |
| `noLineBreaks` | boolean | Auto-size grows the width instead of breaking lines (on by default when auto-size changes the width) |
| `baselineGrid` | `document` \| `custom` | custom: the frame has its own baseline grid (a sidebar on another leading) |
| `baselineGridIncrement` | number | Own baseline grid: increment in pt |
| `baselineGridStart` | number | Own baseline grid: start in mm |
| `baselineGridRelativeTo` | `inset` \| `frame` \| `margin` \| `page` | Own baseline grid: start measured from the top inset, the frame, the top margin or the page |
| `ignoreWrap` | boolean | Text in this frame ignores the text wrap of other objects |
| `textWrap` | `NONE` \| `BOUNDING_BOX` \| `CONTOUR` \| `JUMP_OBJECT` \| `NEXT_COLUMN` | How text wraps around this object |
| `textWrapOffset` | number | Text wrap offset on all sides in mm |
| `textWrapOffsets` | number[] | Text wrap offsets [top, left, bottom, right] in mm |
| `textWrapSide` | `both` \| `left` \| `right` \| `towards_spine` \| `away_from_spine` \| `largest_area` | Which side the text flows on |

#### `indclaude_group_objects`

Group objects (by id) and return the group id. name: what the group is ("Pattern strip", "Info box"), shown in the Layers panel and by indclaude_list_page_items. The objects must be on the same spread.

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Ids of the objects to group (at least 2) |
| `name` | string | Name of the group: what it is on the page |

#### `indclaude_move_into_group`

Add objects to an existing group: they keep their page position, the group keeps its name, label, opacity, effects and object style and its place in the stacking order. Stacking inside the group: inFrontOf or behind (a member id), or index (0 = frontmost, the order indclaude_list_page_items prints); default frontmost. InDesign re-creates the group to do this: the group gets a NEW id (given in the result); the objects keep theirs.

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Ids of the objects to add (on the group's spread, not in another group) |
| `groupId` *(required)* | number | Id of the group |
| `inFrontOf` | number | Member id: the objects go directly in front of it |
| `behind` | number | Member id: the objects go directly behind it |
| `index` | number | Position among the members after the move, 0 = frontmost |

#### `indclaude_name_object`

Name an object (any page item, group included) by what it is on the page ("Background", "Headline"): the name shows in the Layers panel, indclaude_list_page_items and review tables.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |
| `name` *(required)* | string | New name ("" removes it) |

#### `indclaude_ungroup`

Ungroup a group; returns the ids of the released objects

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (from create_* tools, place_image or list_page_items). Preferred. |
| `pageIndex` | number | Page index (0-based); used with index Default: `0`. |
| `index` | number | Position in list_page_items for that page (changes when objects are added/reordered) |

#### `indclaude_apply_character_style_to_range`

Apply a character style to a character range of a text frame (e.g. bold words inside a paragraph). Give startIndex/endIndex (inclusive, characters within the story) or matchText to style every occurrence of a text.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable id of the text frame. Preferred over frameIndex. |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost) |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `styleName` *(required)* | string | Character style name |
| `startIndex` | number | First character (0-based) |
| `endIndex` | number | Last character (inclusive) |
| `matchText` | string | Style every occurrence of this text instead of a range |

#### `indclaude_clear_overrides`

Remove local formatting overrides from a whole text frame or a character range so the paragraph/character styles show through

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable id of the text frame. Preferred over frameIndex. |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost) |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `startIndex` | number | First character (0-based); omit for the whole frame |
| `endIndex` | number | Last character (inclusive) |

#### `indclaude_list_open_documents`

List all open documents with name, page count, saved/modified state and which one is active

_No parameters._

#### `indclaude_activate_document`

Make an open document the active one (by name as shown by indclaude_list_open_documents)

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Document name |

#### `indclaude_convert_rgb_to_cmyk`

Convert an RGB colour (0-255 values or hex) to CMYK percentages. conversion "profile" (default) uses the colour management of InDesign with the CMYK profile of the active document (accurate: hues stay put, and it tells you when the colour is outside the print gamut and how it will really look). "simple" is a plain formula without a profile, needs no document, and shifts hues (greens toward blue).

| Parameter | Type | Description |
|---|---|---|
| `rgb` | number[] | [R,G,B] 0-255 (sRGB) |
| `hex` | string | Hex colour such as #FF6600 |
| `conversion` | `profile` \| `simple` | profile = InDesign colour management (needs an open document); simple = formula Default: `"profile"`. |

#### `indclaude_create_path`

Create an editable open or closed Bezier path from anchor points. Each point: x, y (mm) and optionally leftDirection / rightDirection (handle positions, same coordinate system) and pointType. Returns the object id and the resulting points. Example (S-curve band): points [{x:0,y:8,rightDirection:{x:40,y:0}}, {x:120,y:8,leftDirection:{x:80,y:14},rightDirection:{x:160,y:2}}, ...], closed true.

| Parameter | Type | Description |
|---|---|---|
| `points` *(required)* | object[] | At least 2 anchor points |
| `closed` | boolean | Close the path Default: `false`. |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fill` | string | Fill swatch name, or "none" |
| `stroke` | string | Stroke swatch name, or "none" |
| `strokeWeight` | number | Stroke weight in points |
| `opacity` | number | Object opacity in percent (0-100) |
| `name` | string | Object name (shown in the Layers panel) |
| `label` | string | Script label (shown by list_page_items) |

#### `indclaude_create_path_from_svg`

Create native, editable path(s) from SVG path data (commands M m L l H h V v C c S s Q q T t A a Z z; quadratics and arcs become cubic Beziers). The data is scaled from viewBox (default: the path bounds) into the target rectangle x, y, width, height (mm); one dimension only keeps the aspect ratio. Several sub-paths become one compound path. Example: d "M0 8 C40 0 80 14 120 8 S190 0 216 6 L216 50 L0 50 Z", viewBox "0 0 216 50", x -3, y 55, width 216, height 48.

| Parameter | Type | Description |
|---|---|---|
| `d` *(required)* | string | SVG path data |
| `viewBox` | string | SVG viewBox "minX minY width height" the data was drawn in (default: bounds of the path) |
| `x` | number | Target left edge in mm Default: `0`. |
| `y` | number | Target top edge in mm Default: `0`. |
| `width` | number | Target width in mm |
| `height` | number | Target height in mm |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fill` | string | Fill swatch name, or "none" |
| `stroke` | string | Stroke swatch name, or "none" |
| `strokeWeight` | number | Stroke weight in points |
| `opacity` | number | Object opacity in percent (0-100) |
| `name` | string | Object name (shown in the Layers panel) |
| `label` | string | Script label (shown by list_page_items) |

#### `indclaude_edit_path_points`

Read or edit the anchor points and handles of an existing path (any rectangle, oval, polygon or line). action: read \| add \| move \| delete \| set_type \| reverse \| set_closed. Coordinates are mm (same system as indclaude_create_path). Moving an anchor moves its handles with it unless moveHandles is false.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `action` | `read` \| `add` \| `move` \| `delete` \| `set_type` \| `reverse` \| `set_closed` |  Default: `"read"`. |
| `pathIndex` | number | Sub-path of a compound path (0-based) Default: `0`. |
| `pointIndex` | number | Point to move / delete / retype; for add: insert before this index (default: append) |
| `point` | object | add: the new point { x, y, leftDirection?, rightDirection?, pointType? } |
| `x` | number | move: new anchor x in mm |
| `y` | number | move: new anchor y in mm |
| `leftDirection` | object | move: new absolute position of the left handle |
| `rightDirection` | object | move: new absolute position of the right handle |
| `moveHandles` | boolean | move: translate the handles together with the anchor Default: `true`. |
| `pointType` | `corner` \| `smooth` \| `symmetrical` \| `plain` \| `auto` | set_type: new point type |
| `closed` | boolean | set_closed: true closes, false opens the path |

#### `indclaude_create_line`

Create a straight or curved line between two points (mm). Curve: give controlPoint1 and/or controlPoint2 (Bezier handles). Options: weight (pt), stroke swatch, dash (solid, a stroke style name, or [dash, gap, ...] in pt), endCap, arrowheads (none, simple, simple-wide, triangle, triangle-wide, barbed, curved, circle, circle-solid, square, square-solid, bar).

| Parameter | Type | Description |
|---|---|---|
| `x1` *(required)* | number | Start x in mm |
| `y1` *(required)* | number | Start y in mm |
| `x2` *(required)* | number | End x in mm |
| `y2` *(required)* | number | End y in mm |
| `controlPoint1` | object | Curve: handle leaving the start point |
| `controlPoint2` | object | Curve: handle arriving at the end point |
| `weight` | number | Stroke weight in points |
| `stroke` | string | Stroke swatch name |
| `dash` | number[] | Custom dash/gap lengths in pt, e.g. [6, 3]. Use dashStyle for a named style or solid. |
| `dashStyle` | string | "solid" or the name of a stroke style (e.g. Dotted, Dashed) |
| `endCap` | `butt` \| `round` \| `projecting` |  |
| `arrowStart` | `none` \| `simple` \| `simple-wide` \| `triangle` \| `triangle-wide` \| `barbed` \| `curved` \| `circle` \| `circle-solid` \| `square` \| `square-solid` \| `bar` | Arrowhead at the start |
| `arrowEnd` | `none` \| `simple` \| `simple-wide` \| `triangle` \| `triangle-wide` \| `barbed` \| `curved` \| `circle` \| `circle-solid` \| `square` \| `square-solid` \| `bar` | Arrowhead at the end |
| `opacity` | number | Opacity in percent (0-100) |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `name` | string | Object name (shown in the Layers panel) |
| `label` | string | Script label (shown by list_page_items) |

#### `indclaude_create_polygon`

Create a regular polygon or a star as an editable path. x, y is the centre and radius the outer radius (mm). innerRadiusRatio (0-1) makes a star; cornerRadius (mm) rounds the corners; rotation in degrees (0 = first corner points up).

| Parameter | Type | Description |
|---|---|---|
| `x` *(required)* | number | Centre x in mm |
| `y` *(required)* | number | Centre y in mm |
| `radius` *(required)* | number | Outer radius in mm |
| `sides` | number | Number of sides (3-100) or star points Default: `5`. |
| `innerRadiusRatio` | number | Star: inner radius / outer radius (0-1) |
| `cornerRadius` | number | Round corners with this radius in mm Default: `0`. |
| `rotation` | number | Rotation in degrees Default: `0`. |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fill` | string | Fill swatch name, or "none" |
| `stroke` | string | Stroke swatch name, or "none" |
| `strokeWeight` | number | Stroke weight in points |
| `opacity` | number | Object opacity in percent (0-100) |
| `name` | string | Object name (shown in the Layers panel) |
| `label` | string | Script label (shown by list_page_items) |

#### `indclaude_convert_shape`

Convert a shape with InDesign's Convert Shape: to rectangle, rounded_rectangle, beveled_rectangle, inverse_rounded_rectangle, oval, triangle, polygon (sides, insetPercent, cornerRadius), line, straight_line, open_path or closed_path. Every shape (rectangle, oval, polygon) is an editable path: use indclaude_edit_path_points to change its points.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `to` *(required)* | `rectangle` \| `rounded_rectangle` \| `beveled_rectangle` \| `inverse_rounded_rectangle` \| `oval` \| `triangle` \| `polygon` \| `line` \| `straight_line` \| `open_path` \| `closed_path` |  |
| `sides` | number | polygon: number of sides |
| `insetPercent` | number | polygon: star inset in percent |
| `cornerRadius` | number | polygon / rounded shapes: corner radius in mm |

#### `indclaude_set_corner_options`

Set corner effects and radius (mm): option none \| rounded \| inverse_rounded \| inset \| bevel \| fancy, for all corners or per corner (corners: { top_left: { option, radius }, ... }).

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `option` | `none` \| `rounded` \| `inverse_rounded` \| `inset` \| `bevel` \| `fancy` | Effect for all corners (unless corners is given) |
| `radius` | number | Radius in mm for all corners |
| `corners` | object | Per corner settings; keys top_left, top_right, bottom_left, bottom_right; each { option?, radius? } |

#### `indclaude_pathfinder`

Pathfinder on a list of object ids; returns the id of the result. union / intersect / exclude_overlap combine all shapes. subtract: the FIRST id is kept and all other shapes are cut out of it. minus_back: the frontmost shape is kept and all shapes behind it are cut out. The source objects are consumed.

| Parameter | Type | Description |
|---|---|---|
| `operation` *(required)* | `union` \| `subtract` \| `intersect` \| `exclude_overlap` \| `minus_back` |  |
| `ids` *(required)* | number[] | Ids of the shapes (at least 2, on the same page) |

#### `indclaude_set_object_fill`

Change the fill of any existing object (rectangle, oval, path, text frame) in place, so the stacking order is kept. swatch (name or "none"), tint (0-100), opacity of the fill (0-100), or a gradient (name of a gradient swatch) with gradientAngle.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `ids` | number[] | Alternative to id: change several objects at once |
| `swatch` | string | Fill swatch name, or "none" |
| `tint` | number | Fill tint in percent (0-100) |
| `opacity` | number | Fill opacity in percent (0-100) |
| `gradient` | string | Name of a gradient swatch (see create_gradient_swatch) |
| `gradientAngle` | number | Gradient angle in degrees |

#### `indclaude_set_object_stroke`

Change the stroke of any existing object in place: swatch (name or "none"), weight (pt), tint, dash (custom [dash, gap, ...] pt, or dashStyle "solid" / a stroke style name), alignment (center, inside, outside), join (miter, round, bevel), miterLimit, cap (butt, round, projecting), opacity of the stroke (0-100).

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `ids` | number[] | Alternative to id: change several objects at once |
| `swatch` | string | Stroke swatch name, or "none" |
| `weight` | number | Stroke weight in points |
| `tint` | number | Stroke tint in percent (0-100) |
| `dash` | number[] | Custom dash/gap lengths in pt, e.g. [6, 3] |
| `dashStyle` | string | "solid" or the name of a stroke style |
| `alignment` | `center` \| `inside` \| `outside` |  |
| `join` | `miter` \| `round` \| `bevel` |  |
| `miterLimit` | number | Miter limit (1-500) |
| `cap` | `butt` \| `round` \| `projecting` |  |
| `opacity` | number | Stroke opacity in percent (0-100) |

#### `indclaude_create_gradient_swatch`

Create a linear or radial gradient swatch from colour stops. stops: [{ swatch, position (0-100), midpoint? (13-87, between this and the previous stop) }]; the first stop must be at 0 and the last at 100. Apply it with indclaude_set_object_fill (gradient, gradientAngle).

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Gradient name |
| `type` | `linear` \| `radial` |  Default: `"linear"`. |
| `stops` *(required)* | object[] | At least 2 stops |

#### `indclaude_place_image_in_shape`

Place an image into an existing shape (path, rectangle, oval, polygon) which acts as the mask. fitOption FILL_PROPORTIONALLY (crop to fill, default), PROPORTIONALLY, CONTENT_TO_FRAME, CENTER_CONTENT or NONE; then optional contentOffsetX/Y (mm) and contentScale (%). PDF / AI: pdfPage, crop and position as in indclaude_place_graphic; with crop bleed the fit applies to the artboard and the bleed hangs outside the shape. Returns the shape id.

| Parameter | Type | Description |
|---|---|---|
| `shapeId` *(required)* | number | Id of the shape that becomes the mask |
| `imagePath` *(required)* | string | Path of the image file |
| `fitOption` | `FILL_PROPORTIONALLY` \| `PROPORTIONALLY` \| `CONTENT_TO_FRAME` \| `CENTER_CONTENT` \| `NONE` | How the image fits the shape: FILL_PROPORTIONALLY = covers the shape, edges cropped (photos); PROPORTIONALLY = whole image inside, empty areas when the ratios differ; CONTENT_TO_FRAME = stretched to the shape bounds (distorts); CENTER_CONTENT = 100%, centred; NONE = 100%, top-left Default: `"FILL_PROPORTIONALLY"`. |
| `contentOffsetX` | number | Move the image inside the shape (mm) |
| `contentOffsetY` | number | Move the image inside the shape (mm) |
| `contentScale` | number | Scale of the image content in percent |
| `imageX` | number | Exact placement: left edge of the whole image on the page in mm (with imageY and imageWidth; the height follows the image proportions). Overrides fitOption, contentScale and offsets |
| `imageY` | number | Exact placement: top edge of the whole image on the page in mm |
| `imageWidth` | number | Exact placement: width of the whole image in mm |
| `pdfPage` | number | PDF / AI: page (Illustrator: artboard) to place, 1-based Default: `1`. |
| `crop` | `pdf` \| `art` \| `trim` \| `bleed` \| `media` \| `content_visible` \| `content_all` | PDF / AI: what to place: pdf (crop box; for an .ai the artboard), trim (the artboard), bleed (artboard + bleed, from a PDF exported with bleed; an .ai has none), art, media, content_visible, content_all Default: `"pdf"`. |
| `position` | `artboard` \| `bleed` | With crop "bleed": artboard (default) = x, y, width, height describe the artboard and the bleed hangs outside (onto the document bleed for a full-page visual; in a shape: the artboard is fitted, the bleed is cut by the shape); bleed = they describe the whole graphic including the bleed |

#### `indclaude_paste_into`

Put existing objects inside a shape (Paste Into): the shape (rectangle, oval, polygon) becomes their mask and they keep their page position. Two or more objects are grouped first (name, default "Contenu"), so they move as one inside the mask. The objects get new ids (listed old → new); the clipboard then holds the cut objects. The shape must be empty and on the same spread.

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Ids of the objects to put inside the shape |
| `shapeId` *(required)* | number | Id of the empty shape that becomes the mask |
| `name` | string | Name of the group made from two or more objects Default: `"Contenu"`. |

#### `indclaude_duplicate_object`

Duplicate an object (count copies, each moved by offsetX / offsetY mm relative to the previous one, optionally onto another page). Returns the ids of the copies.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `count` | number | Number of copies (1-100) Default: `1`. |
| `offsetX` | number | Horizontal offset in mm between copies Default: `0`. |
| `offsetY` | number | Vertical offset in mm between copies Default: `0`. |
| `toPageIndex` | number | Put the copies on this page (0-based) |

#### `indclaude_align_objects`

Align objects by id. alignment: left, right, top, bottom, horizontal_center, vertical_center. relativeTo: selection (bounds of the objects), page, margins, spread, bleed, key_object (with keyObjectId).

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Object ids |
| `alignment` *(required)* | `left` \| `right` \| `top` \| `bottom` \| `horizontal_center` \| `vertical_center` |  |
| `relativeTo` | `selection` \| `page` \| `margins` \| `spread` \| `bleed` \| `key_object` |  Default: `"selection"`. |
| `keyObjectId` | number | relativeTo key_object: the object that stays where it is |

#### `indclaude_distribute_objects`

Distribute objects by id. distribution: left_edges, horizontal_centers, right_edges, top_edges, vertical_centers, bottom_edges, horizontal_space, vertical_space. With spacing (mm) the gaps are fixed (horizontal_space / vertical_space).

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Object ids (at least 3 for a useful result) |
| `distribution` *(required)* | `left_edges` \| `horizontal_centers` \| `right_edges` \| `top_edges` \| `vertical_centers` \| `bottom_edges` \| `horizontal_space` \| `vertical_space` |  |
| `spacing` | number | Fixed gap in mm (horizontal_space / vertical_space) |
| `relativeTo` | `selection` \| `page` \| `margins` \| `spread` \| `bleed` |  Default: `"selection"`. |

#### `indclaude_get_object_info`

Full details of an object: type, page, geometry (mm), rotation, fill (swatch, tint, values), stroke, opacity and blend mode, effects, applied object style, layer, name/label, group membership, and the anchor points of paths.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |

#### `indclaude_set_effects`

Effects panel on one or more objects: opacity and blend mode, and the nine effects (dropShadow, innerShadow, outerGlow, innerGlow, bevelEmboss, satin, feather, directionalFeather, gradientFeather). level: the whole object (default), its fill, its stroke or its content (the text of a frame, the image of a graphic frame). Each effect: an object of settings switches it on and sets only those settings ({} = as InDesign has it), false switches it off; clear: true switches every effect of that level off first. Distances and sizes in mm, angles in degrees, opacities 0-100; an angle or altitude sets the object's own light instead of the global light. The result reads back every effect now on, with its settings.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | Stable object id (returned by every create_* tool, place_image and list_page_items) |
| `ids` | number[] | Several objects, the same effects on each |
| `pageIndex` | number | Page index (0-based); only used with index |
| `index` | number | Position in list_page_items for that page (shifts when objects are added or reordered) |
| `level` | `object` \| `fill` \| `stroke` \| `content` | Which part the settings apply to (the Settings for: menu of the Effects panel) Default: `"object"`. |
| `opacity` | number | Opacity of that level, 0-100 |
| `blendMode` | `normal` \| `multiply` \| `screen` \| `overlay` \| `soft_light` \| `hard_light` \| `color_dodge` \| `color_burn` \| `darken` \| `lighten` \| `difference` \| `exclusion` \| `hue` \| `saturation` \| `color` \| `luminosity` | Blend mode of that level |
| `isolateBlending` | boolean | Isolate blending (level object) |
| `knockoutGroup` | boolean | Knockout group (level object, groups) |
| `clear` | boolean | Switch every effect of that level off before applying the ones given Default: `false`. |
| `dropShadow` | object,boolean | Drop shadow: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `innerShadow` | object,boolean | Inner shadow: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `outerGlow` | object,boolean | Outer glow: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `innerGlow` | object,boolean | Inner glow: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `bevelEmboss` | object,boolean | Bevel and emboss: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `satin` | object,boolean | Satin: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `feather` | object,boolean | Feather: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `directionalFeather` | object,boolean | Directional feather: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |
| `gradientFeather` | object,boolean | Gradient feather: an object of settings switches it on (settings left out keep InDesign's values, {} = as InDesign has it), false switches it off |

#### `indclaude_render_preview`

Render one page (or one object) to PNG and return it directly as an image, so you can see the result without exporting to a folder. Options: pageIndex, objectId (renders just that object), resolution in dpi (default 72), includeBleed. The longest side is limited to 4000 px.

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `objectId` | number | Render only this object instead of a page |
| `resolution` | number | Resolution in dpi (10-600) Default: `72`. |
| `includeBleed` | boolean | Include the document bleed (page previews) Default: `false`. |

#### `indclaude_measure_text`

Measure a text frame without exporting: line count, the text of every line, the width of every line in mm, the frame width and the overflow state. inkBounds: true also gives the bounds of the visible glyphs (outlines of a temporary copy), and their offsets from the frame, to align a word's visible edge or cap height to a position.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | Stable id of the text frame (preferred over frameIndex) |
| `frameIndex` | number | Index in page.textFrames (0 = frontmost) |
| `pageIndex` | number | Page index (0-based), used with frameIndex Default: `0`. |
| `inkBounds` | boolean | Also report the bounds of the visible glyphs (x, y, w, h in mm) and their offsets from the frame Default: `false`. |

#### `indclaude_place_graphic`

Place a vector graphic (.svg, .ai, .eps, .pdf) into a new frame (mm). Give width and height for a fixed frame, only one for the aspect ratio, or neither for the natural size (SVG: taken from the root width/height, unitless and px as 1 px = 1 pt). PDF/AI: pdfPage (default 1, the artboard of an .ai), crop (default pdf; trim = the artboard, bleed = artboard + bleed) and, with crop bleed, position artboard (default: x/y/width/height are the artboard, the bleed hangs outside). Returns the frame id and whether the result is linked; embed: true unlinks and embeds it.

| Parameter | Type | Description |
|---|---|---|
| `filePath` *(required)* | string | Path of the .svg, .ai, .eps or .pdf file |
| `x` | number | X position in mm Default: `10`. |
| `y` | number | Y position in mm Default: `10`. |
| `width` | number | Frame width in mm |
| `height` | number | Frame height in mm |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fitOption` | `PROPORTIONALLY` \| `FILL_PROPORTIONALLY` \| `CONTENT_TO_FRAME` \| `FRAME_TO_CONTENT` \| `CENTER_CONTENT` \| `NONE` | How the graphic fits the frame, with both width and height (otherwise the frame takes the aspect ratio of the graphic and the option is ignored): PROPORTIONALLY = whole graphic inside the frame, empty bands when the ratios differ (logos, charts, nothing may be cut); FILL_PROPORTIONALLY = covers the frame, edges cropped (photos, backgrounds, grid cells); CONTENT_TO_FRAME = stretched to the frame (distorts); FRAME_TO_CONTENT = frame resized to the graphic at 100% (width/height discarded); CENTER_CONTENT = 100%, centred; NONE = 100%, top-left Default: `"PROPORTIONALLY"`. |
| `embed` | boolean | Unlink and embed the graphic in the document Default: `false`. |
| `pdfPage` | number | PDF / AI: page (Illustrator: artboard) to place, 1-based Default: `1`. |
| `crop` | `pdf` \| `art` \| `trim` \| `bleed` \| `media` \| `content_visible` \| `content_all` | PDF / AI: what to place: pdf (crop box; for an .ai the artboard), trim (the artboard), bleed (artboard + bleed, from a PDF exported with bleed; an .ai has none), art, media, content_visible, content_all Default: `"pdf"`. |
| `position` | `artboard` \| `bleed` | With crop "bleed": artboard (default) = x, y, width, height describe the artboard and the bleed hangs outside (onto the document bleed for a full-page visual; in a shape: the artboard is fitted, the bleed is cut by the shape); bleed = they describe the whole graphic including the bleed |

#### `indclaude_create_graphic_from_svg`

Place SVG markup (a string) as a vector graphic: the server writes it to a temp .svg under $TMPDIR/indesign-mcp/svg/ (or to saveTo) and places it like indclaude_place_graphic. Use it as the fallback when a native path cannot express something (text as outlines, complex filters). LIMITS: the result is NOT editable as paths in InDesign, and the RGB colours of the SVG are converted to CMYK only at output, through the CMYK profile of the document (accurate, but you cannot dictate exact CMYK numbers). For exact CMYK values use indclaude_create_path_from_svg with swatches, or indclaude_create_cmyk_pdf_shape. With embed: true the graphic is embedded and the temp file deleted; otherwise it stays linked to the file (temp files are removed after 3 days). External references, scripts, entities and external url() in the SVG are rejected.

| Parameter | Type | Description |
|---|---|---|
| `svg` *(required)* | string | Complete SVG markup, starting with <svg ...> |
| `x` | number | X position in mm Default: `10`. |
| `y` | number | Y position in mm Default: `10`. |
| `width` | number | Frame width in mm |
| `height` | number | Frame height in mm |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fitOption` | `PROPORTIONALLY` \| `FILL_PROPORTIONALLY` \| `CONTENT_TO_FRAME` \| `FRAME_TO_CONTENT` \| `CENTER_CONTENT` \| `NONE` | How the graphic fits the frame, with both width and height (otherwise the frame takes the aspect ratio of the graphic and the option is ignored): PROPORTIONALLY = whole graphic inside the frame, empty bands when the ratios differ (logos, charts, nothing may be cut); FILL_PROPORTIONALLY = covers the frame, edges cropped (photos, backgrounds, grid cells); CONTENT_TO_FRAME = stretched to the frame (distorts); FRAME_TO_CONTENT = frame resized to the graphic at 100% (width/height discarded); CENTER_CONTENT = 100%, centred; NONE = 100%, top-left Default: `"PROPORTIONALLY"`. |
| `embed` | boolean | Unlink and embed the graphic in the document Default: `false`. |
| `saveTo` | string | Optional: keep the .svg at this path (inside the allowed folders) instead of a temp file |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_create_cmyk_pdf_shape`

Generate a small vector PDF with EXACT CMYK fill/stroke values from SVG path data and place it (like indclaude_place_graphic). Use it for logos or multi-colour shapes when you need exact brand CMYK numbers (the SVG route converts RGB through the profile) and native paths (indclaude_create_path_from_svg with one swatch per colour) do not fit. The result is a linked or embedded graphic, not an editable path.

| Parameter | Type | Description |
|---|---|---|
| `shapes` *(required)* | object[] | Shapes painted in order: { d: SVG path data, fill: [C,M,Y,K] 0-100, stroke: [C,M,Y,K], strokeWidth: pt in viewBox units } |
| `viewBox` | string | SVG viewBox "minX minY width height" of the path data (default: bounds of all shapes) |
| `x` | number | X position in mm Default: `10`. |
| `y` | number | Y position in mm Default: `10`. |
| `width` | number | Frame width in mm |
| `height` | number | Frame height in mm |
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `fitOption` | `PROPORTIONALLY` \| `FILL_PROPORTIONALLY` \| `CONTENT_TO_FRAME` \| `FRAME_TO_CONTENT` \| `CENTER_CONTENT` \| `NONE` | How the graphic fits the frame, with both width and height (otherwise the frame takes the aspect ratio of the graphic and the option is ignored): PROPORTIONALLY = whole graphic inside the frame, empty bands when the ratios differ (logos, charts, nothing may be cut); FILL_PROPORTIONALLY = covers the frame, edges cropped (photos, backgrounds, grid cells); CONTENT_TO_FRAME = stretched to the frame (distorts); FRAME_TO_CONTENT = frame resized to the graphic at 100% (width/height discarded); CENTER_CONTENT = 100%, centred; NONE = 100%, top-left Default: `"PROPORTIONALLY"`. |
| `embed` | boolean | Unlink and embed the generated PDF (recommended: the temp file is removed afterwards) Default: `true`. |
| `saveTo` | string | Optional: keep the generated .pdf at this path instead of a temp file |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_relink_graphic`

Point a placed graphic's link at a file (Links panel > Relink): the frame or graphic by id (from indclaude_list_page_items or indclaude_preflight_document) and filePath; or folder alone to relink every missing link of the document to the file of the same name found in that folder (Search for Missing Links). The frame, its crop and its size stay as they are. Returns each link with its status before and after.

| Parameter | Type | Description |
|---|---|---|
| `id` | number | The frame holding the graphic, or the graphic itself |
| `filePath` | string | The file the link now points at |
| `folder` | string | Without id: a folder searched for the missing links, by file name |

#### `indclaude_view_document`

Get visual representation and detailed info about the current document

_No parameters._

#### `indclaude_update_color_swatch`

Change an existing colour swatch in place (all objects using it follow): new values (colorValues CMYK 0-100 or RGB 0-255, or hex), spot/process, and/or a new name. RGB or hex values are converted to CMYK in print documents with the colour management of InDesign unless keepRgb is true. Built-in swatches (Black, Paper, Registration, None) cannot be changed.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Name of the swatch to change |
| `newName` | string | Rename the swatch |
| `colorModel` | `CMYK` \| `RGB` | Model of colorValues Default: `"CMYK"`. |
| `colorValues` | number[] | [C,M,Y,K] 0-100 or [R,G,B] 0-255 |
| `hex` | string | Alternative to colorValues: RGB hex such as #FF6600 |
| `keepRgb` | boolean | Keep RGB values as RGB even in a print document Default: `false`. |
| `conversion` | `profile` \| `simple` | RGB/hex to CMYK: profile = InDesign colour management (accurate, default); simple = formula without profile Default: `"profile"`. |
| `spotColor` | boolean | true = spot colour, false = process colour |

#### `indclaude_delete_color_swatch`

Delete a swatch. If objects or styles use it you must say what replaces it (replaceWith: a swatch name, or "none"); the error lists how it is used.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Name of the swatch to delete |
| `replaceWith` | string | Swatch that takes its place where it is used, or "none" |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_list_color_swatches`

List all swatches with kind, model and values (colours), base colour and tint (tints), stops (gradients) and where each is used: number of fills, strokes and styles, plus the ids of up to 10 objects. Local text colour overrides inside stories are not counted.

| Parameter | Type | Description |
|---|---|---|
| `includeUsage` | boolean | Also count where each swatch is used (scans the whole document) Default: `true`. |

#### `indclaude_list_fonts`

List installed font families with their styles (use them for fontFamily / fontStyle). Filter with search (substring of the family name) or family (exact name); limit caps the number of families shown.

| Parameter | Type | Description |
|---|---|---|
| `search` | string | Case-insensitive substring of the family name |
| `family` | string | Exact family name: list only its styles |
| `limit` | number | Maximum number of families (1-1000) Default: `60`. |

#### `indclaude_replace_swatches`

Recolour pages swatch by swatch, without touching the swatches themselves: every use of each "from" swatch becomes its "to" swatch on the pages in scope (a layout, or pages): object fills and strokes, text colour and stroke, underlines, paragraph rules and shading, table cells and their text. includeMasters also recolours the masters used only by those pages. Use it to give one alternate layout its own colour set (RGB, CMYK, spot). Returns the counts per kind and the masters left alone because other pages use them.

| Parameter | Type | Description |
|---|---|---|
| `replacements` *(required)* | object[] | [{ "from": "Ink blue", "to": "Ink blue RGB" }, …] |
| `layout` | string | Every page of this alternate layout |
| `pages` | any[] | Or these pages (names, "+N", "Layout:page") |
| `includeMasters` | boolean | Also the masters applied only to these pages Default: `true`. |

#### `indclaude_list_document_fonts`

Fonts the document uses, as InDesign sees them (Type > Find/Replace Font): family and style, status (installed, missing, substituted…), where the font comes from (system or the "Document fonts" folder beside the .indd), how many characters use it and which paragraph / character styles name it. Flags a font InDesign reports missing while the same font is installed (a copy with the same PostScript name in "Document fonts" hides it). Check fonts here, not through the applied font of a text range.

_No parameters._

#### `indclaude_replace_fonts`

Replace fonts everywhere, as Type > Find/Replace Font: text in every story (master pages, hidden and locked layers, locked stories, footnotes, table cells) and, with redefineStyles (default), the paragraph and character styles that name the font. Each pair maps { family, style } to { family, style }; the target must be installed. Returns the text ranges and styles changed per pair, and the status of each target afterwards. A document-wide change: indclaude_prepare_edit({ allPages: true }) first for a review.

| Parameter | Type | Description |
|---|---|---|
| `replacements` *(required)* | object[] | Pairs, e.g. [{ "from": { "family": "Brand Sans Pro", "style": "Bold" }, "to": { "family": "Brand Sans Next", "style": "Bold" } }]; a from without style replaces every style of the family by the same style name in the target family |
| `redefineStyles` | boolean | Also change the paragraph and character styles that name the font Default: `true`. |

#### `indclaude_get_layout_setup`

The document's layout setup in one read: format and orientation, facing pages, binding, start page, intent, bleed and slug, page shuffling, spreads, margins and columns of each master (and of pages that differ), guides, baseline and document grids, sections and page numbering, masters and the pages they apply to, alternate layouts, layers.

_No parameters._

#### `indclaude_set_document_setup`

Document setup (File > Document Setup): page size, facing pages, binding direction, start page number, intent, bleed and slug (uniform or per side), page shuffling. Only the values given change. With facing pages, an even start page number puts the first page on the left.

| Parameter | Type | Description |
|---|---|---|
| `width` | number | Page width (mm) |
| `height` | number | Page height (mm) |
| `facingPages` | boolean | Facing pages (spreads of left and right pages) |
| `binding` | `left` \| `right` | Binding edge: left (left-to-right reading, the default) or right (right-to-left) |
| `startPageNumber` | number | Number of the first page; with facing pages an even number starts on a left page |
| `intent` | `print` \| `web` \| `mobile` | Print (CMYK, mm) or screen (RGB, px) |
| `bleed` | number | Bleed on every side (mm) |
| `bleedTop` | number | Top bleed (mm) |
| `bleedBottom` | number | Bottom bleed (mm) |
| `bleedInside` | number | Inside (left on single pages) |
| `bleedOutside` | number | Outside (right on single pages) |
| `slug` | number | Slug on every side (mm) |
| `allowPageShuffle` | boolean | false: pages keep their spreads when pages are added, removed or moved (needed for spreads of 3+ pages) |
| `adjustLayout` | boolean | With a new page size: move and resize the objects, guides and margins with the page (File > Adjust Layout), type size included Default: `false`. |

#### `indclaude_set_margins_columns`

Margins and columns (Layout > Margins and Columns) of masters and/or pages. Set them on the masters so every page that uses them follows; set them on a page only for an exception. Only the values given change.

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages as named in InDesign ("12", "+3" = 3rd page of the file, "Tablette:2" = page 2 of an alternate layout) |
| `masters` | string[] | Masters (parent pages) by name ("A-Parent"), prefix ("A") or base name: every page of each |
| `top` | number | Top margin (mm) |
| `bottom` | number | Bottom margin (mm) |
| `inside` | number | Inside margin (mm; left margin on single pages) |
| `outside` | number | Outside margin (mm; right margin on single pages) |
| `columns` | number | Number of columns |
| `gutter` | number | Column gutter (mm) |

#### `indclaude_create_grid_guides`

Layout grid as guides (Layout > Create Guides): columns and rows with gutters, inside the margins or across the page, on masters and/or pages. A 12-column grid with a 4–5 mm gutter is the usual base: 2, 3, 4 and 6 columns all fall on it. Guides on a master show on every page that uses it.

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages as named in InDesign ("12", "+3" = 3rd page of the file, "Tablette:2" = page 2 of an alternate layout) |
| `masters` | string[] | Masters (parent pages) by name ("A-Parent"), prefix ("A") or base name: every page of each |
| `columns` | number | Columns (e.g. 12, 6, 24); 0 = no vertical guides Default: `12`. |
| `rows` | number | Rows of a modular grid; 0 = none Default: `0`. |
| `columnGutter` | number | Gutter between columns (mm); default: the margins gutter |
| `rowGutter` | number | Gutter between rows (mm); default: the column gutter |
| `fitTo` | `margins` \| `page` | Divide the margin box (default) or the whole page Default: `"margins"`. |
| `replace` | boolean | Remove the existing guides of those pages first Default: `false`. |
| `color` | string | Guide / grid colour name: RED, BLUE, LIGHT_BLUE, GREEN, YELLOW, MAGENTA, CYAN, ORANGE, VIOLET, GRAY, BLACK… |

#### `indclaude_add_guides`

Ruler guides at given positions (mm from the page's top-left corner) on masters and/or pages.

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages as named in InDesign ("12", "+3" = 3rd page of the file, "Tablette:2" = page 2 of an alternate layout) |
| `masters` | string[] | Masters (parent pages) by name ("A-Parent"), prefix ("A") or base name: every page of each |
| `vertical` | number[] | x positions (mm) |
| `horizontal` | number[] | y positions (mm) |
| `acrossSpread` | boolean | Guides across the whole spread instead of the page Default: `false`. |
| `color` | string | Guide / grid colour name: RED, BLUE, LIGHT_BLUE, GREEN, YELLOW, MAGENTA, CYAN, ORANGE, VIOLET, GRAY, BLACK… |
| `locked` | boolean | Lock the new guides Default: `false`. |

#### `indclaude_delete_guides`

Remove ruler guides from masters and/or pages: all, or only vertical / horizontal ones.

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages as named in InDesign ("12", "+3" = 3rd page of the file, "Tablette:2" = page 2 of an alternate layout) |
| `masters` | string[] | Masters (parent pages) by name ("A-Parent"), prefix ("A") or base name: every page of each |
| `orientation` | `all` \| `vertical` \| `horizontal` |  Default: `"all"`. |

#### `indclaude_set_grids`

Baseline grid and document grid (Preferences > Grids), plus guide display. Body text aligns on the baseline grid when its increment equals the body leading (11 pt type on 14 pt leading: increment 14 pt). Only the values given change.

| Parameter | Type | Description |
|---|---|---|
| `baselineIncrement` | number | Baseline grid increment (pt) |
| `baselineStart` | number | Baseline grid start (mm) |
| `baselineRelativeTo` | `page` \| `margin` | Start measured from the top of the page or the top margin |
| `baselineColor` | string | Guide / grid colour name: RED, BLUE, LIGHT_BLUE, GREEN, YELLOW, MAGENTA, CYAN, ORANGE, VIOLET, GRAY, BLACK… |
| `baselineShown` | boolean | Show the baseline grid |
| `documentGridEvery` | number | Document grid: a gridline every N mm |
| `documentGridSubdivisions` | number | Subdivisions between gridlines |
| `documentGridShown` | boolean | Show the document grid |
| `snapToDocumentGrid` | boolean | Snap objects to the document grid |
| `guidesInBack` | boolean | Guides and grids behind the objects |

#### `indclaude_set_section`

Start a section at a page (Numbering & Section Options): page numbering restart, style (1, 01, i, I, a, A), prefix and section marker. The page numbers shown by page-number characters follow it. remove: true removes the section that starts at that page (the first page always keeps one).

| Parameter | Type | Description |
|---|---|---|
| `page` *(required)* | string | Page where the section starts (as named in InDesign, or "+N") |
| `startNumber` | number | Restart numbering at this number (omit to continue from the previous section) |
| `style` | `1` \| `01` \| `001` \| `0001` \| `i` \| `I` \| `a` \| `A` | Number style: 1, 01, 001, 0001, i, I, a, A |
| `prefix` | string | Section prefix (e.g. "A-") |
| `includePrefix` | boolean | Show the prefix in page numbers on the pages |
| `marker` | string | Section marker text (shown by the section_marker character) |
| `remove` | boolean | Remove the section that starts at this page Default: `false`. |

#### `indclaude_insert_special_character`

Insert a special character in a text frame: page numbers (page_number = current page, which updates when pages move; next/previous_page_number for "continued on"), section_marker, typographic spaces (fixed_nonbreaking_space = U+202F, the French space before ; : ! ? and inside « », nonbreaking_space stretches with justification, thin, hair, em, en, figure), dashes, discretionary / nonbreaking hyphens, breaks (column, frame, page, odd/even page, forced line), right_indent_tab, indent_to_here, end_nested_style, symbols. Folios: put page_number in a frame on the master. Where: at the end (default) or start of the story, or after / before / instead of a text.

| Parameter | Type | Description |
|---|---|---|
| `frameId` *(required)* | number | Text frame id (its story) |
| `character` *(required)* | `page_number` \| `next_page_number` \| `previous_page_number` \| `section_marker` \| `nonbreaking_space` \| `fixed_nonbreaking_space` \| `thin_space` \| `hair_space` \| `em_space` \| `en_space` \| `figure_space` \| `punctuation_space` \| `flush_space` \| `em_dash` \| `en_dash` \| `discretionary_hyphen` \| `nonbreaking_hyphen` \| `forced_line_break` \| `column_break` \| `frame_break` \| `page_break` \| `odd_page_break` \| `even_page_break` \| `right_indent_tab` \| `indent_to_here` \| `end_nested_style` \| `ellipsis` \| `bullet` \| `copyright` \| `registered` \| `trademark` \| `section_symbol` \| `paragraph_symbol` \| `degree` \| `left_double_quote` \| `right_double_quote` \| `left_single_quote` \| `right_single_quote` |  |
| `position` | `end` \| `start` |  Default: `"end"`. |
| `after` | string | Insert after the first occurrence of this text |
| `before` | string | Insert before the first occurrence of this text |
| `replace` | string | Replace every occurrence of this text with the character (e.g. a typed folio "12" by page_number) |

#### `indclaude_set_spread_options`

Spreads: hide or show the spreads of these pages (hidden), keep the spreads of these pages together (allowShuffle: false, an "island spread" that stays as it is when pages are added or moved), or let them reflow again; join pages into one spread (a gatefold of 3 or 4 pages: joinPages, in reading order).

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages as named in InDesign ("12", "+3" = 3rd page of the file, "Tablette:2" = page 2 of an alternate layout) |
| `allowShuffle` | boolean | false keeps each spread of these pages together |
| `joinPages` | any[] | Pages to gather into the spread of the first one, in order (e.g. ["4", "5", "6"]) |
| `hidden` | boolean | Hide (true) or show (false) the spreads of these pages in the Pages panel (InDesign 2023+). A hidden spread is left out of PDF and image exports |

#### `indclaude_find_repeated_items`

Find objects repeated at the same place on several pages (backgrounds, headers, footers, folios, logos, frames of a recurring layout): candidates for a master. Each pattern lists its pages and the object ids on one page, with the indclaude_create_master call that turns it into a master. Typed folios (digits only) count as the same object.

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages to scan (default: all) |
| `minPages` | number | Report objects found on at least this many pages Default: `3`. |
| `tolerance` | number | Position tolerance (mm) Default: `0.5`. |

#### `indclaude_create_master`

Create a master (parent page). Optionally copy objects into it (fromIds: objects of one page, or of a left and a right page for facing masters; they land on the master page of the same side at the same place), turn typed folios into automatic page numbers (pageNumberIds), apply it to pages, and delete from those pages the objects the master now provides (removeMatching). Without fromIds the master is empty (or a copy of basedOn's items through inheritance).

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Base name, e.g. "Chapitre" |
| `prefix` | string | Prefix shown on pages (1-4 characters); default: next free letter |
| `pageCount` | number | Pages in the master: 2 for facing pages (default), 1 otherwise |
| `basedOn` | string | Parent master: this master inherits its objects and changes with it |
| `fromIds` | number[] | Objects to copy into the master (they stay where they are) |
| `pageNumberIds` | number[] | Among fromIds: text frames whose digits become the automatic page number |
| `applyTo` | any[] | Pages to apply the master to |
| `removeMatching` | boolean | On those pages, delete the objects that match fromIds (same kind, place, colours, text; folios match any number) Default: `false`. |
| `tolerance` | number | Matching tolerance (mm) Default: `0.5`. |

#### `indclaude_copy_to_master`

Copy objects (by id) into an existing master, at the same place on the master page of the same side. Same options as indclaude_create_master: pageNumberIds, removeOriginals (delete the copied objects from their page), applyTo + removeMatching.

| Parameter | Type | Description |
|---|---|---|
| `master` *(required)* | string | Master by name ("B-Chapitre"), prefix ("B") or base name |
| `ids` *(required)* | number[] | Objects to copy into the master |
| `pageNumberIds` | number[] | Among ids: text frames whose digits become the automatic page number |
| `removeOriginals` | boolean | Delete the copied objects from their page Default: `false`. |
| `applyTo` | any[] | Pages to apply the master to |
| `removeMatching` | boolean | On those pages, delete the objects that match ids Default: `false`. |
| `tolerance` | number | Matching tolerance (mm) Default: `0.5`. |

#### `indclaude_apply_master`

Apply a master to pages ("none" removes it), and/or show or hide master objects on their spreads.

| Parameter | Type | Description |
|---|---|---|
| `pages` *(required)* | any[] | Pages as named in InDesign ("12", "+3", "Tablette:2") |
| `master` | string | Master name / prefix, or "none" |
| `showMasterItems` | boolean | false hides the master objects on the spreads of these pages |

#### `indclaude_list_master_items`

Objects of a master, page by page, with their ids: edit them with the usual tools (indclaude_set_object_geometry, indclaude_edit_text_frame, indclaude_find_replace_text…) to change every page that uses the master. With page: the master objects shown on that page, and the ones already overridden there.

| Parameter | Type | Description |
|---|---|---|
| `master` | string | Master by name ("B-Chapitre"), prefix ("B") or base name |
| `page` | string | A document page instead: its master objects and overrides |

#### `indclaude_override_master_items`

Override master objects on a page (Ctrl/Cmd+Shift+click): the page gets an editable copy linked to the master object, with a new id (returned). all: true overrides every master object of the page. detach: true cuts the link (the copy no longer follows the master).

| Parameter | Type | Description |
|---|---|---|
| `page` *(required)* | string | Page as named in InDesign |
| `ids` | number[] | Master object ids (list_master_items) |
| `all` | boolean | Override every master object of the page Default: `false`. |
| `detach` | boolean | Cut the link to the master Default: `false`. |

#### `indclaude_remove_master_overrides`

Give overridden objects back to their master: the page copy (and its edits) is deleted and the master version shows again. ids: overridden copies on the page; all: true every override of the page.

| Parameter | Type | Description |
|---|---|---|
| `page` *(required)* | string | Page as named in InDesign |
| `ids` | number[] | Overridden copies on the page |
| `all` | boolean | Every override of the page Default: `false`. |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_set_master`

Rename a master (name and/or prefix), or base it on another master ("none" to stop inheriting).

| Parameter | Type | Description |
|---|---|---|
| `master` *(required)* | string | Master by name ("B-Chapitre"), prefix ("B") or base name |
| `newName` | string | New base name |
| `prefix` | string | New prefix (1-4 characters) |
| `basedOn` | string | Parent master, or "none" |

#### `indclaude_delete_master`

Delete a master. Its pages get replaceWith (a master name or "none"; default "none"). Overridden copies stay on their pages as plain objects.

| Parameter | Type | Description |
|---|---|---|
| `master` *(required)* | string | Master by name ("B-Chapitre"), prefix ("B") or base name |
| `replaceWith` | string | Master for the pages that used it, or "none" Default: `"none"`. |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_create_alternate_layout`

Create an alternate layout (Layout > Create Alternate Layout): a copy of a layout's pages in another format or as a variant, in the same document. Text stays linked to the source by default (edits to the source can be pushed to it); pass linkStories: false for an independent version. Its pages are named "Layout:page" in the tools. rule: how objects adapt to the new size (preserve = as laid out on the source, scale, recenter, guides, objects = liquid layout rules, master).

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Layout name, e.g. "A5 portrait" or "Version B" |
| `from` | string | Source layout (default: the first one) |
| `preset` | `A3` \| `A4` \| `A5` \| `A6` \| `Letter` \| `Legal` \| `Tabloid` | Page size preset |
| `orientation` | `portrait` \| `landscape` |  |
| `width` | number | Page width (mm); default: the source size |
| `height` | number | Page height (mm) |
| `linkStories` | boolean | Keep text linked to the source layout Default: `true`. |
| `copyStyles` | boolean | Copy the text styles into a style group of the new layout Default: `false`. |
| `rule` | `preserve` \| `off` \| `scale` \| `recenter` \| `guides` \| `objects` \| `master` |  Default: `"preserve"`. |

#### `indclaude_delete_alternate_layout`

Delete an alternate layout and its pages.

| Parameter | Type | Description |
|---|---|---|
| `name` *(required)* | string | Layout to delete |
| `confirmDestructive` | boolean | Confirm an action that deletes or overwrites (only when the user asked for it) Default: `false`. |

#### `indclaude_view_page_map`

The document seen from above: every spread as small page images, like the Pages panel, page names under the pages and a band with the name of each alternate layout. Returns the image file to show the user. layout: only that layout. pages + height: a comparison sheet of whole spreads (e.g. the same spread in the RGB / CMYK / spot layouts, or several variants side by side), larger. Hidden spreads are shown too, marked.

| Parameter | Type | Description |
|---|---|---|
| `layout` | string | Only the pages of this alternate layout |
| `pages` | any[] | Only the spreads holding these pages (page names, "+N", "Layout:page"), in document order |
| `height` | number | Page image height in px (80-700; default 160, e.g. 420 for a comparison sheet) Default: `160`. |
| `language` | `fr` \| `en` |  Default: `"fr"`. |

#### `indclaude_compare_pages`

Lay two pages over each other and find what differs in the image: any two pages of the document (two alternate layouts, two versions of a page, a page and its copy). The pixels that differ above the threshold are grouped into numbered zones, each given in mm on the page (trims aligned top-left), with the share of pixels that differ, the mean difference and the objects of each page under it. Returns the zones as text (format: "json" for code mode: { zones: [{ n, mm: { x, y, w, h }, areaMm2, changedPct, meanDiff, objectsA, objectsB }] }) and two images to show the user: the pages side by side with the zones, and the overlay (page A faded, differences in magenta). Bleed included unless bleed: false. For what differs object by object (text, fonts, styles), use indclaude_compare_layouts.

| Parameter | Type | Description |
|---|---|---|
| `a` *(required)* | string | First page: name as shown in InDesign, "+N" (N-th page) or "Layout:page" |
| `b` *(required)* | string | Second page |
| `threshold` | number | Difference per colour channel (0-255) above which a pixel differs: 20 sees faint changes, 60 only clear ones Default: `40`. |
| `minAreaMm2` | number | Zones smaller than this (mm²) are left out Default: `4`. |
| `bleed` | boolean | Compare the pages with their bleed Default: `true`. |
| `resolution` | number | Render resolution (ppi, 36-300) Default: `72`. |
| `format` | `text` \| `json` |  Default: `"text"`. |
| `language` | `fr` \| `en` |  Default: `"fr"`. |

#### `indclaude_compare_layouts`

Compare two alternate layouts page by page (the n-th page of one with the n-th of the other), or two given pages (pageA / pageB, e.g. "3" and "Tablette:3"): images side by side, each layout named, with numbered zones (orange = differs, red / green = only on one side), and a table of what differs: place and size (mm and % of the page), text, type size, fonts, styles, colours, images. Use it to explain how one version differs from the other.

| Parameter | Type | Description |
|---|---|---|
| `a` | string | First layout |
| `b` | string | Second layout |
| `pages` | any[] | Only these positions in the layouts ("1", "+2"…: page names of layout a) |
| `pageA` | string | Or: one page ("Layout:page" or a page name) |
| `pageB` | string | Its counterpart |
| `maxImages` | number | Images returned inline (all are saved) Default: `3`. |
| `language` | `fr` \| `en` |  Default: `"fr"`. |

#### `indclaude_run_script`

Run a short ExtendScript (ES3) on the active document for a case no tool covers yet (check with indclaude_describe_tools({ query }) first; several tool calls in a row are indclaude_run_tools): a property the tools do not expose, a one-off batch over many objects, a check. Prefer it to changing the server when the need is particular or not critical. `doc` is the active document; __findById(doc, id) finds an object; lengths are mm with the origin at each page's top-left; the last expression is the result (return text: ids, values, what changed). Files, the system, menus, saving and exporting stay with their tools. Each run is noted in NOTES.md (purpose, missing tool, code) for the author; a need that comes back or blocks a task deserves a real tool instead.

| Parameter | Type | Description |
|---|---|---|
| `purpose` *(required)* | string | One line: what the script does (it titles the note) |
| `code` *(required)* | string | ExtendScript (ES3: var, function, no arrow functions or template strings); the last expression is the result |
| `missing` | string | What tool or option would have made the script unnecessary |
| `ids` | number[] | Objects the script changes (their pages join the automatic snapshot, so review_compare shows the change) |
| `pageIndex` | number | Page the script changes (0-based), when it changes no object by id |
| `readOnly` | boolean | true for a script that only reads (an inventory, a check): no automatic snapshot or backup is taken; the run reports it if the document changed after all Default: `false`. |

#### `indclaude_get_page_grid`

The reference lines of a page, with their positions in mm: margins, columns (start and end of each), ruler guides of the page and of its master, page edges and centre, bleed, and the baseline grid when asked. Use it before aligning, to name the lines objects should sit on.

| Parameter | Type | Description |
|---|---|---|
| `page` *(required)* | string | Page as named in InDesign ("12", "+3", "Tablette:2") |
| `baseline` | boolean | Also list the baseline grid lines Default: `false`. |

#### `indclaude_snap_to_grid`

Snap objects that sit a few mm off the page structure onto it: each edge (left, right, top, bottom) goes to the nearest margin, column edge, guide (page or master), page edge or centre, or bleed within the tolerance; mode center puts the centre of each object on the nearest line instead (column centres included). dryRun: report without changing. The lines used show in the review images.

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Object ids |
| `tolerance` | number | Maximum distance to a line (mm) Default: `3`. |
| `targets` | string[] | Lines to snap to (default: margin, column, guide, page, bleed; baseline on request) |
| `mode` | `auto` \| `move` \| `resize` \| `center` | auto: resize when both edges are near lines, else move; move: never resize; resize: each near edge on its own; center: the centre of the object goes to the nearest line (a column centre, the page centre, a guide), size kept Default: `"auto"`. |
| `axis` | `both` \| `x` \| `y` | Snap horizontally (x), vertically (y) or both Default: `"both"`. |
| `dryRun` | boolean | Only report what would move Default: `false`. |
| `format` | `text` \| `json` | json: { objects: [{ id, change, before, after (mm), lines, grid }] } Default: `"text"`. |

#### `indclaude_fit_to_grid`

Place objects on the column grid of their page (margins and columns of the page, indclaude_set_margins_columns) and, with rowCount, on rows: span columns 3 to 6 (fit: span), or keep the size and align to the start, end or centre of those columns. columns / rows are 1-based and inclusive ([3, 6] = columns 3, 4, 5, 6). The lines used show in the review images.

| Parameter | Type | Description |
|---|---|---|
| `ids` *(required)* | number[] | Object ids |
| `columns` | number[] | [first, last] column (1-based) |
| `rows` | number[] | [first, last] row (1-based); needs rowCount |
| `rowCount` | number | Rows of the modular grid inside the margins (as in create_grid_guides) |
| `rowGutter` | number | Gutter between rows in mm (default: the column gutter) |
| `fit` | `span` \| `start` \| `end` \| `center` | span: the object fills the columns / rows; start / end / center: it keeps its size and aligns there Default: `"span"`. |

#### `indclaude_french_typography`

French typography rules on text, rule by rule: spaces: Double spaces, spaces at the start or end of paragraphs, before , and . or inside ( ) and [ ] removed \| high_punctuation: Thin no-break space before ; ! ? and word no-break space before : (no space before the second sign of ?! or after a URL / a time) \| french_quotes_spacing: Word no-break space inside « » (only where « » are already used; a guillemet alone, an ornament, is left as it is) \| quotes (off by default): Straight "double quotes" → « guillemets » with their spaces. Contextual: English text, code, inches (12") keep theirs; turn on when the text is French and the user wants it \| apostrophe: Straight apostrophe between letters → typographic ’ (l'été → l’été) \| ellipsis: ... → … (one character); « etc. » never followed by an ellipsis \| numbers: Thin no-break space between thousands (10 000), word no-break space before units, % and currencies (12 €, 30 %, 5 km) \| dates_names: Word no-break space in dates (12 mars), after M., Mme, Dr, Me, n°, p., art., fig., chap., vol., §, and between a number and the word it counts (3 pages stays breakable) \| dashes: Spaced hyphen " - " → spaced en dash " – " (incise), number ranges 1990-2000 → 1990–2000 (not phone numbers or dates with more parts) \| ordinals: 1er, 2e, XIXe: ème / ième / me → e, suffix in superscript (1re, 2de, 3es) \| ligatures: oe → œ in the words that take it (cœur, œuvre, sœur, œil, bœuf, nœud, vœu, œuf, manœuvre…), capitals included \| accented_capitals: Accents on capitals: A la → À la (sentence start), Etat → État, Ecole → École, Equipe → Équipe… \| multiplication (off by default): Times sign between numbers: 3 x 4 → 3 × 4, 21x29,7 → 21 × 29,7 (dimensions). Contextual: off by default \| lists: punctuation of bulleted lists (report by default; semicolon = items end with ; and the last with .; none; period). Scope: one story (frameId), pages, or the whole document (master text included). dryRun counts what each rule would change, with examples: run it first and let the user turn rules off (rules: { quotes: true, ordinals: false }).

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | The story of this text frame |
| `pages` | any[] | The stories with text on these pages (a story that runs on goes with them) |
| `allPages` | boolean | Every story of the document Default: `false`. |
| `rules` | object | Turn rules on or off, e.g. { "quotes": true, "ordinals": false }. Rules: spaces, high_punctuation, french_quotes_spacing, quotes, apostrophe, ellipsis, numbers, dates_names, dashes, ordinals, ligatures, accented_capitals, multiplication |
| `only` | string[] | Run only these rules |
| `lists` | `report` \| `semicolon` \| `none` \| `period` | Bulleted lists: report the punctuation (default), or fix it (semicolon, none, period) Default: `"report"`. |
| `dryRun` | boolean | Count and show examples, change nothing Default: `false`. |

#### `indclaude_find_line_problems`

Typesetting check of the line breaks (orphans, widows and others): short last lines (a last line of one word or fewer than minChars characters), orphans (first line of a paragraph alone at the bottom of a column or frame), widows (last line alone at the top of the next one), words hyphenated across columns or frames, and more than maxHyphens hyphenated lines in a row. Each problem: page, frame, paragraph id (s<story>:p<paragraph>), the line, and whether the paragraph is a heading (style name or type size): a short line in a title is often wanted, so ask the user before fixing those. Returns an image per page (up to maxImages) with each problem marked in its colour, to show the user. Fix with indclaude_fix_line_problems.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | The story of this text frame |
| `pages` | any[] | Paragraphs that start on these pages |
| `allPages` | boolean | The whole document Default: `false`. |
| `minChars` | number | A last line shorter than this is a problem (one word always is) Default: `8`. |
| `maxHyphens` | number | Hyphenated lines in a row allowed Default: `2`. |
| `images` | boolean | Page images with the problems marked (to show the user) Default: `true`. |
| `maxImages` | number | Pages drawn at most Default: `4`. |
| `format` | `text` \| `json` |  Default: `"text"`. |
| `language` | `en` \| `fr` | Language of the problem names Default: `"en"`. |

#### `indclaude_fix_line_problems`

Fix the line problems indclaude_find_line_problems lists, each by the lightest means that works, kept only when the problem is gone, the paragraph has no more lines than before, the problems around it went down and the story does not overflow. In order: hyphenation options of the paragraph (across columns, hyphens in a row); for a short last line, no-break spaces between the last words, then for ragged text (not justified) balanced lines or a forced line break (never a new paragraph: paragraph spacing stays as it is); for a widow or an orphan, keep options (2 lines together). Last resort, reported with ⚠ so you tell the user: tracking (up to -maxTracking / +6, on the last lines of the paragraph, or of the previous paragraph for an orphan) and glyph width (down to minScale %). Headings are left out unless includeHeadings or named in ids: check with the user first, a short line in a title is often wanted. dryRun tries everything and puts it back, to report what would work. Returns an image per page (up to maxImages): what was fixed in green (blue: tracking or glyph width), what is left in its colour, and how many are left of how many.

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | The story of this text frame |
| `pages` | any[] | Paragraphs that start on these pages |
| `allPages` | boolean | The whole document Default: `false`. |
| `ids` | string[] | Only these paragraphs (ids from find_line_problems, e.g. "s245:p4"); headings included |
| `skip` | string[] | Leave these paragraphs as they are (ids from find_line_problems) |
| `kinds` | string[] | Only these problems (default: all) |
| `includeHeadings` | boolean | Fix headings too (after the user agreed) Default: `false`. |
| `allowTracking` | boolean | Last resort: tracking on the last lines Default: `true`. |
| `maxTracking` | number | Largest tracking change (1/1000 em) Default: `10`. |
| `allowScaling` | boolean | Last resort: narrower glyphs (horizontal scale) Default: `true`. |
| `minScale` | number | Narrowest glyph width, % (InDesign justification usually allows 98) Default: `98`. |
| `minChars` | number | A last line shorter than this is a problem Default: `8`. |
| `maxHyphens` | number | Hyphenated lines in a row allowed Default: `2`. |
| `images` | boolean | Page images after the fix: what was fixed in green (blue: tracking or glyph width), what is left in its colour (to show the user) Default: `true`. |
| `maxImages` | number | Pages drawn at most Default: `4`. |
| `dryRun` | boolean | Try each fix and put everything back: what would work Default: `false`. |
| `language` | `en` \| `fr` |  Default: `"en"`. |

#### `indclaude_measure_word_spacing`

Measure the word spaces of justified text as InDesign set them: each space's width as a % of a normal space of its font and size (read on lines set at the desired spacing: last lines of paragraphs, ragged text). A space wider than its paragraph's maximum word spacing (Justification settings, 133 % by default) plus its maximum letter spacing (the letter spacing InDesign may add after the space) is one to reduce; up to it is fine. Returns per page the count past the maximum, the average and the widest space, the loosest lines, and an image per page with each space past the maximum in red. The values are compared with the previous measure of the same page in this session (green: lower, red: higher), so measure, change the settings (indclaude_set_justification), measure again. maximum: one limit for every paragraph instead of each paragraph's own. 

| Parameter | Type | Description |
|---|---|---|
| `frameId` | number | The story of this text frame |
| `pages` | any[] | Lines on these pages |
| `allPages` | boolean | The whole document Default: `false`. |
| `maximum` | number | Widest space allowed, % (default: each paragraph's maximum word spacing) |
| `images` | boolean | Page images with the spaces past the maximum in red Default: `true`. |
| `maxImages` | number | Pages drawn at most Default: `4`. |
| `format` | `text` \| `json` |  Default: `"text"`. |
| `language` | `en` \| `fr` |  Default: `"en"`. |

#### `indclaude_get_justification`

Justification and hyphenation settings of every paragraph style: word spacing, letter spacing and glyph scaling (minimum / desired / maximum %), alignment, composer and hyphenation, with the number of paragraphs that carry their own values (local overrides). Also gives the house default to propose: word spacing 100 / 100 / 133 %, letter spacing -2 / 0 / 2 %, glyph scaling 98 / 100 / 102 % (InDesign's own: word spacing 80 / 100 / 133 %, letter spacing 0 / 0 / 0 %, glyph scaling 100 / 100 / 100 %). Set them with indclaude_set_justification once the user confirms.

| Parameter | Type | Description |
|---|---|---|
| `styles` | string[] | Only these paragraph styles (default: all) |

#### `indclaude_set_justification`

Set the justification settings (word spacing, letter spacing, glyph scaling: [minimum, desired, maximum] in %) and hyphenation on paragraph styles, so every paragraph using them follows. Values left out take the house default: word spacing 100 / 100 / 133 %, letter spacing -2 / 0 / 2 %, glyph scaling 98 / 100 / 102 %. hyphenation (given alone, it leaves the justification as it is): "off" (the house recommendation), "recommended" (hyphenation: words of 7+ letters, 2 after first / 2 before last, 3 in a row at most, zone 12.7 mm, slider 7/10 toward fewer hyphens, capitalised words no, last word no, across columns yes), "indesign" (InDesign's default), or hyphenationValues to change some of the recommended values. Ask the user to confirm the values before calling it (indclaude_get_justification shows the current ones). styles: the styles to change; default: every paragraph style ([Basic Paragraph] included). clearOverrides: paragraphs of those styles with their own values take the new ones too. composer: "paragraph" (Adobe Paragraph Composer, best for justified text) or "single".

| Parameter | Type | Description |
|---|---|---|
| `wordSpacing` | number[] | [minimum, desired, maximum] %, default [100, 100, 133] |
| `letterSpacing` | number[] | [minimum, desired, maximum] %, default [-2, 0, 2] |
| `glyphScaling` | number[] | [minimum, desired, maximum] %, default [98, 100, 102] |
| `styles` | string[] | Paragraph style names (default: every style) |
| `clearOverrides` | boolean | Paragraphs of those styles with their own values take the new ones Default: `false`. |
| `composer` | `paragraph` \| `single` | Adobe Paragraph Composer or Single-line Composer |
| `hyphenation` | `off` \| `recommended` \| `indesign` | off (no hyphenation: the house recommendation), recommended (the recommended settings), indesign (InDesign's default) |
| `hyphenationValues` | object | Hyphenation on, the recommended settings with these changed: { wordsLongerThan, afterFirst, beforeLast, ladderLimit, zoneMm, weight (0 better spacing … 10 fewer hyphens), capitalized, lastWord, acrossColumns } |

#### `indclaude_view_ink_coverage`

Ink coverage for print (total area coverage: C + M + Y + K, in %). Exports the pages as CMYK with InDesign's own colour conversion and overprint simulated, then reads every point: the points above the limit are shown in yellow (just above) to red (+40 % and more) on the page in grey, as numbered zones with their highest coverage and the objects under them (images named by their link). Also lists the process colours whose values add up to more than the limit. limit: the document's limit (indclaude_set_ink_limit), else 300 %; pass one to check another (e.g. 260 for uncoated paper). Returns the text and one image per page to show the user: the page as it is beside its coverage. Fix with indclaude_limit_ink (colours) and indclaude_limit_image_ink (placed images).

| Parameter | Type | Description |
|---|---|---|
| `pages` | any[] | Pages (names as shown in InDesign, "+N", "Layout:page"); default: the page shown in InDesign |
| `limit` | number | Maximum coverage in % (default: the document's limit, else 300) |
| `resolution` | number | Render resolution (ppi, 36-300) Default: `72`. |
| `language` | `fr` \| `en` |  Default: `"fr"`. |

#### `indclaude_set_ink_limit`

Set the document's maximum ink coverage (total of C + M + Y + K, in %), as the printer asks: 300 % by default, often 280-320 % on coated paper, 240-260 % on uncoated or newsprint. Saved in the document; indclaude_view_ink_coverage, indclaude_limit_ink and indclaude_limit_image_ink use it when no limit is given.

| Parameter | Type | Description |
|---|---|---|
| `limit` *(required)* | number | Maximum coverage in % (150-400) |

#### `indclaude_limit_ink`

Bring process CMYK colours (swatches and unnamed colours) under the ink limit: the grey part of C, M and Y moves into K, then C, M and Y are lowered together if still needed (K is kept). E.g. 100/100/100/100 → 66.7/66.7/66.7/100 at 300 %. Every object using the colour follows. dryRun lists the colours and their new values first. Placed images are fixed by indclaude_limit_image_ink; coverage that only comes from overprint or transparency stacking is not changed here.

| Parameter | Type | Description |
|---|---|---|
| `limit` | number | Maximum coverage in % (default: the document's limit, else 300) |
| `swatches` | string[] | Only these colours (default: every process CMYK colour above the limit) |
| `dryRun` | boolean | List the colours and their new values, change nothing Default: `false`. |

#### `indclaude_limit_image_ink`

Bring placed raster images under the ink limit: each image is converted to CMYK with the document's CMYK profile (as InDesign prints it), every pixel above the limit gets its grey part moved to K then C, M, Y lowered, and the result is written as a CMYK TIFF next to the original ("photo_tac300.tif", never over it); the link then points at the new file, same size and crop. Images already under the limit are left as they are. Skipped: vector files (PDF, AI, EPS), missing or modified links, images using a clipping path or alpha channel from the file (force: true converts them anyway, transparency becomes white). dryRun measures each image's highest coverage and changes nothing.

| Parameter | Type | Description |
|---|---|---|
| `ids` | number[] | Frames or images to fix |
| `pages` | any[] | Or: every placed image on these pages |
| `limit` | number | Maximum coverage in % (default: the document's limit, else 300) |
| `dryRun` | boolean | Measure each image's highest coverage, change nothing Default: `false`. |
| `force` | boolean | Also convert images with a clipping path or alpha channel (their transparency becomes white) Default: `false`. |

#### `indclaude_run_tools`

CODE MODE – several tool calls in one step, for loops over objects or pages, chained steps, and reading a lot to return a little. code is the body of an async JavaScript function: `await tools.indclaude_find_text({ text: "12 €" })` calls any tool of this server by name (same checks, snapshots and confirmations as a direct call) and returns its text; a failing tool throws (catch it to go on). Return only what you need: the return value and console.log lines are all that comes back. tools.indclaude_describe_tools({ names: ["…"] }) gives exact parameters. No files, network modules or InDesign scripts here: InDesign is reached through the tools only.

| Parameter | Type | Description |
|---|---|---|
| `code` *(required)* | string | Body of an async function, e.g. `const ids = [4512, 4513]; const out = []; for (const id of ids) out.push(await tools.get_object_info({ id })); return out.map((t) => t.split("\n")[1]);` |
| `purpose` | string | One line: what the program does |
| `timeoutSeconds` | number | Stop the program after this many seconds (5-900) Default: `300`. |

#### `indclaude_describe_tools`

Find the tool for a job before writing a script: query (words of the task, English or French, e.g. "replace font", "planches masquées") lists the matching tools with one line each; names gives their exact parameters as a compact signature (for indclaude_run_tools or a direct call).

| Parameter | Type | Description |
|---|---|---|
| `query` | string | What you want to do |
| `names` | string[] | Tool names to describe in full |
| `limit` | number | Matches listed for a query (1-30) Default: `8`. |

#### `indclaude_setup_hebrew_document`

Make the active document a Hebrew (right-to-left) document: text defaults and [Basic Paragraph] become right-to-left, World-Ready Paragraph Composer, language Hebrew, aligned right; page binding right-to-left (the book opens from the right). New text frames then come out right-to-left by themselves. Run it once, right after indclaude_create_document, for any Hebrew layout. Use indclaude_set_rtl for text that already exists.

| Parameter | Type | Description |
|---|---|---|
| `allParagraphStyles` | boolean | Also make every existing paragraph style right-to-left Default: `true`. |
| `existingText` | boolean | Also make every paragraph that contains Hebrew right-to-left Default: `true`. |
| `bindingRightToLeft` | boolean | Page binding right-to-left (Hebrew books and magazines) Default: `true`. |
| `alignment` | `right` \| `justify` \| `justify_all` \| `center` \| `left` \| `keep` | Default alignment for body text Default: `"right"`. |
| `composer` | `paragraph` \| `single_line` | World-Ready composer: paragraph (best) or single_line Default: `"paragraph"`. |

#### `indclaude_set_rtl`

Set text right-to-left for Hebrew: paragraph direction RTL, World-Ready Paragraph Composer, language Hebrew, story direction RTL, and right alignment where the text was aligned left (alignment forces one). Target frames (frameIds: the whole story of each), paragraph styles (styleNames), or the whole document (allStories). onlyHebrew leaves paragraphs without Hebrew letters as they are (mixed Hebrew / English documents).

| Parameter | Type | Description |
|---|---|---|
| `frameIds` | number[] | Text frame ids: every paragraph of their stories |
| `styleNames` | string[] | Paragraph style names to make right-to-left |
| `allStories` | boolean | Every story in the document Default: `false`. |
| `onlyHebrew` | boolean | Only paragraphs that contain Hebrew letters Default: `true`. |
| `alignment` | `right` \| `justify` \| `justify_all` \| `center` \| `left` \| `keep` | right / justify (last line right) / justify_all / center / left / keep. Omitted: left-aligned paragraphs become right-aligned, others stay |
| `composer` | `paragraph` \| `single_line` |  Default: `"paragraph"`. |
| `language` | string | Dictionary language for spelling and hyphenation Default: `"Hebrew"`. |
| `digits` | `default` \| `arabic` \| `hindi` | Digit shapes (Hebrew uses default / arabic = 0-9) |

#### `indclaude_check_hebrew`

Audit the Hebrew text of the active document (read-only). Lists every paragraph with Hebrew letters that is not right-to-left, not on a World-Ready composer, not in the Hebrew language, aligned to the left, or set in a serif font (Hebrew pages use sans-serif fonts only), with frame id, page and the first words. Fix with indclaude_set_rtl (and apply a sans font). Run before export.

| Parameter | Type | Description |
|---|---|---|
| `maxItems` | number | Most problems listed Default: `40`. |

#### `indclaude_check_bridge`

Run first. Checks that InDesign answers: its name and version, the open documents (name, pages, saved or not), how long a call takes, and whether a dialog is blocking it.

_No parameters._

#### `indclaude_see_page`

Look at a page: returns the page as an image plus a short list of what is wrong on it (overset text, empty frames, items outside the page and bleed). Use it after every visual change: wrong colours, clipped text and broken Hebrew show only in the image.

| Parameter | Type | Description |
|---|---|---|
| `pageIndex` | number | Page index (0-based) Default: `0`. |
| `resolution` | number | Resolution in dpi (10-600). 100 reads body text; 150 for small print Default: `100`. |
| `includeBleed` | boolean | Show the bleed around the page Default: `false`. |

#### `indclaude_batch`

Run several tool calls in one go, in order. Each step is { tool, args } with any tool name of this server (with or without the indclaude_ prefix). Returns one line per step (ok / failed with the reason) and every image the steps produced. Stops at the first failure unless continueOnError. Each modifying step is its own step in Edit > Undo; undo({ steps }) takes several back.

| Parameter | Type | Description |
|---|---|---|
| `steps` *(required)* | object[] | The calls, in order |
| `continueOnError` | boolean | Keep going after a failed step Default: `false`. |

#### `indclaude_undo`

Undo the last steps this server made in the active document (Edit > Undo). Only undoes steps named "Claude: ..."; stops at the first step someone else made, so the user's own work is never undone.

| Parameter | Type | Description |
|---|---|---|
| `steps` | number | How many steps to undo (1-50) Default: `1`. |

#### `indclaude_create_outlines`

Turn a text frame into vector shapes (Type > Create Outlines): the text becomes one compound shape, which can then hold a photo (indclaude_place_image_in_shape: "image inside the letters") or take a fill, stroke or gradient. The text is no longer editable afterwards. Optional x/y/width/height (mm) stretch the shape to an exact box, e.g. to match a reference layout. Returns the new shape id.

| Parameter | Type | Description |
|---|---|---|
| `frameId` *(required)* | number | Id of the text frame to outline |
| `keepText` | boolean | Keep the original text frame as well (hidden behind the shapes) Default: `false`. |
| `x` | number | Left edge of the outlines in mm (with y, width, height) |
| `y` | number | Top edge in mm |
| `width` | number | Width in mm |
| `height` | number | Height in mm |

<!-- TOOLS:END -->

## Known limits

- **macOS and Windows.** On macOS the application name is detected automatically (a running InDesign first, then the newest `Adobe InDesign <year>.app` in `/Applications` or `~/Applications`, else `Adobe InDesign 2026`); set `INDESIGN_APP_NAME` to override it. On Windows the version-independent COM ProgID `InDesign.Application` is used (the newest registered version); set `INDESIGN_APP_NAME` or `INDESIGN_COM_PROGID` to pick another installed version.
- One script runs at a time; calls are queued. A modal dialog open in InDesign blocks all tools until it is closed (calls time out after 60 s; on Windows, a call that has to start InDesign first gets 5 minutes).
- Fonts must be installed: unknown fonts are an error (`Font not installed: ...`), not silently ignored.
- Tool scripts run with InDesign's user interaction set to "never interact" (restored afterwards), so an invalid request produces a tool error instead of a modal dialog that would block InDesign.
- Tests and tools act on the *active* document: do not open, close or switch documents in InDesign while a tool run or `npm test` is in progress.
- `place_graphic` handles `.svg`, `.pdf`, `.ai` and `.eps`; only SVG and PDF are covered by the tests.
- Vector previews are limited to 4000 px on the longest side.
- `set_object_overprint` fails for objects with transparency or a blend mode (an InDesign restriction).
- Bright RGB blues, oranges and some greens are outside the CMYK gamut: the conversion returns the nearest printable colour (`convert_rgb_to_cmyk` reports the difference).
- `insert_markdown_text` supports headers, bold, italic and paragraphs only.
- Objects are addressed by id; `pageIndex`/`index` addressing shifts when the stacking order changes.
- `data_merge` needs a document that already contains data field placeholders; it writes one merged file per format (`<document>_merged.pdf` / `.indd`), not one per record.
- `export_epub` uses InDesign's default EPUB settings apart from `version` and `imageFormat`; `package_document` needs a saved document and always ignores preflight errors.
