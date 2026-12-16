# Push the link preview branch and open a pull request?

Decided: 2026-12-16 · Case: c_ec03d65b-88e5-48ff-ae8f-f23fcee1804a

## Question and choice
The human chose "Push and open a PR": push relay/link-preview and open a pull request to main. No merge, no deploy.

## Why
- The change is tested (137 relay tests) and small.
- A pull request lets the human review it on GitHub before any deploy.

## Constraints
- No merge and no relay deploy before the human approves a review.

## Ruled out
- Keep it local: the review needs the change on GitHub.

## Comments
none

## Open questions
none

## Sources
- Case c_ec03d65b-88e5-48ff-ae8f-f23fcee1804a
- `docs/decisions/2026-12-16-shared-link-preview.md` (on relay/link-preview)
