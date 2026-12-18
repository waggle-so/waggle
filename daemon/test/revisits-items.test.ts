import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { EventBus } from "../src/events";
import { projectGuide } from "../src/guide/project";
import type { KnockAskInput } from "../src/protocol";
import { RevisitsCaseError, Store } from "../src/store";

// WAG-436 round 2: an ask with several decisions. Each decision has its own state and its own revisits value.

const opts = (a: string, b: string) => [
  { id: "a", label: `${a} in full`, title: a },
  { id: "b", label: `${b} in full`, title: b },
];

function manyAsk(title: string, extra: Partial<KnockAskInput> = {}): KnockAskInput {
  return {
    kind: "question",
    title,
    need: title,
    why: "Needed",
    items: [
      { id: "layout", question: "Which layout?", select: "one", options: opts("Compact", "Detailed"), recommendation: "a", recommendation_why: "Dense" },
      { id: "tags", question: "Which tags?", select: "many", options: opts("Bug", "Idea"), recommendation: ["a"], recommendation_why: "Useful" },
      { id: "name", question: "What name?", select: "reply", options: [], recommendation: "Inbox", recommendation_why: "Plain" },
    ],
    ...extra,
  } as unknown as KnockAskInput;
}

function oneAsk(title: string, extra: Partial<KnockAskInput> = {}): KnockAskInput {
  return {
    kind: "question",
    title,
    need: title,
    why: "Needed",
    recommendation: "a",
    recommendation_why: "Default",
    options: opts("Compact", "Detailed"),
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
function answerAll(store: Store, caseId: string, layout = "a", note?: string) {
  return store.submitReply(caseId, {
    idempotency_key: `m${n++}`,
    intent: "decision",
    item_answers: [
      { item_id: "layout", choice: layout, ...(note ? { note } : {}) },
      { item_id: "tags", choices: ["a", "b"] },
      { item_id: "name", text: "Waggle inbox" },
    ],
    comments: [],
    captures: [],
  } as never);
}
function decideOne(store: Store, caseId: string, choice = "a") {
  return store.submitReply(caseId, { idempotency_key: `o${n++}`, intent: "decision", choice, comments: [], captures: [] } as never);
}
const log = (store: Store, o: { standingOnly?: boolean } = {}) => store.projects.decisions("waggle", 50, 0, o);
const caseCount = (store: Store) => (store.db as Database).query(`SELECT COUNT(*) AS n FROM cases`).get() as { n: number };

describe("an ask with several decisions", () => {
  test("counts as decided: one record for each decision, one, many and written shapes", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, manyAsk("Layout and tags")).id;
    expect(log(store).total).toBe(0);
    answerAll(store, a, "b", "Dense is better");
    const res = log(store);
    expect(res.total).toBe(3);
    expect(store.projects.stats("waggle").decisions).toBe(3);
    expect(new Set(res.items.map((i) => i.id)).size).toBe(3);
    const by = Object.fromEntries(res.items.map((i) => [i.item_id, i]));
    expect(by.layout).toMatchObject({ question: "Which layout?", pick: "Detailed", why: "Dense is better", case_id: a, ask_title: "Layout and tags" });
    expect(by.tags).toMatchObject({ question: "Which tags?", pick: "Bug, Idea", why: "Useful" });
    expect(by.name).toMatchObject({ question: "What name?", pick: "Waggle inbox" });
  });

  test("a partial keep-talking reply is not a decision", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, manyAsk("Layout and tags")).id;
    store.submitReply(a, {
      idempotency_key: "t1",
      intent: "discuss",
      message: "Let us talk",
      item_answers: [{ item_id: "layout", choice: "a" }],
      comments: [],
      captures: [],
    } as never);
    expect(log(store).total).toBe(0);
    expect(store.projects.hasDecision(a)).toBe(false);
  });

  test("paging stays stable across the decisions of one ask", () => {
    const { store, task } = setup();
    answerAll(store, store.createCase(task.id, manyAsk("First")).id);
    decideOne(store, store.createCase(task.id, oneAsk("Second?")).id);
    const all = store.projects.decisions("waggle", 50, 0).items.map((i) => i.id);
    const paged = [0, 1, 2, 3].flatMap((o) => store.projects.decisions("waggle", 1, o).items.map((i) => i.id));
    expect(paged).toEqual(all);
    expect(all).toHaveLength(4);
  });

  test("a plain case_id is refused and lists the item ids with their questions; nothing is written", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, manyAsk("Layout and tags")).id;
    answerAll(store, a);
    const before = caseCount(store).n;
    let message = "";
    try {
      store.createCase(task.id, oneAsk("New?", { revisits: a }));
    } catch (err) {
      expect(err).toBeInstanceOf(RevisitsCaseError);
      message = (err as Error).message;
    }
    expect(message).toContain("3 decisions");
    expect(message).toContain("layout: Which layout?");
    expect(message).toContain("name: What name?");
    expect(caseCount(store).n).toBe(before);
  });

  test("an unknown item, an item with no answer and a wrong item on a one-decision ask are refused", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, manyAsk("Layout and tags")).id;
    answerAll(store, a);
    const refuse = (revisits: KnockAskInput["revisits"]): string => {
      try {
        store.createCase(task.id, oneAsk("New?", { revisits }));
      } catch (err) {
        expect(err).toBeInstanceOf(RevisitsCaseError);
        return (err as Error).message;
      }
      throw new Error("not refused");
    };
    expect(refuse({ case_id: a, item_id: "nope" })).toContain("no item with that id");
    // An item that exists but has no answer (an older reply that did not answer all items).
    (store.db as Database)
      .query(`UPDATE replies SET item_answers_json = ? WHERE case_id = ?`)
      .run(JSON.stringify([{ item_id: "layout", choice: "a" }, { item_id: "tags", choices: ["a"] }]), a);
    expect(refuse({ case_id: a, item_id: "name" })).toContain("has no answer");
    const one = store.createCase(task.id, oneAsk("One?")).id;
    decideOne(store, one);
    expect(refuse({ case_id: one, item_id: "wrong" })).toContain("one decision");
    expect(() => store.createCase(task.id, oneAsk("Fine?", { revisits: { case_id: one, item_id: "main" } }))).not.toThrow();
    expect(() => store.createCase(task.id, oneAsk("Fine too?", { revisits: one }))).not.toThrow();
  });

  test("replacing one decision leaves the others of the ask standing", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, manyAsk("Layout and tags")).id;
    answerAll(store, a);
    const b = store.createCase(task.id, oneAsk("Layout again?", { revisits: { case_id: a, item_id: "layout" } })).id;
    expect(store.getCase(b)!.case).toMatchObject({ revisits_case_id: a, revisits_item_id: "layout" });
    expect(store.getCase(a)!.item_standings!.layout!.state).toBe("stands");
    decideOne(store, b, "b");
    const s = store.getCase(a)!;
    expect(s.standing).toBeUndefined();
    expect(s.item_standings!.layout).toMatchObject({ state: "replaced", replaced_by: { case_id: b, pick: "Detailed" } });
    expect(s.item_standings!.tags!.state).toBe("stands");
    expect(s.item_standings!.name!.state).toBe("stands");
    const guide = log(store, { standingOnly: true });
    expect(guide.items.map((i) => i.item_id ?? "one").sort()).toEqual(["name", "one", "tags"]);
    expect(log(store).total).toBe(4);
    expect(store.getCase(b)!.standing).toMatchObject({ state: "stands", replaced: { case_id: a, item_id: "layout" } });
  });

  test("a new ask with several decisions replaces the old one: the link goes to the ask", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, oneAsk("Old?")).id;
    decideOne(store, a);
    const b = store.createCase(task.id, manyAsk("Everything again", { revisits: a })).id;
    expect(store.getCase(a)!.standing!.state).toBe("stands");
    answerAll(store, b);
    expect(store.getCase(a)!.standing).toMatchObject({ state: "replaced", replaced_by: { case_id: b, item_id: null, pick: "Everything again" } });
    expect(store.getCase(b)!.item_standings!.layout).toMatchObject({ state: "stands", replaced: { case_id: a } });
  });

  test("the project guide prints the value to send for each decision", () => {
    const { store, task } = setup();
    const a = store.createCase(task.id, manyAsk("Layout and tags")).id;
    answerAll(store, a);
    const one = store.createCase(task.id, oneAsk("One?")).id;
    decideOne(store, one);
    const text = projectGuide({
      project: "waggle",
      decisions: store.projects.decisions("waggle", 10, 0, { standingOnly: true }).items,
      themes: [],
      repoRecords: false,
      stale: false,
      comments: [],
    });
    expect(text).toContain(`Revisits: ${one}`);
    expect(text).toContain(`Revisits: {"case_id":"${a}","item_id":"tags"}`);
    expect(text).toContain("set revisits to the Revisits value");
  });

  test("a database that ran migration 64 before the item column gets the column", () => {
    const db = new Database(":memory:");
    const { migrate } = require("../src/schema");
    migrate(db);
    db.exec(`DROP INDEX IF EXISTS idx_cases_revisits`);
    db.exec(`ALTER TABLE cases DROP COLUMN revisits_item_id`);
    migrate(db);
    expect((db.query(`PRAGMA table_info(cases)`).all() as { name: string }[]).some((c) => c.name === "revisits_item_id")).toBe(true);
  });
});
