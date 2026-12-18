import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import { itemsOfRound, normalizeReply, type RoundRow } from "./protocol/items";
import type { Item, ItemAnswer, PointAnswer } from "./protocol/nouns";

// WAG-260: the project page. A project is the tasks.project tag. This module reads the decision log
// from cases and replies, and keeps the operator's taste themes. The daemon is the only writer.

export const MAX_THEMES_PER_PROPOSAL = 8;
export const MAX_QUOTES = 3;
const MAX_THEME_TEXT = 200;
const MAX_QUOTE_TEXT = 160;
// More than this many new comments since the last proposal makes the themes stale.
export const STALE_COMMENT_COUNT = 20;
export const GUIDE_COMMENT_COUNT = 50;
export const GUIDE_DECISION_COUNT = 10;

export interface DecisionRecord {
  // Unique for each decision: the case id, or "<case id>#<item id>" for one decision of an ask with several.
  id: string;
  case_id: string;
  // Set for one decision of an ask with 2 or more decisions. Null for an ask with one decision.
  item_id: string | null;
  // The title of the ask, set only with item_id.
  ask_title: string | null;
  question: string;
  decided_at: string;
  pick: string;
  why: string;
  option_count: number;
  artifact_kind: string | null;
  // WAG-436: does the decision stand? Worked out in one place (ProjectLog.standing).
  standing: "stands" | "replaced";
  // Replaced only: the current decision at the end of the chain.
  replaced_by: DecisionRef | null;
  // The decisions before this one in its chain, newest first. The first is the one it replaced.
  earlier: DecisionRef[];
}

export interface DecisionRef {
  case_id: string;
  // The decision inside an ask with several decisions. Null otherwise, and for the whole ask.
  item_id: string | null;
  // The question, as before.
  title: string;
  // The pick: a short title.
  pick: string;
  decided_at: string;
}

export interface Standing {
  state: "stands" | "replaced";
  // The pick of this decision and the human's own note ("You wrote"), or null with no note.
  pick: string;
  note: string | null;
  decided_at: string;
  replaced_by: DecisionRef | null;
  replaced: DecisionRef | null;
  history: DecisionRef[];
}

// One decision of a decided case. A case with one decision has one part. An ask with several decisions
// has one part for each answered item.
export interface DecisionPart {
  // The item id when the ask has several decisions, else null.
  item_id: string | null;
  // The id of the only item of an ask with one decision (null when the ask has several or it is unknown).
  sole_item_id: string | null;
  question: string;
  pick: string;
  why: string;
  // The human's own note on this decision, or "".
  note: string;
  option_count: number;
}

export interface DecidedCase {
  case_id: string;
  title: string;
  at: string;
  kind: "reply" | "chat";
  artifact_kind: string | null;
  parts: DecisionPart[];
  // Every item of the round the reply answered (for an error message).
  items: { id: string; question: string }[];
}

export interface ProjectStats {
  decisions: number;
  comments: number;
  last_decision_at: string | null;
}

export interface Theme {
  id: string;
  text: string;
  evidence_count: number;
  quotes: string[];
  enabled: boolean;
  proposed_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ThemeInput {
  text: string;
  evidence_count: number;
  quotes: string[];
}

export interface ProposeResult {
  added: Theme[];
  merged: Theme[];
}

interface ThemeRow {
  id: string;
  text: string;
  evidence_count: number;
  quotes_json: string;
  enabled: number;
  proposed_by: string | null;
  created_at: string;
  updated_at: string;
}

function toTheme(row: ThemeRow): Theme {
  return {
    id: row.id,
    text: row.text,
    evidence_count: row.evidence_count,
    quotes: JSON.parse(row.quotes_json) as string[],
    enabled: row.enabled === 1,
    proposed_by: row.proposed_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// Case-insensitive exact or prefix match, either way round.
export function sameTheme(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x === "" || y === "") return false;
  return x === y || x.startsWith(y) || y.startsWith(x);
}

function clip(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

// The comments of a project: pins on a reply and the free-text note of a decision reply. The time
// of a pin is its reply's time (else its capture's, else its case's).
const COMMENTS_SQL = `
    SELECT c.text AS text,
           COALESCE((SELECT created_at FROM replies WHERE id = c.reply_id),
                    (SELECT taken_at FROM captures WHERE id = c.capture_id),
                    cs.created_at) AS at
    FROM comments c JOIN cases cs ON cs.id = c.case_id JOIN tasks t ON t.id = cs.task_id
    WHERE t.project = ?1 AND TRIM(c.text) <> ''
    UNION ALL
    SELECT r.message AS text, r.created_at AS at
    FROM replies r JOIN cases cs ON cs.id = r.case_id JOIN tasks t ON t.id = cs.task_id
    WHERE t.project = ?1 AND r.intent = 'decision' AND r.state NOT IN ('failed', 'superseded')
      AND r.message IS NOT NULL AND TRIM(r.message) <> ''`;

// A reply that decides: the newest decision reply that did not fail and was not superseded, with a pick in
// any shape: one choice, many choices, point answers or item answers (a written reply is an item answer).
// A reply with a note and no pick is "keep talking", not a decision.
const decisionReplySql = (p = ""): string =>
  `${p}intent = 'decision' AND ${p}state NOT IN ('failed', 'superseded')
      AND (${p}choice IS NOT NULL OR ${p}choices_json IS NOT NULL OR ${p}answers_json IS NOT NULL OR ${p}item_answers_json IS NOT NULL)`;
const DECISION_REPLY_SQL = decisionReplySql();

// The newest decision reply of each case: one record per decided ask. A dismissed or withdrawn
// case, a "more detail" request and a failed or superseded reply are not decisions.
const DECISIONS_FROM = `
  FROM cases c
  JOIN tasks t ON t.id = c.task_id
  JOIN replies r ON r.id = (
    SELECT id FROM replies
    WHERE case_id = c.id AND ${DECISION_REPLY_SQL}
    ORDER BY created_at DESC, rowid DESC LIMIT 1)
  WHERE t.project = ?1 AND c.withdrawn_at IS NULL AND c.dismissed_at IS NULL
    AND (c.closed_reason IS NULL OR c.closed_reason <> 'decided_in_chat')`;

// A case the agent closed as decided in chat: one record, with the human's chat words as the answer.
const CHAT_DECISIONS_FROM = `
  FROM cases c
  JOIN tasks t ON t.id = c.task_id
  WHERE t.project = ?1 AND c.closed_reason = 'decided_in_chat' AND c.withdrawn_at IS NULL AND c.dismissed_at IS NULL`;

const MAX_PICK_TEXT = 160;

// The pick of one answer as a short title: the option title (else its label) of each choice, or the written
// reply, cut short.
function pickOf(item: Item | undefined, a: ItemAnswer): string {
  const name = (id: string): string => {
    const opt = item?.options.find((o) => o.id === id);
    return opt ? (opt.title ?? opt.label) : id;
  };
  if (a.choices !== undefined) return a.choices.map(name).join(", ");
  if (a.choice !== undefined) return name(a.choice);
  return clip(a.text ?? "", MAX_PICK_TEXT);
}

// The ids of the decisions of one reply when the ask has several, else null. One reply with 2 or more item
// answers (or point answers) holds that many decisions. Everything else is one decision.
function answerIds(itemAnswersJson: string | null, answersJson: string | null): string[] | null {
  if (itemAnswersJson !== null) {
    const ids = (JSON.parse(itemAnswersJson) as { item_id: string }[]).map((a) => a.item_id);
    if (ids.length >= 2) return [...new Set(ids)];
  }
  if (answersJson !== null) {
    const ids = (JSON.parse(answersJson) as { question_id: string; point_id: string }[]).map((a) => `${a.question_id}/${a.point_id}`);
    if (ids.length >= 2) return [...new Set(ids)];
  }
  return null;
}

const keyOf = (caseId: string, itemId: string | null): string => `${caseId}\u0000${itemId ?? ""}`;

export class ProjectLog {
  constructor(private readonly db: Database) {}

  // WAG-436: when a case was decided, or null for a case with no decision. The same rules as the project
  // log. A dismissed or withdrawn case, and an overtaken one, has none.
  decidedAt(caseId: string): string | null {
    const c = this.db
      .query(`SELECT closed_reason, chat_closed_at, withdrawn_at, dismissed_at FROM cases WHERE id = ?`)
      .get(caseId) as
      | { closed_reason: string | null; chat_closed_at: string | null; withdrawn_at: string | null; dismissed_at: string | null }
      | null;
    if (c === null || c.withdrawn_at !== null || c.dismissed_at !== null) return null;
    if (c.closed_reason === "decided_in_chat") return c.chat_closed_at ?? null;
    const r = this.db
      .query(`SELECT created_at FROM replies WHERE case_id = ? AND ${DECISION_REPLY_SQL} ORDER BY created_at DESC, rowid DESC LIMIT 1`)
      .get(caseId) as { created_at: string } | null;
    return r?.created_at ?? null;
  }

  hasDecision(caseId: string): boolean {
    return this.decidedAt(caseId) !== null;
  }

  // The round a reply answered (its own set, else the newest) as items, with the old option fields.
  private itemsOf(caseId: string, seq: number | null, questionsJson: string | null): { items: Item[]; why: string; optionCount: number } {
    const cols = `seq, items_json, options_json, recommendation, recommendation_why, select_mode, max_choices, recommendations_json`;
    let row =
      seq !== null
        ? (this.db.query(`SELECT ${cols} FROM option_sets WHERE case_id = ? AND seq = ?`).get(caseId, seq) as RoundRow | null)
        : null;
    row ??= this.db.query(`SELECT ${cols} FROM option_sets WHERE case_id = ? ORDER BY seq DESC LIMIT 1`).get(caseId) as RoundRow | null;
    if (row === null) return { items: [], why: "", optionCount: 0 };
    return {
      items: itemsOfRound(row, { questions_json: questionsJson }),
      why: row.recommendation_why ?? "",
      optionCount: (JSON.parse(row.options_json) as unknown[]).length,
    };
  }

  // A decided case with each of its decisions, or null for a case with no decision. One part for an ask with
  // one decision. One part for each answered item of an ask with several.
  decided(caseId: string): DecidedCase | null {
    const c = this.db
      .query(
        `SELECT title, closed_reason, chat_closed_at, chat_said, chat_next, withdrawn_at, dismissed_at, options_json, questions_json,
                (SELECT kind FROM revisions WHERE case_id = cases.id ORDER BY n DESC LIMIT 1) AS artifact_kind
         FROM cases WHERE id = ?`,
      )
      .get(caseId) as
      | {
          title: string;
          closed_reason: string | null;
          chat_closed_at: string | null;
          chat_said: string | null;
          chat_next: string | null;
          withdrawn_at: string | null;
          dismissed_at: string | null;
          options_json: string;
          questions_json: string | null;
          artifact_kind: string | null;
        }
      | null;
    if (c === null || c.withdrawn_at !== null || c.dismissed_at !== null) return null;
    const summary = (items: Item[]) => items.map((i) => ({ id: i.id, question: i.question ?? c.title }));
    if (c.closed_reason === "decided_in_chat") {
      if (c.chat_closed_at === null) return null;
      const { items } = this.itemsOf(caseId, null, c.questions_json);
      return {
        case_id: caseId,
        title: c.title,
        at: c.chat_closed_at,
        kind: "chat",
        artifact_kind: c.artifact_kind,
        items: summary(items),
        parts: [
          {
            item_id: null,
            sole_item_id: items.length === 1 ? items[0]!.id : null,
            question: c.title,
            pick: c.chat_said ?? "",
            why: c.chat_next ?? "",
            note: "",
            option_count: (JSON.parse(c.options_json) as unknown[]).length,
          },
        ],
      };
    }
    const r = this.db
      .query(
        `SELECT r.choice, r.choices_json, r.answers_json, r.item_answers_json, r.message, r.created_at,
                (SELECT seq FROM reply_option_sets WHERE reply_id = r.id) AS seq
         FROM replies r WHERE r.case_id = ? AND ${decisionReplySql("r.")}
         ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1`,
      )
      .get(caseId) as
      | {
          choice: string | null;
          choices_json: string | null;
          answers_json: string | null;
          item_answers_json: string | null;
          message: string | null;
          created_at: string;
          seq: number | null;
        }
      | null;
    if (r === null) return null;
    const round = this.itemsOf(caseId, r.seq, c.questions_json);
    const { items } = round;
    const answers = normalizeReply(items, {
      intent: "decision",
      ...(r.message !== null ? { message: r.message } : {}),
      ...(r.choice !== null ? { choice: r.choice } : {}),
      ...(r.choices_json !== null ? { choices: JSON.parse(r.choices_json) as string[] } : {}),
      ...(r.answers_json ? { answers: JSON.parse(r.answers_json) as PointAnswer[] } : {}),
      ...(r.item_answers_json ? { item_answers: JSON.parse(r.item_answers_json) as ItemAnswer[] } : {}),
    });
    const note = r.message?.trim() ?? "";
    const ids = answerIds(r.item_answers_json, r.answers_json);
    const parts: DecisionPart[] = [];
    if (ids !== null) {
      for (const id of ids) {
        const item = items.find((i) => i.id === id);
        const a = answers.find((x) => x.item_id === id);
        parts.push({
          item_id: id,
          sole_item_id: null,
          question: item?.question ?? c.title,
          pick: a !== undefined ? pickOf(item, a) : "",
          why: (a?.note ?? "").trim() !== "" ? a!.note!.trim() : item?.recommendation_why ?? "",
          note: (a?.note ?? "").trim(),
          option_count: item?.options.length ?? 0,
        });
      }
    } else {
      const a = answers[0];
      const written = a?.text !== undefined;
      parts.push({
        item_id: null,
        sole_item_id: items.length === 1 ? items[0]!.id : null,
        question: c.title,
        pick: a !== undefined ? pickOf(items[0], a) : "",
        why: written ? (a?.note ?? "").trim() : note !== "" ? note : round.why,
        note: written ? (a?.note ?? "").trim() : note,
        option_count: round.optionCount,
      });
    }
    return { case_id: caseId, title: c.title, at: r.created_at, kind: "reply", artifact_kind: c.artifact_kind, items: summary(items), parts };
  }

  private askRef(d: DecidedCase): DecisionRef {
    return { case_id: d.case_id, item_id: null, title: d.title, pick: d.title, decided_at: d.at };
  }

  private ref(caseId: string, itemId: string | null): DecisionRef | null {
    const d = this.decided(caseId);
    if (d === null) return null;
    const part = d.parts.find((p) => p.item_id === itemId);
    if (part === undefined) return itemId === null && d.parts.length > 1 ? this.askRef(d) : null;
    return { case_id: caseId, item_id: part.item_id, title: part.question, pick: part.pick, decided_at: d.at };
  }

  // The decisions before this one, newest first: each is the decision the one after it revisits. The walk
  // stops at a case with no decision now (it was reopened, dismissed or never answered).
  private earlierThan(caseId: string, itemId: string | null): DecisionRef[] {
    const out: DecisionRef[] = [];
    const seen = new Set([keyOf(caseId, itemId)]);
    let cur = caseId;
    for (;;) {
      const row = this.db.query(`SELECT revisits_case_id AS c, revisits_item_id AS i FROM cases WHERE id = ?`).get(cur) as
        | { c: string | null; i: string | null }
        | null;
      if (row === null || row.c === null || seen.has(keyOf(row.c, row.i))) break;
      const ref = this.ref(row.c, row.i);
      if (ref === null) break;
      out.push(ref);
      seen.add(keyOf(row.c, row.i));
      cur = row.c;
    }
    return out;
  }

  // The decisions after this one, oldest first. A decision is replaced by the newest decided ask that
  // revisits it. An ask with no decision yet (open, dismissed, withdrawn, decided in chat with no pick,
  // overtaken) changes nothing. An ask with several decisions ends the chain: the link goes to the ask.
  private laterThan(caseId: string, itemId: string | null): DecisionRef[] {
    const out: DecisionRef[] = [];
    const seen = new Set([caseId]);
    let cur = caseId;
    let curItem = itemId;
    for (;;) {
      const ids = this.db
        .query(`SELECT id FROM cases WHERE revisits_case_id = ? AND COALESCE(revisits_item_id, '') = ?`)
        .all(cur, curItem ?? "") as { id: string }[];
      let best: { ref: DecisionRef; single: boolean } | null = null;
      for (const { id } of ids) {
        if (seen.has(id)) continue;
        const d = this.decided(id);
        if (d === null) continue;
        const single = d.parts.length === 1;
        const ref = single ? this.ref(id, null) : this.askRef(d);
        if (ref !== null && (best === null || ref.decided_at > best.ref.decided_at)) best = { ref, single };
      }
      if (best === null) break;
      out.push(best.ref);
      seen.add(best.ref.case_id);
      if (!best.single) break;
      cur = best.ref.case_id;
      curItem = null;
    }
    return out;
  }

  // The state of a decision: Stands, or Replaced by the current one. Null for a case with no decision.
  // `itemId` names one decision of an ask with several. Null otherwise.
  standing(caseId: string, itemId: string | null = null): Standing | null {
    const self = this.ref(caseId, itemId);
    if (self === null) return null;
    const earlier = this.earlierThan(caseId, itemId);
    const later = this.laterThan(caseId, itemId);
    const chain = [...earlier.slice().reverse(), self, ...later];
    const part = this.decided(caseId)?.parts.find((p) => p.item_id === itemId);
    return {
      pick: self.pick,
      note: part !== undefined && part.note !== "" ? part.note : null,
      state: later.length > 0 ? "replaced" : "stands",
      decided_at: self.decided_at,
      replaced_by: later.length > 0 ? later[later.length - 1]! : null,
      replaced: earlier[0] ?? null,
      history: chain.length >= 2 ? chain : [],
    };
  }

  // The standing of a case for the decision page: one Standing for an ask with one decision, or one for each
  // decision of an ask with several. Null for a case with no decision.
  standings(caseId: string): { standing?: Standing; item_standings?: Record<string, Standing> } | null {
    const d = this.decided(caseId);
    if (d === null) return null;
    if (d.parts.length === 1) {
      const s = this.standing(caseId, null);
      return s === null ? null : { standing: s };
    }
    const out: Record<string, Standing> = {};
    for (const p of d.parts) {
      const s = this.standing(caseId, p.item_id);
      if (s !== null) out[p.item_id!] = s;
    }
    return { item_standings: out };
  }

  // Checks the target of `revisits`: the case has a decision, and an ask with several decisions is named by
  // item. Returns the item id to store (null for an ask with one decision) or the error text.
  checkRevisitTarget(caseId: string, itemId: string | undefined): { item_id: string | null } | { error: string } {
    const d = this.decided(caseId);
    if (d === null) return { error: `revisits must name a case with a decision: ${caseId} has none yet. No case was created.` };
    const listing = d.parts.map((p) => `${p.item_id}: ${clip(p.question, 100)}`).join(" | ");
    if (d.parts.length >= 2) {
      if (itemId === undefined) {
        return {
          error: `revisits names an ask with ${d.parts.length} decisions: ${caseId}. Send revisits again as {"case_id": "${caseId}", "item_id": "<item id>"} with one of these item ids. ${listing}. No case was created.`,
        };
      }
      if (d.parts.some((p) => p.item_id === itemId)) return { item_id: itemId };
      const known = d.items.some((i) => i.id === itemId);
      return {
        error: known
          ? `revisits names item ${itemId} of ${caseId}, but it has no answer. Use one of these item ids. ${listing}. No case was created.`
          : `revisits names item ${itemId}, but ${caseId} has no item with that id. Use one of these item ids. ${listing}. No case was created.`,
      };
    }
    if (itemId !== undefined && d.parts[0]!.sole_item_id !== itemId) {
      return { error: `revisits names item ${itemId}, but ${caseId} has one decision and no item with that id. Send revisits as the case_id only. No case was created.` };
    }
    return { item_id: null };
  }

  // Every decision of a project in log order (newest first), light: no item or option is read. One entry for
  // each decision. An ask with several decisions gives one entry for each answered item.
  private decisionList(project: string): { case_id: string; item_id: string | null; at: string; kind: "reply" | "chat" }[] {
    const rows = this.db
      .query(
        `SELECT case_id, at, kind, ia, an FROM (
           SELECT c.id AS case_id, r.created_at AS at, r.rowid AS rid, 'reply' AS kind, r.item_answers_json AS ia, r.answers_json AS an ${DECISIONS_FROM}
           UNION ALL
           SELECT c.id AS case_id, c.chat_closed_at AS at, 0 AS rid, 'chat' AS kind, NULL AS ia, NULL AS an ${CHAT_DECISIONS_FROM}
         ) ORDER BY at DESC, rid DESC`,
      )
      .all(project) as { case_id: string; at: string; kind: "reply" | "chat"; ia: string | null; an: string | null }[];
    const out: { case_id: string; item_id: string | null; at: string; kind: "reply" | "chat" }[] = [];
    for (const r of rows) {
      const ids = r.kind === "reply" ? answerIds(r.ia, r.an) : null;
      for (const item_id of ids ?? [null]) out.push({ case_id: r.case_id, item_id, at: r.at, kind: r.kind });
    }
    return out;
  }

  // The decisions that something revisits: only these can be Replaced.
  private revisitedKeys(): Set<string> {
    const rows = this.db
      .query(`SELECT DISTINCT revisits_case_id AS c, COALESCE(revisits_item_id, '') AS i FROM cases WHERE revisits_case_id IS NOT NULL`)
      .all() as { c: string; i: string }[];
    return new Set(rows.map((r) => `${r.c}\u0000${r.i}`));
  }

  decisions(
    project: string,
    limit = 50,
    offset = 0,
    opts: { standingOnly?: boolean } = {},
  ): { items: DecisionRecord[]; total: number } {
    let list = this.decisionList(project);
    // The agent guide lists the decisions that stand and nothing else (WAG-436).
    if (opts.standingOnly === true) {
      const revisited = this.revisitedKeys();
      list = list.filter((o) => !revisited.has(keyOf(o.case_id, o.item_id)) || this.standing(o.case_id, o.item_id)?.state !== "replaced");
    }
    const total = list.length;
    const cache = new Map<string, DecidedCase | null>();
    const items: DecisionRecord[] = [];
    for (const o of list.slice(offset, offset + limit)) {
      if (!cache.has(o.case_id)) cache.set(o.case_id, this.decided(o.case_id));
      const d = cache.get(o.case_id);
      const part = d?.parts.find((p) => p.item_id === o.item_id);
      if (d == null || part === undefined) continue;
      const s = this.standing(o.case_id, o.item_id);
      items.push({
        id: o.item_id === null ? o.case_id : `${o.case_id}#${o.item_id}`,
        case_id: o.case_id,
        item_id: o.item_id,
        ask_title: o.item_id === null ? null : d.title,
        question: part.question,
        decided_at: d.at,
        pick: part.pick,
        why: part.why,
        option_count: part.option_count,
        artifact_kind: d.artifact_kind,
        standing: s?.state ?? "stands",
        replaced_by: s?.replaced_by ?? null,
        earlier: this.earlierThan(o.case_id, o.item_id),
      });
    }
    return { items, total };
  }

  stats(project: string): ProjectStats {
    const list = this.decisionList(project);
    const comments = (this.db.query(`SELECT COUNT(*) AS n FROM (${COMMENTS_SQL})`).get(project) as { n: number }).n;
    let last: string | null = null;
    for (const o of list) if (last === null || o.at > last) last = o.at;
    return { decisions: list.length, comments, last_decision_at: last };
  }

  recentComments(project: string, limit: number): string[] {
    const rows = this.db
      .query(`SELECT text FROM (${COMMENTS_SQL}) ORDER BY at DESC LIMIT ?2`)
      .all(project, limit) as { text: string }[];
    return rows.map((r) => r.text.trim());
  }

  // True with no proposal yet, or with more than STALE_COMMENT_COUNT comments after the last one.
  themesStale(project: string): boolean {
    const last = this.prefs(project).last_proposed_at;
    if (last === null) return true;
    const n = (
      this.db.query(`SELECT COUNT(*) AS n FROM (${COMMENTS_SQL}) WHERE at > ?2`).get(project, last) as { n: number }
    ).n;
    return n > STALE_COMMENT_COUNT;
  }

  themes(project: string): Theme[] {
    const rows = this.db
      .query(`SELECT * FROM project_themes WHERE project = ? ORDER BY created_at, rowid`)
      .all(project) as ThemeRow[];
    return rows.map(toTheme);
  }

  // Adds new themes and merges the ones whose text matches an existing theme. A merge raises the
  // evidence count, adds new quotes (3 at most) and never changes on/off.
  propose(project: string, sessionId: string | null, inputs: ThemeInput[], now = new Date().toISOString()): ProposeResult {
    const added: Theme[] = [];
    const merged: Theme[] = [];
    this.db.transaction(() => {
      for (const input of inputs.slice(0, MAX_THEMES_PER_PROPOSAL)) {
        const text = clip(input.text, MAX_THEME_TEXT);
        if (text === "") continue;
        const quotes = input.quotes.map((q) => clip(q, MAX_QUOTE_TEXT)).filter((q) => q !== "");
        const existing = this.themes(project).find((t) => sameTheme(t.text, text));
        if (existing) {
          const all = [...existing.quotes];
          for (const q of quotes) if (!all.includes(q)) all.push(q);
          this.db
            .query(`UPDATE project_themes SET evidence_count = ?, quotes_json = ?, updated_at = ? WHERE id = ?`)
            .run(Math.max(existing.evidence_count, input.evidence_count), JSON.stringify(all.slice(0, MAX_QUOTES)), now, existing.id);
          merged.push(this.theme(existing.id)!);
        } else {
          const id = `th_${randomUUID().slice(0, 8)}`;
          this.db
            .query(
              `INSERT INTO project_themes (id, project, text, evidence_count, quotes_json, enabled, proposed_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
            )
            .run(id, project, text, input.evidence_count, JSON.stringify(quotes.slice(0, MAX_QUOTES)), sessionId, now, now);
          added.push(this.theme(id)!);
        }
      }
      this.db
        .query(
          `INSERT INTO project_prefs (project, last_proposed_at) VALUES (?, ?)
           ON CONFLICT(project) DO UPDATE SET last_proposed_at = excluded.last_proposed_at`,
        )
        .run(project, now);
    })();
    return { added, merged };
  }

  theme(id: string): Theme | null {
    const row = this.db.query(`SELECT * FROM project_themes WHERE id = ?`).get(id) as ThemeRow | null;
    return row ? toTheme(row) : null;
  }

  setThemeEnabled(id: string, enabled: boolean): Theme | null {
    this.db
      .query(`UPDATE project_themes SET enabled = ?, updated_at = ? WHERE id = ?`)
      .run(enabled ? 1 : 0, new Date().toISOString(), id);
    return this.theme(id);
  }

  prefs(project: string): { repo_records: boolean; last_proposed_at: string | null } {
    const row = this.db
      .query(`SELECT repo_records, last_proposed_at FROM project_prefs WHERE project = ?`)
      .get(project) as { repo_records: number; last_proposed_at: string | null } | null;
    return { repo_records: row?.repo_records === 1, last_proposed_at: row?.last_proposed_at ?? null };
  }

  setRepoRecords(project: string, on: boolean): boolean {
    this.db
      .query(
        `INSERT INTO project_prefs (project, repo_records) VALUES (?, ?)
         ON CONFLICT(project) DO UPDATE SET repo_records = excluded.repo_records`,
      )
      .run(project, on ? 1 : 0);
    return on;
  }

  // The project of a session, or null for an unknown session.
  sessionProject(sessionId: string): string | null {
    const row = this.db
      .query(`SELECT t.project AS project FROM sessions s JOIN tasks t ON t.id = s.task_id WHERE s.id = ?`)
      .get(sessionId) as { project: string } | null;
    return row?.project ?? null;
  }
}
