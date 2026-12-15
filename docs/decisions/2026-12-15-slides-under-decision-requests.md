# Slides live under the essay, and PR #48 merges now

Date: 15 Dec 2026 · Cases c_e6c85bd9-39fb-4261-9f12-e69de3038262 (Doc link), c_e062517b-a027-4738-a971-b74e2952a0dc (merge)

## Question and choice

1. Change the AI Aperitivo event Doc link from waggle.so/intro to waggle.so/decision-requests/slides? Choice: use the new link.
2. Merge the slides PR #48 now? Choice: merge now, with the skip-release label.

## Why

The slides follow the Decision requests essay section by section, so they live under its path. The new link does not depend on the /intro redirect. Merging now makes main match the live site, so a deploy from main cannot drop the slides before the demo.

## Constraints

- waggle.so/intro keeps working: it redirects (308) to /decision-requests/slides/.
- The merge must not start an app release.

## Ruled out

- Keep /intro in the Doc: works through the redirect, but hides where the slides belong.
- Merge after the demo: leaves the live site ahead of main during the demo.

## Comments

None.

## Open questions

None.

## Sources

- `site/vercel.json` (redirects), `site/decision-requests/slides/index.html`.
