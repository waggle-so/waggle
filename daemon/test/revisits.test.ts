import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { EventBus } from "../src/events";
import { projectGuide } from "../src/guide/project";
import type { KnockAskInput } from "../src/protocol";
import { RevisitsCaseError, Store } from "../src/store";
import { migrate, MIGRATIONS } from "../src/schema";

// WAG-436: a decision says if it still stands. A later ask with `revisits` replaces it once it gets a decision.

function ask(title: string, extra: Partial<KnockAskInput> = {}): KnockAskInput {
  return {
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
  } as KnockAskInput;
}

function setup() {
  const store = new Store(new Database(":memory:"), "/tmp/knock-test", new EventBus());
  const task = store.createTask({ name: "work", project: "waggle" });
  store.createSession(task.id, { id: "sess-1", cwd: "/work", branch: null, pid: 4242 });
  return { store, task };
}

let n = 0;
function decide(store: Store, caseId: string, choice = "a") {
  return store.submitReply(caseId, {
    idempotency_key: `k${n++}`,
    choice,
    intent: "decision",
    comments: [],
    captures: [],
  } as never);
}
const stateOf = (store: Store, id: string) => store.getCase(id)!.standing;

describe("revisits", () => {
  test("the old decision stays Stands until the new ask is answered, then it is Replaced", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, ask("Old?")).id;
    decide(store, a);
    const statusBefore = store.getCase(a)!.case.status;
    expect(stateOf(store, a)).toMatchObject({ state: "stands", replaced_by: null, history: [] });
    const b = store.createCase(task.id, ask("New?", { revisits: a })).id;
    expect(store.getCase(b)!.case.revisits_case_id).toBe(a);
    expect(stateOf(store, a)!.state).toBe("stands");
    expect(stateOf(store, b)).toBeUndefined();
    decide(store, b, "b");
    expect(stateOf(store, a)).toMatchObject({ state: "replaced", replaced_by: { case_id: b, title: "New?" } });
    expect(stateOf(store, b)).toMatchObject({ state: "stands", replaced: { case_id: a, title: "Old?" } });
    expect(stateOf(store, b)!.history.map((h) => h.case_id)).toEqual([a, b]);
    // The older case is never changed.
    const old = store.getCase(a)!;
    expect(old.case.withdrawn_at).toBeNull();
    expect(old.case.dismissed_at).toBeNull();
    expect(old.case.status).toBe(statusBefore);
  });

  test("a new ask that closes with no answer changes nothing", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, ask("Old?")).id;
    decide(store, a);
    const dismissed = store.createCase(task.id, ask("Dismissed?", { revisits: a })).id;
    store.dismissCase(dismissed);
    const chatted = store.createCase(task.id, ask("Withdrawn?", { revisits: a })).id;
    store.createCase(task.id, ask("Replacement?", { replaces: chatted }));
    expect(stateOf(store, a)!.state).toBe("stands");
    const detail = store.createCase(task.id, ask("Detail only?", { revisits: a })).id;
    store.submitReply(detail, { idempotency_key: "d1", intent: "more_detail", message: "More", comments: [], captures: [] } as never);
    expect(stateOf(store, a)!.state).toBe("stands");
  });

  test("decided in chat counts as a decision, as the project log counts it", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, ask("Old?")).id;
    decide(store, a);
    const b = store.createCase(task.id, ask("Chat?", { revisits: a })).id;
    store.updateCase(b, { decided_in_chat: { said: "Go with detailed" } } as never);
    expect(stateOf(store, a)!.state).toBe("replaced");
    // The human says "That is not what I said": the mark follows the real state.
    store.reopenChatDecision(b);
    expect(stateOf(store, a)!.state).toBe("stands");
  });

  test("a chain of three: the first leads to the current one and history lists all", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, ask("One?")).id;
    decide(store, a);
    const b = store.createCase(task.id, ask("Two?", { revisits: a })).id;
    decide(store, b);
    const c = store.createCase(task.id, ask("Three?", { revisits: b })).id;
    expect(stateOf(store, a)!.replaced_by!.case_id).toBe(b);
    decide(store, c);
    for (const id of [a, b, c]) expect(stateOf(store, id)!.history.map((h) => h.case_id)).toEqual([a, b, c]);
    expect(stateOf(store, a)).toMatchObject({ state: "replaced", replaced_by: { case_id: c } });
    expect(stateOf(store, b)).toMatchObject({ state: "replaced", replaced_by: { case_id: c }, replaced: { case_id: a } });
    expect(stateOf(store, c)).toMatchObject({ state: "stands", replaced: { case_id: b } });
    const log = store.projects.decisions("waggle");
    expect(log.items.map((i) => [i.question, i.standing])).toEqual([
      ["Three?", "stands"],
      ["Two?", "replaced"],
      ["One?", "replaced"],
    ]);
    expect(log.items[0]!.earlier.map((e) => e.title)).toEqual(["Two?", "One?"]);
    expect(log.items[2]!.replaced_by!.case_id).toBe(c);
  });

  test("another task of the same project is allowed", () => {
    const { store, task } = setup();
    const other = store.createTask({ name: "other task", project: "waggle" });
    const a = store.createCase(task.id, ask("Old?")).id;
    decide(store, a);
    const b = store.createCase(other.id, ask("New?", { revisits: a })).id;
    decide(store, b);
    expect(stateOf(store, a)!.state).toBe("replaced");
  });

  test("another project, an unknown case and a case with no decision are refused, nothing is written", () => {
    const { store, task } = setup();
    const foreign = store.createTask({ name: "x", project: "other" });
    const f = store.createCase(foreign.id, ask("Foreign?")).id;
    decide(store, f);
    const open = store.createCase(task.id, ask("Open?")).id;
    const count = () => (store.db.query("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n;
    const before = count();
    for (const id of [f, "c_missing", open]) {
      expect(() => store.createCase(task.id, ask("Bad?", { revisits: id }))).toThrow(RevisitsCaseError);
    }
    expect(count()).toBe(before);
  });

  test("a changed answer: the mark follows the real state", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, ask("Old?")).id;
    decide(store, a);
    const b = store.createCase(task.id, ask("New?", { revisits: a })).id;
    const r = decide(store, b);
    expect(stateOf(store, a)!.state).toBe("replaced");
    store.db.query("UPDATE replies SET state = 'failed' WHERE id = ?").run(r.id);
    expect(stateOf(store, a)!.state).toBe("stands");
    store.db.query("UPDATE replies SET state = 'superseded' WHERE id = ?").run(r.id);
    expect(stateOf(store, a)!.state).toBe("stands");
  });

  test("the project guide lists only decisions that stand, with what each replaced", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, ask("Old?")).id;
    decide(store, a);
    const b = store.createCase(task.id, ask("New?", { revisits: a })).id;
    decide(store, b, "b");
    const text = projectGuide({
      project: "waggle",
      decisions: store.projects.decisions("waggle", 10, 0, { standingOnly: true }).items,
      themes: [],
      repoRecords: false,
      stale: false,
      comments: [],
    });
    expect(text).toContain("New? Detailed");
    expect(text).not.toContain("Old? Compact");
    expect(text).toContain("This replaced: Compact");
    expect(store.projects.decisions("waggle", 10, 0, { standingOnly: true }).total).toBe(1);
  });

  test("replaces and follows keep their limit: same task only", () => {
    const { store, task } = setup();
    const other = store.createTask({ name: "other", project: "waggle" });
    const a = store.createCase(other.id, ask("Elsewhere?")).id;
    expect(() => store.createCase(task.id, ask("F?", { follows: a }))).toThrow();
    expect(() => store.createCase(task.id, ask("R?", { replaces: a }))).toThrow();
  });
});

describe("migration 64", () => {
  test("an old database migrates with no data loss", () => {
    const db = new Database(":memory:");
    for (const m of MIGRATIONS.filter((x) => x.version <= 63)) {
      if (m.recreatesReferencedTable) db.exec("PRAGMA foreign_keys = OFF");
      db.transaction(() => (m.up ? m.up(db) : db.exec(m.sql)))();
      if (m.recreatesReferencedTable) db.exec("PRAGMA foreign_keys = ON");
    }
    db.exec("PRAGMA user_version = 63");
    db.exec("INSERT INTO tasks (id, name, project, created_at) VALUES ('t1', 'n', 'p', 'x')");
    db.exec(
      `INSERT INTO cases (id, task_id, kind, title, need, why, recommendation, recommendation_why, status, created_at, updated_at)
       VALUES ('c1', 't1', 'question', 'Old title', 'n', 'w', 'a', 'w', 'resolved', 'x', 'x')`,
    );
    migrate(db);
    const row = db.query("SELECT title, revisits_case_id FROM cases WHERE id = 'c1'").get() as { title: string; revisits_case_id: string | null };
    expect(row).toEqual({ title: "Old title", revisits_case_id: null });
    expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(65);
    expect(() => MIGRATIONS.find((x) => x.version === 64)!.up!(db)).not.toThrow();
  });
});
