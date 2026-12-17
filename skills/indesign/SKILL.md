---
name: indesign
description: Adobe InDesign through the indesign MCP server. Use when the user asks to correct, check or build an InDesign document — a page, a text, a price, a style, a layout, client feedback (commented PDF, Word comments), line breaks, French typography, print checks or export.
---

# InDesign

The `indesign` MCP server drives the InDesign open on the user's Mac. Its tools are named `mcp__indesign__<tool>`, or `mcp__plugin_indesign_indesign__<tool>` when it comes from the Claude Code plugin; when they are deferred, load them with a tool search for `indesign` plus the tool name.

## Where the docs are

Every guide comes from the server, verbatim and current, through one tool call. The files live in the server's folder, outside the user's project: reach them through these calls, which answer in one step.

| Need | Call |
|---|---|
| The correction workflow: scope, backups, review, saving, client files, errors | `get_usage_guide()` |
| Building a layout: new document, grids, masters, folios, spreads, alternate layouts | `get_usage_guide({ topic: "layout" })` |
| A setting no tool reaches, with its InDesign menu path for the user | `get_usage_guide({ topic: "manual-settings" })` |
| The tool for a job (English or French words) | `describe_tools({ query: "replace font" })` |
| A tool's exact parameters | `describe_tools({ names: ["export_pdf"] })` |
| A tool that fails, or a feature that seems missing | `check_server_updates()`, then `read_improvement_notes()` |

## Before the first change

1. Read the guide for the task, once per session: `get_usage_guide()` for a correction, `get_usage_guide({ topic: "layout" })` for a new layout.
2. Client files (a commented PDF, a Word brief or feedback) → `read_feedback` / `read_source_document`, then triage with the user before changing anything.

**Done when** the guide is read and the scope (pages, objects) is known.

## Working

- Follow the guide's five steps: scope → `prepare_edit` → change by object id → `review_compare` → close. The review images and table go to the user.
- Chain many steps in one `run_tools` program.
- After `check_server_updates`, note what is still wrong with `add_improvement_note`.
- Backups are permanent: delete one only when the user asks.

**Done when** the user has the review of every change they asked for, and nothing else changed.
