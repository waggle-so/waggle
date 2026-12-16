import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { hasQuestionMark } from "../src/protocol/answer";
import { KnockAskInput } from "../src/protocol";
import { EventBus } from "../src/events";
import { Store } from "../src/store";
import { ConnectorManager } from "../src/connectors/manager";

const REMINDER = "This reply asks a question. Answer it in `answer` on your next waggle_update.";

function setup(): { store: Store; caseId: string } {
  const store = new Store(new Database(":memory:"), "/tmp/knock-test", new EventBus());
  const task = store.createTask({ name: "WAG-431", project: "app" });
  const input = KnockAskInput.parse({
    kind: "question",
    title: "Pick one",
    need: "Pick one",
    why: "I cannot decide",
    recommendation: "a",
    recommendation_why: "It is the default",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
  });
  return { store, caseId: store.createCase(task.id, input).id };
}

const submit = (store: Store, caseId: string, extra: Record<string, unknown>, key = "k") =>
  store.submitReply(caseId, { idempotency_key: key, comments: [], captures: [], ...extra });

function text(store: Store, replyId: string): string {
  const first = store.buildReplyPayload(replyId)!.content[0]!;
  if (first.type !== "text") throw new Error("expected text");
  return first.text;
}

describe("hasQuestionMark", () => {
  test("finds ? and the full-width mark", () => {
    expect(hasQuestionMark("What is this file for?")).toBe(true);
    expect(hasQuestionMark("これは何？")).toBe(true);
    expect(hasQuestionMark("Go with A")).toBe(false);
    expect(hasQuestionMark(undefined)).toBe(false);
  });
});

describe("asks_question on replies", () => {
  test("submit stores it and the agent text reminds", () => {
    const { store, caseId } = setup();
    const r = submit(store, caseId, { choice: "a", message: "Ok. Does sync run with the PC off?", asks_question: true });
    expect(store.getReply(r.id)!.asks_question).toBe(true);
    expect(text(store, r.id)).toContain(REMINDER);
    expect(text(store, r.id).indexOf(REMINDER)).toBeGreaterThan(text(store, r.id).indexOf("Message:"));
  });

  test("a reply without it has no reminder and stores false", () => {
    const { store, caseId } = setup();
    const r = submit(store, caseId, { choice: "a", message: "Why not?" });
    expect(store.getReply(r.id)!.asks_question).toBe(false);
    expect(text(store, r.id)).not.toContain(REMINDER);
  });

  test("replace sets it, and keeps it when omitted", () => {
    const { store, caseId } = setup();
    const r = submit(store, caseId, { choice: "a", message: "Plain" });
    store.replaceReply(r.id, { choice: "a", message: "Why?", comments: [], captures: [], asks_question: true });
    expect(store.getReply(r.id)!.asks_question).toBe(true);
    store.replaceReply(r.id, { choice: "a", message: "Why?", comments: [], captures: [] });
    expect(store.getReply(r.id)!.asks_question).toBe(true);
    store.replaceReply(r.id, { choice: "a", message: "Fine", comments: [], captures: [], asks_question: false });
    expect(store.getReply(r.id)!.asks_question).toBe(false);
  });

  test("a connector reply with ? asks a question", () => {
    const { store, caseId } = setup();
    const manager = new ConnectorManager(store, new EventBus()) as any;
    expect(manager.answer("telegram", { key: "m1", case_id: caseId, choice: "a", message: "Which one?" })).toEqual({ ok: true, duplicate: false });
    const asked = store.findReplyByIdempotencyKey("telegram:m1")!;
    expect(store.getReply(asked.id)!.asks_question).toBe(true);
    const other = setup();
    const plain = new ConnectorManager(other.store, new EventBus()) as any;
    plain.answer("telegram", { key: "m2", case_id: other.caseId, choice: "b", message: "Go" });
    expect(other.store.getReply(other.store.findReplyByIdempotencyKey("telegram:m2")!.id)!.asks_question).toBe(false);
  });
});
