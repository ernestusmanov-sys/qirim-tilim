process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** «Программа» (0026; решения владельца 2026-10-18): ступени, частотность, утверждает только владелец. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const http = () => request(app.getHttpServer());
const tokens: Record<string, string> = {};
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];
const ids: Record<string, string> = {};

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  ids.owner = (await one(`INSERT INTO learn.users(email, password_hash, display_name, role)
    SELECT 'owner-cur@qirim.test', password_hash, 'Владелец', 'owner' FROM learn.users WHERE email = $1 RETURNING id`, [fx.users.editor.email])).id;
  await db.query("TRUNCATE lang.word_frequency");
  await db.query(`INSERT INTO lang.word_frequency(lemma, rank, score, occurrences, text_occurrences, sources, forms) VALUES
    ('бир', 1, 100, 12519, 9000, 19, '{бир,бири}'), ('бала', 2, 90, 1886, 1500, 20, '{бала,балалар}'),
    ('эв', 3, 80, 986, 700, 17, '{эв,эвде}'), ('китап', 4, 50, 400, 300, 12, '{китап}')`);
  await db.query("BEGIN");
  await db.query("SELECT set_config('app.actor_type','human',true), set_config('app.actor_id',$1,true)", [ids.owner]);
  ids.bala = (await one("INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'бала', 'word', 'approved') RETURNING id")).id;
  ids.balaSense = (await one("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, 'approved') RETURNING id", [ids.bala])).id;
  await db.query("INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', 'ребёнок', 'primary', 'approved')", [ids.balaSense]);
  const eb = (await one("INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'эв', 'word', 'imported') RETURNING id")).id;
  ids.evSense = (await one("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, 'imported') RETURNING id", [eb])).id;
  await db.query("COMMIT");
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const [who, email] of [["editor", fx.users.editor.email], ["author", fx.users.author.email], ["owner", "owner-cur@qirim.test"]]) {
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("план ступеней", () => {
  it("автор предлагает слово; слово словаря и значение подставляются сами; повтор — 409", async () => {
    const r = await http().post("/admin/curriculum/words").set(as("author")).send({ lemma: "Бала", tier: 1, topic: "Семья" });
    expect(r.status).toBe(201);
    ids.planBala = r.body.id;
    const row = await one("SELECT status, origin, lexeme_id, sense_id, position FROM content.vocab_plan WHERE id = $1", [ids.planBala]);
    expect(row).toMatchObject({ status: "proposed", origin: "manual", lexeme_id: ids.bala, sense_id: ids.balaSense, position: 2 });
    expect((await http().post("/admin/curriculum/words").set(as("editor")).send({ lemma: "бала", tier: 2 })).status).toBe(409);
    expect((await http().post("/admin/curriculum/words").set(as("author")).send({ lemma: "эв", tier: 1 })).status).toBe(201);
    expect((await http().post("/admin/curriculum/words").set(as("author")).send({ lemma: "бир", tier: 1 })).status).toBe(201);
  });

  it("список: частотность, статус в словаре, значения; фильтр «нет в словаре»", async () => {
    const r = await http().get("/admin/curriculum/words?tier=1").set(as("editor"));
    expect(r.body.items.map((x: { lemma: string }) => x.lemma)).toEqual(["бир", "бала", "эв"]);   // по частотности
    const bala = r.body.items.find((x: { lemma: string }) => x.lemma === "бала");
    expect(bala).toMatchObject({ rank: 2, sources: 20, lexeme_status: "approved", senses: [expect.objectContaining({ ru: "ребёнок" })] });
    const none = await http().get("/admin/curriculum/words?dict=none").set(as("editor"));
    expect(none.body.items.map((x: { lemma: string }) => x.lemma)).toEqual(["бир"]);   // словом словаря ещё не стало
  });

  it("кандидаты — частые слова не из плана", async () => {
    const r = await http().get("/admin/curriculum/candidates").set(as("author"));
    expect(r.body.map((x: { lemma: string }) => x.lemma)).toEqual(["китап"]);
  });

  it("значение — только своего слова", async () => {
    expect((await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("author")).send({ sense_id: ids.evSense })).status).toBe(400);
  });

  it("утверждает только владелец — API и барьер базы", async () => {
    expect((await http().post("/admin/curriculum/approve").set(as("author")).send({ ids: [ids.planBala] })).status).toBe(403);
    expect((await http().post("/admin/curriculum/approve").set(as("editor")).send({ ids: [ids.planBala] })).status).toBe(403);
    // В обход API: от qirim_api с редактором в роли утверждающего — отказ базы.
    const api = new Client({ connectionString: TEST_API_URL });
    await api.connect();
    try {
      await api.query("BEGIN");
      await api.query("SELECT set_config('app.actor_type','human',true), set_config('app.actor_id',$1,true)", [fx.users.editor.id]);
      await expect(api.query("UPDATE content.vocab_plan SET status = 'approved', decided_by = $2 WHERE id = $1", [ids.planBala, fx.users.editor.id]))
        .rejects.toMatchObject({ code: "42501" });
      await api.query("ROLLBACK");
    } finally {
      await api.end();
    }
    const r = await http().post("/admin/curriculum/approve").set(as("owner")).send({ ids: [ids.planBala] });
    expect(r.body).toEqual({ approved: 1, skipped: 0 });
    expect((await one("SELECT status, decided_by FROM content.vocab_plan WHERE id = $1", [ids.planBala]))).toEqual({ status: "approved", decided_by: ids.owner });
  });

  it("утверждённое меняет только владелец: статус, ступень, значение; тему — все; барьер базы — тоже", async () => {
    expect((await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("editor")).send({ status: "removed" })).status).toBe(403);
    expect((await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("editor")).send({ status: "proposed" })).status).toBe(403);
    expect((await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("author")).send({ tier: 2 })).status).toBe(403);
    expect((await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("author")).send({ topic: "Семья и дом" })).status).toBe(200);
    expect((await one("SELECT status, topic FROM content.vocab_plan WHERE id = $1", [ids.planBala]))).toEqual({ status: "approved", topic: "Семья и дом" });
    // В обход API: редактор снимает утверждение — отказ базы.
    const api = new Client({ connectionString: TEST_API_URL });
    await api.connect();
    try {
      await api.query("BEGIN");
      await api.query("SELECT set_config('app.actor_type','human',true), set_config('app.actor_id',$1,true)", [fx.users.editor.id]);
      await expect(api.query("UPDATE content.vocab_plan SET status = 'proposed' WHERE id = $1", [ids.planBala])).rejects.toMatchObject({ code: "42501" });
      await api.query("ROLLBACK");
      await api.query("BEGIN");
      await api.query("SELECT set_config('app.actor_type','human',true), set_config('app.actor_id',$1,true)", [fx.users.editor.id]);
      await expect(api.query("UPDATE content.vocab_plan SET tier = 3 WHERE id = $1", [ids.planBala])).rejects.toMatchObject({ code: "42501" });
      await api.query("ROLLBACK");
    } finally {
      await api.end();
    }
    // Владелец переносит в другую ступень — слово снова «предложено», его утверждают заново.
    await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("owner")).send({ tier: 2 });
    expect((await one("SELECT status, tier, decided_by FROM content.vocab_plan WHERE id = $1", [ids.planBala]))).toEqual({ status: "proposed", tier: 2, decided_by: null });
    await http().post("/admin/curriculum/approve").set(as("owner")).send({ ids: [ids.planBala] });
    expect((await http().patch(`/admin/curriculum/words/${ids.planBala}`).set(as("owner")).send({ status: "removed" })).status).toBe(200);
  });

  it("сводка по ступеням: цель, сколько в плане, утверждено, статусы в словаре", async () => {
    const r = await http().get("/admin/curriculum/summary").set(as("editor"));
    const t1 = r.body.tiers.find((t: { tier: number }) => t.tier === 1);
    expect(t1).toMatchObject({ total: 2, target: 100, approved: 0, dictionary: { none: 1, imported: 1, verified: 0, approved: 0 } });
    expect(r.body.tiers.map((t: { target: number }) => t.target)).toEqual([100, 200, 300, 400, 1000, 3000]);
    const audit = (await one("SELECT count(*)::int AS n FROM ops.admin_audit WHERE target_table = 'content.vocab_plan'")).n;
    expect(audit).toBeGreaterThanOrEqual(6);
  });
});
