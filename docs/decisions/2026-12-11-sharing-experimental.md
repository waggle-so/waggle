# Sharing back on, as an experimental feature

Decided: 2026-12-11 · Case: c_cd3bcbd5-c89a-482c-ab92-e21618b2656f

## Question and choice
How to share a case (a prototype) with others, while Sharing was hidden since 8 Nov
(docs/decisions/2026-11-08-open-source-launch-points.md).

The operator: "enable share in public releases, under a new experimental settings tab".

## What changes
- `SHARING_AVAILABLE` in `daemon/src/connectors/relay.ts` is `true` again.
- Settings has a new Experimental page. It holds the Sharing switch. The old Sharing page is gone: the name
  `sharing` opens Experimental.
- The switch stays off by default. With it off, the daemon makes no call to `app.waggle.so`, as before.
- The Account page shows only while Sharing is on. Nothing else needs an account.
- README and SECURITY.md say Sharing is experimental, not hidden.

## Why
- The operator needs to share a prototype now. The relay on `app.waggle.so` is live.
- "Experimental" says the feature is new and may change. A custom relay address is still not supported: every
  user shares through the one relay, as on 18 Oct (accounts and one Cloudflare account).

## Not changed
- `SHARING_AVAILABLE = false` still hides everything, if Sharing must go away again.
