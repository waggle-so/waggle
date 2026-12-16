import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ompAgentDir } from "./omp-paths";
import { run, runAsync, type RunResult } from "./exec";

// omp support: the oh-my-pi CLI (tested against omp 18.16.0) is found on PATH.
// Every call goes through `run` so tests can stub the binary; this module never
// touches a real ~/.omp.
//
// omp keeps its MCP servers in <agentDir>/mcp.json as
//   { "mcpServers": { waggle: { "type": "stdio", command, args, env, timeout } } }
// (omp://mcp-config.md; `omp mcp list` reads only `~/.omp/agent`, so install
// edits the file directly and never shells out to an omp subcommand).

export const OMP_SERVER_NAME = "waggle";

// The MCP entry Waggle writes: the knock binary with KNOCK_RUNTIME=omp and a
// timeout that fits the shim's 50 s wait (omp://mcp-config.md).
export function ompKnockEntry(knockPath: string): Record<string, unknown> {
  return {
    type: "stdio",
    command: knockPath,
    args: ["mcp"],
    env: { KNOCK_RUNTIME: "omp" },
    timeout: 60000,
  };
}

// The path of <agentDir>/mcp.json, for tests and doctor.
export function ompMcpJsonPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(ompAgentDir(env), "mcp.json");
}

// True when the mcpServers entry named waggle already equals what install would
// write (`waggle install omp` idempotency). Absent or malformed means no.
export function isOmpRegistered(raw: string, knockPath: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { mcpServers?: unknown };
    if (!parsed || typeof parsed !== "object") return false;
    const servers = parsed.mcpServers;
    if (!servers || typeof servers !== "object") return false;
    const entry = (servers as Record<string, unknown>)[OMP_SERVER_NAME];
    if (!entry || typeof entry !== "object") return false;
    const rec = entry as Record<string, unknown>;
    const want = ompKnockEntry(knockPath);
    return (
      rec.type === want.type &&
      rec.command === want.command &&
      JSON.stringify(rec.args) === JSON.stringify(want.args) &&
      JSON.stringify(rec.env) === JSON.stringify(want.env) &&
      rec.timeout === want.timeout
    );
  } catch {
    return false;
  }
}

// The command path of the waggle entry in <agentDir>/mcp.json, or null when it
// is not registered. doctor warns when that path no longer exists, the same way
// registeredCodexKnockPath does for Codex.
export function registeredOmpKnockPath(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { mcpServers?: unknown };
    const entry = (parsed?.mcpServers as Record<string, unknown> | undefined)?.[OMP_SERVER_NAME] as
      | { command?: unknown }
      | undefined;
    return typeof entry?.command === "string" ? entry.command : null;
  } catch {
    return null;
  }
}

// True when a waggle entry exists at all, whatever it points at. install uses
// this for the idempotency check the way `isCodexCommandRegistered` does for
// Codex (`codex mcp get` compares the exact command), and uninstall for the
// removal check the way `isCodexRegistered` does.
export function isOmpCommandRegistered(raw: string, knockPath: string): boolean {
  try {
    const parsed = JSON.parse(raw) as { mcpServers?: unknown };
    const entry = (parsed?.mcpServers as Record<string, unknown> | undefined)?.[OMP_SERVER_NAME] as
      | { command?: unknown; args?: unknown }
      | undefined;
    return (
      typeof entry?.command === "string" &&
      entry.command === knockPath &&
      Array.isArray(entry.args) &&
      entry.args.length === 1 &&
      entry.args[0] === "mcp"
    );
  } catch {
    return false;
  }
}

// Reads <agentDir>/mcp.json. Returns the raw text and its parsed form; null
// when the file is missing (a fresh install creates it). The `exists` flag
// distinguishes "no file" from "unreadable" for the invalid-JSON error path.
export function readOmpMcpJson(
  env: NodeJS.ProcessEnv = process.env,
): { exists: boolean; raw: string; parsed: Record<string, unknown> | null } | null {
  const path = ompMcpJsonPath(env);
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, "utf8");
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  return { exists: true, raw, parsed };
}

// Merges the waggle entry into the parsed mcp.json object, keeping every other
// key (including $schema) and every other server byte-identical. Writes the
// file atomically (temp file + rename in the same directory), creating the
// agent dir when missing. Returns the error message on failure, null on
// success. An existing file with invalid JSON is never touched (contract:
// fail with a clear message, never overwrite).
export function writeOmpMcpJson(
  knockPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  return writeJsonAtomic(ompMcpJsonPath(env), knockPath, env);
}

const OMP_SCHEMA_URL =
  "https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/src/config/mcp-schema.json";

function writeJsonAtomic(path: string, knockPath: string, env: NodeJS.ProcessEnv): string | null {
  const current = readOmpMcpJson(env);
  let doc: Record<string, unknown>;
  if (current === null) {
    doc = { $schema: OMP_SCHEMA_URL, mcpServers: {} };
  } else {
    if (current.parsed === null) {
      return `waggle install: ${path} is not valid JSON; fix or remove it and run waggle install omp again (waggle did not change it)`;
    }
    doc = current.parsed;
  }
  const servers = (doc.mcpServers ?? {}) as Record<string, unknown>;
  if (OMP_SERVER_NAME in servers && !isOwnOmpEntry(servers[OMP_SERVER_NAME], knockPath)) {
    return `waggle install: ${path} has its own "${OMP_SERVER_NAME}" MCP server; waggle did not change it (rename or remove it, then run waggle install omp again)`;
  }
  servers[OMP_SERVER_NAME] = ompKnockEntry(knockPath);
  doc.mcpServers = servers;
  try {
    const dir = dirname(path);
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `.mcp.json.${process.pid}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
    renameSync(tmp, path);
  } catch (error) {
    return `waggle install: could not write ${path}: ${(error as Error).message}`;
  }
  return null;
}

// True when an mcpServers.waggle entry is the one Waggle writes: stdio, args
// ["mcp"], and a command that is the given knockPath or any waggle or knock
// binary (an older install path still counts). A user's own entry is not.
export function isOwnOmpEntry(entry: unknown, knockPath?: string): boolean {
  if (!entry || typeof entry !== "object") return false;
  const rec = entry as { command?: unknown; args?: unknown };
  if (typeof rec.command !== "string") return false;
  if (!Array.isArray(rec.args) || rec.args.length !== 1 || rec.args[0] !== "mcp") return false;
  return rec.command === knockPath || ["waggle", "knock"].includes(basename(rec.command));
}

// True when `omp --version` output is the oh-my-pi format, omp/<major>.<minor>.<patch>.
// Any other program called omp (a music player, say) is not ours to configure.
export function isOhMyPiVersion(result: RunResult): boolean {
  return result.status === 0 && /^omp\/\d+\.\d+\.\d+/.test(result.stdout.trim());
}

// The one check for "oh-my-pi is present": install and doctor both use it.
export function ompPresent(): boolean {
  return isOhMyPiVersion(ompVersion());
}

export async function ompPresentAsync(): Promise<boolean> {
  return isOhMyPiVersion(await ompVersionAsync());
}

export function ompVersion(): RunResult {
  return run("omp", ["--version"]);
}

// Async twin of `ompVersion`, used only by `waggle doctor` (doctor.ts) so its
// runtime checks overlap on the wire instead of queueing behind each other.
export function ompVersionAsync(): Promise<RunResult> {
  return runAsync("omp", ["--version"]);
}
