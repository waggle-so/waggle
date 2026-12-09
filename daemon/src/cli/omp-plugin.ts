import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { currentExecPath, stableKnockPathOrNull } from "../config";
import { ompAgentDir } from "./omp-paths";
import { recordKnockPath } from "./claude-plugin";
import type { PluginInstallResult } from "./claude-plugin";
import { isOmpRegistered, OMP_SERVER_NAME, ompMcpJsonPath, readOmpMcpJson } from "./omp";

// omp support: Waggle.app ships its omp extension as a directory at
// Contents/Resources/omp-plugin (scripts/bundle-app.sh): package.json plus
// waggle/index.ts. `waggle install omp` copies it into <agentDir>/extensions/.

// The bundled extension directory: KNOCK_OMP_PLUGIN_DIR (tests, dev), else next
// to this binary, else next to the stable install path. Null when there is
// none, for example in a source checkout: install then keeps the MCP entry.
export function bundledOmpPluginDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates: string[] = [];
  if (env.KNOCK_OMP_PLUGIN_DIR) candidates.push(env.KNOCK_OMP_PLUGIN_DIR);
  try {
    candidates.push(join(dirname(currentExecPath()), "omp-plugin"));
  } catch {
    // No real path for this binary: the other candidates remain.
  }
  const stable = stableKnockPathOrNull(env);
  if (stable) candidates.push(join(dirname(stable), "omp-plugin"));
  return candidates.find((dir) => existsSync(join(dir, "waggle", "index.ts"))) ?? null;
}

// The version in the bundled extension's package.json, or null when unreadable.
export function bundledOmpPluginVersion(dir: string): string | null {
  return readPluginVersion(join(dir, "waggle", "package.json"));
}

// The version in the installed extension's package.json, or null when missing
// or unreadable (doctor compares installed vs bundled).
export function installedOmpPluginVersion(env: NodeJS.ProcessEnv = process.env): string | null {
  return readPluginVersion(join(ompAgentDir(env), "extensions", "waggle", "package.json"));
}

function readPluginVersion(path: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    return typeof manifest.version === "string" ? manifest.version : null;
  } catch {
    return null;
  }
}

// The installed extension directory: <agentDir>/extensions/waggle/.
export function installedOmpPluginDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(ompAgentDir(env), "extensions", "waggle");
}

// Installs or refreshes the bundled extension by copying it into
// <agentDir>/extensions/waggle/ (an older copy is replaced: staged into a temp
// sibling, then renamed over the target). Idempotent: with `refreshOnly` it
// acts only when the extension is installed already (the app runs that at
// launch). The plugin carries the event hooks only; Waggle's MCP server stays
// the mcp.json entry, which install always keeps.
export function installBundledOmpPlugin(dir: string, refreshOnly = false): PluginInstallResult {
  const installed = installedOmpPluginVersion();
  if (refreshOnly && installed === null) {
    return { ok: true, lines: ["Waggle omp extension is not installed: nothing to refresh."] };
  }
  const bundledVersion = bundledOmpPluginVersion(dir);
  try {
    const target = installedOmpPluginDir();
    const staged = join(dirname(target), `.waggle.${process.pid}.tmp`);
    try {
      rmSync(staged, { recursive: true, force: true });
      // dir is the omp-plugin bundle; the extension itself is its waggle/ child.
      cpSync(join(dir, "waggle"), staged, { recursive: true });
      rmSync(target, { recursive: true, force: true });
      renameSync(staged, target);
    } catch (error) {
      rmSync(staged, { recursive: true, force: true });
      throw error;
    }
  } catch (error) {
    return { ok: false, lines: [], error: `copying the bundled extension failed: ${(error as Error).message}` };
  }
  recordKnockPath(dir);
  const lines =
    installed === null
      ? [`Installed the Waggle omp extension${bundledVersion ? ` ${bundledVersion}` : ""}.`]
      : bundledVersion !== null && installed !== bundledVersion
        ? [`Updated the Waggle omp extension to ${bundledVersion}.`]
        : ["Waggle omp extension already installed."];
  return { ok: true, lines };
}

// Removes <agentDir>/extensions/waggle/. Idempotent: reports only what it removed.
export function uninstallOmpPlugin(): string[] {
  const target = installedOmpPluginDir();
  if (!existsSync(target)) return [];
  try {
    rmSync(target, { recursive: true, force: true });
    return ["Removed the Waggle omp extension."];
  } catch {
    return [];
  }
}

// True when the mcp.json entry is exactly what Waggle writes. Without a
// knockPath, only the entry's presence counts (uninstall checks this way).
export function isOmpEntryRegistered(env: NodeJS.ProcessEnv = process.env, knockPath?: string): boolean {
  const current = readOmpMcpJson(env);
  if (current === null || current.parsed === null) return false;
  return knockPath === undefined ? registeredEntryExists(current.parsed) : isOmpRegistered(current.raw, knockPath);
}

function registeredEntryExists(parsed: Record<string, unknown>): boolean {
  const servers = parsed.mcpServers;
  return typeof servers === "object" && servers !== null && OMP_SERVER_NAME in servers;
}

// Removes the waggle entry from mcp.json, keeping every other key and server,
// written back atomically (temp file + rename). Returns true when an entry
// existed and was removed.
export function removeOmpEntry(env: NodeJS.ProcessEnv = process.env): boolean {
  const path = ompMcpJsonPath(env);
  const current = readOmpMcpJson(env);
  if (current === null || current.parsed === null) return false;
  const servers = (current.parsed.mcpServers ?? {}) as Record<string, unknown>;
  if (!(OMP_SERVER_NAME in servers)) return false;
  delete servers[OMP_SERVER_NAME];
  current.parsed.mcpServers = servers;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = join(dirname(path), `.mcp.json.${process.pid}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(current.parsed, null, 2)}\n`);
    renameSync(tmp, path);
  } catch {
    return false;
  }
  return true;
}
