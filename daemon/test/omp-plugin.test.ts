import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rmrf, tmpHome } from "./helpers";

// omp support: `waggle install|uninstall omp` and `waggle doctor` against a
// fake `omp` on PATH (never the real ~/.omp), the bundled extension's files,
// and the extension factory loaded with a fake `pi` and a fake `waggle` binary
// that logs argv and stdin.

const ROOT = join(import.meta.dir, "..", "..");
const PLUGIN = join(ROOT, "plugins", "omp", "waggle");
const ENTRY = join(import.meta.dir, "..", "src", "index.ts");

// The fake `omp`: --version prints the version the contract pins (omp 18.16.0
// prints "omp/18.16.0"), and everything else exits 0. omp has no `mcp`
// subcommand this install path uses, so nothing else is stubbed.
const OMP_SH = `#!/bin/sh
printf 'omp %s\\n' "$*" >> "$OMP_LOG"
case "$1" in
  --version) echo "omp/18.16.0" ;;
esac
exit 0
`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmrf(d);
});

function setup(version = "0.1.0") {
  const dir = mkdtempSync(join(tmpdir(), "knock-omp-"));
  dirs.push(dir);
  writeFileSync(join(dir, "omp"), OMP_SH);
  chmodSync(join(dir, "omp"), 0o755);
  writeFileSync(join(dir, "launchctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  // The bundled extension as the app ships it: omp-plugin/waggle/{package.json,index.ts}.
  const bundle = join(dir, "App.app", "Contents", "Resources", "omp-plugin");
  mkdirSync(join(bundle, "waggle"), { recursive: true });
  const writeVersion = (v: string) =>
    writeFileSync(
      join(bundle, "waggle", "package.json"),
      `{\n  "name": "waggle-omp",\n  "version": "${v}",\n  "private": true,\n  "waggleOwned": true\n}\n`,
    );
  writeVersion(version);
  writeFileSync(join(bundle, "waggle", "index.ts"), "// bundled extension\n");
  const home = tmpHome();
  dirs.push(home);
  const agentDir = join(home, ".omp", "agent");
  const env = (extra: Record<string, string> = {}) => ({
    ...process.env,
    HOME: home,
    KNOCK_HOME: home,
    PI_CODING_AGENT_DIR: agentDir,
    PATH: `${dir}:/usr/bin:/bin`,
    OMP_LOG: join(dir, "omp.log"),
    KNOCK_OMP_PLUGIN_DIR: bundle,
    ...extra,
  });
  const log = () => (existsSync(join(dir, "omp.log")) ? readFileSync(join(dir, "omp.log"), "utf8") : "");
  const clearLog = () => rmSync(join(dir, "omp.log"), { force: true });
  return { dir, bundle, home, agentDir, env, log, clearLog, writeVersion };
}

async function knock(args: string[], env: Record<string, string>, stdin?: string) {
  const proc = Bun.spawn([process.execPath, ENTRY, ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
  });
  const code = await proc.exited;
  return { code, stdout: await new Response(proc.stdout).text(), stderr: await new Response(proc.stderr).text() };
}

// Polls until `fn` is true (the fire-and-forget spawns need this), with a
// deadline instead of a fixed sleep (the repo's test rule).
async function waitFor(fn: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("condition not met in time");
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

const ENTRY_JSON = {
  type: "stdio",
  command: "<knockPath>",
  args: ["mcp"],
  env: { KNOCK_RUNTIME: "omp" },
  timeout: 60000,
};

describe("waggle install omp", () => {
  test("writes the exact waggle entry into mcp.json and installs the bundled extension", async () => {
    const s = setup();
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Registered omp MCP server waggle.");
    expect(r.stdout).toContain("Installed the Waggle omp extension 0.1.0.");
    const doc = JSON.parse(readFileSync(join(s.agentDir, "mcp.json"), "utf8"));
    expect(doc.mcpServers.waggle).toEqual({ ...ENTRY_JSON, command: process.execPath });
    expect(doc.$schema).toBe(
      "https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/src/config/mcp-schema.json",
    );
    expect(readFileSync(join(s.agentDir, "extensions", "waggle", "index.ts"), "utf8")).toContain("bundled extension");
    expect(existsSync(join(s.agentDir, "extensions", "waggle", "package.json"))).toBe(true);
  });

  test("preserves other servers, other keys and the $schema line", async () => {
    const s = setup();
    mkdirSync(s.agentDir, { recursive: true });
    writeFileSync(
      join(s.agentDir, "mcp.json"),
      JSON.stringify({
        $schema: "https://example.com/schema.json",
        otherKey: { keep: true },
        mcpServers: { other: { type: "stdio", command: "/bin/other" } },
      }),
    );
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(0);
    const doc = JSON.parse(readFileSync(join(s.agentDir, "mcp.json"), "utf8"));
    expect(doc.$schema).toBe("https://example.com/schema.json");
    expect(doc.otherKey).toEqual({ keep: true });
    expect(doc.mcpServers.other).toEqual({ type: "stdio", command: "/bin/other" });
    expect(doc.mcpServers.waggle).toEqual({ ...ENTRY_JSON, command: process.execPath });
  });

  test("is idempotent: a second run changes nothing and says so", async () => {
    const s = setup();
    await knock(["install", "omp"], s.env());
    const first = readFileSync(join(s.agentDir, "mcp.json"), "utf8");
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("omp MCP server waggle is already registered.");
    expect(r.stdout).toContain("Waggle omp extension already installed.");
    expect(readFileSync(join(s.agentDir, "mcp.json"), "utf8")).toBe(first);
  });

  test("--refresh updates an installed extension and preserves the user's MCP config", async () => {
    const s = setup();
    await knock(["install", "omp"], s.env());
    const configPath = join(s.agentDir, "mcp.json");
    const userConfig = '{"mcpServers":{"other":{"type":"stdio","command":"/bin/other"}}}\n';
    writeFileSync(configPath, userConfig);
    s.writeVersion("0.2.0");
    const r = await knock(["install", "omp", "--refresh"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Updated the Waggle omp extension to 0.2.0.");
    expect(JSON.parse(readFileSync(join(s.agentDir, "extensions", "waggle", "package.json"), "utf8")).version).toBe(
      "0.2.0",
    );
    expect(readFileSync(configPath, "utf8")).toBe(userConfig);
  });

  test("invalid JSON in an existing mcp.json is never overwritten", async () => {
    const s = setup();
    mkdirSync(s.agentDir, { recursive: true });
    writeFileSync(join(s.agentDir, "mcp.json"), "{ not json");
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("not valid JSON");
    expect(readFileSync(join(s.agentDir, "mcp.json"), "utf8")).toBe("{ not json");
  });

  test("no bundled extension keeps the MCP entry only", async () => {
    const s = setup();
    const r = await knock(["install", "omp"], s.env({ KNOCK_OMP_PLUGIN_DIR: join(s.dir, "nope") }));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Registered omp MCP server waggle.");
    expect(r.stdout).not.toContain("extension");
    const doc = JSON.parse(readFileSync(join(s.agentDir, "mcp.json"), "utf8"));
    expect(doc.mcpServers.waggle).toEqual({ ...ENTRY_JSON, command: process.execPath });
  });

  test("--refresh with no bundled extension has nothing to do", async () => {
    const s = setup();
    const r = await knock(["install", "omp", "--refresh"], s.env({ KNOCK_OMP_PLUGIN_DIR: join(s.dir, "nope") }));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("nothing to refresh");
  });

  test("a refresh with nothing installed writes neither the extension nor the MCP entry", async () => {
    const s = setup();
    const r = await knock(["install", "omp", "--refresh"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("not installed: nothing to refresh");
    expect(existsSync(join(s.agentDir, "extensions"))).toBe(false);
    expect(existsSync(join(s.agentDir, "mcp.json"))).toBe(false);
  });
});

describe("waggle uninstall with omp", () => {
  test("removes the entry and the extension and leaves other servers", async () => {
    const s = setup();
    await knock(["install", "omp"], s.env());
    // A server install does not touch: uninstall must keep it.
    const withOther = {
      $schema: "https://example.com/schema.json",
      mcpServers: { other: { type: "stdio", command: "/bin/other" }, waggle: { ...ENTRY_JSON, command: "/usr/local/bin/waggle" } },
    };
    writeFileSync(join(s.agentDir, "mcp.json"), JSON.stringify(withOther));
    const r = await knock(["uninstall"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Removed omp MCP server waggle.");
    expect(r.stdout).toContain("Removed the Waggle omp extension.");
    const doc = JSON.parse(readFileSync(join(s.agentDir, "mcp.json"), "utf8"));
    expect(doc.mcpServers.other).toEqual({ type: "stdio", command: "/bin/other" });
    expect(doc.mcpServers.waggle).toBeUndefined();
    expect(doc.$schema).toBe("https://example.com/schema.json");
    expect(existsSync(join(s.agentDir, "extensions", "waggle"))).toBe(false);
  });

  test("says not registered when there is no entry, and removes nothing else", async () => {
    const s = setup();
    const r = await knock(["uninstall"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("omp MCP server waggle was not registered.");
    expect(existsSync(join(s.agentDir, "mcp.json"))).toBe(false);
  });
});

// A fake `omp` that is some other program.
function notOhMyPi(s: ReturnType<typeof setup>) {
  writeFileSync(join(s.dir, "omp"), '#!/bin/sh\necho "Open Music Player 2.1"\nexit 0\n', { mode: 0o755 });
}

describe("waggle install omp safety", () => {
  test("a program called omp that is not oh-my-pi is skipped by plain install and refused by install omp", async () => {
    const s = setup();
    notOhMyPi(s);
    const plain = await knock(["install"], s.env());
    expect(plain.stdout).toContain("Skipped omp: not found on PATH.");
    const named = await knock(["install", "omp"], s.env());
    expect(named.code).toBe(1);
    expect(named.stderr).toContain("not oh-my-pi");
    expect(existsSync(s.agentDir)).toBe(false);
  });

  test("a user's own extensions/waggle survives install and uninstall", async () => {
    const s = setup();
    const own = join(s.agentDir, "extensions", "waggle");
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "package.json"), '{"name":"mine"}\n');
    writeFileSync(join(own, "index.ts"), "// mine\n");
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("not a Waggle extension");
    expect(existsSync(join(s.agentDir, "mcp.json"))).toBe(false);
    await knock(["uninstall"], s.env());
    expect(readFileSync(join(own, "index.ts"), "utf8")).toBe("// mine\n");
    expect(readFileSync(join(own, "package.json"), "utf8")).toBe('{"name":"mine"}\n');
  });

  test("a user's own mcpServers.waggle entry survives install and uninstall", async () => {
    const s = setup();
    mkdirSync(s.agentDir, { recursive: true });
    const mine = `${JSON.stringify({ mcpServers: { waggle: { type: "stdio", command: "/bin/mine", args: ["serve"] } } })}\n`;
    writeFileSync(join(s.agentDir, "mcp.json"), mine);
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("has its own");
    expect(readFileSync(join(s.agentDir, "mcp.json"), "utf8")).toBe(mine);
    await knock(["uninstall"], s.env());
    expect(readFileSync(join(s.agentDir, "mcp.json"), "utf8")).toBe(mine);
  });

  test("Waggle's own extension and entry are replaced on reinstall and no staging is left in extensions/", async () => {
    const s = setup();
    await knock(["install", "omp"], s.env());
    s.writeVersion("0.2.0");
    const r = await knock(["install", "omp"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Updated the Waggle omp extension to 0.2.0.");
    expect(readdirSync(join(s.agentDir, "extensions"))).toEqual(["waggle"]);
    expect(readdirSync(s.agentDir).filter((n) => n.startsWith(".waggle"))).toEqual([]);
  });
});

describe("waggle doctor with omp", () => {
  test("labels: found, MCP entry, extension, version difference", async () => {
    const s = setup();
    await knock(["install", "omp"], s.env());
    s.writeVersion("0.2.0");
    const r = await knock(["doctor"], s.env());
    expect(r.stdout).toContain("ok    omp found");
    expect(r.stdout).toContain("ok    omp MCP server registered");
    expect(r.stdout).toContain("ok    omp installed as plugin");
    expect(r.stdout).toContain("installed Waggle omp extension 0.1.0 differs from this app's 0.2.0");
    expect(r.stdout).not.toContain("/hooks");
    // The extension carries no MCP server: the entry next to it is not a second one.
    expect(r.stdout).not.toContain("omp runs Waggle twice");
    expect(r.stdout).not.toMatch(/^fail/m);
  });

  test("names the MCP-entry mode when only the entry exists", async () => {
    const s = setup();
    await knock(["install", "omp"], s.env({ KNOCK_OMP_PLUGIN_DIR: join(s.dir, "nope") }));
    const r = await knock(["doctor"], s.env());
    expect(r.stdout).toContain("ok    omp installed as MCP entry");
    expect(r.stdout).toContain("ok    omp can install the Waggle plugin");
    expect(r.stdout).not.toContain("omp installed as plugin");
  });

  test("skips omp when it is not on PATH", async () => {
    const s = setup();
    const empty = mkdtempSync(join(tmpdir(), "knock-ompe-"));
    dirs.push(empty);
    const r = await knock(["doctor"], {
      ...s.env(),
      PATH: `${empty}:/usr/bin:/bin`,
    });
    expect(r.stdout).toContain("skip  omp found  (fix: install omp)");
    expect(r.stdout).toContain("skip  omp MCP server registered  (fix: install omp first)");
  });
});

describe("waggle install (no argument) picks up omp", () => {
  test("installs omp alongside the others found on PATH", async () => {
    const s = setup();
    const r = await knock(["install"], s.env());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Registered omp MCP server waggle.");
  });

  test("errors name all three runtimes when none is on PATH", async () => {
    const s = setup();
    const empty = mkdtempSync(join(tmpdir(), "knock-ompe-"));
    dirs.push(empty);
    const r = await knock(["install"], {
      ...s.env(),
      PATH: `${empty}:/usr/bin:/bin`,
    });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("no supported runtime found on PATH (claude, codex, omp)");
  });
});

// --- the bundled extension's files ---

describe("the omp extension's files", () => {
  test("the manifest matches the contract", () => {
    const manifest = JSON.parse(readFileSync(join(PLUGIN, "package.json"), "utf8"));
    expect(manifest.name).toBe("waggle-omp");
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.private).toBe(true);
  });
});

// --- the extension factory, loaded with a fake pi ---

interface Handler {
  event: string;
  handler: (eventData: unknown, ctx: unknown) => unknown;
}

function fakePi(): { handlers: Handler[]; pi: { on: (event: string, handler: Handler["handler"]) => void } } {
  const handlers: Handler[] = [];
  return { handlers, pi: { on: (event, handler) => handlers.push({ event, handler }) } };
}

function ctx(sessionId: string, cwd = "/tmp/proj") {
  return { cwd, sessionManager: { getSessionId: () => sessionId } };
}

// The fake waggle binary: logs one line per call (event + stdin), and prints
// the Stop block JSON when WAGGLE_STOP matches the session id in stdin.
const FAKE_WAGGLE = (stop: string) => `#!/bin/sh
input="$(cat)"
printf 'mod omp-hook %s %s\\n' "$3" "$input" >> "$WAGGLE_LOG"
case "$3 $input" in
  "Stop $WAGGLE_STOP"*) printf '%s\\n' '${stop}' ;;
esac
exit 0
`;

describe("the omp extension factory", () => {
  test("maps omp events to mod verbs, fire-and-forgets tool_call, and blocks session_stop", async () => {
    const d = mkdtempSync(join(tmpdir(), "knock-ompx-"));
    dirs.push(d);
    const log = join(d, "waggle.log");
    writeFileSync(join(d, "waggle"), FAKE_WAGGLE('{"decision":"block","reason":"ask open"}'));
    chmodSync(join(d, "waggle"), 0o755);
    // The factory resolves the binary from process.env at registration, and
    // the fake binary reads WAGGLE_LOG/WAGGLE_STOP in the child's env at
    // spawn: the swap below stays in place for registration AND the handler
    // calls, restored in the finally at the end.
    const saved = {
      KNOCK_BIN: process.env.KNOCK_BIN,
      HOME: process.env.HOME,
      KNOCK_HOME: process.env.KNOCK_HOME,
      WAGGLE_LOG: process.env.WAGGLE_LOG,
      WAGGLE_STOP: process.env.WAGGLE_STOP,
    };
    const restore = () => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    };
    process.env.KNOCK_BIN = join(d, "waggle");
    process.env.HOME = join(d, "empty-home");
    process.env.WAGGLE_LOG = log;
    process.env.WAGGLE_STOP = '{"session_id":"s4"';
    delete process.env.KNOCK_HOME;
    const mod = await import(pathToFileURL(join(PLUGIN, "index.ts")).href);
    const { handlers, pi } = fakePi();
    try {
      mod.default(pi);
      const byEvent = new Map(handlers.map((h) => [h.event, h.handler]));
      expect([...byEvent.keys()].sort()).toEqual([
        "agent_start",
        "session_shutdown",
        "session_start",
        "session_stop",
        "session_switch",
        "tool_call",
      ]);

      // session_start -> SessionStart
      await byEvent.get("session_start")!({}, ctx("s1"));
      // tool_call returns without awaiting the spawn: the promise starts but
      // the handler itself is sync-returning.
      byEvent.get("tool_call")!({ toolName: "Bash" }, ctx("s2"));
      await byEvent.get("agent_start")!({}, ctx("s3"));
      // session_stop blocks when the mod prints the JSON line.
      const blocked = await byEvent.get("session_stop")!({}, ctx("s4"));
      expect(blocked).toEqual({ decision: "block", reason: "ask open" });

      // Poll (with a deadline) until the fire-and-forget spawns land.
      const lines = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l !== "") : []);
      // Fire-and-forget spawns land in any order relative to the awaited
      // ones, so assert by membership, not order.
      await waitFor(() => lines().length >= 4);
      expect(lines()).toContain(`mod omp-hook SessionStart {"session_id":"s1","cwd":"/tmp/proj"}`);
      expect(lines()).toContain(`mod omp-hook PreToolUse {"session_id":"s2","cwd":"/tmp/proj","tool_name":"Bash"}`);
      expect(lines()).toContain(`mod omp-hook UserPromptSubmit {"session_id":"s3","cwd":"/tmp/proj"}`);
      expect(lines()).toContain(`mod omp-hook Stop {"session_id":"s4","cwd":"/tmp/proj"}`);

      // A Stop whose mod prints nothing returns undefined.
      expect(await byEvent.get("session_stop")!({}, ctx("s5"))).toBeUndefined();

      // session_shutdown fires SessionEnd.
      await byEvent.get("session_shutdown")!({}, ctx("s6"));
      await waitFor(() => lines().some((l) => l.includes("SessionEnd")));
      expect(lines().some((l) => l === `mod omp-hook SessionEnd {"session_id":"s6","cwd":"/tmp/proj"}`)).toBe(true);
    } finally {
      restore();
    }
  });

  test("the resolver returns no binary when none of the install paths exist", async () => {
    const { resolveWaggleBin } = await import(pathToFileURL(join(PLUGIN, "index.ts")).href);
    // Stub the whole lookup, including /Applications, independently of this Mac's installs.
    expect(resolveWaggleBin({ HOME: "/example" }, { existsSync: () => false })).toBeNull();
  });
});
