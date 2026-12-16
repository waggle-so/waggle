# How does Waggle make sure a question in a reply gets an answer?

Decided: 2026-12-16 · Case: c_e6c1eeed-fea8-4d6f-8d10-6b78b13e046a

## Question and choice
A human often asks a question in a reply note, and the agent's answer lands in a progress note, a
closing note or "the chat", with no alert. The human chose, round by round:

- Detection: "auto_chip". A Question chip turns on by itself when the note has a "?". After a team
  comment, the human approved a manual toggle too: one click turns it on or off.
- Agent duty: "answer_field". The next `waggle_update` must carry `answer`, done and progress notes
  included.
- Where the answer shows: "card_and_list". An answer card with an alert, and a Questions list.
- Approach: "flag_on_reply". A flag on the reply, one answer per reply.
- Reminder: "later". It shows again only on the next agent message that still has no answer.
- Design: approved (OpenPencil page "Questions get answers"). Spec: approved
  (`docs/superpowers/specs/2026-12-16-questions-get-answers-design.md`).

## Why
- The tester (16 Dec) asked the same question twice and never saw an answer; they need every question
  answered in Waggle, with an alert, findable later.
- The operator's db, 1 to 16 Dec: 18 of 94 question replies got their answer in a done or progress
  note, and 25 agent messages pointed to "the chat" or "the terminal".
- A flag on the reply is one migration and one check; splitting a note into questions is fragile.
- A guest asked for a manual chip, for questions without a "?". The human agreed.

## Constraints
- An update with `answer` alerts even with `working: true` or `done: true`.
- The daemon refuses an update without `answer` while the newest reply has an open question, but only
  from a shim that sends `knows_answer: true`. Old sessions never get stuck.
- A short answer that only points to the chat or terminal is refused.
- Old replies keep `asks_question = 0`. All new fields are additive; an old app ignores them.
- Chat connector replies set `asks_question` when the note has a "?".

## Ruled out
- Own questions table (approach B): sentence splitting is fragile and agents must match ids.
- Instruction only, check later (approach C): it does not meet the "answer_field" choice.
- Repeat the reminder each time the case opens ("now"): noise; the next agent message is the moment.

## Comments
- Guest "caso" on image 01: wanted to add the chip by hand without a "?". The owner asked if that means
  both auto and manual. The agent replied yes; the design and the spec now have the manual toggle.

## Open questions
none

## Sources
- Case c_e6c1eeed-fea8-4d6f-8d10-6b78b13e046a
- `docs/superpowers/specs/2026-12-16-questions-get-answers-design.md`
- Tester write-up and voice note (16 Dec); the operator's `knock.db` query, 1 to 16 Dec
- `docs/protocol-mvp.md` (Closing update, Progress note)
