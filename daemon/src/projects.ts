import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";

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
  case_id: string;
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
  title: string;
  decided_at: string;
}

export interface Standing {
  state: "stands" | "replaced";
  decided_at: string;
  replaced_by: DecisionRef | null;
  replaced: DecisionRef | null;
  history: DecisionRef[];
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

interface OptionRow {
  id: string;
  label: string;
  title?: string;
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

// The newest decision reply of each case: one record per decided ask. A dismissed or withdrawn
// case, a "more detail" request and a failed or superseded reply are not decisions.
const DECISIONS_FROM = `
  FROM cases c
  JOIN tasks t ON t.id = c.task_id
  JOIN replies r ON r.id = (
    SELECT id FROM replies
    WHERE case_id = c.id AND intent = 'decision' AND state NOT IN ('failed', 'superseded')
      AND (choice IS NOT NULL OR choices_json IS NOT NULL)
    ORDER BY created_at DESC, rowid DESC LIMIT 1)
  WHERE t.project = ?1 AND c.withdrawn_at IS NULL AND c.dismissed_at IS NULL
    AND (c.closed_reason IS NULL OR c.closed_reason <> 'decided_in_chat')`;

// A case the agent closed as decided in chat: one record, with the human's chat words as the answer.
const CHAT_DECISIONS_FROM = `
  FROM cases c
  JOIN tasks t ON t.id = c.task_id
  WHERE t.project = ?1 AND c.closed_reason = 'decided_in_chat' AND c.withdrawn_at IS NULL AND c.dismissed_at IS NULL`;

export class ProjectLog {
  constructor(private readonly db: Database) {}

  // WAG-436: when a case was decided, or null for a case with no decision. The same rules as the project
  // log: the newest decision reply that did not fail and was not superseded, or the words of a chat decision.
  // A dismissed or withdrawn case, and an overtaken one, has none.
  decidedAt(caseId: string): string | null {
    const c = this.db
      .query(`SELECT closed_reason, chat_closed_at, withdrawn_at, dismissed_at FROM cases WHERE id = ?`)
      .get(caseId) as
      | { closed_reason: string | null; chat_closed_at: string | null; withdrawn_at: string | null; dismissed_at: string | null }
      | null;
    if (c === null || c.withdrawn_at !== null || c.dismissed_at !== null) return null;
    if (c.closed_reason === "decided_in_chat") return c.chat_closed_at ?? null;
    const r = this.db
      .query(
        `SELECT created_at FROM replies
         WHERE case_id = ? AND intent = 'decision' AND state NOT IN ('failed', 'superseded')
           AND (choice IS NOT NULL OR choices_json IS NOT NULL)
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(caseId) as { created_at: string } | null;
    return r?.created_at ?? null;
  }

  hasDecision(caseId: string): boolean {
    return this.decidedAt(caseId) !== null;
  }

  private ref(caseId: string): DecisionRef | null {
    const at = this.decidedAt(caseId);
    if (at === null) return null;
    const row = this.db.query(`SELECT title FROM cases WHERE id = ?`).get(caseId) as { title: string } | null;
    return row ? { case_id: caseId, title: row.title, decided_at: at } : null;
  }

  // The decisions before this one, newest first: each is the case the one after it revisits. The walk
  // stops at a case with no decision now (it was reopened, dismissed or never answered).
  private earlierThan(caseId: string): DecisionRef[] {
    const out: DecisionRef[] = [];
    const seen = new Set([caseId]);
    let cur = caseId;
    for (;;) {
      const row = this.db.query(`SELECT revisits_case_id AS r FROM cases WHERE id = ?`).get(cur) as { r: string | null } | null;
      const prev = row?.r ?? null;
      if (prev === null || seen.has(prev)) break;
      const ref = this.ref(prev);
      if (ref === null) break;
      out.push(ref);
      seen.add(prev);
      cur = prev;
    }
    return out;
  }

  // The decisions after this one, oldest first. A decision is replaced by the newest decided ask that
  // revisits it. An ask with no decision yet (open, dismissed, withdrawn, decided in chat with no pick,
  // overtaken) changes nothing.
  private laterThan(caseId: string): DecisionRef[] {
    const out: DecisionRef[] = [];
    const seen = new Set([caseId]);
    let cur = caseId;
    for (;;) {
      const ids = this.db.query(`SELECT id FROM cases WHERE revisits_case_id = ?`).all(cur) as { id: string }[];
      let best: DecisionRef | null = null;
      for (const { id } of ids) {
        if (seen.has(id)) continue;
        const ref = this.ref(id);
        if (ref !== null && (best === null || ref.decided_at > best.decided_at)) best = ref;
      }
      if (best === null) break;
      out.push(best);
      seen.add(best.case_id);
      cur = best.case_id;
    }
    return out;
  }

  // The state of a decision: Stands, or Replaced by the current one. Null for a case with no decision.
  standing(caseId: string): Standing | null {
    const decidedAt = this.decidedAt(caseId);
    if (decidedAt === null) return null;
    const earlier = this.earlierThan(caseId);
    const later = this.laterThan(caseId);
    const self = this.ref(caseId)!;
    const chain = [...earlier.slice().reverse(), self, ...later];
    return {
      state: later.length > 0 ? "replaced" : "stands",
      decided_at: decidedAt,
      replaced_by: later.length > 0 ? later[later.length - 1]! : null,
      replaced: earlier[0] ?? null,
      history: chain.length >= 2 ? chain : [],
    };
  }

  decisions(
    project: string,
    limit = 50,
    offset = 0,
    opts: { standingOnly?: boolean } = {},
  ): { items: DecisionRecord[]; total: number } {
    const standingOnly = opts.standingOnly === true;
    let total =
      (this.db.query(`SELECT COUNT(*) AS n ${DECISIONS_FROM}`).get(project) as { n: number }).n +
      (this.db.query(`SELECT COUNT(*) AS n ${CHAT_DECISIONS_FROM}`).get(project) as { n: number }).n;
    let order = this.db
      .query(
        `SELECT case_id, at, kind FROM (
           SELECT c.id AS case_id, r.created_at AS at, r.rowid AS rid, 'reply' AS kind ${DECISIONS_FROM}
           UNION ALL
           SELECT c.id AS case_id, c.chat_closed_at AS at, 0 AS rid, 'chat' AS kind ${CHAT_DECISIONS_FROM}
         ) ORDER BY at DESC, rid DESC LIMIT ?2 OFFSET ?3`,
      )
      .all(project, standingOnly ? -1 : limit, standingOnly ? 0 : offset) as { case_id: string; at: string; kind: "reply" | "chat" }[];
    // The agent guide lists the decisions that stand and nothing else (WAG-436).
    if (standingOnly) {
      order = order.filter((o) => this.standing(o.case_id)?.state !== "replaced");
      total = order.length;
      order = order.slice(offset, offset + limit);
    }
    const items: DecisionRecord[] = [];
    const withStanding = (r: Omit<DecisionRecord, "standing" | "replaced_by" | "earlier">): DecisionRecord => {
      const s = this.standing(r.case_id);
      return { ...r, standing: s?.state ?? "stands", replaced_by: s?.replaced_by ?? null, earlier: this.earlierThan(r.case_id) };
    };
    for (const o of order) {
      if (o.kind === "chat") {
        const c = this.db
          .query(
            `SELECT c.title, c.options_json, c.chat_said, c.chat_next,
                    (SELECT kind FROM revisions WHERE case_id = c.id ORDER BY n DESC LIMIT 1) AS artifact_kind
             FROM cases c WHERE c.id = ?`,
          )
          .get(o.case_id) as { title: string; options_json: string; chat_said: string; chat_next: string | null; artifact_kind: string | null };
        items.push(
          withStanding({
            case_id: o.case_id,
            question: c.title,
            decided_at: o.at,
            pick: c.chat_said,
            why: c.chat_next ?? "",
            option_count: (JSON.parse(c.options_json) as unknown[]).length,
            artifact_kind: c.artifact_kind,
          }),
        );
        continue;
      }
      const row = this.db
        .query(
          `SELECT c.id AS case_id, c.title, c.options_json, c.recommendation_why,
                  r.id AS reply_id, r.choice, r.choices_json, r.message, r.created_at AS decided_at,
                  (SELECT seq FROM reply_option_sets WHERE reply_id = r.id) AS seq,
                  (SELECT kind FROM revisions WHERE case_id = c.id ORDER BY n DESC LIMIT 1) AS artifact_kind
           ${DECISIONS_FROM} AND c.id = ?2`,
        )
        .get(project, o.case_id) as {
        case_id: string;
        title: string;
        options_json: string;
        recommendation_why: string;
        choice: string | null;
        choices_json: string | null;
        message: string | null;
        decided_at: string;
        seq: number | null;
        artifact_kind: string | null;
      };
      const set = this.optionSet(row.case_id, row.seq, row.options_json, row.recommendation_why);
      const ids = row.choices_json !== null ? (JSON.parse(row.choices_json) as string[]) : row.choice ? [row.choice] : [];
      const names = ids.map((id) => {
        const opt = set.options.find((x) => x.id === id);
        return opt ? (opt.title ?? opt.label) : id;
      });
      const note = row.message?.trim() ?? "";
      items.push(
        withStanding({
          case_id: row.case_id,
          question: row.title,
          decided_at: row.decided_at,
          pick: names.join(", "),
          why: note !== "" ? note : set.why,
          option_count: set.options.length,
          artifact_kind: row.artifact_kind,
        }),
      );
    }
    return { items, total };
  }

  // The options the reply chose from: its set, else the newest (cases.options_json).
  private optionSet(
    caseId: string,
    seq: number | null,
    newestJson: string,
    newestWhy: string,
  ): { options: OptionRow[]; why: string } {
    if (seq !== null) {
      const row = this.db
        .query(`SELECT options_json, recommendation_why FROM option_sets WHERE case_id = ? AND seq = ?`)
        .get(caseId, seq) as { options_json: string; recommendation_why: string } | null;
      if (row) return { options: JSON.parse(row.options_json) as OptionRow[], why: row.recommendation_why };
    }
    return { options: JSON.parse(newestJson) as OptionRow[], why: newestWhy };
  }

  stats(project: string): ProjectStats {
    const d = this.db
      .query(`SELECT COUNT(*) AS n, MAX(r.created_at) AS last ${DECISIONS_FROM}`)
      .get(project) as { n: number; last: string | null };
    const chat = this.db
      .query(`SELECT COUNT(*) AS n, MAX(c.chat_closed_at) AS last ${CHAT_DECISIONS_FROM}`)
      .get(project) as { n: number; last: string | null };
    const comments = (this.db.query(`SELECT COUNT(*) AS n FROM (${COMMENTS_SQL})`).get(project) as { n: number }).n;
    const last = [d.last, chat.last].filter((x): x is string => x !== null).sort().pop() ?? null;
    return { decisions: d.n + chat.n, comments, last_decision_at: last };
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
