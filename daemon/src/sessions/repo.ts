import { execFile } from "node:child_process";
import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

// WAG-437: the shim asks git one time per start, with a time limit, which repo its cwd is in and where
// the worktrees of that repo are. The daemon never runs git (C4).

export interface RepoLocation {
  root: string;
  worktrees: string[];
}

export const REPO_GIT_TIMEOUT_MS = 1500;

// Parses `git worktree list --porcelain`. The first entry is the main checkout, or the bare repo. A
// bare repo kept as `<project>/.bare` or `<project>/.git` is named by the folder that holds it.
export function parseWorktreeList(out: string, toplevel: string | null = null): RepoLocation | null {
  const entries: { path: string; bare: boolean }[] = [];
  let current: { path: string; bare: boolean } | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), bare: false };
      entries.push(current);
    } else if (line === "bare" && current) {
      current.bare = true;
    }
  }
  const first = entries[0];
  if (!first || !first.path.startsWith("/")) return null;
  // A submodule lists its git folder (`.git/modules/x`), not its checkout. Its own project is the checkout
  // that `git rev-parse --show-toplevel` gave the shim.
  if (!first.bare && first.path.includes("/.git/modules/") && toplevel) {
    first.path = toplevel;
  }
  let root = first.path;
  if (first.bare && [".bare", ".git"].includes(basename(root))) root = dirname(root);
  const worktrees = entries.filter((e) => !e.bare && e.path.startsWith("/")).map((e) => e.path);
  return { root, worktrees };
}

// One `git worktree list` from cwd. Null when cwd is not in a repo, git fails, or git is too slow.
export function gitRepo(cwd: string, toplevel: string | null = null, timeoutMs = REPO_GIT_TIMEOUT_MS): Promise<RepoLocation | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        "git",
        ["-C", cwd, "worktree", "list", "--porcelain"],
        { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err) return resolve(null);
          resolve(parseWorktreeList(stdout, toplevel));
        },
      );
    } catch {
      resolve(null);
    }
  });
}

// --- links and past folders (WAG-437 round 2) ---
//
// Two spellings of one folder are one folder. Only the shim reads the disk, so only the shim follows links.

const PROTECTED = ["Desktop", "Documents", "Downloads"];

// The one of ~/Desktop, ~/Documents, ~/Downloads that holds the path (or is the path), else null. macOS names
// are not case sensitive.
function protectedFolder(path: string, home: string): string | null {
  const lower = path.toLowerCase();
  const base = home.replace(/\/+$/, "").toLowerCase();
  for (const name of PROTECTED) {
    const folder = `${base}/${name.toLowerCase()}`;
    if (lower === folder || lower.startsWith(`${folder}/`)) return name;
  }
  return null;
}

// C11: no new macOS permission prompt. The shim never looks at a folder inside ~/Desktop, ~/Documents or
// ~/Downloads, unless the repo of this session is inside that same one. The only place this is decided.
export function mayLook(path: string, repoRoot: string, home: string = homedir()): boolean {
  const area = protectedFolder(path, home);
  return area === null || area === protectedFolder(repoRoot, home);
}

export interface ResolvedPath {
  // The real path. A part that does not exist keeps its names after its nearest existing parent, resolved.
  real: string;
  gone: boolean;
}

// Follows every link on the way, one name at a time, so no folder is touched before `allow` says yes.
// Null when `allow` refuses a step, a link loop, or a read that failed for another reason than "not there".
export function resolveReal(path: string, allow: (p: string) => boolean = () => true): ResolvedPath | null {
  let pending = path.split("/").filter((c) => c !== "");
  let cur = "/";
  let gone = false;
  let links = 0;
  while (pending.length > 0) {
    const name = pending.shift()!;
    if (name === ".") continue;
    if (name === "..") {
      cur = dirname(cur);
      continue;
    }
    const next = join(cur, name);
    if (gone) {
      cur = next;
      continue;
    }
    if (!allow(next)) return null;
    let isLink = false;
    try {
      isLink = lstatSync(next).isSymbolicLink();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        gone = true;
        cur = next;
        continue;
      }
      return null;
    }
    if (!isLink) {
      cur = next;
      continue;
    }
    if (++links > 40) return null;
    let target: string;
    try {
      target = readlinkSync(next);
    } catch {
      return null;
    }
    if (target.startsWith("/")) cur = "/";
    pending = [...target.split("/").filter((c) => c !== ""), ...pending];
  }
  return { real: cur, gone };
}

// The repo as the hello sends it: real paths. A step that cannot be read keeps the spelling git gave, and so
// does a worktree in a protected folder the repo is not in (C11).
export function resolveRepo(repo: RepoLocation, home: string = homedir()): RepoLocation {
  const root = resolveReal(repo.root, (p) => mayLook(p, repo.root, home))?.real ?? repo.root;
  const fix = (w: string) => resolveReal(w, (p) => mayLook(p, root, home))?.real ?? w;
  return { root, worktrees: [...new Set(repo.worktrees.map(fix))] };
}

export interface FolderAnswer {
  path: string;
  real: string;
  gone: boolean;
  skipped?: boolean;
  foreign?: boolean;
}

const MAX_SIBLINGS = 300;

// The real root of the repo that a folder belongs to, from its `.git`: a folder (a main checkout), or a file
// (`gitdir: <repo>/.git/worktrees/<name>`, a worktree). Undefined when there is no `.git`. Null when unknown.
function ownerOf(folder: string, allow: (p: string) => boolean): { main: boolean; root: string } | null | undefined {
  const dotGit = join(folder, ".git");
  let st;
  try {
    st = lstatSync(dotGit);
  } catch {
    return undefined;
  }
  if (st.isDirectory()) return { main: true, root: resolveReal(folder, allow)?.real ?? folder };
  try {
    const text = readFileSync(dotGit, "utf8");
    const m = /^gitdir:\s*(.+)$/m.exec(text);
    if (!m) return null;
    const gitdir = m[1]!.trim();
    const common = gitdir.replace(/\/worktrees\/[^/]+\/?$/, "");
    const name = basename(common);
    const root = name === ".git" || name === ".bare" ? dirname(common) : common;
    const real = resolveReal(root.startsWith("/") ? root : join(folder, root), allow);
    return real ? { main: false, root: real.real } : null;
  } catch {
    return null;
  }
}

// AC9: a folder beside the gone one holds a checkout of another repo, or one the shim cannot place. Then the
// daemon must not move the asks of the gone folder to this repo, whatever order the repos said hello in.
// A shared folder that cannot be read, or that holds too many folders to look at, counts as foreign too.
function foreignSibling(shared: string, goneName: string, repo: RepoLocation, allow: (p: string) => boolean): boolean {
  let names: string[];
  try {
    names = readdirSync(shared);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
  if (names.length > MAX_SIBLINGS) return true;
  const mine = new Set([repo.root, ...repo.worktrees]);
  for (const name of names) {
    if (name === goneName) continue;
    const folder = join(shared, name);
    if (!allow(folder)) return true;
    const owner = ownerOf(folder, allow);
    if (owner === undefined) continue;
    if (owner === null) return true;
    if (owner.main) {
      if (!mine.has(owner.root)) return true;
    } else if (owner.root !== repo.root) {
      return true;
    }
  }
  return false;
}

// The answer to `check_folders` for one past folder. It says where the folder really is, if it is gone, and
// if a folder of another repo sits beside it. It never looks inside ~/Desktop, ~/Documents or ~/Downloads
// unless the repo is in that same one (C11).
export function inspectFolder(path: string, repo: RepoLocation, home: string = homedir()): FolderAnswer {
  const allow = (p: string) => mayLook(p, repo.root, home);
  const res = resolveReal(path, allow);
  if (res === null) return { path, real: path, gone: false, skipped: true };
  if (!res.gone) return { path, real: res.real, gone: false };
  const shared = dirname(res.real);
  const foreign = shared !== res.real && foreignSibling(shared, basename(res.real), repo, allow);
  return { path, real: res.real, gone: true, ...(foreign ? { foreign: true } : {}) };
}

export function answerFolders(folders: string[], repo: RepoLocation, home: string = homedir()): FolderAnswer[] {
  return folders.slice(0, 200).map((f) => inspectFolder(f, repo, home));
}
