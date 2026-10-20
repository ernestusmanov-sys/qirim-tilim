import { Client } from "pg";
import { migrate } from "../scripts/migrate";
import { Fixture, seed, TEST_URL } from "./fixtures";

/**
 * Словари и уроки владельца достоверны (миграция 0032, решение владельца 2026-10-19): барьер «AI не
 * утверждает» (0005) снят — «утверждено» пишет и импорт, и любой сотрудник. Запросы идут мимо API.
 * Предложения AI (ops.ai_suggestions) по-прежнему одобряет только сотрудник от своего имени.
 */
let fx: Fixture;
let db: Client;
let reviewer: string;

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  reviewer = (await db.query(
    "INSERT INTO learn.users(email, display_name, role) VALUES ('reviewer@qirim.test', 'Проверяющий', 'reviewer') RETURNING id")).rows[0].id;
});

afterAll(async () => {
  await db?.end();
});

/** Действие в отдельной транзакции с заданными app.actor_*; всегда откатывается. */
async function as(actor: { type?: string; id?: string }, sql: string, params: unknown[] = []) {
  await db.query("BEGIN");
  try {
    if (actor.type !== undefined) await db.query("SELECT set_config('app.actor_type', $1, true)", [actor.type]);
    if (actor.id !== undefined) await db.query("SELECT set_config('app.actor_id', $1, true)", [actor.id]);
    return await db.query(sql, params);
  } finally {
    await db.query("ROLLBACK");
  }
}

const insertLexeme = (status: string, lemma = "барьер") =>
  `INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', '${lemma}', 'word', '${status}') RETURNING id`;

describe("утверждение языковых данных (0032)", () => {
  it.each([
    ["импорт без указания, кто действует", () => ({})],
    ["от имени AI", () => ({ type: "ai", id: "00000000-0000-0000-0000-000000000000" })],
    ["автор", () => ({ type: "human", id: fx.users.author.id })],
  ])("«утверждено» пишется: %s", async (_name, actor: () => { type?: string; id?: string }) => {
    const a = actor();
    for (const status of ["draft", "imported", "verified", "approved"]) {
      expect((await as(a, insertLexeme(status))).rowCount).toBe(1);
    }
  });

  it("утверждённое правится и меняет статус без барьера", async () => {
    await db.query("BEGIN");
    try {
      const approved = (await db.query(insertLexeme("approved", "барьер-2"))).rows[0].id;
      await db.query("SELECT set_config('app.actor_type', 'ai', true)");
      expect((await db.query("UPDATE lang.lexemes SET lemma_cyrillic = 'правка' WHERE id = $1", [approved])).rowCount).toBe(1);
      expect((await db.query("UPDATE lang.lexemes SET review_status = 'imported' WHERE id = $1", [approved])).rowCount).toBe(1);
    } finally {
      await db.query("ROLLBACK");
    }
  });
});

describe("предложения AI (ops.ai_suggestions)", () => {
  const insert = "INSERT INTO ops.ai_suggestions(target_table, payload) VALUES ('lang.translations', '{}') RETURNING id";

  it("одобрить может только сотрудник с правом решать — и только от своего имени", async () => {
    await db.query("BEGIN");
    try {
      const id = (await db.query(insert)).rows[0].id;           // создать предложение может кто угодно
      await db.query("SAVEPOINT s");
      await db.query("SELECT set_config('app.actor_type', 'ai', true)");
      await expect(db.query("UPDATE ops.ai_suggestions SET status = 'approved', reviewed_by = $2 WHERE id = $1", [id, reviewer]))
        .rejects.toMatchObject({ code: "42501" });
      await db.query("ROLLBACK TO SAVEPOINT s");
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewer]);
      await expect(db.query("UPDATE ops.ai_suggestions SET status = 'approved', reviewed_by = $2 WHERE id = $1", [id, fx.users.editor.id]))
        .rejects.toMatchObject({ code: "42501" });
      await db.query("ROLLBACK TO SAVEPOINT s");
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewer]);
      const ok = await db.query("UPDATE ops.ai_suggestions SET status = 'approved', reviewed_by = $2 WHERE id = $1", [id, reviewer]);
      expect(ok.rowCount).toBe(1);
      const rejected = (await db.query(insert)).rows[0].id;
      await db.query("SELECT set_config('app.actor_type', 'ai', true)");
      expect((await db.query("UPDATE ops.ai_suggestions SET status = 'rejected' WHERE id = $1", [rejected])).rowCount).toBe(1);
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
