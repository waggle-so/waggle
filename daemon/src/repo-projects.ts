import type { Database } from "bun:sqlite";
import { basename, dirname } from "node:path";

// WAG-437: one project per repo (docs/decisions/2026-12-18-one-project-per-repo.md).
//
// A project is the tasks.project text. For a repo it is the full location of the main checkout (C1, C2).
// For work outside git it stays the folder name or the topic (C3). The display name is the last folder
// of the text, which the app and the connectors already work out.
//
// This module is pure string and SQL work. It never reads a project folder and never runs git (C4): the
// shim sends the worktree list, and it tells which folders are gone.

export function clean(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;
}

function under(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder === "/" ? "/" : `${folder}/`);
}

// The folder of the worktree that made a task: the nearest folder above cwd (cwd too) whose name is the
// project name the task got at its first hello. A submodule inside a worktree gives its own folder.
export function worktreeFolder(cwd: string, name: string): string | null {
  let at = clean(cwd);
  for (let i = 0; i < 64; i++) {
    if (basename(at) === name) return at;
    const up = dirname(at);
    if (up === at) return null;
    at = up;
  }
  return null;
}

interface PastTask {
  id: string;
  project: string;
  folder: string;
}

// Tasks that came from a hello of a session in git, and still carry a folder name.
function pastTasks(db: Database): PastTask[] {
  const rows = db
    .query(
      `SELECT t.id AS id, t.project AS project, s.cwd AS cwd
       FROM tasks t JOIN sessions s ON s.task_id = t.id
       WHERE t.owner_session_id IS NULL AND t.project NOT LIKE '/%' AND s.no_git = 0
       GROUP BY t.id`,
    )
    .all() as { id: string; project: string; cwd: string }[];
  const out: PastTask[] = [];
  for (const r of rows) {
    const folder = worktreeFolder(r.cwd, r.project);
    if (folder !== null) out.push({ id: r.id, project: r.project, folder });
  }
  return out;
}

interface Known {
  // Every known worktree path and its repo.
  byPath: Map<string, string>;
  roots: string[];
}

function known(db: Database): Known {
  const rows = db.query(`SELECT path, repo_root FROM repo_worktrees`).all() as { path: string; repo_root: string }[];
  const byPath = new Map(rows.map((r) => [r.path, r.repo_root]));
  return { byPath, roots: [...new Set(rows.map((r) => r.repo_root))] };
}

// C5, second rule: the folder is gone, and the folder that holds it is a place where only worktrees of this one
// repo live. It holds no main checkout, directly or deeper, and no worktree of another repo.
function safeShared(k: Known, root: string, folder: string): boolean {
  const shared = dirname(folder);
  if (shared === folder) return false;
  let beside = 0;
  for (const [path, owner] of k.byPath) {
    if (!under(path, shared) || path === shared) continue;
    if (owner !== root) return false;
    if (dirname(path) === shared) beside++;
  }
  if (beside === 0) return false;
  return !k.roots.some((r) => under(r, shared));
}

// What the shim saw about one past folder (WAG-437 round 2). The shim reads the disk and follows the links; the
// daemon only reads this answer. `path` is the folder as the old session spelled it. `real` is the real path:
// when the folder is gone, its nearest existing parent resolved, plus the missing names. `skipped` means the
// shim did not look (C11). `foreign` means a folder beside it on disk belongs to another repo.
export interface FolderAnswer {
  path: string;
  real: string;
  gone: boolean;
  skipped?: boolean;
  foreign?: boolean;
}

// C5 on real paths. A folder that exists moves only when its real path is a worktree of the repo (a link to
// another repo is not). A folder that is gone moves by the second rule, on its real path, and only when the
// shim saw no folder of another repo beside it.
function placeByAnswer(k: Known, repo: string, listed: ReadonlySet<string>, a: FolderAnswer): boolean {
  if (a.skipped) return false;
  const real = clean(a.real);
  if (listed.has(real)) return true;
  return a.gone && a.foreign !== true && safeShared(k, repo, real);
}

export interface AdoptResult {
  moved: number;
  // Folders the shim must check. They pass every test except "is it gone".
  check: string[];
  // Other past folders no worktree names. They may be a link to a worktree: the shim says where each one is.
  resolve: string[];
}

const MAX_CHECK = 200;

// A hello names a repo. One transaction: record its worktrees, then move its past asks. A second hello
// finds nothing left to move and changes nothing.
export function adoptRepo(
  db: Database,
  root: string,
  worktrees: string[],
  gone: ReadonlySet<string> = new Set(),
  answers: ReadonlyMap<string, FolderAnswer> = new Map(),
): AdoptResult {
  const repo = clean(root);
  const paths = [...new Set([repo, ...worktrees.map(clean)])];
  const now = new Date().toISOString();
  return db.transaction((): AdoptResult => {
    const insert = db.query(
      `INSERT INTO repo_worktrees (path, repo_root, seen_at) VALUES (?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET repo_root = excluded.repo_root, seen_at = excluded.seen_at`,
    );
    for (const p of paths) insert.run(p, repo, now);
    const stale = (db.query(`SELECT path FROM repo_worktrees WHERE repo_root = ?`).all(repo) as { path: string }[])
      .map((r) => r.path)
      .filter((p) => !paths.includes(p));
    for (const p of stale) db.query(`DELETE FROM repo_worktrees WHERE path = ?`).run(p);

    const listed = new Set(paths);
    const k = known(db);
    const move: PastTask[] = [];
    const check = new Set<string>();
    const resolve = new Set<string>();
    for (const t of pastTasks(db)) {
      const answer = answers.get(t.folder);
      if (listed.has(t.folder)) {
        move.push(t);
      } else if (answer) {
        if (placeByAnswer(k, repo, listed, answer)) move.push(t);
      } else if (safeShared(k, repo, t.folder)) {
        if (gone.has(t.folder)) move.push(t);
        else check.add(t.folder);
      } else {
        resolve.add(t.folder);
      }
    }
    if (move.length > 0) {
      const set = db.query(`UPDATE tasks SET folder_project = project, project = ? WHERE id = ?`);
      for (const t of move) set.run(repo, t.id);
      carryOver(db, repo, [...new Set(move.map((t) => t.project))]);
    }
    return { moved: move.length, check: [...check].slice(0, MAX_CHECK), resolve: [...resolve].slice(0, MAX_CHECK) };
  })();
}

// A session that said hello with no repo (an old shim, or a git that was too slow) and later says it with one:
// its own task moves at once. Its folder is in the repo, because git said so. True when the task moved.
export function adoptSessionTask(db: Database, taskId: string, root: string): boolean {
  const repo = clean(root);
  const row = db
    .query(`SELECT project FROM tasks WHERE id = ? AND owner_session_id IS NULL AND project NOT LIKE '/%'`)
    .get(taskId) as { project: string } | null;
  if (!row) return false;
  return db.transaction(() => {
    db.query(`UPDATE tasks SET folder_project = project, project = ? WHERE id = ?`).run(repo, taskId);
    carryOver(db, repo, [row.project]);
    return true;
  })();
}

// The themes and the "also write to docs/decisions" switch of the old folder names come with the first
// move into a repo that has none of its own. They are copied, so the old name keeps its own (C7).
function carryOver(db: Database, repo: string, names: string[]): void {
  const has =
    (db.query(`SELECT COUNT(*) AS n FROM project_themes WHERE project = ?`).get(repo) as { n: number }).n > 0 ||
    db.query(`SELECT 1 FROM project_prefs WHERE project = ?`).get(repo) !== null;
  if (has) return;
  const now = new Date().toISOString();
  for (const name of names) {
    const themes = db.query(`SELECT * FROM project_themes WHERE project = ? ORDER BY created_at, rowid`).all(name) as Record<string, unknown>[];
    for (const th of themes) {
      db.query(
        `INSERT INTO project_themes (id, project, text, evidence_count, quotes_json, enabled, proposed_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `${th.id as string}@${Math.random().toString(36).slice(2, 8)}`,
        repo,
        th.text as string,
        th.evidence_count as number,
        th.quotes_json as string,
        th.enabled as number,
        (th.proposed_by as string | null) ?? null,
        th.created_at as string,
        now,
      );
    }
    const prefs = db.query(`SELECT repo_records, last_proposed_at FROM project_prefs WHERE project = ?`).get(name) as
      | { repo_records: number; last_proposed_at: string | null }
      | null;
    if (prefs) {
      db.query(
        `INSERT INTO project_prefs (project, repo_records, last_proposed_at) VALUES (?, ?, ?)
         ON CONFLICT(project) DO NOTHING`,
      ).run(repo, prefs.repo_records, prefs.last_proposed_at);
    }
    if (themes.length > 0 || prefs) return;
  }
}

// The shim says these folders are gone (answer to `check_folders`). The same rules run again with that fact.
export function applyGone(db: Database, root: string, gone: string[]): number {
  const repo = clean(root);
  const paths = (db.query(`SELECT path FROM repo_worktrees WHERE repo_root = ?`).all(repo) as { path: string }[]).map((r) => r.path);
  if (paths.length === 0) return 0;
  return adoptRepo(db, repo, paths, new Set(gone.map(clean))).moved;
}

// The words for a project in daemon text: the folder name of a repo, else the text as it is.
export function projectLabel(project: string): string {
  return project.startsWith("/") ? basename(project) || project : project;
}
