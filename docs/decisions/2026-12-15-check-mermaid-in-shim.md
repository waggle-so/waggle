# Should Waggle check Mermaid diagrams before it accepts them?

Decided: 2026-12-15 · Case: c_1a5d7590-5802-4aa9-89df-d1b1b3b59644

## Question and choice
Should waggle_ask refuse a Mermaid diagram that does not parse? The human chose "Check in the shim":
"The shim parses each .mmd file with the Mermaid copy that the app uses. When a file does not parse,
waggle_ask returns the parse error and the line, and the agent sends it again."

## Why
Agent C (live demo) sent a sync flow with a ";" inside a label. Mermaid reads ";" as a new statement, so
the app showed "Waggle could not draw this diagram". The agent can fix it alone if the shim tells it why,
and the human never sees a broken diagram.

## Constraints
- Parse with the same Mermaid build the app ships (apps/macos/Sources/Knock/Resources/Mermaid/mermaid.min.js), so the check and the render agree.
- No network call. The check runs locally in the shim.
- The error names the line and the parser message, and suggests the usual causes (; # quotes in labels).
- waggle_update with a diagram gets the same check.
- .svg diagrams are not affected.

## Ruled out
- Add a rule to the guide: quick, but agents can still forget, and nothing catches it.
- Not now: leaves every agent able to send a broken diagram.

## Comments
none

## Open questions
- Is the parse fast enough in the compiled binary (target under 300 ms per file)? Measure in task 1.

## Sources
Case c_1a5d7590-5802-4aa9-89df-d1b1b3b59644. A local parse with the app's mermaid.min.js: the sync flow
fails on line 12 at the ";" and parses with a ",". daemon/src/mcp/shim.ts (diagram staging),
daemon/src/artifacts/stage.ts (stageDiagram).
