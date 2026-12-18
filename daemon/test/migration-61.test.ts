import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { MIGRATIONS, migrate } from "../src/schema";

// omp support: migration 61 widens the runtime CHECK on sessions and cases with 'omp'.
// Every session and case row, column and index is kept, and a rerun changes nothing.
test("migration 61 keeps sessions and cases and takes the omp runtime", () => {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const m of MIGRATIONS.filter((x) => x.version <= 60)) {
    if (m.recreatesReferencedTable) db.exec("PRAGMA foreign_keys = OFF");
    db.transaction(() => {
      if (m.up) m.up(db);
      else db.exec(m.sql);
      db.exec(`PRAGMA user_version = ${m.version}`);
    })();
    if (m.recreatesReferencedTable) db.exec("PRAGMA foreign_keys = ON");
  }
  db.exec(`INSERT INTO tasks (id, name, project, created_at) VALUES ('t1', 't', 'p', '2026-01-01')`);
  db.exec(
    `INSERT INTO sessions (id, task_id, cwd, pid, state, connected_at, runtime, last_seen_at, can_nudge, no_git, client_name, session_title)
     VALUES ('s1', 't1', '/tmp/proj', 1, 'ended', '2026-01-01', 'codex', '2026-01-02', 1, 0, 'codex-cli', 'A title')`,
  );
  db.exec(
    `INSERT INTO cases (id, task_id, kind, title, need, why, recommendation, recommendation_why, options_json, status, created_at, updated_at, runtime, follows_case_id, questions_json)
     VALUES ('c1', 't1', 'question', 'T', 'N', 'W', 'a', 'R', '[]', 'waiting_on_agent', '2026-01-01', '2026-01-01', 'codex', NULL, '[]')`,
  );
  // The two-value CHECK refuses omp before the migration.
  expect(() => db.exec(`UPDATE sessions SET runtime = 'omp' WHERE id = 's1'`)).toThrow();
  expect(() => db.exec(`UPDATE cases SET runtime = 'omp' WHERE id = 'c1'`)).toThrow();
  migrate(db);
  migrate(db);
  expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(64);
  const session = db.query(`SELECT * FROM sessions WHERE id = 's1'`).get() as Record<string, unknown>;
  expect(session.runtime).toBe("codex");
  expect(session.state).toBe("ended");
  expect(session.client_name).toBe("codex-cli");
  expect(session.session_title).toBe("A title");
  const kase = db.query(`SELECT * FROM cases WHERE id = 'c1'`).get() as Record<string, unknown>;
  expect(kase.runtime).toBe("codex");
  expect(kase.status).toBe("waiting_on_agent");
  expect(kase.questions_json).toBe("[]");
  // omp is now accepted on both tables; a word outside the enum still is not.
  db.exec(`UPDATE sessions SET runtime = 'omp' WHERE id = 's1'`);
  db.exec(`UPDATE cases SET runtime = 'omp' WHERE id = 'c1'`);
  expect((db.query(`SELECT runtime FROM sessions WHERE id = 's1'`).get() as { runtime: string }).runtime).toBe("omp");
  expect((db.query(`SELECT runtime FROM cases WHERE id = 'c1'`).get() as { runtime: string }).runtime).toBe("omp");
  expect(() => db.exec(`UPDATE sessions SET runtime = 'bogus' WHERE id = 's1'`)).toThrow();
  expect(() => db.exec(`UPDATE cases SET runtime = 'bogus' WHERE id = 'c1'`)).toThrow();
  // The indexes of both tables survived the rebuild, including the partial ones on cases.
  const indexes = (db.query(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('sessions', 'cases') AND sql IS NOT NULL`).all() as { name: string }[]).map(
    (r) => r.name,
  );
  expect(indexes.sort()).toEqual([
    "idx_cases_auto_at",
    "idx_cases_client_request",
    "idx_cases_revisits",
    "idx_cases_status",
    "idx_cases_task",
    "idx_sessions_task",
  ]);
  // The rebuilt cases table is still the one every other table points at.
  db.exec(
    `INSERT INTO replies (id, case_id, idempotency_key, state, created_at) VALUES ('r1', 'c1', 'k1', 'queued', '2026-01-03')`,
  );
  expect(db.query(`SELECT case_id FROM replies WHERE id = 'r1'`).get()).toBeTruthy();
});
