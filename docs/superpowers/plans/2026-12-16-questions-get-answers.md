# Questions in replies get answers: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every question the human writes in a Waggle reply gets an answer they see in Waggle, with an alert, and can find later.

**Architecture:** A flag on the reply (`asks_question`), an `answer` field on `waggle_update` that the daemon requires while the newest reply has an open question, and an `answer_unread` flag on the case that puts it in Needs you. The app adds a Question chip in the composer, an answer card in the case pane and a "Your questions" list.

**Tech Stack:** Bun + TypeScript + zod + bun:sqlite (daemon), Swift 6 + SwiftUI + Swift Testing (app).

**Spec:** `docs/superpowers/specs/2026-12-16-questions-get-answers-design.md`
**Decision record:** `docs/decisions/2026-12-16-questions-get-answers.md`

## Global Constraints

- All new wire fields are additive and optional. An old app and an old shim keep working.
- Error codes: -32011 `question_unanswered`, -32012 `answer_is_a_pointer`.
- `answer`: 1 to 4,000 characters, allowed with `working: true` and `done: true`.
- Pointer guard: refuse an answer under 200 characters that names "the chat", "the terminal", "the conversation" or "above" as where the answer is.
- The refusal applies only to `case.update` calls with `knows_answer: true` (sent by the new shim).
- Migration 61; old replies get `asks_question = 0`.
- Tests set `KNOCK_HOME` to a temp folder. Never touch the real data folder or `knock.db`.
- UI copy: plain, friendly, no em-dashes. Light look; tokens from the waggle-taste skill.
- Every commit signed. Do not push or merge.

## Deviations from the spec (found while mapping the code)

- The sidebar entry is named **"Your questions"**: "Questions" is already the plan stage word (`Queue/SidebarSections.swift:36`).
- The guide text goes in topic **`after-the-reply`** (`daemon/src/guide/after-the-reply.md`); there is no topic `replies`.
- `answer_unread` is a column on `cases`, and `cases.list status=needs_you` (and its count) include cases with `answer_unread = 1`. That reuses the app's existing Needs you alert and badge path.

## File map

| File | Change |
|---|---|
| `daemon/src/schema.ts` | migration 61 |
| `daemon/src/protocol/nouns.ts` | `Reply.asks_question`, `Reply.answered_at`, `Message.answer`, `Message.answers_reply_id`, `Case.answer_unread`, `ReplyQuestion` |
| `daemon/src/protocol/rpc.ts` | `asks_question` on reply params; `CaseMarkAnswerSeenParams`, `QuestionsListParams` |
| `daemon/src/protocol/mcp.ts` | `answer` on `KnockUpdateInput`; split into an object + refine so `CaseUpdateParams` can add `knows_answer` |
| `daemon/src/protocol/answer.ts` (new) | `hasQuestionMark`, `isPointerAnswer` |
| `daemon/src/protocol/error-codes.ts`, `daemon/src/mcp/client.ts` | the two new error names |
| `daemon/src/store.ts` | insert/replace reply, `updateCase`, row mappers, needs-you query, `markAnswerSeen`, `listReplyQuestions`, reminder line |
| `daemon/src/server.ts` | error constants, `case.update` params, two new RPCs |
| `daemon/src/mcp/shim.ts` | send `knows_answer: true` |
| `daemon/src/connectors/manager.ts` | `asks_question` from "?" |
| `daemon/src/guide/after-the-reply.md`, `KNOCK_UPDATE_DESCRIPTION` | agent guidance |
| `docs/protocol-mvp.md` | contract |
| `apps/macos/Sources/Knock/Protocol/{Nouns,RPC}.swift`, `Networking/KnockClient.swift` | app wire |
| `apps/macos/Sources/Knock/Composer/QuestionChip.swift` (new), `PromptBarView.swift`, `SendFlowController.swift`, `PendingReplyStore.swift` | chip |
| `apps/macos/Sources/Knock/Queue/AnswerCard.swift` (new), `CasePaneView.swift` | answer card |
| `apps/macos/Sources/Knock/Queue/YourQuestionsView.swift` (new), `QueueListView.swift` | list |
| `apps/macos/Sources/Knock/Notifications/NotificationBuilder.swift` | "Answer: …" text |

---

### Task 1: Store: migration 61 and nouns

From the record: "Old replies keep `asks_question = 0`. All new fields are additive; an old app ignores them."

**Files:**
- Modify: `daemon/src/schema.ts` (append to `MIGRATIONS` after version 60, ~line 1561)
- Modify: `daemon/src/protocol/nouns.ts` (`Message` ~407, `Case` ~613, `Reply` ~901)
- Modify: `daemon/src/store.ts` (`MessageRow` ~3841, `rowToMessage` ~4344, `CaseRow` ~3779, `caseSelectColumns` ~4150, `rowToCase` ~4215, `ReplyRow`/`rowToReply` ~4453)
- Test: `daemon/test/migration-61.test.ts`

**Interfaces:**
- Produces columns: `replies.asks_question INTEGER NOT NULL DEFAULT 0`, `replies.answered_at TEXT`, `messages.answer TEXT`, `messages.answers_reply_id TEXT`, `cases.answer_unread INTEGER NOT NULL DEFAULT 0`.
- Produces nouns: `Reply.asks_question: boolean`, `Reply.answered_at: string | null`, `Message.answer?: string`, `Message.answers_reply_id?: string`, `Case.answer_unread: boolean`.

- [ ] **Step 1: Write the failing test** (copy the setup of `daemon/test/migration-57.test.ts`: build to 60, insert a reply and a message, migrate)

```ts
import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { MIGRATIONS, migrate } from "../src/schema";

test("migration 61 adds question columns with safe defaults", () => {
  const db = new Database(":memory:");
  for (const m of MIGRATIONS.filter((m) => m.version <= 60)) {
    if (m.sql) db.exec(m.sql);
    m.up?.(db);
  }
  db.exec("PRAGMA user_version = 60");
  migrate(db);
  const cols = (t: string) => (db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  expect(cols("replies")).toEqual(expect.arrayContaining(["asks_question", "answered_at"]));
  expect(cols("messages")).toEqual(expect.arrayContaining(["answer", "answers_reply_id"]));
  expect(cols("cases")).toContain("answer_unread");
  expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(61);
});
```

Adjust the build-to-60 loop to the exact helper `migration-57.test.ts` uses.

- [ ] **Step 2: Run it.** `cd daemon && bun test test/migration-61.test.ts`. Expected: FAIL (columns missing).

- [ ] **Step 3: Add migration 61**

```ts
{ version: 61, sql: "", up: (db) => {
    const add = (table: string, col: string, ddl: string) => {
      const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    };
    add("replies", "asks_question", "asks_question INTEGER NOT NULL DEFAULT 0");
    add("replies", "answered_at", "answered_at TEXT");
    add("messages", "answer", "answer TEXT");
    add("messages", "answers_reply_id", "answers_reply_id TEXT");
    add("cases", "answer_unread", "answer_unread INTEGER NOT NULL DEFAULT 0");
} },
```

- [ ] **Step 4: Nouns and mappers.** In `nouns.ts`: `Message` gets `answer: z.string().optional()`, `answers_reply_id: z.string().optional()`; `Reply` gets `asks_question: z.boolean()`, `answered_at: z.string().nullable()`; `Case` gets `answer_unread: z.boolean()`. In `store.ts`: add the columns to the row types and selects, and map with the existing spread pattern: `...(row.answer != null ? { answer: row.answer, answers_reply_id: row.answers_reply_id! } : {})`; `asks_question: row.asks_question === 1`, `answered_at: row.answered_at ?? null`; `answer_unread: row.answer_unread === 1`. Fix every place that builds a `Reply` or `Case` literal (tsc will list them).

- [ ] **Step 5: Run.** `cd daemon && bun test test/migration-61.test.ts test/schema.test.ts && bunx tsc --noEmit`. Expected: PASS, no type errors.

- [ ] **Step 6: Commit.** `git add -A daemon && git commit -m "Store: migration 61 for questions in replies"`

---

### Task 2: Replies carry `asks_question`; connectors and the reminder line

From the record: "Chat connector replies set `asks_question` when the note has a \"?\"." and "Reminder: \"later\"."

**Files:**
- Create: `daemon/src/protocol/answer.ts`
- Modify: `daemon/src/protocol/rpc.ts` (`ReplySubmitParams` 100-137, `ReplyReplaceParams` 151-170)
- Modify: `daemon/src/store.ts` (`CreateReplyInput` 3635, `insertReply` 2169/2263, `replaceReply` 2407, `formatReplyContent` 4742)
- Modify: `daemon/src/connectors/manager.ts:144-167`
- Test: `daemon/test/reply-questions.test.ts`

**Interfaces:**
- Produces: `hasQuestionMark(text: string | undefined): boolean` in `answer.ts`.
- Produces: `ReplySubmitParams.asks_question?: boolean`, `ReplyReplaceParams.asks_question?: boolean`, `CreateReplyInput.asks_question?: boolean`.
- Produces: reminder line text `This reply asks a question. Answer it in \`answer\` on your next waggle_update.`

- [ ] **Step 1: Failing tests** (setup from `daemon/test/answer-text.test.ts:62-69`)

```ts
import { test, expect } from "bun:test";
import { hasQuestionMark } from "../src/protocol/answer";
// + the in-memory Store setup from answer-text.test.ts

test("hasQuestionMark", () => {
  expect(hasQuestionMark("What is this file for?")).toBe(true);
  expect(hasQuestionMark("Go with A")).toBe(false);
  expect(hasQuestionMark(undefined)).toBe(false);
});

test("reply.submit stores asks_question and the agent text reminds", () => {
  const { store, caseId } = makeCaseWithOptions();
  const r = store.submitReply(caseId, { idempotency_key: "k1", choice: "a", message: "Ok. Does sync run with the PC off?", asks_question: true, intent: "decision", comments: [], captures: [], source: "mac" });
  expect(store.getReply(r.id).asks_question).toBe(true);
  expect(store.buildReplyPayload(r.id).text).toContain("This reply asks a question. Answer it in `answer` on your next waggle_update.");
});

test("a reply without asks_question has no reminder", () => {
  const { store, caseId } = makeCaseWithOptions();
  const r = store.submitReply(caseId, { idempotency_key: "k2", choice: "a", message: "Why not?", intent: "decision", comments: [], captures: [], source: "mac" });
  expect(store.getReply(r.id).asks_question).toBe(false);
});

test("connector replies with ? ask a question", async () => {
  // use the ConnectorManager fake from daemon/test/telegram.test.ts; answer with message "Which one?"
  // expect the stored reply asks_question === true
});
```

Use the real helper names from `answer-text.test.ts` (`buildReplyPayload`, getters). The connector test copies the setup in `telegram.test.ts`.

- [ ] **Step 2: Run.** `bun test test/reply-questions.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement**

```ts
// daemon/src/protocol/answer.ts
export function hasQuestionMark(text: string | undefined): boolean {
  return !!text && /[?？]/.test(text);
}
```

- Params: add `asks_question: z.boolean().optional()` to both reply param schemas.
- `insertReply`: add the `asks_question` column to the INSERT, value `input.asks_question ? 1 : 0`. `replaceReply`: update it when the param is present.
- `ConnectorManager.answer`: pass `asks_question: hasQuestionMark(input.message)`.
- `formatReplyContent`, after the `Message:` push at 4742-4744:

```ts
if (reply.asks_question) {
  lines.push("This reply asks a question. Answer it in `answer` on your next waggle_update.");
}
```

- [ ] **Step 4: Run.** `bun test test/reply-questions.test.ts test/answer-text.test.ts test/replies.test.ts test/telegram.test.ts test/slack.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -am "Replies carry asks_question; the agent is reminded to answer"` (add the new files first).

---

### Task 3: `waggle_update` takes `answer`; refusal and pointer guard

From the record: "The daemon refuses an update without `answer` while the newest reply has an open question, but only from a shim that sends `knows_answer: true`." and "A short answer that only points to the chat or terminal is refused." and "An update with `answer` alerts even with `working: true` or `done: true`."

**Files:**
- Modify: `daemon/src/protocol/mcp.ts` (`KnockUpdateInput` 557-660)
- Modify: `daemon/src/protocol/answer.ts`
- Modify: `daemon/src/server.ts` (codes 172-189, `case.update` 1507-1530, store error mapping 1746-1760)
- Modify: `daemon/src/store.ts` (`updateCase` 1626-1767; new error classes near 3563)
- Modify: `daemon/src/mcp/shim.ts:655`, `daemon/src/mcp/client.ts:59-67`, `daemon/src/protocol/error-codes.ts:30-38`
- Test: `daemon/test/update-answer.test.ts`, `daemon/test/error-codes.test.ts`

**Interfaces:**
- Produces: `KnockUpdateObject` (plain zod object), `KnockUpdateInput = KnockUpdateObject.superRefine(checkUpdate)`, `CaseUpdateParams = KnockUpdateObject.extend({ knows_answer: z.boolean().optional() }).superRefine(checkUpdate)`.
- Produces: `isPointerAnswer(text: string): boolean`.
- Produces: `ERR_QUESTION_UNANSWERED = -32011`, `ERR_ANSWER_IS_A_POINTER = -32012`; store errors `QuestionUnansweredError(note: string)`, `AnswerIsAPointerError`.
- Produces: after an update with `answer`: `messages.answer`, `messages.answers_reply_id` (the open reply id or null), `replies.answered_at`, `cases.answer_unread = 1`.

- [ ] **Step 1: Failing tests** (RPC setup from `answer-text.test.ts:14-27`; a helper `askAndReply(asks_question)` creates a case, submits a reply)

```ts
test("progress and done notes may carry answer", () => {
  expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", working: true, answer: "A" }).success).toBe(true);
  expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", done: true, answer: "A" }).success).toBe(true);
  expect(KnockUpdateInput.safeParse({ case_id: "c", message: "m", answer: "" }).success).toBe(false);
  expect(KnockUpdateInput.shape ?? KnockUpdateObject.shape).not.toHaveProperty("knows_answer");
});

test("new shim: update without answer is refused while a question is open", async () => {
  const { rpc, caseId } = await askAndReply(true, "Ok. What is the Word file for?");
  await expect(rpc.call("case.update", { case_id: caseId, message: "Applied", done: true, knows_answer: true }))
    .rejects.toMatchObject({ code: -32011, message: expect.stringContaining("What is the Word file for?") });
});

test("old shim: no refusal", async () => {
  const { rpc, caseId } = await askAndReply(true, "Why?");
  await expect(rpc.call("case.update", { case_id: caseId, message: "Applied", done: true })).resolves.toBeDefined();
});

test("answer is stored, links the reply and alerts on a done note", async () => {
  const { rpc, store, caseId, replyId } = await askAndReply(true, "Why?");
  await rpc.call("case.update", { case_id: caseId, message: "Applied", done: true, answer: "Because the sync needs the PC on.", knows_answer: true });
  const c = store.getCase(caseId)!;
  expect(c.answer_unread).toBe(true);
  expect(c.done_at).not.toBeNull();
  const last = c.messages.at(-1)!;
  expect(last.answer).toBe("Because the sync needs the PC on.");
  expect(last.answers_reply_id).toBe(replyId);
  expect(store.getReply(replyId).answered_at).not.toBeNull();
});

test("pointer answers are refused, long answers are not", async () => {
  const { rpc, caseId } = await askAndReply(true, "Why?");
  await expect(rpc.call("case.update", { case_id: caseId, message: "m", answer: "See the terminal.", knows_answer: true }))
    .rejects.toMatchObject({ code: -32012 });
  const long = "The sync runs in the cloud worker, so it does not need the PC. " .repeat(4) + "The terminal log shows it.";
  await expect(rpc.call("case.update", { case_id: caseId, message: "m", answer: long, knows_answer: true })).resolves.toBeDefined();
});

test("isPointerAnswer", () => {
  expect(isPointerAnswer("The answer is in the chat.")).toBe(true);
  expect(isPointerAnswer("See above")).toBe(true);
  expect(isPointerAnswer("Yes, it runs with the PC off.")).toBe(false);
});
```

In `error-codes.test.ts`, add `question_unanswered` and `answer_is_a_pointer` to the expected lists.

- [ ] **Step 2: Run.** `bun test test/update-answer.test.ts test/error-codes.test.ts`. Expected: FAIL.

- [ ] **Step 3: Schema.** In `mcp.ts`, move the object out of `KnockUpdateInput` into `export const KnockUpdateObject = z.object({...})`, move the refine body into `function checkUpdate(v, ctx)`, then:

```ts
answer: z.string().min(1).max(4000).optional().describe(
  "The full answer to a question the human asked in their reply. Required on the next update after such a reply, also with working or done. Write the answer itself, never where it is."),
```

In the progress-note check (634-651), do not list `answer` in `extras`. Export `CaseUpdateParams` as in Interfaces. In `server.ts`, `case.update` uses `params: CaseUpdateParams` and strips `knows_answer` before calling `store.updateCase(input.case_id, rest, { ...existing, knowsAnswer: input.knows_answer === true })`.

- [ ] **Step 4: Pointer guard**

```ts
// daemon/src/protocol/answer.ts
const POINTER = /\b(in|see|check)\s+(the\s+)?(chat|terminal|conversation)\b|\b(see\s+)?above\b/i;
export function isPointerAnswer(text: string): boolean {
  return text.trim().length < 200 && POINTER.test(text);
}
```

- [ ] **Step 5: Store.** At the start of `updateCase`:

```ts
const open = this.db.query(
  `SELECT id, message FROM replies WHERE case_id = ? AND asks_question = 1 AND answered_at IS NULL
   ORDER BY created_at DESC LIMIT 1`).get(caseId) as { id: string; message: string | null } | null;
const newest = this.db.query(`SELECT id FROM replies WHERE case_id = ? ORDER BY created_at DESC LIMIT 1`).get(caseId) as { id: string } | null;
const openReply = open && newest && open.id === newest.id ? open : null;
if (input.answer === undefined && openReply && opts.knowsAnswer) {
  throw new QuestionUnansweredError((openReply.message ?? "").slice(0, 200));
}
if (input.answer !== undefined && isPointerAnswer(input.answer)) throw new AnswerIsAPointerError();
```

Change the message INSERT (1674) to add `answer, answers_reply_id` with `input.answer ?? null, input.answer !== undefined ? openReply?.id ?? null : null`. When `input.answer` is set: `UPDATE replies SET answered_at = ? WHERE id = ?` (if `openReply`) and `UPDATE cases SET answer_unread = 1 WHERE id = ?`. Keep the existing done/working status logic as is.

Error text for `QuestionUnansweredError`: `The human asked a question in their reply: "${note}". Answer it in \`answer\`, in full, then send the update again.` For `AnswerIsAPointerError`: `Write the answer itself, not where it is.` Map both in `server.ts:1746-1760` to the new codes, and add the names to `client.ts` and `error-codes.ts`.

- [ ] **Step 6: Shim.** In `handleKnockUpdate` (`shim.ts:655`): `callDaemon(state, "case.update", { ...staged, knows_answer: true }, 15000)`. The shim's result text for done/working stays; when `answer` was sent, append "The human gets an alert with your answer."

- [ ] **Step 7: Run.** `bun test test/update-answer.test.ts test/error-codes.test.ts test/working-note.test.ts test/done-update.test.ts test/updates.test.ts && bunx tsc --noEmit`. Expected: PASS.

- [ ] **Step 8: Commit.** `git add -A daemon && git commit -m "waggle_update takes answer; open questions must be answered"`

---

### Task 4: Needs you, mark seen, and `questions.list`

From the record: "Where the answer shows: \"card_and_list\". An answer card with an alert, and a Questions list."

**Files:**
- Modify: `daemon/src/store.ts` (`listCases` 167, `countNeedsYouCases` 3490; new `markAnswerSeen`, `listReplyQuestions`)
- Modify: `daemon/src/protocol/rpc.ts` (after `CaseDismissParams` 176), `daemon/src/protocol/nouns.ts` (`ReplyQuestion`)
- Modify: `daemon/src/server.ts` (`appHandlers` 311, next to `case.dismiss` 1026)
- Test: `daemon/test/reply-questions.test.ts`

**Interfaces:**
- Produces RPC `case.mark_answer_seen { case_id } -> Case`.
- Produces RPC `questions.list { project_id?: string } -> { questions: ReplyQuestion[] }` with `ReplyQuestion = { case_id, case_title, reply_id, note, asked_at, answer: string | null, answered_at: string | null }`; waiting first, then newest first; at most 200.

- [ ] **Step 1: Failing tests**

```ts
test("answer_unread puts a waiting case in needs_you until seen", async () => {
  const { rpc, store, caseId } = await askAndReply(true, "Why?");
  await rpc.call("case.update", { case_id: caseId, message: "m", working: true, answer: "Because.", knows_answer: true });
  expect(store.listCases({ status: "needs_you" }).map((c) => c.id)).toContain(caseId);
  await rpc.call("case.mark_answer_seen", { case_id: caseId });
  expect(store.listCases({ status: "needs_you" }).map((c) => c.id)).not.toContain(caseId);
});

test("questions.list: waiting first, then answered", async () => {
  // case A: question answered; case B: question waiting
  const res = await rpc.call("questions.list", {});
  expect(res.questions[0]).toMatchObject({ case_id: caseB, answer: null });
  expect(res.questions[1]).toMatchObject({ case_id: caseA, answer: "Because." });
});
```

Use `listCases`'s real signature.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement.**
- `listCases` and `countNeedsYouCases`: where they filter `status = 'needs_you'`, use `(c.status = 'needs_you' OR c.answer_unread = 1)`.
- `markAnswerSeen(caseId)`: `UPDATE cases SET answer_unread = 0 WHERE id = ?`, emit `case.updated`, return `caseById(caseId)`; return null when missing (server maps to `ERR_CASE_NOT_FOUND`).
- `listReplyQuestions(projectId?)`:

```sql
SELECT r.case_id, c.title AS case_title, r.id AS reply_id, r.message AS note, r.created_at AS asked_at,
       m.answer, r.answered_at
FROM replies r JOIN cases c ON c.id = r.case_id
LEFT JOIN messages m ON m.answers_reply_id = r.id
WHERE r.asks_question = 1 AND (? IS NULL OR c.project_id = ?)
ORDER BY (r.answered_at IS NULL) DESC, r.created_at DESC
LIMIT 200
```

Check the real column names for the case title and project in `caseSelectColumns`.
- Register both RPCs in `appHandlers` like `case.dismiss`.

- [ ] **Step 4: Run.** `bun test test/reply-questions.test.ts test/cases*.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -am "Answers count in Needs you; questions.list and case.mark_answer_seen"`

---

### Task 5: Agent guidance and the protocol doc

From the record: "Agent duty: \"answer_field\". The next `waggle_update` must carry `answer`, done and progress notes included."

**Files:**
- Modify: `daemon/src/protocol/mcp.ts:104-117` (`KNOCK_UPDATE_DESCRIPTION`)
- Modify: `daemon/src/guide/after-the-reply.md` (new section before "A closing note: done", ~line 79)
- Modify: `docs/protocol-mvp.md` ("Closing update", "Progress note", reply params, new RPCs and nouns, error codes)
- Test: `daemon/test/guide.test.ts` (or the existing guide test file)

- [ ] **Step 1: Failing test**

```ts
test("after-the-reply guide explains answer", () => {
  const text = guideTopic("after-the-reply");
  expect(text).toContain("## A question in the reply");
  expect(text).toContain("answer");
  expect(KNOCK_UPDATE_DESCRIPTION).toContain("answer");
});
```

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Write the text** (ASD-STE100):

```markdown
## A question in the reply

When the reply says "This reply asks a question", the human wants an answer in Waggle.
Put the full answer in `answer` on your next waggle_update. Do this also with done or working.
Write the answer itself. Do not write "the answer is in the chat" or "see the terminal".
Waggle refuses an update without `answer` while the question is open.
```

Add one sentence to `KNOCK_UPDATE_DESCRIPTION`: "If the human asked a question in their reply, put the full answer in answer (also with done or working)." Update `docs/protocol-mvp.md`: the two sections say they may carry `answer` and that an update with `answer` sets `answer_unread`; document `asks_question`, `knows_answer`, the nouns, the two RPCs and the error codes.

- [ ] **Step 4: Run.** `bun test test/guide*.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -am "Guide and protocol: answer questions in waggle_update"`

---

### Task 6: App wire: nouns, params, client

**Files:**
- Modify: `apps/macos/Sources/Knock/Protocol/Nouns.swift` (`Message` 538, `Case` 1050 + `init(from:)` ~1339 + memberwise init 1380, `Reply` 1467; new `ReplyQuestion`)
- Modify: `apps/macos/Sources/Knock/Protocol/RPC.swift` (`ReplySubmitParams` 110, `ReplyReplaceParams` 197; new `CaseMarkAnswerSeenParams`, `QuestionsListParams`, `QuestionsListResult`)
- Modify: `apps/macos/Sources/Knock/Networking/KnockClient.swift` (after `caseDismiss` ~520)
- Test: `apps/macos/Tests/KnockTests/ReplyQuestionWireTests.swift`

**Interfaces:**
- Produces: `Message.answer: String?`, `Message.answersReplyId: String?`, `Case.answerUnread: Bool` (decodeIfPresent, default false), `ReplySubmitParams.asksQuestion: Bool?`, `ReplyReplaceParams.asksQuestion: Bool?`.
- Produces: `KnockClient.caseMarkAnswerSeen(caseId:) async throws -> Case`, `KnockClient.questionsList(projectId: String?) async throws -> [ReplyQuestion]`.
- `ReplyQuestion: Codable, Identifiable, Equatable { caseId, caseTitle, replyId, note: String?, askedAt: String, answer: String?, answeredAt: String?; id = replyId }`.

- [ ] **Step 1: Failing test**

```swift
import Testing
import Foundation
@testable import Knock

@Test func decodesAnswerFields() throws {
  let json = #"{"id":"m1","role":"agent","text":"Done","created_at":"2026-12-16T10:00:00Z","answer":"Because.","answers_reply_id":"r1"}"#
  let m = try JSONDecoder().decode(Message.self, from: Data(json.utf8))
  #expect(m.answer == "Because.")
  #expect(m.answersReplyId == "r1")
}

@Test func encodesAsksQuestion() throws {
  let p = ReplySubmitParams(caseId: "c", idempotencyKey: "k", asksQuestion: true)
  let s = String(data: try JSONEncoder().encode(p), encoding: .utf8)!
  #expect(s.contains("\"asks_question\":true"))
}

@Test func decodesQuestionsList() throws {
  let json = #"{"questions":[{"case_id":"c","case_title":"Sync","reply_id":"r","note":"Why?","asked_at":"x","answer":null,"answered_at":null}]}"#
  let r = try JSONDecoder().decode(QuestionsListResult.self, from: Data(json.utf8))
  #expect(r.questions.first?.answer == nil)
}
```

Match `ReplySubmitParams`'s real initializer (add `asksQuestion` with a default of `nil`). Match the real `Message` JSON keys.

- [ ] **Step 2: Run.** `cd apps/macos && swift test --filter ReplyQuestionWireTests`. Expected: FAIL to compile.

- [ ] **Step 3: Implement** the fields with snake_case `CodingKeys`, the two client methods (`try await call("case.mark_answer_seen", params: CaseMarkAnswerSeenParams(caseId: caseId))`, `try await call("questions.list", params: QuestionsListParams(projectId: projectId)).questions`).

- [ ] **Step 4: Run.** `swift build && swift test --filter ReplyQuestionWireTests`. Expected: PASS.

- [ ] **Step 5: Commit.** `git commit -am "App wire for questions and answers"`

---

### Task 7: Question chip in the composer

From the record: "Detection: \"auto_chip\" ... a manual toggle too: one click turns it on or off."

**Files:**
- Create: `apps/macos/Sources/Knock/Composer/QuestionChip.swift`
- Modify: `apps/macos/Sources/Knock/Composer/PromptBarView.swift` (HStack ~416, before `sendButton`)
- Modify: `apps/macos/Sources/Knock/Composer/PendingReplyStore.swift:9` (`PendingReply.asksQuestion: Bool`)
- Modify: `apps/macos/Sources/Knock/Composer/SendFlowController.swift:322,373-389`, `SendCoordinator.swift:87`, `Delivery/DeliveryStateViewModel.swift:147`
- Test: `apps/macos/Tests/KnockTests/QuestionChipTests.swift`

**Interfaces:**
- Produces: `struct QuestionChipState { var manual: Bool? = nil; func isOn(text: String) -> Bool { manual ?? text.contains(where: { $0 == "?" || $0 == "？" }) }; mutating func toggle(text: String) { manual = !isOn(text: text) }; mutating func reset() { manual = nil } }`.

- [ ] **Step 1: Failing test**

```swift
@Test func chipFollowsQuestionMarkUntilClicked() {
  var s = QuestionChipState()
  #expect(s.isOn(text: "Go with A") == false)
  #expect(s.isOn(text: "Why?") == true)
  s.toggle(text: "Why?")
  #expect(s.isOn(text: "Why?") == false)
  #expect(s.isOn(text: "Why? And how?") == false)
  s.reset()
  #expect(s.isOn(text: "Why?") == true)
}

@Test func manualOnWithoutQuestionMark() {
  var s = QuestionChipState()
  s.toggle(text: "Tell me about the Word file")
  #expect(s.isOn(text: "Tell me about the Word file") == true)
}
```

- [ ] **Step 2: Run.** `swift test --filter QuestionChipTests`. Expected: FAIL.

- [ ] **Step 3: Implement.** `QuestionChipState` as in Interfaces. `QuestionChip` view: a pill button "Question" with a small "?" glyph; off = neutral outline (#E6E6E6 stroke, #4A4C50 text), on = honey soft fill #FDF4DA, honey stroke #F2B01E, ink text; pointer cursor; press scale 0.97, 120 ms ease-out; accessibility label "Mark as a question", value on/off; help text "Waggle asks the agent to answer it". Place it before `sendButton`. Keep a `@State var questionChip = QuestionChipState()` next to the draft text; pass `questionChip.isOn(text:)` into `PendingReply.asksQuestion`, and `reset()` after Send. Thread `asksQuestion` through `SendFlowController` (both decision and more-detail sends), `SendCoordinator` to `client.replySubmit(..., asksQuestion:)`, and `replyReplace` from the delivery state.

- [ ] **Step 4: Run.** `swift build && swift test --filter QuestionChipTests`. Then build the app (`bash scripts/bundle-app.sh`) and check the chip at 900 and 1400 wide by capturing only the Waggle window (`screencapture -l <window id>`). Never capture the whole screen, never commit the PNG.

- [ ] **Step 5: Commit.** `git commit -am "Composer: Question chip"`

---

### Task 8: Answer card in the case pane, and the alert

From the record: "An update with `answer` alerts even with `working: true` or `done: true`."

**Files:**
- Create: `apps/macos/Sources/Knock/Queue/AnswerCard.swift`
- Modify: `apps/macos/Sources/Knock/Queue/CasePaneView.swift:923-933` (above the done/working rows)
- Modify: `apps/macos/Sources/Knock/Queue/ThreadView.swift` (show the card for messages with `answer` in the Conversation tab)
- Modify: `apps/macos/Sources/Knock/Notifications/NotificationBuilder.swift:70` (`updateContent`)
- Modify: `apps/macos/Sources/Knock/Model/AppModel.swift` (call `caseMarkAnswerSeen` when a case with `answerUnread` opens)
- Test: `apps/macos/Tests/KnockTests/AnswerCardTests.swift`

**Interfaces:**
- Consumes: `Message.answer`, `Message.answersReplyId`, `Case.answerUnread`, `KnockClient.caseMarkAnswerSeen`.
- Produces: `enum AnswerCardModel { static func latest(in detail: CaseDetail) -> (question: String?, answer: String)? }` (newest agent message with `answer`; the question is the note of the reply with id `answersReplyId`).

- [ ] **Step 1: Failing tests**

```swift
@Test func latestAnswerIsFoundInADoneNote() {
  let detail = CaseDetail.fixture(
    replies: [.fixture(id: "r1", message: "Why?", asksQuestion: true)],
    messages: [.fixture(role: "agent", text: "Done", answer: "Because.", answersReplyId: "r1")],
    doneAt: "2026-12-16T10:00:00Z")
  let a = AnswerCardModel.latest(in: detail)
  #expect(a?.answer == "Because.")
  #expect(a?.question == "Why?")
}

@Test func notificationSaysAnswer() {
  let c = Case.fixture(answerUnread: true, latestUpdateMessage: "Done")
  let content = NotificationBuilder.updateContent(for: c, answer: "Because the sync needs the PC on.")
  #expect(content.body.hasPrefix("Answer: Because"))
}
```

Build fixtures from the memberwise inits (see `WAG377WorkingNoteTests.swift`). Match `updateContent`'s real signature, adding `answer: String?`.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement.**
- `AnswerCard(question:answer:)`: card radius 16, fill #FFFFFF, 1 px #E6E6E6, label "Answer to your question" (13/600, ink), the question in one line (mute #6B6B6B, truncated), then the answer as safe markdown (the existing agent-text renderer). Shown in `CasePaneView` above the done row and the working line, so neither hides it.
- `ThreadView`: messages with `answer` render the same card above the message text.
- Notification: when `answerUnread` and the newest message has `answer`, the body is `"Answer: " + first line`. `notifyIfUpdated` already fires because the case is in `needsYouCases` (Task 4).
- On open: when the opened case has `answerUnread`, call `client.caseMarkAnswerSeen(caseId:)` once.

- [ ] **Step 4: Run.** `swift test --filter AnswerCardTests`, then a render test copying `ReplyOnTopRenderTests.swift:62-91` with `KNOCK_RENDER_DIR` set to the scratchpad. Look at the PNG; do not commit it.

- [ ] **Step 5: Commit.** `git commit -am "Case pane: answer card and answer alert"`

---

### Task 9: "Your questions" list

From the record: "Where the answer shows: \"card_and_list\"."

**Files:**
- Create: `apps/macos/Sources/Knock/Queue/YourQuestionsView.swift`
- Modify: `apps/macos/Sources/Knock/Queue/QueueListView.swift:96-110` (entry after `SidebarWorkSections`, line 103)
- Modify: `apps/macos/Sources/Knock/Model/AppModel.swift` (load `questionsList` on `case.updated` events, debounced like the other lists)
- Test: `apps/macos/Tests/KnockTests/YourQuestionsTests.swift`

**Interfaces:**
- Consumes: `KnockClient.questionsList(projectId:)`, `ReplyQuestion`.
- Produces: `AppModel.replyQuestions: [ReplyQuestion]`, `YourQuestionsSections(questions:) -> (waiting: [ReplyQuestion], answered: [ReplyQuestion])`.

- [ ] **Step 1: Failing test**

```swift
@Test func splitsWaitingAndAnswered() {
  let qs = [ReplyQuestion.fixture(replyId: "a", answer: "Yes"), ReplyQuestion.fixture(replyId: "b", answer: nil)]
  let s = YourQuestionsSections(questions: qs)
  #expect(s.waiting.map(\.replyId) == ["b"])
  #expect(s.answered.map(\.replyId) == ["a"])
}
```

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement.** Sidebar row "Your questions" with a count of waiting questions (`SidebarItemRow` pattern from `SidebarSections.swift:130-222`), shown only when the list is not empty (quiet by default). The view: section "Waiting for an answer" (question, case title, relative time asked) and "Answered" (question, first line of the answer, time). A row opens its case. Empty state text: "Questions you ask in a reply show up here."

- [ ] **Step 4: Run.** `swift test --filter YourQuestionsTests`; render check at 900 and 1400 wide by window capture only.

- [ ] **Step 5: Commit.** `git commit -am "Sidebar: Your questions"`

---

### Task 10: Full check

- [ ] `cd daemon && bun test && bunx tsc --noEmit`
- [ ] `cd apps/macos && swift build && swift test`
- [ ] End to end in a dev build with a temp `KNOCK_HOME`: ask, reply "Ok. Why?" (chip on by itself), send `done: true` without `answer` from a new shim (refused, -32011), then with `answer` (alert "Answer: …", card in the pane, row under "Answered").
- [ ] Commit any fixes. Do not push.

## Self-review

- Spec coverage: wire (Tasks 2-4), store (1), guide and doc (5), chip (7), card and alert (8), list (9), old shim (3), connectors (2), pointer guard (3), reminder (2). Out-of-scope items have no task.
- Names used across tasks: `asks_question`/`asksQuestion`, `answer`, `answers_reply_id`/`answersReplyId`, `answer_unread`/`answerUnread`, `knows_answer`, `case.mark_answer_seen`, `questions.list`, `ReplyQuestion`.
