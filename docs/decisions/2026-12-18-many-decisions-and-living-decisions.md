# Which lessons from the "midputs" article do we build?

Decided: 2026-12-18 · Case: c_42b7a899-ead2-40d1-8360-77af7b5d03d0

## Question and choice
An article by the Claude Code team describes a page with every open decision on it, each with a recommendation. Which versions of three changes do we build in Waggle?

1. How do you answer an ask with many decisions? Chosen: "List first". "All decisions on one page. Open the ones you care about, take the recommendation on the rest, send once."
2. Where does Waggle show that a decision still stands? Chosen: "On the decision and in the log". "The decision itself says Stands or Replaced and shows how it got there. The project log shows the same."
3. Do we add the review brief rule to the agent guide? Chosen: "Add the rule". "Agents must give the background, the change, and what to judge before each review."

## Why
- The operator picked the recommended option on all three, after one round about artifacts (see Comments).
- Mine: in asks with 4 or more decisions, 516 of 612 picks (84%) match the recommendation, and in 94 of 117 asks none or one was changed. A step per decision is slow for that.
- Mine: people open old decisions from a link or a search, so the "Replaced" mark must be on the decision.
- Mine: the review rule is guide text only and helps every review.

## Constraints
- C1. An ask with 2 or more decisions opens as a list. A row shows the question, the recommendation and one line of why. Open it to see the options.
- C2. One button takes the recommendation on the rest. Nothing is decided before that click, and the click sends nothing.
- C3. The button never takes a decision that the agent marked `look_first`, one with no recommendation, or one that is already answered.
- C4. Each row shows the artifact that supports it. Open, the artifact sits beside the options and follows the option you point at. A row with no artifact shows none. An artifact for the whole ask sits above the list.
- C5. No function of the step view is lost: note, Keep talking, lean, rule out, "Ask for…", comments, variants, number keys.
- C6. A decision stands until a newer decision with `revisits` is answered. A new ask that closes with no answer changes nothing.
- C7. A replaced decision is never deleted. It links to the current one, and the current one links back.
- C8. An answered decision keeps its artifacts and its decision record, and opens them in place.
- C9. The project guide gives agents only the decisions that stand, with one line on what each replaced.
- C10. A review ask gives the background, the change, and what to judge, in that order.
- C11. `replaces` and `follows` keep their behaviour.

## Ruled out
- Steps, with a shortcut: you take the rest before you have read them.
- In the project log only: an old decision still looks current when you open it directly.
- Leave the review guide as it is: the agent decides how much background you get.

## Comments
- "also showing included artifacts supporting context for the decison though": each row, the open row and the answered decision now show their artifacts. Done in the prototypes and in C4 and C8.
- Review of the guide text (case c_fb57800b-f934-40b6-b33e-9c520abb1750): "Approve and merge". The need names the decision first, then background, the change, and what to judge.
- Review of the decision list (case c_9389e375-aa0f-494d-b53b-7a3eaf906d57): approved. "The agent opens the pull request, merges it, and releases from this Mac together with the review brief rule."
- Review of "Stands or Replaced" (case c_5c00caa9-703b-4859-a1b4-b8009a97ff8f): approved. "The agent opens the pull request, merges it, and releases it from this Mac."
- "Should all worktrees of one repo count as one project?" (same case): "Yes, as the next change". "Ship this now. Then the agent designs one project per repo and sends you that design before it builds." Until then, a mark does not cross from one worktree to another.

## Open questions
- Older decisions stay unlinked. This record assumes no automatic matching.
- Later, not planned now: save an ask as a format, and show when an open ask was last checked.

## Sources
- Case c_42b7a899-ead2-40d1-8360-77af7b5d03d0 (prototypes "Many decisions" and "Living decision", `.scratch/midputs/`, not committed)
- https://claude.com/resources/articles/how-the-claude-code-team-uses-artifacts
- Local answers from 7 October to 18 December 2026 (`knock.db`, read only)
- docs/specs/2026-11-09-request-page-spec.md (the step view that C1 replaces)
