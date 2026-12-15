# Tasks: check Mermaid diagrams in the shim

From the record: docs/decisions/2026-12-15-check-mermaid-in-shim.md

## 1. Parse .mmd files when staging a diagram
Criteria:
- stageDiagram (daemon/src/artifacts/stage.ts) parses a .mmd file with the app's mermaid.min.js, loaded
  locally with a small DOM shim (no network).
- A file that does not parse throws ArtifactError with code `diagram_parse_error` and a message with the
  line and the parser text.
- Parse time measured in the compiled binary, under 300 ms for a 50-line diagram.
From: Constraints, "Parse with the same Mermaid build the app ships".

## 2. Return a fixable error to the agent
Criteria:
- waggle_ask and waggle_update return the error text and do not create the case or round.
- The message adds: "Common causes: ; # or quotes inside a label. Use a comma or and."
From: Constraints, "The error names the line and the parser message, and suggests the usual causes".

## 3. Tests and docs
Criteria:
- Unit tests: the demo sync flow with ";" fails with line 12. The same file with "," passes. An .svg passes untouched.
- docs/protocol-mvp.md lists `diagram_parse_error`. The guide (daemon/src/guide/artifacts.md) and the
  waggle-diagram skill name the label rule.
From: Constraints, "waggle_update with a diagram gets the same check".
