# Build the Mermaid check before or after the demo?

Decided: 2026-12-15 · Case: c_d7d89d9a-8e68-4315-8812-803b152d1ac7

## Question and choice
The Mermaid check in the shim (2026-12-15-check-mermaid-in-shim.md) was planned, not built. The human
chose "Before the demo": build it, review it, merge and release 0.2.82 before the demo, then restart
the app.

## Why
Agent C's sync flow still showed "Waggle could not draw this diagram" during the rehearsal. With the
check, the agent gets the line and the cause and fixes the file itself.

## Constraints
- The review comes before the merge.
- No new dependency: Mermaid runs in a vm context with a small fake DOM.
- Only syntax errors reject a file, so the check never blocks a diagram the app can draw.

## Ruled out
- After the demo: other agents can still send a broken diagram on stage.
- Not this week: same problem, for longer.

## Comments
none

## Open questions
none

## Sources
Case c_d7d89d9a-8e68-4315-8812-803b152d1ac7; docs/plans/2026-12-15-check-mermaid-in-shim.md.
