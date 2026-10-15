import { Client } from "pg";
import { migrate } from "../scripts/migrate";
import { Fixture, seed, TEST_API_URL, TEST_URL } from "./fixtures";

/**
 * Роли базы (миграция 0008, infra/db/roles.sql): то, чем раньше обходился барьер 0005, теперь
 * упирается в права. qirim_api — роль API (подключаемся ею напрямую), qirim_ai — будущий
 * AI-сервис (без входа: владелец становится ею через SET ROLE).
 */
let fx: Fixture;
let owner: Client;
let api: Client;

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  owner = new Client({ connectionString: TEST_URL });
  await owner.connect();
  api = new Client({ connectionString: TEST_API_URL });
  await api.connect();
});

afterAll(async () => {
  await api?.end();
  await owner?.end();
});

const denied = { code: "42501" };          // insufficient_privilege
const notOwner = { code: "42501" };        // «должен быть владельцем таблицы» — тот же код

describe("qirim_api — роль API", () => {
  it("работает не от владельца и без особых прав", async () => {
    const r = (await api.query(
      "SELECT current_user AS u, rolsuper, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = current_user")).rows[0];
    expect(r).toEqual({ u: "qirim_api", rolsuper: false, rolcreaterole: false, rolbypassrls: false });
  });

  it.each([
    ["выключить триггер-барьер", "ALTER TABLE lang.lexemes DISABLE TRIGGER trg_ai_barrier"],
    ["удалить триггер", "DROP TRIGGER trg_ai_barrier ON lang.senses"],
    ["переписать функцию барьера", "CREATE OR REPLACE FUNCTION ops.approving_actor() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'"],
    ["поднять себе роль сотрудника", "UPDATE learn.users SET role = 'reviewer'"],
    ["завести сотрудника", "INSERT INTO learn.users(email, display_name, role) VALUES ('x@y.z', 'x', 'owner')"],
    ["стереть словарь", "TRUNCATE lang.lexemes CASCADE"],
    ["удалить слово", "DELETE FROM lang.lexemes"],
    ["переписать запись источника", "UPDATE src.source_entries SET body_raw = 'подмена'"],
    ["подправить журнал правок", "UPDATE ops.revisions SET actor_type = 'human'"],
    ["отключить триггеры на сеанс", "SET session_replication_role = replica"],
  ])("нельзя: %s", async (_name, sql) => {
    await expect(api.query(sql)).rejects.toMatchObject(sql.startsWith("ALTER") || sql.startsWith("DROP") ? notOwner : denied);
  });

  it("а утвердить даже от своего имени нельзя без сотрудника-проверяющего — барьер 0005 по-прежнему стоит", async () => {
    await api.query("BEGIN");
    try {
      await api.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [fx.users.author.id]);
      await expect(api.query(
        "INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'роль', 'word', 'approved')"))
        .rejects.toMatchObject(denied);
    } finally {
      await api.query("ROLLBACK");
    }
  });
});

describe("qirim_ai — будущий AI-сервис", () => {
  /** Действие от имени qirim_ai в транзакции владельца; всегда откатывается. */
  async function asAi(sql: string, params: unknown[] = [], actor?: string) {
    await owner.query("BEGIN");
    try {
      await owner.query("SET LOCAL ROLE qirim_ai");
      if (actor) await owner.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [actor]);
      return await owner.query(sql, params);
    } finally {
      await owner.query("ROLLBACK");
    }
  }

  it("в словарь не пишет вовсе — даже выдав себя за проверяющего", async () => {
    const reviewer = (await owner.query("SELECT id FROM learn.users WHERE role IN ('editor') LIMIT 1")).rows[0].id;
    for (const status of ["draft", "imported", "approved"]) {
      await expect(asAi(
        `INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'ai', 'word', '${status}')`,
        [], reviewer)).rejects.toMatchObject(denied);
    }
  });

  it("не видит пользователей и токены", async () => {
    await expect(asAi("SELECT email FROM learn.users")).rejects.toMatchObject(denied);
    await expect(asAi("SELECT token_hash FROM learn.refresh_tokens")).rejects.toMatchObject(denied);
  });

  it("читает словарь и источники", async () => {
    expect((await asAi("SELECT count(*) FROM src.source_entries")).rowCount).toBe(1);
    expect((await asAi("SELECT count(*) FROM lang.lexemes")).rowCount).toBe(1);
  });

  it("может только предложить — новое предложение, не одобренное", async () => {
    const ok = await asAi("INSERT INTO ops.ai_suggestions(target_table, payload) VALUES ('lang.translations', '{}') RETURNING status");
    expect(ok.rows[0].status).toBe("pending");
    await expect(asAi("INSERT INTO ops.ai_suggestions(target_table, payload, status) VALUES ('lang.translations', '{}', 'approved')"))
      .rejects.toMatchObject(denied);
    await expect(asAi("UPDATE ops.ai_suggestions SET status = 'approved'")).rejects.toMatchObject(denied);
  });
});
