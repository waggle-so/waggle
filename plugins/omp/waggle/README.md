# Waggle extension for omp

The Waggle omp extension tells Waggle what the omp session is doing, and keeps a turn open while a
Waggle ask waits. Waggle's tools (`waggle_ask`, `waggle_check`, `waggle_update`, `waggle_guide`) stay
the `waggle` entry in omp's `mcp.json`. `waggle install omp` sets up both.

```text
package.json           manifest (name waggle-omp, version read by waggle doctor)
index.ts               the extension: event handlers that run waggle mod omp-hook
```

The app ships this folder at `Contents/Resources/omp-plugin/waggle`. `waggle install omp` copies it to
`<agent dir>/extensions/waggle/` and writes the `mcp.json` entry (`waggle install omp --refresh`
installs a newer version of an installed extension). `waggle uninstall` removes both. omp extensions
need no trust step.

## Events

Each handler runs `waggle mod omp-hook <Event>` with one JSON object on stdin. The mod makes one RPC
(`mod.report`, `mod.stop_check`) and exits 0. A problem prints nothing: the extension never breaks or
delays a turn. Only `session_start` starts the Waggle background service.

| Event | Reports | Sends |
| --- | --- | --- |
| session_start | idle | session id, folder |
| session_switch | idle for the new session | session id, folder |
| agent_start | turn start | session id, folder. The prompt text is never read. |
| tool_call | tool call, fire-and-forget | the tool name only |
| session_stop | turn complete, then asks `mod.stop_check` | awaited, 3 s budget |
| session_shutdown | session end | fire-and-forget |

`tool_call` returns before the spawn is awaited, so a tool call never waits for Waggle.

`session_stop` blocks the turn while the session has a Waggle ask open (waiting on the human, or
answered and not picked up yet). It returns `{"decision":"block","reason":"A Waggle ask is still open
(<title>). Call waggle_check with case_id <id> and wait for the answer before ending your turn."}`.
The daemon blocks at most 3 times for one case, so a turn can never loop forever.

## Session id

omp passes no session variable to an MCP stdio server, so the shim generates its own id, and the
extension reports the omp session id from `ctx.sessionManager.getSessionId()`. When the two differ,
the daemon matches the hook session to the one live omp session in the same folder; with none or two
it does nothing by guess.
