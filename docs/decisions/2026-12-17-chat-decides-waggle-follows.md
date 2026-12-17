# How should Waggle follow a decision made in the chat?

Decided: 2026-12-17 · Case: c_68acbb76-ae36-4396-b58d-4a0eba191708

## Question and choice
A tester used Waggle with OMP. They decided things in the OMP chat while a Waggle ask stayed open
with options that no longer meant anything. How should Waggle follow a decision made in the chat?

Chosen: "Chat decides, Waggle follows" (chat_decides). "The agent tells Waggle the chat decision and
the ask closes as Decided in chat. A new ask from the same session closes the older open ask."

## Why
- The tester's words: "It confuses me that in the chat you can go to decisions that are different
  from the ones proposed at the start."
- One rule for the human: answer where you are, Waggle keeps the record. This also answers "should
  I use the Waggle chat": the human does not have to choose.
- It works for every runtime (OMP, Codex, Claude Code), because the agent reports the decision.
  It needs no mod.
- The chat decision stays in decision memory, with the human's words, instead of being lost.
- The daemon backstop catches an agent that forgets to report: a new ask from the same session
  closes the older open one.

## Constraints
- The human's chat words are recorded as the decision; the agent quotes them, it does not rephrase.
- A case closed this way raises no alert and leaves Needs you.
- The old options stay readable (folded, marked "Not used"), never deleted.
- The human can say "That is not what I said" and the case comes back to Needs you.
- The backstop closes only an older ask with no reply, from the same session. Never an ask that has
  a reply waiting, and never an ask from another session.
- An ask sent with `replaces` keeps its current behaviour (withdrawn).
- Grouped asks (several items in one request) close together, never one item alone.
- Plain copy in the UI, no em-dashes.

## Ruled out
- Waggle marks it (waggle_marks): needs the prompt signal from the Claude Code mod. OMP has no mod,
  so it does not help the tester who found the problem.
- A clear rule only (rule_only): cheap, but the stale asks still stay open in Needs you.

## Comments
- "propose some design also high quality via pencil": sent five OpenPencil boards (today, option 1,
  option 1 backstop, option 2, option 3) before the choice. Source: `.scratch/chat-drift/chat-drift.op`.
- Plan review (same case): "Approve and build". The plan is
  `docs/superpowers/plans/2026-12-17-chat-decides-waggle-follows.md`; T1 to T6 are built on a new
  branch and sent as one pull request for review.
- Review of PR #58 (case c_dbc9e068): "match_boards". The Decided in chat card and the Overtaken card
  sit inside the normal case pane (breadcrumb, title) and follow the OpenPencil boards n567 and n693:
  green dot header, "You wrote" quote with a honey bar, the agent's next steps in a grey box, the first
  options shown below with a "Not used" pill, the buttons inside the card.
- Second review of PR #58 (same case): "approve". Merged; ships in 0.2.86 with the unread-answer fix
  (`docs/decisions/2026-12-17-reply-clears-unread-answer.md`).

## Open questions
- Exact copy of the "Decided in chat" card and the "Overtaken" row (boards are the starting point).
- Whether the shared page (app.waggle.so) shows "Decided in chat" in this change or a later one.

## Sources
- Case c_68acbb76-ae36-4396-b58d-4a0eba191708.
- Tester's two voice notes (17 Dec), transcribed locally.
- Local data since 1 Dec: 471 asks, 12 dismissed with no reply, 6 withdrawn by `replaces`,
  7 left with no reply while a newer ask came in the same task.
- `docs/protocol-mvp.md` (`replaces` and `withdrawn_at`).
- Boards: `.scratch/chat-drift/chat-drift.op`, page "Chat and Waggle in step".
