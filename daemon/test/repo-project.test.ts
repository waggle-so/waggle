import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventBus } from "../src/events";
import { adoptRepo, applyGone, projectLabel, worktreeFolder } from "../src/repo-projects";
import { gitRepo, parseWorktreeList } from "../src/sessions/repo";
import { Store } from "../src/store";
import { rmrf } from "./helpers";

// WAG-437: one project per repo. Part 1: what the shim reads from git. Part 2: the move of past asks (C5).

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmrf(d);
});

function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "wag437-")));
  dirs.push(d);
  return d;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_ALLOW_PROTOCOL: "file" },
  });

function makeRepo(path: string): string {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  writeFileSync(join(path, "a.txt"), "a");
  git(path, "add", ".");
  git(path, "commit", "-q", "-m", "first");
  return path;
}

describe("shim: the repo from git", () => {
  test("main checkout, linked worktree and a subfolder give one repo", async () => {
    const base = tmp();
    const main = makeRepo(join(base, "waggle"));
    const wt = join(base, "wt", "WAG-1");
    git(main, "worktree", "add", "-q", "-b", "feat", wt);
    mkdirSync(join(wt, "sub", "deep"), { recursive: true });
    const fromMain = await gitRepo(main);
    const fromWt = await gitRepo(wt);
    const fromSub = await gitRepo(join(wt, "sub", "deep"));
    expect(fromMain).toEqual({ root: main, worktrees: [main, wt] });
    expect(fromWt).toEqual(fromMain);
    expect(fromSub).toEqual(fromMain);
  });

  test("a bare repo with worktrees: the folder that holds .bare is the root", async () => {
    const base = tmp();
    const seed = makeRepo(join(base, "seed"));
    const holder = join(base, "proj");
    mkdirSync(holder);
    git(base, "clone", "-q", "--bare", seed, join(holder, ".bare"));
    git(join(holder, ".bare"), "worktree", "add", "-q", join(holder, "main"), "main");
    const fromWt = await gitRepo(join(holder, "main"));
    expect(fromWt).toEqual({ root: holder, worktrees: [join(holder, "main")] });
    const fromBare = await gitRepo(join(holder, ".bare"));
    expect(fromBare?.root).toBe(holder);
  });

  test("a submodule is its own repo", async () => {
    const base = tmp();
    const lib = makeRepo(join(base, "lib"));
    const outer = makeRepo(join(base, "outer"));
    git(outer, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "vendor/lib");
    const subDir = join(outer, "vendor", "lib");
    const fromSub = await gitRepo(subDir, git(subDir, "rev-parse", "--show-toplevel").trim());
    expect(fromSub?.root).toBe(join(outer, "vendor", "lib"));
    expect((await gitRepo(outer))?.root).toBe(outer);
  });

  test("no git gives null, and a slow git gives null at the limit", async () => {
    const base = tmp();
    expect(await gitRepo(base)).toBeNull();
    expect(await gitRepo(join(base, "missing"))).toBeNull();
    // A fake git that sleeps: the lookup gives up at the limit.
    const fake = join(base, "bin");
    mkdirSync(fake);
    writeFileSync(join(fake, "git"), "#!/bin/sh\nsleep 5\n", { mode: 0o755 });
    const old = process.env.PATH;
    process.env.PATH = `${fake}:${old}`;
    try {
      const started = Date.now();
      expect(await gitRepo(base, null, 200)).toBeNull();
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      process.env.PATH = old;
    }
  });

  test("the porcelain parser reads the first entry as the main checkout", () => {
    expect(parseWorktreeList("worktree /a/repo\nHEAD x\nbranch refs/heads/main\n\nworktree /b/wt\nHEAD y\nprunable gitdir file points to non-existent location\n")).toEqual({
      root: "/a/repo",
      worktrees: ["/a/repo", "/b/wt"],
    });
    expect(parseWorktreeList("")).toBeNull();
  });

  test("the display name of a repo is its last folder", () => {
    expect(projectLabel("/Users/x/Documents/waggle")).toBe("waggle");
    expect(projectLabel("Pricing page")).toBe("Pricing page");
  });
});

// --- the move ---

function setup() {
  const store = new Store(new Database(":memory:"), "/tmp/knock-test", new EventBus());
  let n = 0;
  // A past task as an old shim made it: the folder name is the project.
  const past = (cwd: string, name?: string, opts: { noGit?: boolean } = {}) => {
    const project = name ?? cwd.split("/").pop()!;
    const task = store.createTask({ name: `job${n}`, project });
    store.createSession(task.id, { id: `s${n++}`, cwd, branch: null, pid: 1, no_git: opts.noGit ?? false });
    return task.id;
  };
  const projectOf = (id: string) => (store.db.query(`SELECT project, folder_project FROM tasks WHERE id = ?`).get(id) as { project: string; folder_project: string | null });
  return { store, past, projectOf };
}

describe("C5: when a past ask moves", () => {
  test("a task in a live worktree, a subfolder of it and a gone worktree beside live ones all move", () => {
    const { store, past, projectOf } = setup();
    const main = past("/work/waggle");
    const live = past("/work/wt/WAG-2");
    const sub = past("/work/wt/WAG-2/apps/macos", "WAG-2");
    const gone = past("/work/wt/WAG-1");
    const first = adoptRepo(store.db, "/work/waggle", ["/work/waggle", "/work/wt/WAG-2", "/work/wt/WAG-3"]);
    expect(first.moved).toBe(3);
    expect(first.check).toEqual(["/work/wt/WAG-1"]);
    expect(projectOf(main)).toEqual({ project: "/work/waggle", folder_project: "waggle" });
    expect(projectOf(live)).toEqual({ project: "/work/waggle", folder_project: "WAG-2" });
    expect(projectOf(sub).project).toBe("/work/waggle");
    // The shim says WAG-1 is gone: it moves. The old name stays stored.
    expect(applyGone(store.db, "/work/waggle", ["/work/wt/WAG-1"])).toBe(1);
    expect(projectOf(gone)).toEqual({ project: "/work/waggle", folder_project: "WAG-1" });
  });

  test("a second hello changes nothing", () => {
    const { store, past } = setup();
    past("/work/waggle");
    past("/work/wt/WAG-2");
    expect(adoptRepo(store.db, "/work/waggle", ["/work/waggle", "/work/wt/WAG-2"]).moved).toBe(2);
    const before = store.db.query(`SELECT id, project, folder_project FROM tasks ORDER BY id`).all();
    expect(adoptRepo(store.db, "/work/waggle", ["/work/waggle", "/work/wt/WAG-2"]).moved).toBe(0);
    expect(store.db.query(`SELECT id, project, folder_project FROM tasks ORDER BY id`).all()).toEqual(before);
  });

  test("an ancestor of main checkouts does not move, even when the shim says it is gone", () => {
    const { store, past, projectOf } = setup();
    const projects = past("/Users/me/Documents/personal/projects");
    adoptRepo(store.db, "/Users/me/Documents/personal/projects/waggle", [
      "/Users/me/Documents/personal/projects/waggle",
      "/Users/me/Documents/personal/projects/waggle-wt",
    ]);
    applyGone(store.db, "/Users/me/Documents/personal/projects/waggle", ["/Users/me/Documents/personal/projects"]);
    expect(projectOf(projects).project).toBe("projects");
  });

  test("~/Desktop and ~ do not move", () => {
    const { store, past, projectOf } = setup();
    const desktop = past("/Users/me/Desktop");
    const home = past("/Users/me");
    const live = ["/Users/me/code/waggle", "/Users/me/code/wt/WAG-2"];
    adoptRepo(store.db, live[0]!, live);
    applyGone(store.db, live[0]!, ["/Users/me/Desktop", "/Users/me"]);
    expect(projectOf(desktop).project).toBe("Desktop");
    expect(projectOf(home).project).toBe("me");
  });

  test("a shared folder with worktrees of two repos does not move", () => {
    const { store, past, projectOf } = setup();
    const gone = past("/wt/old");
    adoptRepo(store.db, "/code/a", ["/code/a", "/wt/a1"]);
    adoptRepo(store.db, "/code/b", ["/code/b", "/wt/b1"]);
    expect(adoptRepo(store.db, "/code/a", ["/code/a", "/wt/a1"]).check).toEqual([]);
    expect(applyGone(store.db, "/code/a", ["/wt/old"])).toBe(0);
    expect(applyGone(store.db, "/code/b", ["/wt/old"])).toBe(0);
    expect(projectOf(gone).project).toBe("old");
  });

  test("an existing folder that is not in the worktree list does not move", () => {
    const { store, past, projectOf } = setup();
    const other = past("/wt/scratch");
    const res = adoptRepo(store.db, "/code/a", ["/code/a", "/wt/a1"]);
    // The daemon asks the shim. The folder exists, so the shim does not list it as gone.
    expect(res.check).toEqual(["/wt/scratch"]);
    expect(applyGone(store.db, "/code/a", [])).toBe(0);
    expect(projectOf(other).project).toBe("scratch");
  });

  test("a sibling with the same prefix does not match", () => {
    const { store, past, projectOf } = setup();
    const two = past("/a/repo-2", "repo-2");
    const sub = past("/a/repo-2/pkg", "repo-2");
    adoptRepo(store.db, "/a/repo", ["/a/repo"]);
    applyGone(store.db, "/a/repo", ["/a/repo-2"]);
    expect(projectOf(two).project).toBe("repo-2");
    expect(projectOf(sub).project).toBe("repo-2");
    expect(worktreeFolder("/a/repo-2/pkg", "repo")).toBeNull();
  });

  test("a submodule task in a live worktree stays its own project", () => {
    const { store, past, projectOf } = setup();
    const sub = past("/code/outer/vendor/lib", "lib");
    adoptRepo(store.db, "/code/outer", ["/code/outer"]);
    expect(projectOf(sub).project).toBe("lib");
  });

  test("work outside git and topic asks are never moved", () => {
    const { store, past, projectOf } = setup();
    const nogit = past("/code/outer/notes", "notes", { noGit: true });
    const topic = store.createTask({ name: "Pricing", project: "outer" });
    store.db.query(`UPDATE tasks SET owner_session_id = 'x' WHERE id = ?`).run(topic.id);
    adoptRepo(store.db, "/code/outer", ["/code/outer"]);
    expect(projectOf(nogit).project).toBe("notes");
    expect(projectOf(topic.id).project).toBe("outer");
  });

  test("two repos with one folder name stay apart", () => {
    const { store, past, projectOf } = setup();
    const a = past("/home/a/app");
    const b = past("/home/b/app");
    adoptRepo(store.db, "/home/a/app", ["/home/a/app"]);
    expect(projectOf(a).project).toBe("/home/a/app");
    expect(projectOf(b).project).toBe("app");
    adoptRepo(store.db, "/home/b/app", ["/home/b/app"]);
    expect(projectOf(b).project).toBe("/home/b/app");
  });

  test("themes and the docs switch of the old name come to the repo, and stay with the old name", () => {
    const { store, past } = setup();
    past("/work/waggle");
    store.projects.propose("waggle", null, [{ text: "Quiet colours", evidence_count: 2, quotes: [] }] as never);
    store.projects.setRepoRecords("waggle", true);
    adoptRepo(store.db, "/work/waggle", ["/work/waggle"]);
    expect(store.projects.themes("/work/waggle").map((t) => t.text)).toEqual(["Quiet colours"]);
    expect(store.projects.prefs("/work/waggle").repo_records).toBe(true);
    expect(store.projects.themes("waggle")).toHaveLength(1);
  });
});

describe("AC11: speed", () => {
  test("the move on a first hello, with 600 tasks and 3,400 asks", () => {
    const { store, past } = setup();
    const wts: string[] = ["/work/waggle"];
    for (let i = 0; i < 600; i++) {
      const folder = i % 3 === 0 ? `/work/wt/WAG-${i}` : i % 3 === 1 ? `/work/wt/gone-${i}` : `/other/place${i}`;
      const id = past(folder, folder.split("/").pop());
      if (i % 3 === 0) wts.push(folder);
      for (let c = 0; c < 5; c++) {
        store.db
          .query(
            `INSERT INTO cases (id, task_id, kind, title, need, why, recommendation, recommendation_why, options_json, status, created_at, updated_at)
             VALUES (?, ?, 'question', 't', 'n', 'w', 'a', 'r', '[]', 'resolved', 'x', 'x')`,
          )
          .run(`c${i}-${c}`, id);
      }
    }
    const started = performance.now();
    const res = adoptRepo(store.db, "/work/waggle", wts);
    const ms = performance.now() - started;
    console.log(`WAG-437 move: ${res.moved} tasks moved, ${res.check.length} to check, ${ms.toFixed(1)} ms`);
    expect(res.moved).toBe(200);
    expect(ms).toBeLessThan(200);
    const again = performance.now();
    adoptRepo(store.db, "/work/waggle", wts);
    expect(performance.now() - again).toBeLessThan(200);
  });
});
