import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { EventBus } from "../src/events";
import type { RpcServer } from "../src/server";
import { startRpcServer } from "../src/server";
import { Store } from "../src/store";
import { CaseUpdateParams, KnockUpdateInput, MCP_TOOLS } from "../src/protocol";
import { isPointerAnswer } from "../src/protocol/answer";
import type { KnockAskInput } from "../src/protocol";
import { rpcConnect, rmrf, tmpHome, type RpcClient } from "./helpers";

// WAG-431: waggle_update takes answer. The daemon refuses an update without it while the newest reply
// has an open question, but only from a shim that sends knows_answer.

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

describe("schema", () => {
  test("progress and done notes may carry answer", () => {
    expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", working: true, answer: "A" }).success).toBe(true);
    expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", done: true, answer: "A" }).success).toBe(true);
    expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", answer: "" }).success).toBe(false);
    expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", answer: "x".repeat(4001) }).success).toBe(false);
    expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", answer: "x".repeat(4000) }).success).toBe(true);
  });

  test("knows_answer is not in the MCP input, only in case.update", () => {
    expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", knows_answer: true }).success).toBe(false);
    expect(CaseUpdateParams.safeParse({ case_id: "c", message: "m", knows_answer: true }).success).toBe(true);
    const tool = MCP_TOOLS.find((t) => t.name === "waggle_update")!;
    expect(JSON.stringify(tool.inputSchema)).not.toContain("knows_answer");
    expect(JSON.stringify(tool.inputSchema)).toContain("answer");
  });

  test("the working rules still hold", () => {
    const r = KnockUpdateInput.safeParse({ case_id: "c", message: "m", working: true, done: true });
    expect(r.success).toBe(false);
  });
});

describe("isPointerAnswer", () => {
  test("finds short pointers only", () => {
    expect(isPointerAnswer("The answer is in the chat.")).toBe(true);
    expect(isPointerAnswer("See above")).toBe(true);
    expect(isPointerAnswer("See the terminal.")).toBe(true);
    expect(isPointerAnswer("Yes, it runs with the PC off.")).toBe(false);
    expect(isPointerAnswer("The sync runs in the cloud worker, so it does not need the PC. ".repeat(4) + "The terminal log shows it. See above.")).toBe(false);
  });
});

describe("case.update with answer", () => {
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
    await client.request("session.hello", { session_id: `sess-ans-${n++}`, cwd: join(home, "work"), parent_pid: 4242 });
    const created = await client.request("case.create", question);
    const caseId = (created.result as { id: string }).id;
    const reply = store.submitReply(caseId, {
      idempotency_key: `k-${n}`,
      comments: [],
      captures: [],
      message,
      asks_question: asksQuestion,
    });
    return { client, caseId, replyId: reply.id };
  }

  test("new shim: an update without answer is refused while a question is open", async () => {
    const { client, caseId } = await askAndReply(true, "Ok. What is the Word file for?");
    const res = await client.request("case.update", { case_id: caseId, message: "Applied", done: true, knows_answer: true });
    expect(res.error?.code).toBe(-32011);
    expect(res.error?.message).toContain("What is the Word file for?");
  });

  test("the refusal quotes only the first 200 characters", async () => {
    const { client, caseId } = await askAndReply(true, "Why? " + "x".repeat(400));
    const res = await client.request("case.update", { case_id: caseId, message: "m", knows_answer: true });
    expect(res.error?.code).toBe(-32011);
    expect(res.error?.message).toContain("Why? " + "x".repeat(195));
    expect(res.error?.message).not.toContain("x".repeat(196));
  });

  test("old shim: no refusal", async () => {
    const { client, caseId } = await askAndReply(true, "Why?");
    const res = await client.request("case.update", { case_id: caseId, message: "Applied", done: true });
    expect(res.error).toBeUndefined();
  });

  test("a reply with no question never refuses", async () => {
    const { client, caseId } = await askAndReply(false, "Go ahead");
    const res = await client.request("case.update", { case_id: caseId, message: "Applied", knows_answer: true });
    expect(res.error).toBeUndefined();
  });

  test("answer is stored, links the reply and alerts on a done note", async () => {
    const { client, caseId, replyId } = await askAndReply(true, "Why?");
    const res = await client.request("case.update", {
      case_id: caseId,
      message: "Applied",
      done: true,
      answer: "Because the sync needs the PC on.",
      knows_answer: true,
    });
    expect(res.error).toBeUndefined();
    const c = store.getCase(caseId)!;
    expect(c.case.answer_unread).toBe(true);
    expect(c.case.done_at).not.toBeNull();
    const last = c.messages.at(-1)!;
    expect(last.answer).toBe("Because the sync needs the PC on.");
    expect(last.answers_reply_id).toBe(replyId);
    expect(store.getReply(replyId)!.answered_at).not.toBeNull();
  });

  test("a working note with answer keeps the working status and sets answer_unread", async () => {
    const { client, caseId } = await askAndReply(true, "Why?");
    await client.request("case.update", { case_id: caseId, message: "m", working: true, answer: "Because it is cheap.", knows_answer: true });
    const c = store.getCase(caseId)!.case;
    expect(c.status).toBe("waiting_on_agent");
    expect(c.answer_unread).toBe(true);
  });

  test("the question is answered once: the next update is not refused", async () => {
    const { client, caseId } = await askAndReply(true, "Why?");
    await client.request("case.update", { case_id: caseId, message: "m", working: true, answer: "Because it is cheap.", knows_answer: true });
    const res = await client.request("case.update", { case_id: caseId, message: "again", working: true, knows_answer: true });
    expect(res.error).toBeUndefined();
  });

  test("pointer answers are refused, long answers are not", async () => {
    const { client, caseId } = await askAndReply(true, "Why?");
    const bad = await client.request("case.update", { case_id: caseId, message: "m", answer: "See the terminal.", knows_answer: true });
    expect(bad.error?.code).toBe(-32012);
    const long = "The sync runs in the cloud worker, so it does not need the PC. ".repeat(4) + "The terminal log shows it.";
    const ok = await client.request("case.update", { case_id: caseId, message: "m", answer: long, knows_answer: true });
    expect(ok.error).toBeUndefined();
  });

  test("an answer with no open question is stored with no reply link", async () => {
    const { client, caseId } = await askAndReply(false, "Go ahead");
    await client.request("case.update", { case_id: caseId, message: "m", answer: "It is fine.", knows_answer: true });
    const last = store.getCase(caseId)!.messages.at(-1)!;
    expect(last.answer).toBe("It is fine.");
    expect(last.answers_reply_id ?? null).toBeNull();
  });

  // WAG-433: a reply, a decision or a dismiss proves the human saw the answer.
  async function answeredCase() {
    const client = await rpcConnect(join(home, "knock.sock"));
    clients.push(client);
    await client.request("session.hello", { session_id: `sess-ans-${n++}`, cwd: join(home, "work"), parent_pid: 4242 });
    const created = await client.request("case.create", question);
    const caseId = (created.result as { id: string }).id;
    await client.request("case.update", { case_id: caseId, message: "m", working: true, answer: "It is fine.", knows_answer: true });
    return caseId;
  }
  const inNeedsYou = (caseId: string) => store.listCases("needs_you").some((c) => c.id === caseId);

  test("an answer with no reply stays in Needs you", async () => {
    const caseId = await answeredCase();
    expect(store.getCase(caseId)!.case.answer_unread).toBe(true);
    expect(inNeedsYou(caseId)).toBe(true);
  });

  test("a reply clears the unread answer", async () => {
    const caseId = await answeredCase();
    store.submitReply(caseId, { idempotency_key: `k-r-${n++}`, comments: [], captures: [], message: "Thanks" });
    expect(store.getCase(caseId)!.case.answer_unread).toBe(false);
    expect(inNeedsYou(caseId)).toBe(false);
  });

  test("a decision clears the unread answer", async () => {
    const caseId = await answeredCase();
    store.submitReply(caseId, { idempotency_key: `k-d-${n++}`, comments: [], captures: [], choice: "a" });
    expect(store.getCase(caseId)!.case.answer_unread).toBe(false);
    expect(inNeedsYou(caseId)).toBe(false);
  });

  test("a dismiss clears the unread answer", async () => {
    const caseId = await answeredCase();
    store.dismissCase(caseId);
    expect(store.getCase(caseId)!.case.answer_unread).toBe(false);
    expect(inNeedsYou(caseId)).toBe(false);
  });
});
