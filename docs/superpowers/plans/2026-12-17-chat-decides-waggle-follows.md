# Plan: chat decides, Waggle follows

Record: `docs/decisions/2026-12-17-chat-decides-waggle-follows.md` (case c_68acbb76-ae36-4396-b58d-4a0eba191708).
Read the record first. Each task names the record line it comes from.

Order: T1 (contract) first. T2 and T3 (daemon) in parallel after T1. T4 (agent copy) after T2.
T5 (app) after T1, can start on fixtures while T2 runs. T6 last.

## T1. Contract: decided in chat, overtaken

Change `docs/protocol-mvp.md` and the Zod schemas in `daemon/src/protocol/`.

- `waggle_update` takes `decided_in_chat: { said: string (1..600), next?: string (..300) }`.
  It closes the case. It is refused with `items`, `options`, `working` or `done`.
- A case gets `closed_reason: "decided_in_chat" | "overtaken" | null`, plus `chat_said`,
  `chat_next` and `overtaken_by_case_id`.
- A new RPC `case.reopen_chat_decision { case_id, note? }` for "That is not what I said".
- `Nouns.swift` mirrors the new fields.

Criteria:
- [ ] protocol-mvp.md has a section for both closes, with the state diagram updated.
- [ ] Schema tests: a valid payload passes; `decided_in_chat` with `items` fails; `said` over 600 fails.
- [ ] The legacy `knock_update` alias accepts the same field.

From: Question and choice, "The agent tells Waggle the chat decision and the ask closes as Decided in chat."

## T2. Daemon: close a case as decided in chat

In `daemon/src/store.ts` and the update handler.

Criteria:
- [ ] One write: the case moves to resolved, `closed_reason = decided_in_chat`, `chat_said` stored as sent.
- [ ] It leaves Needs you and sends no alert (no notification, no Telegram or Slack push).
- [ ] The old options and replies stay in the case history.
- [ ] A reply already queued on the case refuses the close with a clear error that quotes the reply,
      so the agent applies the Waggle answer instead.
- [ ] Grouped items close together.
- [ ] `case.reopen_chat_decision` moves the case back to Needs you, keeps `chat_said` in history, and the
      next `waggle_check` returns the human's note.
- [ ] `project.decisions` counts the case, with `chat_said` as the answer.
- [ ] Tests with `KNOCK_HOME` in a temp folder.

From: Constraints, "A case closed this way raises no alert and leaves Needs you." and
"The human can say "That is not what I said" and the case comes back to Needs you."

## T3. Daemon: backstop closes an overtaken ask

In the `waggle_ask` create path.

Criteria:
- [ ] A new ask (not `replaces`) from session S closes every older case of session S that is open and has no
      reply: `closed_reason = overtaken`, `overtaken_by_case_id` set, in the same write as the create.
- [ ] Never closes a case with a queued reply, a case from another session, or a case of another task.
- [ ] `replaces` keeps its current withdraw behaviour; the two never both apply to one case.
- [ ] A `follows` ask does not overtake the case it follows if that case is answered (it is already closed).
- [ ] No alert for the closed case.
- [ ] Tests cover each "never" line above.

From: Constraints, "The backstop closes only an older ask with no reply, from the same session."

## T4. Agent copy: tell the agent when to report

`daemon/src/guide/` (after-the-reply.md, writing-an-ask.md, whats-new.md), the MCP server instructions,
the agent rule (`daemon/src/agent-rule.ts`), and the plugins' skills.

Criteria:
- [ ] One short rule in ASD-STE100: "If the human decides in the chat while an ask is open, call
      waggle_update with decided_in_chat. Quote the human's words."
- [ ] A WRONG / right example in the guide.
- [ ] whats-new lists it for the next version.
- [ ] `ste100.ts` check passes on the new text.

From: Why, "It works for every runtime (OMP, Codex, Claude Code), because the agent reports the decision."

## T5. App: Decided in chat card, Overtaken row

SwiftUI in `apps/macos/Sources/Knock`. Start from the boards in `.scratch/chat-drift/chat-drift.op`
(OPTION 1 and THE SAFETY NET). Load the waggle-taste skill first.

Criteria:
- [x] A case closed in chat shows a card "Decided in the chat" with the human's words in quotes, the time,
      and "What the agent does now" when `chat_next` is set.
- [x] The old options fold under "The first options", marked "Not used", still readable.
- [x] Buttons "Got it" and "That is not what I said" (opens a one-line note that grows, then sends T2's reopen).
- [x] The sidebar row sits under answered with a green pill "Decided in chat".
- [x] An overtaken case shows "A newer ask from this session took its place" and "Open the newer ask";
      its sidebar row is greyed with "Overtaken".
- [x] Light look, pointer cursor, no em-dashes. Swift tests for the view models.

From: Constraints, "The old options stay readable (folded, marked "Not used"), never deleted."

## T6. End to end with a fake agent

Criteria:
- [x] A fake-agent flow: ask, then `decided_in_chat`; the case shows in Decided, not in Needs you.
- [x] Ask A, ask B, then `waggle_check` on B (a session Waggle cannot wake); A shows Overtaken and links to B.
- [x] One capture of each state, checked and not committed. Screen Recording was not granted, so each view is rendered by `ImageRenderer` (no screen capture). See the report.

From: Why, "The daemon backstop catches an agent that forgets to report."

## Not in this plan

- The shared page (app.waggle.so) showing "Decided in chat": open question in the record.
