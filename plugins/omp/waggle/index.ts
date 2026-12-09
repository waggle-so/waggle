// Waggle for omp (omp support): the directory extension `waggle install omp`
// copies into <agentDir>/extensions/waggle/. Every handler runs
// `waggle mod omp-hook <Event>` with one JSON object on stdin, exactly what the
// Codex plugin's hooks do (`waggle mod codex-hook`). The mod never fails and
// always exits 0, and this extension never throws out of a handler either, so
// it can never hold up or break an omp turn.
//
// Events (one mod call each):
//   session_start    -> SessionStart (starts the daemon on demand)
//   session_switch   -> SessionStart for the new session id
//   agent_start      -> UserPromptSubmit (the agent starts working; no prompt text)
//   tool_call        -> PreToolUse, with tool_name; fire-and-forget: the
//                       handler returns before the spawn is awaited, so the
//                       tool never waits for Waggle
//   session_stop     -> Stop; awaited (3 s budget). The mod prints
//                       {"decision":"block","reason":...} when a Waggle ask is
//                       still open, and this returns it to omp; anything else
//                       returns nothing.
//   session_shutdown -> SessionEnd (2 s budget)
//
// The `pi` parameter is omp's ExtensionAPI. It is typed loosely on purpose:
// this file must not import from omp packages (it ships outside the omp tree).
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";

export interface WaggleOmpEnv {
  KNOCK_BIN?: string;
  KNOCK_HOME?: string;
  HOME?: string;
}

export interface WaggleOmpFs {
  existsSync(path: string): boolean;
}

// Where the installed Waggle binary lives, best first. Mirrors the candidate
// order of plugins/codex/waggle/bin/waggle-launcher, in TS:
// 1. KNOCK_BIN names a binary directly (tests and dev builds).
// 2. The path `waggle install` recorded in the data root ($KNOCK_HOME/knock-path;
//    default ~/Library/Application Support/Knock).
// 3. The app in /Applications or ~/Applications (Waggle.app, or Knock.app when
//    an update kept the old folder name).
// 4. The ~/.local/bin/waggle link, else the legacy `knock` names
//    (HAIL-176: kept while the rename transition lasts).
// None found returns null: every handler then silently does nothing.
export function resolveWaggleBin(env: WaggleOmpEnv, fs: WaggleOmpFs): string | null {
  const direct = env.KNOCK_BIN?.trim();
  if (direct && fs.existsSync(direct)) return direct;
  const home = env.HOME?.trim() || "";
  const dataRoot = env.KNOCK_HOME?.trim() || (home ? joinPath(home, "Library", "Application Support", "Knock") : "");
  const candidates: string[] = [];
  const recorded = dataRoot ? readFirstLine(joinPath(dataRoot, "knock-path"), fs) : null;
  if (recorded) candidates.push(recorded);
  for (const root of ["/Applications", home ? joinPath(home, "Applications") : ""]) {
    if (!root) continue;
    for (const app of ["Waggle.app", "Knock.app"]) {
      candidates.push(joinPath(root, app, "Contents", "Resources", "waggle"));
      candidates.push(joinPath(root, app, "Contents", "Resources", "knock"));
    }
  }
  if (home) {
    candidates.push(joinPath(home, ".local", "bin", "waggle"));
    candidates.push(joinPath(home, ".local", "bin", "knock"));
  }
  return candidates.find((candidate) => candidate !== "" && fs.existsSync(candidate)) ?? null;
}

function joinPath(...parts: string[]): string {
  return parts.filter((p) => p !== "").join("/");
}

function readFirstLine(path: string, fs: WaggleOmpFs): string | null {
  try {
    if (!fs.existsSync(path)) return null;
    const text = readFileSync(path, "utf8");
    const line = text.split("\n", 1)[0]?.trim() ?? "";
    return line === "" ? null : line;
  } catch {
    return null;
  }
}

// Spawns `waggle mod omp-hook <Event>` with `payload` on stdin and never
// throws: a spawn error, a non-zero exit or a timeout all resolve to "". The
// returned promise resolves to the mod's stdout (the Stop block line, when
// there is one).
export function runHook(
  waggleBin: string,
  event: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (stdout: string) => {
      if (settled) return;
      settled = true;
      resolve(stdout);
    };
    try {
      // node:child_process spawn, not Bun.spawn: it works identically under
      // Bun, which runs omp extensions.
      const child = spawn(waggleBin, ["mod", "omp-hook", event], {
        stdio: ["pipe", "pipe", "ignore"],
      });
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Already gone.
        }
        done("");
      }, timeoutMs);
      let stdout = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.on("error", () => {
        clearTimeout(timer);
        done("");
      });
      child.on("close", () => {
        clearTimeout(timer);
        done(stdout);
      });
      try {
        child.stdin?.write(`${JSON.stringify(payload)}\n`);
        child.stdin?.end();
      } catch {
        // A closed stdin ends the mod call with empty input; it exits 0.
      }
    } catch {
      done("");
    }
  });
}

// The JSON the hook reports: the session id, the folder (the daemon links a
// hook report to the shim session in the same folder when ids differ), and the
// tool name for PreToolUse. Prompt text is never included.
function hookPayload(sessionId: string, cwd: string | undefined, toolName?: string): Record<string, unknown> {
  const payload: Record<string, unknown> = { session_id: sessionId };
  if (cwd) payload.cwd = cwd;
  if (toolName) payload.tool_name = toolName;
  return payload;
}

// One property of an untyped value (omp's event and context objects, parsed JSON), or undefined.
function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

// One line of stdout JSON `{"decision":"block","reason":...}`, or null.
function blockDecision(stdout: string): { decision: "block"; reason: string } | null {
  try {
    const line = stdout.split("\n").find((l) => l.trim() !== "");
    if (!line) return null;
    const parsed: unknown = JSON.parse(line);
    const reason = field(parsed, "reason");
    if (field(parsed, "decision") === "block" && typeof reason === "string") {
      return { decision: "block", reason };
    }
    return null;
  } catch {
    return null;
  }
}

// The Stop guard budget: 3 s, the same as the Codex Stop hook's timeout.
const STOP_TIMEOUT_MS = 3_000;
// Every other event gets 2 s; SessionStart gets 3 s (it may start the daemon).
const EVENT_TIMEOUT_MS = 2_000;
const START_TIMEOUT_MS = 3_000;

// The extension factory. omp calls this once per session with its API; the
// default export is the contract (omp://extensions.md).
export default function waggleOmpExtension(pi: {
  on(event: string, handler: (eventData: unknown, ctx: unknown) => unknown): void;
}): void {
  // Resolved once at registration: a binary that appears later is picked up on
  // the next session, and resolveWaggleBin is cheap enough to keep out of the
  // event path.
  const { KNOCK_BIN, KNOCK_HOME, HOME } = process.env;
  const bin = resolveWaggleBin({ KNOCK_BIN, KNOCK_HOME, HOME }, { existsSync: fsExistsSync });
  if (!bin) return;

  const sessionIdOf = (ctx: unknown): string => {
    try {
      const manager = field(ctx, "sessionManager");
      const getSessionId = field(manager, "getSessionId");
      const id = typeof getSessionId === "function" ? getSessionId.call(manager) : undefined;
      return typeof id === "string" ? id : "";
    } catch {
      return "";
    }
  };
  // The real path: the shim's folder is its process.cwd(), which resolves symlinks (on macOS
  // /var is /private/var), while omp reports the folder as it was opened. The daemon links
  // a hook report to the shim session only when the two folders are equal.
  const cwdOf = (ctx: unknown): string | undefined => {
    try {
      const cwd = field(ctx, "cwd");
      if (typeof cwd !== "string" || cwd === "") return undefined;
      try {
        return realpathSync(cwd);
      } catch {
        return cwd;
      }
    } catch {
      return undefined;
    }
  };

  // Notification only: the mod starts the daemon on demand for SessionStart.
  const reportStart = async (eventData: unknown, ctx: unknown): Promise<void> => {
    const id = sessionIdOf(ctx);
    if (!id) return;
    await runHook(bin, "SessionStart", hookPayload(id, cwdOf(ctx)), START_TIMEOUT_MS);
  };

  pi.on("session_start", (eventData, ctx) => {
    void reportStart(eventData, ctx);
  });

  // The new session's id arrives on the event or the context, whichever this
  // omp build fills; the mod only needs a non-empty id.
  pi.on("session_switch", (eventData, ctx) => {
    void reportStart(eventData, ctx);
  });

  // The agent loop starts: a user prompt, a print-mode prompt, or a continuation. `input`
  // would miss the last two (it fires only for typed prompts). No prompt text is read: only
  // the session and folder go to the mod.
  pi.on("agent_start", (_eventData, ctx) => {
    void (async () => {
      const id = sessionIdOf(ctx);
      if (!id) return;
      await runHook(bin, "UserPromptSubmit", hookPayload(id, cwdOf(ctx)), EVENT_TIMEOUT_MS);
    })();
  });

  // Pre-execution of a registry tool. Never awaited, never returns anything:
  // the tool call must not wait for Waggle (contract: fire-and-forget).
  pi.on("tool_call", (eventData, ctx) => {
    void (async () => {
      const id = sessionIdOf(ctx);
      if (!id) return;
      const toolName = field(eventData, "toolName");
      await runHook(
        bin,
        "PreToolUse",
        hookPayload(id, cwdOf(ctx), typeof toolName === "string" ? toolName : undefined),
        EVENT_TIMEOUT_MS,
      );
    })();
  });

  // The turn ends. Awaited by omp (3 s budget): a Waggle ask that still waits
  // on the human blocks the stop through the mod's {"decision":"block"} line.
  pi.on("session_stop", async (_eventData, ctx) => {
    const id = sessionIdOf(ctx);
    if (!id) return undefined;
    const stdout = await runHook(bin, "Stop", hookPayload(id, cwdOf(ctx)), STOP_TIMEOUT_MS);
    return blockDecision(stdout) ?? undefined;
  });

  // The session shuts down. Fire-and-forget with its own 2 s budget.
  pi.on("session_shutdown", (_eventData, ctx) => {
    void (async () => {
      const id = sessionIdOf(ctx);
      if (!id) return;
      await runHook(bin, "SessionEnd", hookPayload(id, cwdOf(ctx)), EVENT_TIMEOUT_MS);
    })();
  });
}

function fsExistsSync(path: string): boolean {
  try {
    return existsSync(path);
  } catch {
    return false;
  }
}
