import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { EventBus } from "../src/events";
import type { RpcServer } from "../src/server";
import { startRpcServer } from "../src/server";
import { Store } from "../src/store";
import { KnockUpdateInput, MCP_TOOLS, LEGACY_TOOL_NAMES } from "../src/protocol";
import type { Event, KnockAskInput } from "../src/protocol";
import { rpcConnect, rmrf, tmpHome, type RpcClient } from "./helpers";

// Chat decides, Waggle follows (docs/decisions/2026-12-17-chat-decides-waggle-follows.md): waggle_update
// decided_in_chat, the overtaken backstop and case.reopen_chat_decision.

const ask = (title: string, extra: Partial<KnockAskInput> = {}): KnockAskInput =>
  ({
    kind: "question",
    title,
    need: `${title} Pick one.`,
    why: "Only the human knows",
    recommendation: "a",
    recommendation_why: "It is ready",
    options: [
      { id: "a", label: "Ship it" },
      { id: "b", label: "Wait" },
    ],
    ...extra,
  }) as KnockAskInput;

describe("decided_in_chat schema", () => {
  const base = { case_id: "c1", message: "" };
  test("a valid payload passes, next is optional", () => {
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "Use b." } }).success).toBe(true);
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "Use b.", next: "I build b now." } }).success).toBe(true);
  });
  test("items, options, working and done are refused with it", () => {
    const item = { id: "i", select: "reply" };
    for (const extra of [
      { items: [item] },
      { options: [{ id: "x", label: "X" }], recommendation: "x" },
      { working: true },
      { done: true },
    ]) {
      const r = KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "Use b." }, ...extra });
      expect(r.success).toBe(false);
      expect(JSON.stringify(r.error?.issues)).toContain("decided_in_chat closes the case");
    }
  });
  test("said over 600 characters or empty fails; next over 300 fails", () => {
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "x".repeat(601) } }).success).toBe(false);
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "x".repeat(600) } }).success).toBe(true);
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "" } }).success).toBe(false);
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "ok", next: "x".repeat(301) } }).success).toBe(false);
  });
  test("the tool manifest carries the field on waggle_update and on the legacy knock_update alias", () => {
    const tool = MCP_TOOLS.find((t) => t.name === "waggle_update")!;
    expect(JSON.stringify(tool.inputSchema)).toContain("decided_in_chat");
    expect(LEGACY_TOOL_NAMES.waggle_update).toBe("knock_update");
    // The alias shares the schema of its tool, so it accepts the same field.
    expect(KnockUpdateInput.safeParse({ ...base, decided_in_chat: { said: "Use b." } }).success).toBe(true);
  });
});

describe("decided_in_chat and the overtaken backstop", () => {
  let home: string;
  let server: RpcServer;
  let store: Store;
  let bus: EventBus;
  const events: Event[] = [];
  const clients: RpcClient[] = [];

  beforeAll(() => {
    home = tmpHome();
    bus = new EventBus();
    store = new Store(new Database(join(home, "knock.db")), home, bus);
    store.overtakeGraceMs = 0;
    bus.subscribe((e) => events.push(e));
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

  async function session(id: string): Promise<RpcClient> {
    const client = await rpcConnect(join(home, "knock.sock"));
    clients.push(client);
    await client.request("session.hello", { session_id: id, cwd: join(home, id), parent_pid: 4242 });
    return client;
  }
  async function create(client: RpcClient, title: string, extra: Partial<KnockAskInput> = {}): Promise<string> {
    const res = await client.request("case.create", ask(title, extra));
    if (res.error) throw new Error(JSON.stringify(res.error));
    return (res.result as { id: string }).id;
  }
  const answer = (caseId: string, key: string) =>
    store.submitReply(caseId, { idempotency_key: key, choice: "a", comments: [], captures: [] });

  test("decided_in_chat: one write to resolved, words stored as sent, old options and rounds stay", async () => {
    const c = await session("s-chat-1");
    const id = await create(c, "Which database?");
    const before = events.length;
    const res = await c.request("case.update", {
      case_id: id,
      message: "",
      decided_in_chat: { said: "Go with Postgres, we need JSON.", next: "I set up Postgres now." },
    });
    expect(res.error).toBeUndefined();
    const closed = store.caseById(id)!;
    expect(closed.status).toBe("resolved");
    expect(closed.closed_reason).toBe("decided_in_chat");
    expect(closed.chat_said).toBe("Go with Postgres, we need JSON.");
    expect(closed.chat_next).toBe("I set up Postgres now.");
    expect(closed.options.map((o) => o.id)).toEqual(["a", "b"]);
    expect(store.listCases("needs_you").map((x) => x.id)).not.toContain(id);
    // Only case.updated: no case.created, so no notification, Telegram or Slack message.
    const types = events.slice(before).map((e) => e.type);
    expect(types).toEqual(["case.updated"]);
  });

  test("a queued reply refuses the close and quotes the reply", async () => {
    const c = await session("s-chat-2");
    const id = await create(c, "Which cache?");
    answer(id, "k-chat-2");
    const res = await c.request("case.update", { case_id: id, message: "", decided_in_chat: { said: "Use b." } });
    expect(res.error).toBeDefined();
    expect(JSON.stringify(res.error)).toContain("already answered this ask in Waggle");
    expect(JSON.stringify(res.error)).toContain("Ship it");
    expect(store.caseById(id)!.closed_reason ?? null).toBeNull();
    expect(store.caseById(id)!.status).toBe("waiting_on_agent");
  });

  test("grouped items close together", async () => {
    const c = await session("s-chat-3");
    const id = await create(c, "Two things", {
      options: undefined,
      recommendation: undefined,
      recommendation_why: undefined,
      items: [
        { id: "x", question: "First?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], recommendation: "a", group: { id: "g", title: "Setup" } },
        { id: "y", question: "Second?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], recommendation: "b", group: { id: "g", title: "Setup" } },
      ],
    } as Partial<KnockAskInput>);
    await c.request("case.update", { case_id: id, message: "", decided_in_chat: { said: "A and B, in that order." } });
    const closed = store.caseById(id)!;
    expect(closed.closed_reason).toBe("decided_in_chat");
    expect(closed.items).toHaveLength(2);
  });

  test("waggle_check on a case closed in chat answers at once", async () => {
    const c = await session("s-chat-4");
    const id = await create(c, "Which color?");
    await c.request("case.update", { case_id: id, message: "", decided_in_chat: { said: "Blue." } });
    const res = await c.request("case.wait", { case_id: id, wait_ms: 3000 });
    expect(JSON.stringify(res.result)).toContain("decided in chat");
    expect(JSON.stringify(res.result)).toContain("Blue.");
  });

  test("project.decisions counts the case with chat_said as the answer", async () => {
    const c = await session("s-chat-5");
    const id = await create(c, "Which font?");
    await c.request("case.update", { case_id: id, message: "", decided_in_chat: { said: "Inter.", next: "I switch the font." } });
    const project = store.caseById(id)!.project;
    const decisions = store.projects.decisions(project);
    const record = decisions.items.find((d) => d.case_id === id)!;
    expect(record.pick).toBe("Inter.");
    expect(record.why).toBe("I switch the font.");
    expect(store.projects.stats(project).decisions).toBeGreaterThanOrEqual(1);
    expect(decisions.total).toBe(decisions.items.length);
  });

  test("reopen: back to needs_you, chat_said kept, the next waggle_check returns the note", async () => {
    const c = await session("s-chat-6");
    const id = await create(c, "Which queue?");
    await c.request("case.update", { case_id: id, message: "", decided_in_chat: { said: "Use SQS." } });
    const app = await rpcConnect(join(home, "knock.sock"));
    clients.push(app);
    const res = await app.request("case.reopen_chat_decision", { case_id: id, note: "I said Kafka." });
    expect(res.error).toBeUndefined();
    const reopened = store.caseById(id)!;
    expect(reopened.status).toBe("needs_you");
    expect(reopened.closed_reason ?? null).toBeNull();
    expect(reopened.chat_said).toBe("Use SQS.");
    expect(reopened.chat_reopened_at).not.toBeNull();
    expect(store.listCases("needs_you").map((x) => x.id)).toContain(id);
    const check = await c.request("case.wait", { case_id: id, wait_ms: 3000 });
    expect(JSON.stringify(check.result)).toContain("I said Kafka.");
    // Reopening again changes nothing; a case never closed in chat cannot be reopened.
    expect((await app.request("case.reopen_chat_decision", { case_id: id })).error).toBeUndefined();
    const other = await create(c, "Another");
    expect((await app.request("case.reopen_chat_decision", { case_id: other })).error).toBeDefined();
    expect((await app.request("case.reopen_chat_decision", { case_id: "nope" })).error).toBeDefined();
  });

  // A check is a waggle_check: case.wait. A short wait keeps the test fast.
  const check = (client: RpcClient, id: string) => client.request("case.wait", { case_id: id, wait_ms: 100 });

  test("safety net: a check on the newer ask closes an older ask the session forgot, with no alert", async () => {
    const c = await session("s-over-1");
    const a = await create(c, "Old ask");
    const b = await create(c, "New ask");
    // Nothing happens at create.
    expect(store.caseById(a)!.status).toBe("needs_you");
    const before = events.length;
    await check(c, b);
    const old = store.caseById(a)!;
    expect(old.status).toBe("resolved");
    expect(old.closed_reason).toBe("overtaken");
    expect(old.overtaken_by_case_id).toBe(b);
    expect(store.caseById(b)!.status).toBe("needs_you");
    expect(events.slice(before).filter((e) => e.type === "case.created")).toEqual([]);
  });

  test("safety net: two asks sent together, then a check on each, both stay open", async () => {
    const c = await session("s-over-1b");
    const a = await create(c, "Ask one");
    const b = await create(c, "Ask two");
    await check(c, a);
    await check(c, b);
    expect(store.caseById(a)!.status).toBe("needs_you");
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
    expect(store.caseById(b)!.status).toBe("needs_you");
  });

  test("safety net: within the grace time, a check on the newer ask first does not close the older ask", async () => {
    store.overtakeGraceMs = 60_000;
    try {
      const c = await session("s-over-grace");
      const a = await create(c, "Ask one");
      const b = await create(c, "Ask two");
      await check(c, b);
      expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
      await check(c, a);
      await check(c, b);
      expect(store.caseById(a)!.status).toBe("needs_you");
    } finally {
      store.overtakeGraceMs = 0;
    }
  });

  test("safety net: a check on the older ask before the newer one existed does not count", async () => {
    const c = await session("s-over-1c");
    const a = await create(c, "Early ask");
    await check(c, a);
    const b = await create(c, "Late ask");
    await check(c, b);
    expect(store.caseById(a)!.closed_reason).toBe("overtaken");
  });

  test("safety net: a wait still open on the older ask counts as a check", async () => {
    const c = await session("s-over-1d");
    const a = await create(c, "Held ask");
    // Written raw: the test client reads one reply at a time, so it cannot hold a request open and send others.
    (c as unknown as { socket: { write(s: string): void } }).socket.write(
      JSON.stringify({ jsonrpc: "2.0", id: 9001, method: "case.wait", params: { case_id: a, wait_ms: 3000 } }) + "\n",
    );
    await new Promise((r) => setTimeout(r, 100));
    const b = await create(c, "Next ask");
    await check(c, b);
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
  });

  test("safety net: a session that Waggle can wake never runs it", async () => {
    const c = await rpcConnect(join(home, "knock.sock"));
    clients.push(c);
    await c.request("session.hello", { session_id: "s-over-wake", cwd: join(home, "s-over-wake"), parent_pid: 4242, can_nudge: true });
    const a = await create(c, "Wake ask one");
    const b = await create(c, "Wake ask two");
    await check(c, b);
    expect(store.caseById(a)!.status).toBe("needs_you");
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
  });

  test("safety net never closes a case with a queued reply", async () => {
    const c = await session("s-over-2");
    const a = await create(c, "Answered ask");
    answer(a, "k-over-2");
    const b = await create(c, "Next ask");
    await check(c, b);
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
    expect(store.caseById(a)!.status).toBe("waiting_on_agent");
  });

  test("safety net never closes a case with a delivered reply", async () => {
    const c = await session("s-over-2b");
    const a = await create(c, "Answered ask");
    const reply = answer(a, "k-over-2b");
    store.markReplyDelivered(reply.id);
    store.updateCase(a, { case_id: a, message: "One more thing." });
    expect(store.caseById(a)!.status).toBe("needs_you");
    const b = await create(c, "Next ask");
    await check(c, b);
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
  });

  test("safety net never closes a case of another session", async () => {
    const c1 = await session("s-over-3a");
    const c2 = await session("s-over-3b");
    const a = await create(c1, "Session one ask");
    const b = await create(c2, "Session two ask");
    await check(c2, b);
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
    expect(store.caseById(a)!.status).toBe("needs_you");
  });

  test("safety net never closes a case of another task of the same session", async () => {
    const c = await session("s-over-4");
    const own = await create(c, "Own task ask");
    const topicTask = store.createTask({ name: "topic", project: store.caseById(own)!.project });
    const topic = store.createCase(topicTask.id, ask("Topic ask"));
    store.overtakeForgotten(topic.id, () => false);
    expect(store.caseById(own)!.closed_reason ?? null).toBeNull();
    expect(store.caseById(own)!.task_id).not.toBe(topicTask.id);
  });

  test("replaces keeps the withdraw behaviour and the case is never overtaken too", async () => {
    const c = await session("s-over-5");
    const d = await create(c, "Third ask");
    const e = await create(c, "Replacement", { replaces: d });
    await check(c, e);
    const old = store.caseById(d)!;
    expect(old.withdrawn_at).not.toBeNull();
    expect(old.closed_reason ?? null).toBeNull();
    expect(old.status).toBe("resolved");
    expect(store.caseById(e)!.status).toBe("needs_you");
  });

  test("a follows ask does not overtake the answered case it follows", async () => {
    const c = await session("s-over-6");
    const a = await create(c, "Followed ask");
    answer(a, "k-over-6");
    const b = await create(c, "Follow up", { follows: a });
    await check(c, b);
    expect(store.caseById(a)!.closed_reason ?? null).toBeNull();
  });

  test("a case dismissed, done or already closed in chat is left alone", async () => {
    const c = await session("s-over-7");
    const a = await create(c, "Closed in chat");
    await c.request("case.update", { case_id: a, message: "", decided_in_chat: { said: "Skip it." } });
    const d = await create(c, "Dismissed");
    store.dismissCase(d);
    const n = await create(c, "New one");
    await check(c, n);
    expect(store.caseById(a)!.closed_reason).toBe("decided_in_chat");
    expect(store.caseById(d)!.closed_reason ?? null).toBeNull();
  });

  test("message is optional with decided_in_chat and required without it", () => {
    expect(KnockUpdateInput.safeParse({ case_id: "c1", decided_in_chat: { said: "Use b." } }).success).toBe(true);
    expect(KnockUpdateInput.safeParse({ case_id: "c1" }).success).toBe(false);
    expect(KnockUpdateInput.safeParse({ case_id: "c1", message: "Hello" }).success).toBe(true);
  });
});

describe("agent copy for decided_in_chat (ASD-STE100)", () => {
  const rule = "If the human decides in the chat while an ask is open, call waggle_update with decided_in_chat. Quote the human's words.";
  test("the rule is in the agent rule, the server instructions, the guide and whats-new", async () => {
    const { RULE_LINES } = await import("../src/agent-rule");
    const { instructionsFor, CHAT_DECISION_NOTE } = await import("../src/protocol");
    const { getGuide } = await import("../src/guide");
    expect(RULE_LINES).toContain(rule);
    expect(CHAT_DECISION_NOTE.startsWith(rule)).toBe(true);
    for (const runtime of ["claude", "codex", "omp"] as const) expect(instructionsFor(runtime)).toContain(rule);
    const text = (topic: string) => getGuide(topic);
    expect(text("after-the-reply")).toContain("WRONG");
    expect(text("after-the-reply")).toContain("decided_in_chat");
    expect(text("writing-an-ask")).toContain("decided_in_chat");
    expect(text("whats-new")).toContain("Decided in chat (0.2.86)");
  });
  test("the new sentences pass the ASD-STE100 check", async () => {
    const { checkAskWords } = await import("../src/guide/ste100");
    const { CHAT_DECISION_NOTE } = await import("../src/protocol");
    const { getGuide } = await import("../src/guide");
    const whatsNew = getGuide("whats-new");
    const section = whatsNew.slice(whatsNew.indexOf("## Decided in chat (0.2.86)"));
    const paragraphs = [CHAT_DECISION_NOTE, rule, ...section.split("\n\n").slice(1)];
    for (const need of paragraphs) expect(checkAskWords({ need })).toEqual([]);
  });
});

describe("cases.list closed_reason filter", () => {
  test("lists only cases that closed with a reason", async () => {
    const home = tmpHome();
    const bus = new EventBus();
    const store = new Store(new Database(join(home, "knock.db")), home, bus);
    const server = startRpcServer({ socketPath: join(home, "knock.sock"), store, bus, version: "0.1.0" });
    const c = await rpcConnect(join(home, "knock.sock"));
    try {
      await c.request("session.hello", { session_id: "s-list", cwd: join(home, "s-list"), parent_pid: 4242 });
      const mk = async (t: string) => ((await c.request("case.create", ask(t))).result as { id: string }).id;
      const a = await mk("Closed in chat");
      const b = await mk("Plain open");
      await c.request("case.update", { case_id: a, decided_in_chat: { said: "Skip it." } });
      const list = (await c.request("cases.list", { closed_reason: true })).result as { id: string }[];
      expect(list.map((x) => x.id)).toEqual([a]);
      const all = (await c.request("cases.list", {})).result as { id: string }[];
      expect(all.map((x) => x.id).sort()).toEqual([a, b].sort());
    } finally {
      c.close();
      server.stop();
      rmrf(home);
    }
  });
});
