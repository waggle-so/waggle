import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { EventBus } from "../src/events";
import type { RpcServer } from "../src/server";
import { startRpcServer } from "../src/server";
import { Store } from "../src/store";
import type { KnockAskInput } from "../src/protocol";
import { rpcConnect, rmrf, tmpHome, type RpcClient } from "./helpers";

// WAG-431 Task 4: an unread answer puts a case in Needs you; case.mark_answer_seen clears it;
// questions.list lists the questions the human asked.

const question: KnockAskInput = {
  kind: "question",
  title: "Ship the sync?",
  need: "Ship the sync?",
  why: "I cannot decide",
  recommendation: "a",
  recommendation_why: "It is ready",
  options: [
    { id: "a", label: "Ship it" },
    { id: "b", label: "Wait" },
  ],
};

describe("reply questions", () => {
  let home: string;
  let server: RpcServer;
  let store: Store;
  const clients: RpcClient[] = [];

  beforeAll(() => {
    home = tmpHome();
    const bus = new EventBus();
    store = new Store(new Database(join(home, "knock.db")), home, bus);
    server = startRpcServer({ socketPath: join(home, "knock.sock"), store, bus, version: "0.1.0" });
  });

  afterAll(() => {
    for (const c of clients.splice(0)) {
      try {
        c.close();
      } catch {
        // Already closed.
      }
    }
    server.stop();
    rmrf(home);
  });

  let n = 0;
  async function askAndReply(asksQuestion: boolean, message: string) {
    const client = await rpcConnect(join(home, "knock.sock"));
    clients.push(client);
    await client.request("session.hello", { session_id: `sess-rq-${n++}`, cwd: join(home, "work"), parent_pid: 4242 });
    const created = await client.request("case.create", question);
    const caseId = (created.result as { id: string }).id;
    const reply = store.submitReply(caseId, {
      idempotency_key: `rq-${n}`,
      comments: [],
      captures: [],
      message,
      asks_question: asksQuestion,
    });
    return { client, caseId, replyId: reply.id };
  }

  test("answer_unread puts a waiting case in needs_you until seen", async () => {
    const { client, caseId } = await askAndReply(true, "Why?");
    expect(store.listCases("needs_you").map((c) => c.id)).not.toContain(caseId);
    await client.request("case.update", { case_id: caseId, message: "m", working: true, answer: "Because.", knows_answer: true });
    expect(store.getCase(caseId)!.case.status).toBe("waiting_on_agent");
    expect(store.listCases("needs_you").map((c) => c.id)).toContain(caseId);
    const before = store.countNeedsYouCases();
    const seen = await client.request("case.mark_answer_seen", { case_id: caseId });
    expect(seen.error).toBeUndefined();
    expect((seen.result as { answer_unread: boolean }).answer_unread).toBe(false);
    expect(store.listCases("needs_you").map((c) => c.id)).not.toContain(caseId);
    expect(store.countNeedsYouCases()).toBe(before - 1);
  });

  test("a done case with an unread answer counts in needs_you", async () => {
    const { client, caseId } = await askAndReply(true, "Why?");
    await client.request("case.update", { case_id: caseId, message: "Applied", done: true, answer: "Because.", knows_answer: true });
    expect(store.listCases("needs_you").map((c) => c.id)).toContain(caseId);
  });

  test("case.mark_answer_seen: unknown case gives case-not-found", async () => {
    const { client } = await askAndReply(false, "Go");
    const res = await client.request("case.mark_answer_seen", { case_id: "nope" });
    expect(res.error?.message).toContain("case not found");
  });

  test("questions.list: waiting first, then answered; project filter", async () => {
    const a = await askAndReply(true, "Why A?");
    await a.client.request("case.update", { case_id: a.caseId, message: "m", working: true, answer: "Because A.", knows_answer: true });
    const b = await askAndReply(true, "Why B?");
    await askAndReply(false, "No question here");
    const res = await b.client.request("questions.list", {});
    const qs = (res.result as { questions: Array<Record<string, unknown>> }).questions;
    const iB = qs.findIndex((q) => q.case_id === b.caseId);
    const iA = qs.findIndex((q) => q.case_id === a.caseId);
    expect(iB).toBeGreaterThanOrEqual(0);
    expect(iA).toBeGreaterThan(iB);
    expect(qs[iB]).toMatchObject({ case_title: "Ship the sync?", note: "Why B?", answer: null, answered_at: null });
    expect(qs[iA]).toMatchObject({ reply_id: a.replyId, answer: "Because A." });
    expect(qs[iA]!.answered_at).not.toBeNull();
    expect(qs.every((q) => q.note !== "No question here")).toBe(true);
    const none = await b.client.request("questions.list", { project_id: "no-such-project" });
    expect((none.result as { questions: unknown[] }).questions).toEqual([]);
  });
});
