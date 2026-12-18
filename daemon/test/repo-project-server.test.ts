import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { EventBus } from "../src/events";
import { startRpcServer, type RpcServer } from "../src/server";
import { Store } from "../src/store";
import { rmrf, rpcConnect, tmpHome } from "./helpers";

// WAG-437: one project per repo, over a real socket. Hello names the repo; every worktree lands in one project.

const homes: string[] = [];
const servers: RpcServer[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    try {
      s.stop();
    } catch {
      // Already stopped.
    }
  }
  for (const h of homes.splice(0)) rmrf(h);
});

function setup() {
  const home = tmpHome();
  homes.push(home);
  const bus = new EventBus();
  const store = new Store(new Database(join(home, "knock.db")), home, bus);
  servers.push(startRpcServer({ socketPath: join(home, "knock.sock"), store, bus, version: "0.1.0" }));
  return { home, store, bus };
}

const ask = (title: string, extra: Record<string, unknown> = {}) => ({
  kind: "question",
  title,
  need: title,
  why: "Needed",
  recommendation: "a",
  recommendation_why: "It is the default",
  options: [
    { id: "a", label: "Compact layout", title: "Compact" },
    { id: "b", label: "Detailed layout", title: "Detailed" },
  ],
  ...extra,
});

const REPO = { root: "/code/waggle", worktrees: ["/code/waggle", "/code/wt/WAG-1", "/code/wt/WAG-2"] };

async function session(home: string, id: string, cwd: string, repo: unknown) {
  const client = await rpcConnect(join(home, "knock.sock"));
  const res = await client.request("session.hello", {
    session_id: id,
    cwd,
    branch: null,
    git_root: cwd,
    ...(repo ? { repo } : {}),
    parent_pid: process.pid,
  });
  expect(res.error).toBeUndefined();
  const wrapped = {
    call: async (method: string, params: unknown) => {
      const r = await client.request(method, params);
      if (r.error) throw new Error(JSON.stringify(r.error));
      return r.result;
    },
    close: () => client.close(),
  };
  return { client: wrapped, result: res.result as { task_id: string; check_folders?: string[] } };
}

let k = 0;
const decide = (store: Store, id: string, choice = "a") =>
  store.submitReply(id, { idempotency_key: `k${k++}`, choice, intent: "decision", comments: [], captures: [] } as never);

describe("one project per repo", () => {
  test("asks from two worktrees of one repo land in one project; the display name is the folder name", async () => {
    const { home, store } = setup();
    const a = await session(home, "sa", "/code/waggle", REPO);
    const b = await session(home, "sb", "/code/wt/WAG-1/apps", REPO);
    const ca = (await a.client.call("case.create", ask("Layout?"))) as { id: string };
    const cb = (await b.client.call("case.create", ask("Colour?"))) as { id: string };
    expect(store.getCase(ca.id)!.case.project).toBe("/code/waggle");
    expect(store.getCase(cb.id)!.case.project).toBe("/code/waggle");
    expect(store.db.query(`SELECT folder_project FROM tasks WHERE id = ?`).get(b.result.task_id)).toEqual({ folder_project: "apps" });
    decide(store, ca.id);
    decide(store, cb.id);
    const log = (await a.client.call("project.decisions", { project: "/code/waggle" })) as { total: number };
    expect(log.total).toBe(2);
    const info = (await a.client.call("project.get", { project: "/code/waggle" })) as { decisions: number };
    expect(info.decisions).toBe(2);
    a.client.close();
    b.client.close();
  });

  test("a revisit from worktree B names a decision made in worktree A; the guide of B lists it", async () => {
    const { home, store } = setup();
    const a = await session(home, "sa", "/code/wt/WAG-1", REPO);
    const b = await session(home, "sb", "/code/wt/WAG-2", REPO);
    const ca = (await a.client.call("case.create", ask("Layout?"))) as { id: string };
    decide(store, ca.id);
    const guide = (await b.client.call("guide.get", { topic: "project", session_id: "sb" })) as { text: string };
    expect(guide.text).toContain("## waggle: recent decisions");
    expect(guide.text).toContain("Layout?");
    const cb = (await b.client.call("case.create", ask("Layout again?", { revisits: ca.id }))) as { id: string };
    expect(store.getCase(cb.id)!.case.revisits_case_id).toBe(ca.id);
    decide(store, cb.id, "b");
    expect(store.getCase(ca.id)!.standing?.state).toBe("replaced");
    a.client.close();
    b.client.close();
  });

  test("two repos with one folder name stay apart: log, themes, prefs and revisits", async () => {
    const { home, store } = setup();
    const one = { root: "/home/a/app", worktrees: ["/home/a/app"] };
    const two = { root: "/home/b/app", worktrees: ["/home/b/app"] };
    const a = await session(home, "sa", "/home/a/app", one);
    const b = await session(home, "sb", "/home/b/app", two);
    const ca = (await a.client.call("case.create", ask("A?"))) as { id: string };
    const cb = (await b.client.call("case.create", ask("B?"))) as { id: string };
    decide(store, ca.id);
    decide(store, cb.id);
    expect(((await a.client.call("project.decisions", { project: "/home/a/app" })) as { total: number }).total).toBe(1);
    expect(((await a.client.call("project.decisions", { project: "/home/b/app" })) as { total: number }).total).toBe(1);
    await a.client.call("project.set_repo_records", { project: "/home/a/app", enabled: true });
    expect(store.projects.prefs("/home/b/app").repo_records).toBe(false);
    await a.client.call("waggle_themes", { session_id: "sa", action: "propose", themes: [{ text: "Plain", evidence_count: 1, quotes: [] }] }).catch(() =>
      a.client.call("knock_themes", { session_id: "sa", action: "propose", themes: [{ text: "Plain", evidence_count: 1, quotes: [] }] }),
    );
    expect(store.projects.themes("/home/a/app")).toHaveLength(1);
    expect(store.projects.themes("/home/b/app")).toHaveLength(0);
    await expect(b.client.call("case.create", ask("Cross?", { revisits: ca.id }))).rejects.toBeDefined();
    a.client.close();
    b.client.close();
  });

  test("a hello moves the past asks of the repo, and a resumed session gets the repo too", async () => {
    const { home, store } = setup();
    const old = store.createTask({ name: "old", project: "WAG-1" });
    store.createSession(old.id, { id: "sold", cwd: "/code/wt/WAG-1", branch: null, pid: 1 });
    const oldCase = store.createCase(old.id, ask("Old?") as never).id;
    decide(store, oldCase);
    // The resumed session says hello again, now with the repo.
    const resumed = await session(home, "sold", "/code/wt/WAG-1", REPO);
    expect(store.getCase(oldCase)!.case.project).toBe("/code/waggle");
    expect(store.db.query(`SELECT folder_project FROM tasks WHERE id = ?`).get(old.id)).toEqual({ folder_project: "WAG-1" });
    expect(((await resumed.client.call("project.decisions", { project: "/code/waggle" })) as { total: number }).total).toBe(1);
    resumed.client.close();
  });

  test("a gone worktree: hello names the folder to check, session.folders moves it", async () => {
    const { home, store } = setup();
    const gone = store.createTask({ name: "gone", project: "WAG-0" });
    store.createSession(gone.id, { id: "sgone", cwd: "/code/wt/WAG-0", branch: null, pid: 1 });
    const first = await session(home, "sa", "/code/waggle", REPO);
    expect(first.result.check_folders).toEqual(["/code/wt/WAG-0"]);
    expect(store.db.query(`SELECT project FROM tasks WHERE id = ?`).get(gone.id)).toEqual({ project: "WAG-0" });
    const moved = (await first.client.call("session.folders", { repo_root: "/code/waggle", gone: ["/code/wt/WAG-0"] })) as { moved: number };
    expect(moved.moved).toBe(1);
    expect(store.db.query(`SELECT project, folder_project FROM tasks WHERE id = ?`).get(gone.id)).toEqual({ project: "/code/waggle", folder_project: "WAG-0" });
    // A second hello with the same list changes nothing and asks for nothing.
    const again = await session(home, "sb", "/code/wt/WAG-1", REPO);
    expect(again.result.check_folders).toBeUndefined();
    first.client.close();
    again.client.close();
  });

  test("a hello with no repo works as before: the folder name is the project", async () => {
    const { home, store } = setup();
    const a = await session(home, "sa", "/code/old-shim", null);
    const c = (await a.client.call("case.create", ask("Old shim?"))) as { id: string };
    expect(store.getCase(c.id)!.case.project).toBe("old-shim");
    a.client.close();
  });

  test("AC7: a move sends session.state_changed, the event the app already reads", async () => {
    const { home, store, bus } = setup();
    const old = store.createTask({ name: "old", project: "WAG-1" });
    store.createSession(old.id, { id: "sold", cwd: "/code/wt/WAG-1", branch: null, pid: 1 });
    const seen: string[] = [];
    bus.subscribe((e) => seen.push(e.type));
    const s = await session(home, "sa", "/code/waggle", REPO);
    expect(seen).toContain("session.state_changed");
    // A hello that moves nothing sends none.
    seen.length = 0;
    const again = await session(home, "sb", "/code/wt/WAG-2", REPO);
    expect(seen).not.toContain("session.state_changed");
    s.client.close();
    again.client.close();
  });

  test("AC8: a session that first said hello with no repo gets its project on a later hello", async () => {
    const { home, store, bus } = setup();
    const first = await session(home, "slow", "/code/wt/WAG-1", null);
    const id = first.result.task_id;
    expect(store.db.query(`SELECT project FROM tasks WHERE id = ?`).get(id)).toEqual({ project: "WAG-1" });
    // Another session of the repo already said hello: the worktree list is known and does not change.
    const other = await session(home, "fast", "/code/waggle", REPO);
    expect(store.db.query(`SELECT project FROM tasks WHERE id = ?`).get(id)).toEqual({ project: "/code/waggle" });
    // Now the slow one: the first hello had nothing, the repo is known already, its own task still moves.
    const t2 = await session(home, "slow2", "/code/wt/WAG-2", null);
    const events: string[] = [];
    bus.subscribe((e) => events.push(e.type));
    const again = await session(home, "slow2", "/code/wt/WAG-2", REPO);
    expect(store.db.query(`SELECT project, folder_project FROM tasks WHERE id = ?`).get(t2.result.task_id)).toEqual({
      project: "/code/waggle",
      folder_project: "WAG-2",
    });
    expect(events).toContain("session.state_changed");
    for (const c of [first, other, t2, again]) c.client.close();
  });

  test("session.folders takes answers with real paths: a link to a worktree moves, a link elsewhere does not", async () => {
    const { home, store } = setup();
    const viaLink = store.createTask({ name: "a", project: "wt-link" });
    store.createSession(viaLink.id, { id: "s1", cwd: "/links/wt-link", branch: null, pid: 1 });
    const elsewhere = store.createTask({ name: "b", project: "other" });
    store.createSession(elsewhere.id, { id: "s2", cwd: "/links/other", branch: null, pid: 1 });
    const first = await session(home, "sa", "/code/waggle", REPO);
    expect([...(first.result.check_folders ?? [])].sort()).toEqual(["/links/other", "/links/wt-link"]);
    const reply = (await first.client.call("session.folders", {
      repo_root: "/code/waggle",
      answers: [
        { path: "/links/wt-link", real: "/code/wt/WAG-1", gone: false },
        { path: "/links/other", real: "/code/someone-else", gone: false },
      ],
    })) as { moved: number; check?: string[] };
    expect(reply).toEqual({ moved: 1 });
    expect(store.db.query(`SELECT project FROM tasks WHERE id = ?`).get(viaLink.id)).toEqual({ project: "/code/waggle" });
    expect(store.db.query(`SELECT project FROM tasks WHERE id = ?`).get(elsewhere.id)).toEqual({ project: "other" });
    first.client.close();
  });
});
