# Should a second ask from one session close the first one?

Decided: 2026-12-17 · Case: c_582b3968-dbb4-4cee-a769-d4207507f482 (follows c_68acbb76-ae36-4396-b58d-4a0eba191708)

## Question and choice
The safety net from `2026-12-17-chat-decides-waggle-follows.md` closed every older open ask when the same
session sent a new ask. Agents send unrelated decisions as separate asks, so the second ask closed the first.

Chosen: "Close only a forgotten ask" (after_wait). "Close the older ask only when the agent stopped waiting
on it: no waggle_check for it after the new ask. Two asks sent together both stay open."

## Why
- Separate asks sent together stay open, as the MCP instructions tell agents to send them.
- An ask that the agent forgot still closes.

## Constraints
- Ask O is overtaken by a newer ask N only when: same session and task, O is open with no reply, and the
  session called waggle_check on N while it made no waggle_check on O after N was created.
- The daemon checks this when the session calls waggle_check on N, not when N is created.
- Grace: the close happens only when N is at least 5 minutes old, so the order of the agent's checks on O and N does not matter (added at fold, WAG-432-app choice 3).
- A session that Waggle can wake (Claude Code) does not check an ask until Waggle wakes it. A missing check
  on O is normal there, so the safety net does not run for such a session. It relies on the agent's
  decided_in_chat report. (Agent's reading of the rule; OMP and Codex are the sessions it protects.)
- All other constraints of the first record stay.

## Ruled out
- Keep it as built: closes separate asks sent together.
- Remove the safety net: a forgotten ask stays open in an OMP session, the tester's case.

## Comments
none

## Open questions
- If Claude Code sessions show forgotten asks in practice, find a signal for them later.

## Sources
- Case c_582b3968-dbb4-4cee-a769-d4207507f482.
- `/Users/limone/.fleet/state/runs/WAG-432.report.md`, choice 4.
- Waggle MCP instructions: "Send unrelated decisions as separate requests."
