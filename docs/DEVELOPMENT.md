# Development

How the server runs scripts in InDesign, how to debug and test it. Contributor rules for agents are in [CLAUDE.md](../CLAUDE.md).

## Options

Set these in the `env` block of the MCP client configuration. All are optional.

| Variable | Effect |
|---|---|
| `INDESIGN_TOOLS` | `compact`: list 14 core tools to the client; every tool stays callable through `run_tools` or by name. |
| `INDESIGN_APP_NAME` | InDesign version to use, e.g. `Adobe InDesign 2025`, when several are installed. |
| `INDESIGN_COM_PROGID` | Windows: exact COM ProgID, e.g. `InDesign.Application.2026`. |
| `INDESIGN_BACKUP_DIR` | Folder for backups (default: `InDesign Agent Backups/` next to the document). |
| `INDESIGN_AUTO_SAVE` | `0`: the review does not save the document at the end of a task. |
| `INDESIGN_AUTO_SNAPSHOT` | `0`: no automatic backup and snapshot before the first change. |
| `INDESIGN_DEFAULT_SAVE_DIR` | Folder for documents saved without a path (default `~/Documents`). |
| `INDESIGN_ALLOWED_DIRS` | Extra folders the tools may read and write, besides your home folder and the shared folder (`:`-separated on macOS, `;` on Windows). |
| `INDESIGN_ALLOW_ARBITRARY_CODE` | `1`: enables `execute_indesign_code` (raw ExtendScript). Off by default. |
| `INDESIGN_NOTES_PATH` | Where `add_improvement_note` writes (default `NOTES.md` in the server folder; the plugin sets the plugin's data folder, which survives updates). |
| `INDESIGN_INSTALL` | `plugin` (set by the plugin): `check_server_updates` sends the user to Claude Code's plugin update instead of `git`. |

Snapshots and review images live in `$TMPDIR/indesign-mcp-review/`. They are deleted after 3 days (the newest 300 are kept, and the ones the current session still compares against are never deleted). `run_script` works on the open document only (no files, system, menus, saving or exporting); code mode programs run with no file system and no subprocesses.

## Plugin and skill

The repository is a Claude Code plugin and its own marketplace: `.claude-plugin/plugin.json` (the server, started with `${CLAUDE_PLUGIN_ROOT}/index.js`) and `.claude-plugin/marketplace.json` (`source: "./"`). Claude Code runs `npm ci` from `package-lock.json` when it installs the plugin, so every dependency must be a plain registry package pinned in the lockfile.

- **Updates:** `plugin.json` has no `version`, so Claude Code takes the commit as the version: a push to `main` is a release. Set a `version` only to hold users on a release, and then bump it at every release.
- **One skill, two ways in:** `skills/indesign/SKILL.md` is loaded by the plugin and served by the server over MCP (extension `io.modelcontextprotocol/skills`: `skills/list`, `skills/get`, and each file as a `skill://indesign/<file>` resource; `lib/mcp-skills.js`). The skill points to `get_usage_guide`, so the guides stay the single source of truth. A new skill = a folder under `skills/` whose `name` is the folder name.
- **Checking:** `claude plugin validate .`; load it with `claude --plugin-dir <a copy of the repository>`. Claude Code skips the plugin's server when an MCP server configured by hand runs the same `index.js`, so load a copy from another folder to see the plugin's own server.

## How scripts run

Each tool generates ExtendScript and writes it to a temp `.jsx` file. On macOS one long-running JXA process (`osascript -l JavaScript`, started on the first call) keeps the connection to InDesign and runs each file with `doScript`: about 15 ms per call instead of about 200 ms for a new `osascript` each time. If that worker cannot start, each call falls back to `do script (POSIX file "...") language javascript` through a fixed three-line AppleScript (`INDESIGN_EXECUTOR=osascript` forces the fallback). On Windows a small JScript file run with `cscript` creates the `InDesign.Application` COM object and calls `DoScript(path, ScriptLanguage.JAVASCRIPT)` (see `lib/launcher-windows.js`). Tool arguments never become part of the AppleScript or JScript launcher. Arguments are validated against the tool's schema before use, and embedded in scripts only as JSON string literals (`jsStr`), checked numbers (`jsNum`) or checked identifiers (`jsEnum`). The script's last expression is captured with `eval`, so multi-line final expressions work.

Execution goes through one module, `lib/executor.js`: it wraps the script, runs one script at a time, and reads a result envelope (`OK` + value, or `ERR` + code + line + message). A script fails only by throwing; the wording of a returned value never turns it into an error. Tests run the same executor with an in-memory adapter. Tool modules reach it only through the tool context (`lib/tool-context.js`), never through the server object. Errors carry InDesign's error number and never depend on its localised message text. Validation errors of the server itself (`No document open`, `Swatch not found: X`, `Paragraph style not found: X`, ...) are English and the same on every system.

### Code mode
`run_tools` (`tools/code-tools.js`) runs the agent's JavaScript in a child process (`lib/code-runner.js`) started with Node's permission model (`--permission`, read access to the runner file only): no file system, child processes or workers. `tools.<name>(args)` in the program becomes an IPC message; `lib/code-mode.js` runs it through the registry (schema, path policy, confirmations, snapshot hooks) and sends the text back. Only the return value and console lines reach the agent (20 000 characters at most). `run_tools` and `execute_indesign_code` cannot be called from a program. Needs Node 22+. `describe_tools` and the hints of `run_script` search the tool definitions with `lib/tool-search.js` (English and French words). `INDESIGN_TOOLS=compact` lists only `COMPACT_TOOLS` (index.js) to the client; every other tool stays callable.

### ExtendScript gotchas (for contributors)
- Never write `a === b ? x : c === d ? y : z`: InDesign's ExtendScript mis-parses chained ternaries with `===` (it returned the wrong branch). Use `if / else if`.
- Compare enums with `String(value).indexOf("NAME") === 0` rather than `===` against the enum constant inside larger expressions.
- Reserved words such as `char`, `int`, `long` cannot be variable names ("Illegal use of reserved word").
- Look objects up with `doc.pageItems.itemByID(id).getElements()[0]`; the plain result is a generic `PageItem` without type-specific properties.
- A PDF preset overrides `app.pdfExportPreferences` (bleed, slug); only `pageRange` is taken from the preferences.
- Find/change skips master pages unless `app.findChangeTextOptions.includeMasterPages` / `app.findChangeGrepOptions.includeMasterPages` is true, even on a story that sits on a master: set it, and restore it after.
- Geometry on a facing master spread follows the ruler origin: with the spread origin, `[y, 10, …]` added to the right master page lands on the left one, and `page.masterPageItems` is then empty. The wrapper switches to page origin only when a document is open when the script starts; a script that creates its document must set `viewPreferences.rulerOrigin` itself.
- Alternate layouts are sections: `section.alternateLayout` names the layout, `page.appliedAlternateLayout` is the page's section. `doc.createAlternateLayout(spreads, name, width, height, copyStyles, linkStories, LayoutRuleOptions)` and `doc.deleteAlternateLayout(name)` create and remove them.
- In a story's `contents`, the page-number character reads `\u0018` and the section marker `\u0019`; `characters[i].contents` gives the `SpecialCharacters` enum instead.

### Debugging
Scripts live in `$TMPDIR/indesign-mcp/` (macOS) or `%TEMP%\indesign-mcp\` (Windows). A successful run deletes its script; a failed run **keeps** it and the error message ends with `[debug script: <path>]`. Kept scripts older than three days are removed automatically. Open the `.jsx` in the ExtendScript debugger, run it from InDesign's Scripts panel, or on macOS run it with `osascript -e 'tell application "Adobe InDesign 2026" to do script (POSIX file "<path>") language javascript'`.

## Testing

```bash
npm test
```

`tests/run-tests.mjs` starts InDesign if it is not running, drives the server over MCP and asserts the results against scratch documents: A5 landscape flyer with styles, frames, image placement, rotate, delete, PDF export (Print, Web, HighQualityPrint, PressQuality, page range, bleed, slug) and PNG/JPEG export at 72/100/300 dpi, plus error handling. It only closes documents it created itself. `npm run docs` regenerates the tool reference in [TOOLS.md](TOOLS.md).

`npm run test:offline` needs no InDesign: it checks the generated scripts and the argument handling (`test/`).

`npm run test:document` builds one real test file, `tests/output/mcp-test-document.indd` (plus a PDF and a PNG export), with layers, swatches, styles, text, Markdown, shapes, paths, a table, an image and page operations. Each step is checked. Set `KEEP_OPEN=1` to leave the document open in InDesign and look at it.

The live tests run on macOS and Windows. They use Helvetica Neue (macOS) or Segoe UI (Windows) with one extra style (Medium / Semibold); set `INDESIGN_TEST_FONT` and `INDESIGN_TEST_FONT_STYLE` to use another installed family. Exact CMYK values are only checked when the document profile is PSO Coated v3; with other colour settings (for example Coated FOGRA39) the colour tests check plausible values instead. On Windows, the file-symlink check is skipped unless Developer Mode or admin rights allow symlinks.

### README images

`npm run screenshots` renders the review images of the README into `assets/readme/` from fixture pages (`scripts/readme-screenshots.mjs`), with no InDesign. Run it after changing how review images are drawn.

`npm run screenshots:live` (InDesign running, `INDESIGN_APP_NAME` when needed) makes the images and results only InDesign can make with the real tools, on scratch documents it closes without saving: `line-breaks`, `justification` and `ink-coverage` images, and in `scripts/readme-live.json` the output of `french_typography`, `snap_to_grid` and `read_feedback` that the offline scenarios draw. `node scripts/readme-live.mjs lines` runs one scene (lines, justification, ink, french, grid, feedback). Run it after changing one of those tools, then `npm run screenshots`.

## Troubleshooting

### Common Issues

**"Adobe InDesign not found"**
- Ensure InDesign is installed and running, or set `INDESIGN_APP_NAME` to its exact name if auto-detection picks the wrong one
- macOS: allow your MCP client to control InDesign in System Settings > Privacy & Security > Automation
- Windows: "not installed or not registered for scripting (COM error ...)" means the COM ProgID is missing. Check that `InDesign.Application` exists under `HKEY_CLASSES_ROOT`, set `INDESIGN_COM_PROGID` to a registered version, or repair the InDesign installation from the Creative Cloud app

**"Script execution failed"**
- Read the error: it carries the InDesign error code and, for unexpected failures, the path of the kept script (`[debug script: ...]`, see [Debugging](#debugging))
- Make sure no dialog is open in InDesign

**"Tool not found"**
- Restart MCP client after configuration changes
- Verify server is running with `node index.js`

### Debug Mode
```bash
node --inspect index.js
```
