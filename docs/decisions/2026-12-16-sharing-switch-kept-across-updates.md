# Where did the Sharing switch turn off after an update?

Decided: 2026-12-16 · Case: c_e93d0de2-7da1-4e3c-9bcb-6cd03b5f9095

## Question and choice
The operator asked that the Experimental Sharing switch stay on across new releases. The agent asked when it turned off. The operator chose: "It turned off once, at the update that made Sharing experimental. That reset was on purpose and does not come again."

## Why
- The switch is already saved on this Mac, in `knock.db` (`settings` key `connector.relay`), and the daemon reads it at each start. A new release does not touch it.
- `SHARING_AVAILABLE` is true in every release from v0.2.80 to v0.2.83, so no release since then hid or reset it.
- The one reset came from the 11 Dec change: a value saved before 8 Nov without `experimental: true` counts as off (`daemon/src/connectors/relay.ts:74`). It was on purpose, and it applies only once.

## Constraints
- Keep the switch in `knock.db`, written only by the daemon. Do not move it to app UserDefaults.
- A future change that hides Sharing again (`SHARING_AVAILABLE = false`) must not delete the saved value.
- Do not add a new mark that again makes saved values count as off, without a new decision.

## Ruled out
- Off for a moment at start: the operator did not see this. No loading state change now.
- In a dev build: not the case.
- Off after each release: not the case. No bug to find.

## Comments
none

## Open questions
none

## Sources
- Case c_e93d0de2-7da1-4e3c-9bcb-6cd03b5f9095
- `daemon/src/connectors/relay.ts:29` and `:74` (SHARING_AVAILABLE, the experimental mark)
- `apps/macos/Sources/Knock/Settings/SharingSettingsView.swift:6`
- `knock.db` settings row `connector.relay` (read only)
- docs/decisions/2026-12-11-sharing-experimental.md
