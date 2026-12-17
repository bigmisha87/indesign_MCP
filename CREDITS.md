# Credits

INDESIGN.CLAUDE.MCP is built on **yo-l-an/indesign-mcp-server** v2.0.0 (MIT, © 2025 lucdesign and contributors). Its code is the base of this repository: executor (Windows COM, macOS JXA worker), registry and policy, review workflow, layout guide, and most tools.

Ideas taken from other public InDesign MCP servers (compared on 17.12.2026; no code copied from projects without a licence):

| Project | Licence | What we took |
|---|---|---|
| zachshallbetter/adobe-mcp | MIT | Right-to-left property names: paragraph direction, `$ID/HL Composer Optyca` (World-Ready composer), story direction, digits |
| litoondev/indesign-mcp-server-awesome | MIT | One undo step per tool with `app.doScript(..., UndoModes.ENTIRE_SCRIPT, name)`; undo that checks the step name first |
| studio-prisma/indesign-mcp-server | MIT | Undo steps named after the tool; layout checks (overset, empty frames, off-page items) behind `see_page` |
| staublicht/indesign-mcp-server | MIT | (ancestor of the base) `render_preview`, the "look before acting" guide |
| SanNw/Indesign-MCP | MIT | `check_bridge` as the first call |
| patric-dreier / bejaminjones / dshavit75-coder indesign-mcp | none | Ideas only: a uniform result shape, documented ExtendScript gotchas |
| chris-enea/indesign-mcp | none | — |

The full comparison (Hebrew) is in `../מסמכים/השוואה ותוכנית.md`.
