---
name: indesign
description: Adobe InDesign through INDESIGN.CLAUDE.MCP (tools prefixed indclaude_). Use when the user asks to build, correct, check or export an InDesign document — a page, a text, a style, a layout, Hebrew / right-to-left text, client feedback (commented PDF, Word comments), line breaks, print checks or export.
---

# InDesign

INDESIGN.CLAUDE.MCP drives the InDesign open on the user's computer (Windows or Mac). Every tool is named `indclaude_<tool>`; when they are deferred, load them with a tool search for `indclaude` plus the tool name.

## Start

1. `indclaude_check_bridge()`: InDesign answers, its version, the open documents. A timeout almost always means a dialog is open in InDesign: ask the user to close it.
2. Read the guide for the task, once per session: `indclaude_get_usage_guide()` for a correction, `indclaude_get_usage_guide({ topic: "layout" })` for a new layout (it holds the Hebrew rules).

| Need | Call |
|---|---|
| The tool for a job | `indclaude_describe_tools({ query: "replace font" })` |
| A tool's exact parameters | `indclaude_describe_tools({ names: ["export_pdf"] })` |
| A setting no tool reaches, with its menu path | `indclaude_get_usage_guide({ topic: "manual-settings" })` |

## Working

- **Hebrew**: `indclaude_setup_hebrew_document()` right after creating the document; Hebrew text becomes right-to-left by itself; `indclaude_set_rtl` for existing text; `indclaude_check_hebrew()` before export. Sans-serif fonts only, dates DD.MM.YYYY.
- **Look at every visual change** with `indclaude_see_page({ pageIndex })`: the page image plus overset text, empty frames and stray items.
- **Several steps**: `indclaude_batch({ steps: [{ tool, args }, ...] })` reports which step failed; `indclaude_run_tools` for loops.
- **Undo**: every modifying call is one step in Edit > Undo named "Claude: <tool>"; `indclaude_undo({ steps })` takes this server's steps back and never the user's.
- Corrections to an existing document follow the guide's five steps: scope → `prepare_edit` → change by object id → `review_compare` → close.
- Backups are permanent: delete one only when the user asks. A bug or missing feature: `indclaude_add_improvement_note`.

**Done when** the user has what they asked for, `see_page` shows it, and (Hebrew) `check_hebrew` reports no problems.
