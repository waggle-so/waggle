import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";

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

// The folders from `check_folders` that do not exist. Only the shim looks at the disk.
export function foldersGone(folders: string[]): string[] {
  return folders.filter((f) => !existsSync(f));
}
