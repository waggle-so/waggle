# Diagrams use one font for drawing and measuring

Date: 15 Dec 2026 · Case c_dad90929-7e78-4730-98c7-c5f62de0077a · PR #51

## Question and choice

Ship the Mermaid font fix as 0.2.83? Choice: Approve. Merge PR #51 and release 0.2.83 locally.

## Why

Sequence diagrams clipped their notes and put labels on the box edges. The neutral theme draws text in its own font, but sequence diagrams measure text with Open Sans, so the drawn text was wider than its box. One system font for drawing and measuring fixes it.

## Constraints

- The fix must not wrap text or change the diagram layout in other ways.
- No network fonts: the app is local only.

## Ruled out

- Text wrapping (`wrap: true`, width 180): labels broke into choppy lines.

## Comments

None.

## Open questions

None.

## Sources

- `apps/macos/Sources/Knock/Review/DiagramPage.swift` (mermaid.initialize).
- Headless Chrome before and after screenshots of the sync-flow sequence diagram.
