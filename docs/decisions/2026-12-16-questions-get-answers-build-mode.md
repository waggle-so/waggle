# How should the agent build "questions get answers"?

Decided: 2026-12-16 · Case: c_26bcf1a2-b102-44bf-931d-fa325240c05b

## Question and choice
The plan has 10 tasks. The human chose "One worker per task": the agent sends each task to a fresh
worker and reviews the result between tasks.

## Why
- The tasks touch the daemon and the app with clear borders.
- A fresh worker per task keeps each context small, and the review catches errors early.

## Constraints
- Workers follow `docs/superpowers/plans/2026-12-16-questions-get-answers.md` and its spec.
- Dispatch goes through the fleet skill, on Sonnet workers.
- No push and no merge without the human's yes.

## Ruled out
- In this session: the session context would grow too large.
- Not now: the human wants the feature built.

## Comments
none

## Open questions
none

## Sources
- Case c_26bcf1a2-b102-44bf-931d-fa325240c05b
- `docs/superpowers/plans/2026-12-16-questions-get-answers.md`
