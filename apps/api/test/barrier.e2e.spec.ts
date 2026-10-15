import { Client } from "pg";
import { migrate } from "../scripts/migrate";
import { Fixture, seed, TEST_URL } from "./fixtures";

/**
 * Барьер «AI не утверждает» в самой базе (миграция 0005, CLAUDE.md правило 3).
 * Запросы идут мимо API — именно так, как попытался бы обойти его посторонний процесс.
 */
let fx: Fixture;
let db: Client;
let reviewer: string;
let owner: string;

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  reviewer = (await db.query(
    "INSERT INTO learn.users(email, display_name, role) VALUES ('reviewer@qirim.test', 'Проверяющий', 'reviewer') RETURNING id")).rows[0].id;
  owner = (await db.query(
    "INSERT INTO learn.users(email, display_name, role) VALUES ('owner@qirim.test', 'Владелец', 'owner') RETURNING id")).rows[0].id;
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

describe("утверждение языковых данных", () => {
  it.each([
    ["без указания, кто действует", {}],
    ["от имени AI", { type: "ai", id: "00000000-0000-0000-0000-000000000000" }],
    ["человек без id", { type: "human" }],
    ["человек с мусором вместо id", { type: "human", id: "'; DROP TABLE lang.lexemes; --" }],
    ["несуществующий сотрудник", { type: "human", id: "00000000-0000-0000-0000-000000000000" }],
  ])("запрещено: %s", async (_name, actor) => {
    for (const status of ["verified", "approved"]) {
      await expect(as(actor, insertLexeme(status))).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("запрещено сотруднику без права решать (автор) и ученику", async () => {
    for (const who of [fx.users.author.id, fx.users.learner.id]) {
      await expect(as({ type: "human", id: who }, insertLexeme("approved"))).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("«проверено» — проверяющему и редактору; «утверждено» — только владельцу (0009)", async () => {
    for (const who of [reviewer, fx.users.editor.id]) {
      expect((await as({ type: "human", id: who }, insertLexeme("verified"))).rowCount).toBe(1);
      await expect(as({ type: "human", id: who }, insertLexeme("approved"))).rejects.toMatchObject({ code: "42501" });
    }
    expect((await as({ type: "human", id: owner }, insertLexeme("approved"))).rowCount).toBe(1);
  });

  it("черновики и импортированное барьер не трогает — их пишут импорт и решения редактора", async () => {
    for (const status of ["draft", "imported", "needs_review"]) {
      expect((await as({}, insertLexeme(status))).rowCount).toBe(1);
    }
  });

  it("нельзя ни перевести строку в «утверждено», ни изменить уже утверждённую не тем актором", async () => {
    await db.query("BEGIN");
    try {
      // Утверждённое создаёт владелец (0009); дальше тот же сеанс «становится AI».
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [owner]);
      const lex = (await db.query(insertLexeme("imported", "барьер-1"))).rows[0].id;
      const approved = (await db.query(insertLexeme("approved", "барьер-2"))).rows[0].id;
      const sense = (await db.query(
        "INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, 'approved') RETURNING id", [approved])).rows[0].id;
      await db.query("SAVEPOINT s");
      for (const [sql, id] of [
        ["UPDATE lang.lexemes SET review_status = 'approved' WHERE id = $1", lex],
        ["UPDATE lang.lexemes SET lemma_cyrillic = 'подмена' WHERE id = $1", approved],
        ["UPDATE lang.senses SET gloss_ru = 'подмена' WHERE id = $1", sense],
        // Понизить статус утверждённого тоже нельзя — иначе «снять, подменить, вернуть».
        ["UPDATE lang.lexemes SET review_status = 'needs_review' WHERE id = $1", approved],
      ] as const) {
        // Тот же сеанс «становится AI». Выставляем каждый раз: ROLLBACK TO SAVEPOINT откатывает и set_config.
        await db.query("SELECT set_config('app.actor_type', 'ai', true)");
        await expect(db.query(sql, [id])).rejects.toMatchObject({ code: "42501" });
        await db.query("ROLLBACK TO SAVEPOINT s");
      }
      // Контроль: тот же UPDATE от владельца проходит — значит, отказ выше дал именно барьер.
      expect((await db.query("UPDATE lang.lexemes SET lemma_cyrillic = 'правка' WHERE id = $1", [approved])).rowCount).toBe(1);
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("барьер стоит на каждой таблице lang.* и content.* со статусом проверки", async () => {
    const { rows } = await db.query(`
      SELECT c.table_schema || '.' || c.table_name AS t
      FROM information_schema.columns c
      JOIN information_schema.tables tb USING (table_schema, table_name)
      WHERE c.column_name = 'review_status' AND c.table_schema IN ('lang', 'content') AND tb.table_type = 'BASE TABLE'
        AND NOT EXISTS (SELECT 1 FROM pg_trigger tr WHERE tr.tgrelid = (c.table_schema || '.' || c.table_name)::regclass
                        AND tr.tgname = 'trg_ai_barrier' AND NOT tr.tgisinternal AND tr.tgenabled <> 'D')`);   // выключенный не считается
    expect(rows.map((r) => r.t)).toEqual([]);
    const count = await db.query(`SELECT count(*)::int AS n FROM information_schema.columns
      WHERE column_name = 'review_status' AND table_schema IN ('lang', 'content')`);
    expect(count.rows[0].n).toBeGreaterThanOrEqual(10);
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
