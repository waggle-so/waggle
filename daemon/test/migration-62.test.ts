import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { migrate, MIGRATIONS } from "../src/schema";

// WAG-431: migration 62 adds the question columns. Old rows keep safe defaults.
test("migration 62 adds question columns with safe defaults", () => {
  const db = new Database(":memory:");
  for (const m of MIGRATIONS.filter((x) => x.version <= 61)) {
    if (m.recreatesReferencedTable) db.exec("PRAGMA foreign_keys = OFF");
    db.transaction(() => {
      if (m.up) m.up(db);
      else db.exec(m.sql);
    })();
    if (m.recreatesReferencedTable) db.exec("PRAGMA foreign_keys = ON");
  }
  db.exec("PRAGMA user_version = 61");
  migrate(db);
  const cols = (t: string) => (db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  expect(cols("replies")).toEqual(expect.arrayContaining(["asks_question", "answered_at"]));
  expect(cols("messages")).toEqual(expect.arrayContaining(["answer", "answers_reply_id"]));
  expect(cols("cases")).toContain("answer_unread");
  expect((db.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(64);
  const info = (t: string, c: string) => (db.query(`PRAGMA table_info(${t})`).all() as { name: string; dflt_value: string | null; notnull: number }[]).find((x) => x.name === c)!;
  expect(info("replies", "asks_question").dflt_value).toBe("0");
  expect(info("cases", "answer_unread").dflt_value).toBe("0");
});

test("migration 62 runs twice without error", () => {
  const db = new Database(":memory:");
  migrate(db);
  const m = MIGRATIONS.find((x) => x.version === 62)!;
  expect(() => m.up!(db)).not.toThrow();
});
