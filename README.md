# INDESIGN.CLAUDE.MCP

One MCP server that lets Claude build, correct and check Adobe InDesign documents, on **Windows and macOS**.
Every tool is prefixed `indclaude_`, so it can live next to other InDesign connectors.

- **One Ctrl+Z per action.** Every modifying tool call is a single named step in Edit > Undo ("Claude: create_text_frame"), the automatic right-to-left for Hebrew included. `indclaude_undo` takes Claude's steps back and stops at the first step the user made.
- **Claude sees the page.** `indclaude_see_page` returns the page as an image plus a list of overset text, empty frames and items outside the page.
- **Hebrew and right-to-left.** `setup_hebrew_document`, `set_rtl`, `check_hebrew`; text tools that write Hebrew set it right-to-left automatically (World-Ready Paragraph Composer, language Hebrew, story direction RTL, right alignment). The audit also flags serif fonts on Hebrew text.
- **Batches.** `indclaude_batch` runs many tool calls in one round trip and names the step that failed; `indclaude_run_tools` runs a JavaScript program that calls the tools.
- **166 tools**: documents, pages, masters, grids and guides, layers, text and styles, line breaks and justification, tables, images and PDF/AI placing, vector paths and SVG, colour and ink, effects, alignment, export (PDF, PNG/JPEG, EPUB, package), preflight, before/after review with backups, client feedback from commented PDFs and Word files.
- `#RRGGBB` colours work everywhere a swatch name does (the swatch is created on the fly).

## How it reaches InDesign

No panel or plugin inside InDesign is needed: InDesign only has to be installed (it is started if it is not running).

| | Windows | macOS |
|---|---|---|
| Transport | COM: `cscript` runs `InDesign.Application.DoScript` | a long-running JXA worker (`osascript -l JavaScript`, ~15 ms per call), falling back to one `osascript` per call |
| Version | the newest registered `InDesign.Application[.YEAR]` (override `INDESIGN_COM_PROGID`) | a running InDesign, else the newest `/Applications/Adobe InDesign *.app` (override `INDESIGN_APP_NAME`) |
| Tested | InDesign 2027 (22.0.1) on Windows 11 | not yet: see `MAC-HANDOFF.md` |

Each call writes the generated ExtendScript to a temp file, wraps it (no dialogs, millimetres, one undo group) and reads a result file back. User values enter scripts only through escaping helpers (`jsStr` / `jsJson` / `jsNum`), so text like Hebrew, quotes or code cannot break out.

## Install

Node 18 or newer.

```
npm ci
```

Claude Code:

```
claude mcp add indesign-claude-mcp -- node "<path>/indesign-claude-mcp/index.js"
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "indesign-claude-mcp": {
      "command": "node",
      "args": ["<path>/indesign-claude-mcp/index.js"],
      "env": { "INDESIGN_ALLOWED_DIRS": "<folders Claude may read and write>" }
    }
  }
}
```

### Settings (environment variables)

| Variable | Meaning |
|---|---|
| `INDESIGN_ALLOWED_DIRS` | Extra folders tools may read and write (the home folder is allowed; system folders never) |
| `INDESIGN_TOOLS=compact` | List 23 core tools only; every other tool stays callable by name or through `run_tools` |
| `INDESIGN_APP_NAME` / `INDESIGN_COM_PROGID` | Choose the InDesign version (Mac / Windows) |
| `INDESIGN_UNDO_GROUPS=0` | Turn off one-step undo |
| `INDESIGN_AUTO_RTL=0` | Turn off automatic right-to-left for Hebrew text |
| `INDESIGN_AUTO_SNAPSHOT=0` | No automatic before-snapshot ahead of modifying tools |
| `INDESIGN_ALLOW_ARBITRARY_CODE=1` | Unlock `execute_indesign_code` (off by default) |

## Tests

```
npm run test:offline     # no InDesign needed: 365 tests + a syntax check of ~2,700 generated scripts
npm test                 # live, against a running InDesign
```

## Where it comes from

Built on **yo-l-an/indesign-mcp-server** v2.0.0 (MIT; itself from lucdesign/indesign-mcp-server). Ten public InDesign MCP servers were compared; the ideas taken from each are listed in `CREDITS.md`. Tool reference: `docs/TOOLS.md`. Internals: `docs/DEVELOPMENT.md`, `AGENTS.md`.
