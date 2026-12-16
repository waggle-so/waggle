# Questions in replies get answers

Date: 16 Dec 2026. Waggle plan case c_e6c1eeed. Status: design approved, spec for review.

## Problem

A human often adds a question to a reply: "What is this Word file for?". The agent applies the choice
and keeps working. The answer then lands where nobody looks:

- in a progress note (`working: true`), which gives no alert;
- inside a closing note (`done: true`), after which the case leaves Needs you;
- or as "the answer is in the chat", with twenty sessions open.

Data from the operator's `knock.db`, 1 to 16 Dec: 94 replies had a "?" in the note. 16 got their
answer inside a closing note and 2 inside a progress note, so about 1 in 5 got no alert. 25 agent
messages pointed to "the chat" or "the terminal". A tester reported the same thing (16 Dec).

Goal: every question the human writes in a Waggle reply gets an answer that the human sees in Waggle,
with an alert, and can find later.

## Decisions (from the plan case)

| Round | Choice |
|---|---|
| How Waggle knows a reply holds a question | Question chip: on by itself when the note has a "?"; one click turns it on or off |
| What the agent must do | The next `waggle_update` carries an `answer` field, done and progress notes included |
| Where the human sees it | An answer card with an alert, and a Questions list |
| Where the daemon keeps it | A flag on the reply (approach A), one answer per reply |
| Reminder about an open question | Shows again only on the next agent message that still has no answer |

## Wire changes (`docs/protocol-mvp.md`)

### `reply.submit` and `reply.replace`

- New optional field `asks_question: boolean`. Absent means `false`. An old app sends nothing, so its
  replies never ask a question.
- The app sets it from the Question chip (see App). The daemon does not look at the text for app
  replies: the human has the final say.
- Chat connectors (Telegram, Slack) have no chip. The daemon sets `asks_question` when the reply note
  contains "?".

### Store (migration 62)

- `replies.asks_question INTEGER NOT NULL DEFAULT 0`
- `replies.answered_at TEXT NULL`: the time of the agent message that answered it.
- `messages.answers_reply_id TEXT NULL`: on the agent message that holds the answer.
- `messages.answer TEXT NULL`: the answer text, kept apart from the round message.

One reply has at most one answer. One note with three questions gets one answer: that matches how
people write, and it keeps ids out of the agent's way.

### `waggle_update` and `case.update`

- New optional field `answer: string` (1 to 4,000 characters). It is allowed with `working: true` and
  with `done: true`. It is the only extra field a progress note may carry.
- **Open question.** A case has an open question when its newest reply has `asks_question` and no
  `answered_at`.
- **Refusal.** While the case has an open question, the daemon refuses an update without `answer`.
  The error is -32011 `question_unanswered` and its text quotes the reply note (first 200 characters):
  "The human asked a question in their reply: \"…\". Answer it in `answer`, in full, then send the
  update again." Nothing is stored.
- **Pointer guard.** The daemon refuses an `answer` under 200 characters that says the answer is in
  "the chat", "the terminal", "the conversation" or "above" (case-insensitive word list in
  `daemon/src/protocol/answer.ts`). Error -32012 `answer_is_a_pointer`: "Write the answer itself, not
  where it is." This guard targets the 25 pointer messages; a long answer that names the terminal in
  passing is allowed.
- **Storing.** The daemon stores the update as usual, with `answer` and `answers_reply_id` on the
  agent message, and sets `replies.answered_at`.
- **Alert.** An update with `answer` always alerts, even with `working: true` or `done: true`: it sets
  `Case.answer_unread = true`, posts the macOS notification ("Answer: <first line>") and counts in the
  badge. Opening the case clears it with a new RPC `case.mark_answer_seen { case_id }`. For a
  progress note the case still goes to `waiting_on_agent`; for a done note it still sets `done_at`.
  The alert comes from `answer_unread`, not from the case status.
- An `answer` on a case with no open question is stored and alerts the same way. It does not set any
  `answered_at`.

### Reminder

- The reply text the agent reads (`waggle_check`, `case.wait`) gets one line after the `Message:`
  line when `asks_question` is set: "This reply asks a question. Answer it in `answer` on your next
  waggle_update."
- The refusal above is the reminder for later updates. Nothing repeats on each case open (choice
  "later").

### New nouns

- `Reply.asks_question` (boolean) and `Reply.answered_at` (string or null), additive.
- `Message.answer` (string, absent when none) and `Message.answers_reply_id` (string, absent when none),
  additive.
- `Case.answer_unread` (boolean), additive. An old app ignores it.
- New RPC `questions.list { project_id?: string }` returns
  `{ questions: [{ case_id, case_title, reply_id, note, asked_at, answer: string | null, answered_at }] }`,
  newest first, at most 200. Waiting questions come first.

### Guide and instructions

- The `waggle_update` tool text and `waggle_guide` topic `replies` say: when the reply asks a question,
  put the full answer in `answer`; never point to the chat or the terminal.
- `docs/protocol-mvp.md` amends the "Closing update" and "Progress note" sections: both may carry
  `answer`, and an update with `answer` alerts.

## App

### Question chip (composer)

- A "Question" chip sits in the reply composer, left of Send.
- It turns on by itself while the note contains "?". Once the human clicks it, it stops following the
  text and keeps the human's choice until Send.
- Off: neutral chip, outline. On: honey soft fill, honey stroke, a small "?" glyph.
- The value goes out as `asks_question`.

### Answer card (case pane)

- An agent message with `answer` shows the answer as its own card above the round's message: a label
  "Answer to your question", the question note quoted in one line (mute), then the answer as safe
  markdown.
- It shows inside done notes and progress notes too, so a "Working on it" line or a "Done" row never
  hides it.
- While `answer_unread` is true the case row shows a blue "Answer" pill and the case counts in Needs
  you. Opening the case clears it.

### Questions list

- A "Questions" entry in the sidebar under the queue, with a count of waiting questions.
- Two sections: "Waiting for an answer" (with the time asked) and "Answered" (question, first line of
  the answer, time). A row opens its case at the answer card.
- Empty state: "Questions you ask in a reply show up here."

The approved screens: `.scratch/answers-design/step1-you-reply.png`, `step2-agent-answers.png`,
`step3-find-it-later.png` (OpenPencil page "Questions get answers").

## Out of scope

- One answer for each of several questions in a note (approach B).
- Questions asked in the shared page comments: they already have their own replies.
- Changing old replies: existing rows get `asks_question = 0`.

## Error cases

- An agent that never answers: the case keeps its normal status, and the question stays in
  "Waiting for an answer". Waggle does not nag.
- An agent on an old shim with no `answer` field: the refusal text still tells it what to do, but
  it cannot comply. To avoid a stuck session, a new shim sends `knows_answer: true` in every
  `case.update`. The daemon refuses only those updates. A shim started before the update sends no
  flag and gets the reminder line only.
- The human turns the chip off after the agent was asked: not possible, the value is fixed at Send.
  `reply.replace` may change it while the reply is still queued.

## Tests

- Daemon: schema accepts `answer` with `working` and `done`; refusal -32011 with the quoted note;
  pointer guard -32012 for short pointers, allowed for long answers; `answered_at` set; `answer_unread`
  set and cleared; connector replies with "?" set `asks_question`; old shim gets no refusal;
  `questions.list` order and limit; migration 62 on a copy of an old db.
- App: chip follows "?" until clicked; answer card renders in done and working messages; Questions
  list sections and empty state; snapshot tests with `KNOCK_HOME` in a temp folder.
- Relay and site: no change.
