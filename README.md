# InDesign MCP Server

English · [Français](README.fr.md)

An AI agent changes your InDesign documents when you ask, then shows you what changed. It reaches almost everything InDesign does: text, styles, layout, grids, masters, colour, images, alternate layouts, export.

![Review of a task: before and after, with numbered changes](assets/readme/review-objects.png)

<br>
<br>

## How a task goes

1. [You ask](#1-you-ask)
2. [The agent finds where, and asks first](#2-the-agent-finds-where-and-asks-first)
3. [A copy before the first change](#3-a-copy-before-the-first-change)
4. [The work: only what you asked changes](#4-the-work-only-what-you-asked-changes)
5. [The review](#5-the-review)

<br>
<br>

## 1. You ask

**Corrections**

> - Page 12, the price is now 15 €.
> - Apply the client's comments. *(with their PDF or Word file)*
> - The 9.3 pt body text goes to 9/12.

**Typography**

> - Apply the French typography rules.
> - Sort out the bad line breaks in the intro.
> - Replace Brand Sans Pro with Brand Sans Next.

**Layout**

> - Lay out an A5 flyer from this brief.
> - Page 4 doesn't line up any more, snap it back.
> - Put the photo inside the letters.

**Pages and masters**

> - Move the logo repeated on every page onto a master.
> - The page numbers are typed by hand, make them automatic.

**Colour and versions**

> - Change the purple to the brand red across the doc.
> - I need a web version and a print version.

**Print and export**

> - Make the file print-ready.
> - Check the ink coverage, the printer wants 280 %.
> - Package the document for the printer.

**Questions**

> - Who moved this block?
> - What differs between page 3 and Tablet:3?
> - Which fonts are missing?

<br>
<br>

## 2. The agent finds where, and asks first

Before changing anything, the agent finds the pages and objects concerned. Whatever is unclear, it asks you, with the answer it suggests.

<br>

### Client comments

The agent reads the annotations of a PDF and the comments of a Word file, and finds each one in the InDesign document, with its page and frame:

- **In a PDF:** struck-out text to delete, an insertion mark with the text to add, a replacement (strike-out and insertion grouped, as Acrobat makes them), highlights and underlines with their comment, notes and text boxes placed near a line, replies and check marks. Drawings, shapes, stamps and attachments are listed with the nearest line.
- **In a Word file:** comments with their replies and their "resolved" state, tracked insertions and deletions, moves included.

It applies what is clear once you agree. The rest is yours to judge: a highlight with no comment, a drawing, a vague note, a comment that looks already done, text no longer in the document. For each, it asks you.

<br>

### A new document

> - New doc: A5 flyer, two pages, here's the brief.

Before the first page, the agent asks a few questions, each with a suggested answer: where to save the file, the format, single or facing pages, bleed, margins, the column grid, page numbers, print or screen, the fonts, justification, hyphenation.

It then builds the frame: masters with the grid and page numbers, layers, styles set on the baseline grid. Each block lands on the columns, grouped under a name such as "Sidebar" or "Title block". The brief can be a Word file or a PDF.

<br>
<br>

## 3. A copy before the first change

Before the first change of a task, the agent copies the document, unsaved changes included.

- The copy carries the date and the reason, for example `Brochure__2026-11-27_14h32m05__price fix p12.indd`, in an `InDesign Agent Backups` folder next to the document.
- It stays until you ask for it to be removed.
- To go back:

  > - Go back to the version before the price fix.
  > - Undo everything since this morning.

  The agent lists the copies and reopens the one you pick, after saving the current state.
- The document is saved at the end of each review.

<br>
<br>

## 4. The work: only what you asked changes

The agent changes the objects concerned, one by one. The rest of the page stays as it was, and what you change yourself in InDesign while it works is left out of its review.

<br>

### French typography

> - Apply the French typography rules to page 9.
> - Run a French typo pass on page 9.

Guillemets, apostrophes, dashes, ellipses and no-break spaces are fixed. You see what each rule would change first, and can turn rules off.

<img src="assets/readme/job-french.png" width="720" alt="A French page before and after the typography rules">

<br>

### Line breaks and justification

#### Weak breaks, widows and orphans

> - Check the line breaks before it goes out.
> - Fix the widows and orphans.
> - No more short words at the end of lines, please.

The agent finds:

- a last line of one word or a few letters;
- a line alone at the bottom of a column (orphan) or at the top of the next (widow);
- a line that ends on a word that belongs with the next: "the", "their", "Mr.", a number before its unit, "New | York", a first name and a name.

The check then the fix on a ragged page without hyphenation, as InDesign composed them:

![A page of text before and after the line breaks were fixed](assets/readme/line-breaks.png)

It fixes them first with a no-break space, a line break (never a new paragraph) or keep options. Tightening or narrowing the letters comes last, and it tells you where. In a heading, it asks before touching a short line. In justified text, it drops a fix that would widen the spaces of a line.

Text placed in bulk, from a Word file for example, is checked as soon as it is placed. In French text, the same pass also finds missing no-break spaces before « : ; ! ? » and inside guillemets.

<br>

---

#### Justification

For justified text, the agent proposes other settings than InDesign's defaults: word spacing 100 / 100 / 133 %, letter spacing −2 / 0 / 2 %, glyph scaling 98 / 100 / 102 %. Each line then adjusts on the spaces and the letters, instead of the spaces alone: the gaps between words shrink, and the rivers with them. It applies them once you agree, and every value can be changed:

> - Allow word spaces up to 120 % only.
> - No glyph scaling in this document.

> - Measure the word spaces on page 12.

The agent measures each space as InDesign set it. Past 133 %, the maximum of the settings, the space shows in red. From one measure to the next, a figure that goes down turns green, one that goes up turns red. The same page with InDesign's settings, then with the proposed ones:

![The same text justified with InDesign's defaults and with the proposed settings, spaces past 133 % in red](assets/readme/justification.png)

<br>

---

#### Hyphenation

The agent recommends no hyphenation, and asks at the start of a new document. With hyphenation, it proposes:

| | Recommended | InDesign's default |
|---|---|---|
| Words with at least | 7 letters | 5 letters |
| After first / before last | 2 / 2 letters | 2 / 2 letters |
| Hyphen limit in a row | 3 | 3 |
| Hyphenation zone | 12.7 mm | 12.7 mm |
| Slider | toward "Fewer hyphens" | in the middle |
| Capitalised words, last word | not hyphenated | hyphenated |
| Hyphenate across column | yes | yes |

With hyphenation on, the line-break check also finds words hyphenated across columns and too many hyphens in a row.

<br>

### Ink coverage for print

> - The printer wants 300 % at most.
> - Check the TAC on the cover, max 300 %.

Beside the page, the agent shows where it goes past the limit. It can bring colours and placed images under it: the original images stay, and the new ones are linked in their place. The limit can be changed, such as 260 % for uncoated paper.

<img src="assets/readme/ink-coverage.png" width="720" alt="The page as it is, and beside it the areas above 300 % ink coverage in yellow to red">

<br>

### When something is out of reach

- **A setting no tool reaches** (print booklet, colour settings, table of contents, preferences): the agent tells you where it is in InDesign's menus, in your language, and keeps it on the list until you say it's done.
- **A property no tool covers**: the agent can run a short script on the open document. Scripts can't touch your files, your system or the menus.
- **A tool that fails or is missing**: the agent first checks whether the server has an update. Otherwise it writes the problem down, without client names or text, in a notes file you can send to the author.

<br>
<br>

## 5. The review

After each task, you see each spread it touched, before and after, and a table of the changes.

<br>

### Reading a zone label

![What each symbol of a zone label means](assets/readme/label-legend.png)

<br>

### Whole spreads

![A spread: a band across the fold, a no-break space and a removed forced line break](assets/readme/review-spread.png)

| # | Page | Element | Property | Before | After | Change |
|---:|---|---|---|---|---|---|
| 1 | 2 | Text frame #63 «Un papier recyclé, imprimé prè…» | Spaces / breaks | Un papier recyclé, ~~[space] [↵ forced line break]~~ imprimé près de chez vous. | Un papier recyclé, **[space]** imprimé près de chez vous. | Modified |
| 2 | 2 | Rectangle #61 «Banner» | Position / size | x 70 · y 190 · 226 × 20 mm | x 40 · y 190 · 256 × 20 mm | Modified |
| 2 | 2 | Rectangle #61 «Banner» | Fill | Black | Signal | Modified |
| 3 | 3 | Text frame #64 «Horaires d’ouverture : de 9 h …» | Spaces / breaks | Horaires d’ouverture ~~[space]~~ : de 9 h à 19 … | Horaires d’ouverture **[no-break space]** : de 9 h à 19 … | Modified |

<br>

### Text, added and removed objects

<img src="assets/readme/review-text.png" width="720" alt="Text edited, an object added and one removed">

<br>

### Objects moved to another page

<img src="assets/readme/review-move.png" width="720" alt="An object moved from page 2 to page 3">

<br>

### Pages moved, added or removed

<img src="assets/readme/review-pages.png" width="480" alt="Page map: a page moved and a page added">

<br>
<br>

## Seeing and comparing the document

<br>

### Every spread at once

![The document from above: two alternate layouts, a hidden spread](assets/readme/document-map.png)

<br>

### Two versions side by side

<img src="assets/readme/compare-layouts.png" width="720" alt="The same page in the RGB and CMYK layouts">

<br>

### Any two pages laid over each other

> - What changed between page 4 and its copy on page 5?
> - Diff page 4 against page 5.

The agent shows the two pages side by side, the differences as numbered zones:

<img src="assets/readme/compare-pages-side.png" width="720" alt="Page 4 and its copy on page 5 side by side, the zones that differ numbered">

Then it lays them over each other and lists the objects under each zone:

<img src="assets/readme/compare-pages.png" width="480" alt="Page 4 laid over page 5, the differences in magenta">

<br>
<br>

## Examples, reviewed

<br>

### Back on the grid

> - Put page 4 back on the grid.
> - Realign page 4 to the columns.

<img src="assets/readme/job-grid.png" width="720" alt="Two photos snapped to the margin, the columns and the baseline grid">

<br>

### One swatch for another

> - The violet is now our signal red.
> - Swap the violet swatch for signal red.

<img src="assets/readme/job-swatches.png" width="720" alt="Four shapes recoloured from violet to red">

<br>

### One type system

> - One family for the headings, body at 9/12.
> - Clean up the type: one heading font, body 9/12.

The body changes once, in its paragraph style, and the review names the style instead of listing every frame.

<img src="assets/readme/job-type.png" width="720" alt="Headings in one family, three columns following one style change">

<br>

### A page fixed for print

> - Fix page 7 before it goes to the printer.
> - Preflight page 7 and fix what's wrong.

<img src="assets/readme/job-repair.png" width="720" alt="A photo extended to the bleed, overset text fixed, a missing link relinked">

<br>

### Pasted into a shape

> - Put the harbour photo inside the letters.
> - Paste the photo into the title.

<img src="assets/readme/job-paste-into.png" width="720" alt="A photo pasted into the word SEA">

<br>
<br>

## Built for long sessions

Every exchange fills the agent's working memory and costs a little. The server keeps as little there as it can:

- Safety copy, page pictures, comparison, line-break check and saving happen without the agent asking.
- A repeated task, like the same detail on 40 pages, goes out as one program instead of 40 calls.
- Answers keep only what changed and where, with images cropped to the part that counts.
- The agent first sees about fifteen tools and looks up the others when it needs them.

<br>
<br>

## Getting started

You need Adobe InDesign, macOS or Windows, and Node.js 18 or later (22 for code mode, where the agent chains many steps in one call).

<br>

### Claude Code: install the plugin

```
/plugin install indesign --marketplace yo-l-an/indesign-mcp-server
```

The plugin brings the server and a skill that tells Claude when and how to use it. To get every update as soon as it is published, turn on auto-update once in `/plugin` → Marketplaces → indesign-mcp-server. Otherwise update by hand from `/plugin` → Installed → indesign → Update now.

<br>

### Claude Desktop and other MCP clients

```bash
git clone https://github.com/yo-l-an/indesign-mcp-server.git
cd indesign-mcp-server
npm install
```

In Claude Desktop's `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "indesign": {
      "command": "node",
      "args": ["/path/to/indesign-mcp-server/index.js"],
      "env": { "INDESIGN_TOOLS": "compact" }
    }
  }
}
```

`compact` shows the agent 14 tools instead of 150, which keeps its context small. It can still use all of them. On Windows, write the path with double backslashes (`C:\\path\\to\\index.js`). The server also sends its skill to clients that support skills over MCP. To update, ask the agent to check for updates, or run `git pull` and restart the client.

<br>

### First use

Open InDesign and ask your agent to work on a document. On macOS, allow your client to control InDesign the first time it asks.

Other settings (InDesign version, backup folder, saving): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#options).

<br>
<br>

## Safety

- Tools only reach your home folder, the shared folder and the folders you allow.
- The agent asks before deleting or overwriting a file.
- Backups are never deleted. Review images are temporary and deleted after 3 days.

<br>
<br>

## More

- [docs/TOOLS.md](docs/TOOLS.md): every tool and its parameters.
- [GUIDE.md](GUIDE.md) and [docs/LAYOUT-GUIDE.md](docs/LAYOUT-GUIDE.md): the steps the agent follows.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): settings, tests, troubleshooting.

Issues and pull requests are welcome.

MIT license. Based on [indesign-mcp-server](https://github.com/lucdesign/indesign-mcp-server) by lucdesign (MIT). PDF reading by [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0). Review images use [Inter](https://rsms.me/inter/) by Rasmus Andersson (SIL Open Font License 1.1).
