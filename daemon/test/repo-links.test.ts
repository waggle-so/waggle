import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventBus } from "../src/events";
import { adoptRepo, adoptSessionTask, type FolderAnswer } from "../src/repo-projects";
import { answerFolders, inspectFolder, mayLook, resolveReal, resolveRepo, gitRepo } from "../src/sessions/repo";
import { Store } from "../src/store";
import { rmrf } from "./helpers";

// WAG-437 round 2: two spellings of one folder are one folder. The shim follows the links; the daemon reads answers.

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmrf(d);
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "wag437l-")));
  dirs.push(d);
  return d;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });

function makeRepo(path: string): string {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  writeFileSync(join(path, "a.txt"), "a");
  git(path, "add", ".");
  git(path, "commit", "-q", "-m", "first");
  return path;
}

function setup() {
  const store = new Store(new Database(":memory:"), "/tmp/knock-test", new EventBus());
  let n = 0;
  const past = (cwd: string, name?: string) => {
    const project = name ?? cwd.split("/").pop()!;
    const task = store.createTask({ name: `job${n}`, project });
    store.createSession(task.id, { id: `s${n++}`, cwd, branch: null, pid: 1, no_git: false });
    return task.id;
  };
  const projectOf = (id: string) => (store.db.query(`SELECT project FROM tasks WHERE id = ?`).get(id) as { project: string }).project;
  return { store, past, projectOf };
}

// What a hello does, end to end, with the shim's real disk work: adopt, answer every folder asked, repeat.
async function hello(store: Store, repoDir: string, home: string, answers = new Map<string, FolderAnswer>()) {
  const repo = resolveRepo((await gitRepo(repoDir))!);
  let moved = 0;
  let r = adoptRepo(store.db, repo.root, repo.worktrees, new Set(), answers);
  moved += r.moved;
  for (let round = 0; round < 5; round++) {
    const todo = [...r.check, ...r.resolve].filter((f) => !answers.has(f));
    if (todo.length === 0) break;
    for (const a of answerFolders(todo, repo, home)) answers.set(a.path, a);
    r = adoptRepo(store.db, repo.root, repo.worktrees, new Set(), answers);
    moved += r.moved;
  }
  return { moved, root: repo.root };
}

describe("C11: one function says where the shim may look", () => {
  const home = "/Users/jane";
  test("a folder in Desktop, Documents or Downloads is closed unless the repo is in the same one", () => {
    for (const area of ["Desktop", "Documents", "Downloads"]) {
      expect(mayLook(`${home}/${area}/x`, `${home}/code/repo`, home)).toBe(false);
      expect(mayLook(`${home}/${area}`, `${home}/code/repo`, home)).toBe(false);
      expect(mayLook(`${home}/${area}/x`, `${home}/${area}/repo`, home)).toBe(true);
    }
    // The repo is in another of the three: still closed.
    expect(mayLook(`${home}/Documents/x`, `${home}/Desktop/repo`, home)).toBe(false);
    // Outside the three: open. A sibling name with the same prefix is not inside.
    expect(mayLook(`${home}/code/x`, `${home}/code/repo`, home)).toBe(true);
    expect(mayLook(`${home}/Documents-old/x`, `${home}/code/repo`, home)).toBe(true);
    expect(mayLook(`${home}/documents/x`, `${home}/code/repo`, home)).toBe(false);
  });
});

describe("AC2: the shim follows links, also under a gone folder", () => {
  test("a link, a link to a link, a gone folder under a linked parent, and a loop", () => {
    const root = tmp();
    mkdirSync(join(root, "paradev/worktrees/knock/live"), { recursive: true });
    symlinkSync(join(root, "paradev"), join(root, "superset"));
    symlinkSync("superset", join(root, "again"));
    expect(resolveReal(join(root, "superset/worktrees/knock/live"))).toEqual({ real: join(root, "paradev/worktrees/knock/live"), gone: false });
    expect(resolveReal(join(root, "again/worktrees"))).toEqual({ real: join(root, "paradev/worktrees"), gone: false });
    expect(resolveReal(join(root, "superset/worktrees/knock/gone/deeper"))).toEqual({
      real: join(root, "paradev/worktrees/knock/gone/deeper"),
      gone: true,
    });
    symlinkSync(join(root, "loop2"), join(root, "loop1"));
    symlinkSync(join(root, "loop1"), join(root, "loop2"));
    expect(resolveReal(join(root, "loop1/x"))).toBeNull();
  });

  test("the hello sends real paths", () => {
    const root = tmp();
    mkdirSync(join(root, "real/wt"), { recursive: true });
    symlinkSync(join(root, "real"), join(root, "link"));
    expect(resolveRepo({ root: join(root, "link/main"), worktrees: [join(root, "link/main"), join(root, "link/wt")] })).toEqual({
      root: join(root, "real/main"),
      worktrees: [join(root, "real/main"), join(root, "real/wt")],
    });
  });
});

describe("AC1, AC3, AC5: past folders that were reached through a link", () => {
  test("a gone worktree under a linked folder moves, and the main checkout reached by a link moves", async () => {
    const root = tmp();
    const home = join(root, "home");
    const main = makeRepo(join(home, "code/waggle"));
    mkdirSync(join(root, "paradev/worktrees/knock"), { recursive: true });
    git(main, "worktree", "add", "-q", "-b", "live", join(root, "paradev/worktrees/knock/live"));
    // ~/.superset is a link to ~/.paradev. The past session ran in a worktree that is gone now.
    symlinkSync(join(root, "paradev"), join(root, "superset"));
    // ~/code/knock is a link to the main checkout.
    symlinkSync(main, join(home, "code/knock"));
    const { store, past, projectOf } = setup();
    const viaLink = past(join(root, "superset/worktrees/knock/frag"));
    const live = past(join(root, "superset/worktrees/knock/live"));
    const mainLink = past(join(home, "code/knock/apps"), "knock");
    const out = await hello(store, main, home);
    expect(out.moved).toBe(3);
    expect(projectOf(viaLink)).toBe(main);
    expect(projectOf(live)).toBe(main);
    expect(projectOf(mainLink)).toBe(main);
    expect(store.db.query(`SELECT folder_project FROM tasks WHERE id = ?`).get(viaLink)).toEqual({ folder_project: "frag" });
  });

  test("AC5: an existing folder that is a link to another repo does not move", async () => {
    const root = tmp();
    const home = join(root, "home");
    const main = makeRepo(join(home, "code/waggle"));
    const other = makeRepo(join(home, "code/other"));
    symlinkSync(other, join(home, "code/knock"));
    // A real folder with another name, beside live worktrees, is not a worktree of the repo either.
    mkdirSync(join(root, "wt"), { recursive: true });
    git(main, "worktree", "add", "-q", "-b", "live", join(root, "wt/live"));
    mkdirSync(join(root, "wt/scratch"), { recursive: true });
    const { store, past, projectOf } = setup();
    const linked = past(join(home, "code/knock"), "knock");
    const scratch = past(join(root, "wt/scratch"));
    expect((await hello(store, main, home)).moved).toBe(0);
    expect(projectOf(linked)).toBe("knock");
    expect(projectOf(scratch)).toBe("scratch");
  });

  test("a gone folder under a link to an ancestor of main checkouts does not move", async () => {
    const root = tmp();
    const home = join(root, "home");
    const main = makeRepo(join(home, "code/waggle"));
    makeRepo(join(home, "code/other"));
    symlinkSync(join(home, "code"), join(root, "shortcut"));
    const { store, past, projectOf } = setup();
    const t = past(join(root, "shortcut/gone"));
    expect((await hello(store, main, home)).moved).toBe(0);
    expect(projectOf(t)).toBe("gone");
  });
});

describe("AC4 (C11): the shim does not look inside Desktop, Documents or Downloads", () => {
  test("a past folder in ~/Documents is skipped when the repo is elsewhere, looked at when the repo is there too", async () => {
    const root = tmp();
    const home = join(root, "home");
    const main = makeRepo(join(home, "code/waggle"));
    mkdirSync(join(home, "Documents/proj"), { recursive: true });
    const repo = resolveRepo((await gitRepo(main))!);
    expect(inspectFolder(join(home, "Documents/proj"), repo, home)).toEqual({ path: join(home, "Documents/proj"), real: join(home, "Documents/proj"), gone: false, skipped: true });
    // The same folder with the repo in Documents too.
    const docsMain = makeRepo(join(home, "Documents/waggle"));
    const docsRepo = resolveRepo((await gitRepo(docsMain))!);
    expect(inspectFolder(join(home, "Documents/proj"), docsRepo, home)).toEqual({ path: join(home, "Documents/proj"), real: join(home, "Documents/proj"), gone: false });
    // A link outside the three that points into one is not followed past the door.
    symlinkSync(join(home, "Documents"), join(root, "docs-link"));
    expect(inspectFolder(join(root, "docs-link/proj"), repo, home).skipped).toBe(true);
  });

  test("a skipped folder never moves", async () => {
    const root = tmp();
    const home = join(root, "home");
    const main = makeRepo(join(home, "code/waggle"));
    mkdirSync(join(root, "wt"), { recursive: true });
    git(main, "worktree", "add", "-q", "-b", "live", join(root, "wt/live"));
    const { store, past, projectOf } = setup();
    const t = past(join(home, "Documents/wt-old"));
    expect((await hello(store, main, home)).moved).toBe(0);
    expect(projectOf(t)).toBe("wt-old");
  });
});

describe("AC9: the order in which repos connect does not change the result", () => {
  // Two repos keep their worktrees in one folder. A past session ran in a worktree of that folder that is gone.
  function world() {
    const root = tmp();
    const home = join(root, "home");
    const a = makeRepo(join(home, "code/a"));
    const b = makeRepo(join(home, "code/b"));
    mkdirSync(join(root, "wt"), { recursive: true });
    git(a, "worktree", "add", "-q", "-b", "a1", join(root, "wt/a1"));
    git(b, "worktree", "add", "-q", "-b", "b1", join(root, "wt/b1"));
    return { root, home, a, b };
  }

  for (const order of [["a", "b"], ["b", "a"]] as const) {
    test(`repo ${order[0]} connects first, repo ${order[1]} later: the gone folder stays where it was`, async () => {
      const w = world();
      const { store, past, projectOf } = setup();
      const old = past(join(w.root, "wt/old"));
      for (const which of order) await hello(store, which === "a" ? w.a : w.b, w.home);
      expect(projectOf(old)).toBe("old");
    });
  }

  test("without the folder beside it on disk, the daemon would move it wrongly: the shim closes that hole", async () => {
    const w = world();
    const { store, past, projectOf } = setup();
    const old = past(join(w.root, "wt/old"));
    const repo = resolveRepo((await gitRepo(w.a))!);
    const answer = inspectFolder(join(w.root, "wt/old"), repo, w.home);
    expect(answer).toEqual({ path: join(w.root, "wt/old"), real: join(w.root, "wt/old"), gone: true, foreign: true });
    // The same answer without the sibling fact moves it: that is the hole.
    const blind = new Map([[answer.path, { ...answer, foreign: undefined }]]);
    expect(adoptRepo(store.db, repo.root, repo.worktrees, new Set(), blind).moved).toBe(1);
    expect(projectOf(old)).toBe(repo.root);
  });

  test("a folder that only holds worktrees of one repo still moves, whichever repo says hello first", async () => {
    const root = tmp();
    const home = join(root, "home");
    const a = makeRepo(join(home, "code/a"));
    makeRepo(join(home, "code/b"));
    mkdirSync(join(root, "wt"), { recursive: true });
    git(a, "worktree", "add", "-q", "-b", "a1", join(root, "wt/a1"));
    const { store, past, projectOf } = setup();
    const old = past(join(root, "wt/old"));
    expect((await hello(store, a, home)).moved).toBe(1);
    expect(projectOf(old)).toBe(a);
  });
});

describe("what the shim cannot see counts as another repo", () => {
  test("a worktree in ~/Documents keeps the spelling git gave when the repo is elsewhere", () => {
    const home = tmp();
    mkdirSync(join(home, "code", "repo"), { recursive: true });
    mkdirSync(join(home, "real"));
    mkdirSync(join(home, "Documents"));
    symlinkSync(join(home, "real"), join(home, "Documents", "wt"));
    const worktrees = [join(home, "Documents", "wt")];
    expect(resolveRepo({ root: join(home, "code", "repo"), worktrees }, home).worktrees).toEqual(worktrees);
    mkdirSync(join(home, "Documents", "repo"));
    expect(resolveRepo({ root: join(home, "Documents", "repo"), worktrees }, home).worktrees).toEqual([join(home, "real")]);
  });

  test("a shared folder that cannot be listed is foreign", () => {
    const home = tmp();
    const shared = join(home, "wt");
    mkdirSync(shared);
    const repo = { root: join(home, "repo"), worktrees: [] };
    expect(inspectFolder(join(shared, "old"), repo, home)).toMatchObject({ gone: true });
    expect(inspectFolder(join(shared, "old"), repo, home).foreign).toBeUndefined();
    chmodSync(shared, 0o111); // names inside can be reached, but not listed
    try {
      expect(inspectFolder(join(shared, "old"), repo, home)).toMatchObject({ gone: true, foreign: true });
    } finally {
      chmodSync(shared, 0o755);
    }
  });

  test("a shared folder with too many folders to look at is foreign", () => {
    const home = tmp();
    const shared = join(home, "wt");
    for (let i = 0; i < 301; i++) mkdirSync(join(shared, `f${i}`), { recursive: true });
    expect(inspectFolder(join(shared, "old"), { root: join(home, "repo"), worktrees: [] }, home).foreign).toBe(true);
  });
});

describe("AC8: a session whose first hello had no repo gets its project later", () => {
  test("the task of the session moves on the next hello, the old name stays", () => {
    const { store, projectOf } = setup();
    const task = store.createTask({ name: "job", project: "WAG-9" });
    store.createSession(task.id, { id: "s", cwd: "/code/wt/WAG-9", branch: null, pid: 1, no_git: false });
    expect(adoptSessionTask(store.db, task.id, "/code/waggle")).toBe(true);
    expect(projectOf(task.id)).toBe("/code/waggle");
    expect(store.db.query(`SELECT folder_project FROM tasks WHERE id = ?`).get(task.id)).toEqual({ folder_project: "WAG-9" });
    // Done once. A topic task is never touched.
    expect(adoptSessionTask(store.db, task.id, "/code/waggle")).toBe(false);
    const topic = store.createTask({ name: "Pricing", project: "Pricing" });
    store.db.query(`UPDATE tasks SET owner_session_id = 'x' WHERE id = ?`).run(topic.id);
    expect(adoptSessionTask(store.db, topic.id, "/code/waggle")).toBe(false);
  });
});
