# An answered ask stays in Needs you. Fix it where?

Decided: 2026-12-17 · Case: c_2de47484-7f1a-42bc-ab87-018353e9fbd7

## Question and choice
An ask stayed in Needs you after the human read the agent's answer and replied. The human chose
"reply_clears": "The daemon clears 'answer unread' when you reply or decide on the case. Also the app
marks the answer seen when it arrives on the case you have open. A small separate PR, then into 0.2.86."

## Why
- A reply or a decision proves the human saw the answer, so the daemon must clear the flag itself.
- An answer that arrives on the case the human has open is seen at once; the app must not wait for a new open.
- A separate PR keeps the review of PR #58 (chat decides) small. Both ship in 0.2.86.

## Constraints
- A reply, a decision, or a dismiss on the case sets `answer_unread = 0` in the same transaction.
- An answer that arrives while the case is the selected case, and the window is key and the app active, is marked seen at once.
- An answer that arrives on any other case still keeps that case in Needs you until it is opened (WAG-431 unchanged).
- Auto-select still does not count as a person's open.

## Ruled out
- in_pr58: same fix inside PR #58. Lost: a bigger review for PR #58.
- later: no fix now. Lost: the same bug every time an answer arrives on an open case.

## Comments
- The human asked "why this is in Needs you?" with a screenshot of review case c_dbc9e068. Cause found:
  `answer_unread = 1` set by an update with `answer` (`daemon/src/store.ts:1765`); only a new open clears it
  (`apps/macos/Sources/Knock/Model/AppModel.swift:1555`). The case status was `waiting_on_agent`.

## Open questions
none

## Sources
- Case c_2de47484-7f1a-42bc-ab87-018353e9fbd7; review case c_dbc9e068-9f5d-40fd-890c-a6bc66928d23.
- `daemon/src/store.ts:1765` (sets the flag), `daemon/src/store.ts:2029` (`markAnswerSeen`), `daemon/src/store.ts:171` (Needs you list).
- `apps/macos/Sources/Knock/Model/AppModel.swift:1555` (open marks seen).
- Decision WAG-431 (unread answers stay in Needs you).
