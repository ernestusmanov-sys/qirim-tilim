process.env.NODE_ENV = "test";
import { hash } from "@node-rs/argon2";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { ARGON2_OPTIONS } from "../src/auth/roles";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** «Словарь»: проверка и утверждение (этап 3, шаг 1; решения владельца 2026-10-15). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const review = (who: string, lexeme: string, body: object) =>
  http().post(`/admin/dictionary/lexemes/${lexeme}/review`).set(as(who)).send(body);

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const pw = await hash(PASSWORD, ARGON2_OPTIONS);
  for (const [who, role] of [["reviewer", "reviewer"], ["owner", "owner"]]) {
    await db.query("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)",
      [`${who}@qirim.test`, pw, who, role]);
  }
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["editor", "author", "reviewer", "owner"]) {
    const email = ["reviewer", "owner"].includes(who) ? `${who}@qirim.test` : fx.users[who as "editor" | "author"].email;
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
  // Слова: «агъланмакъ» и «агъыз» создаёт редактор, «агъач» — сам проверяющий (для правила четырёх глаз).
  const batch = (who: string, group: string) => http().post("/admin/review/batch-confirm").set(as(who)).send({ group_ids: [group] });
  ids.clean = (await batch("editor", fx.groups.clean)).body.results[0].lexeme_ids[0];
  ids.own = (await batch("reviewer", fx.groups.existing)).body.results[0].lexeme_ids[0];
  const agyz = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
    action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr, variants: [{ text: "авыз", kind: "dialect" }],
      senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
  ids.agyz = agyz.body.lexeme_ids[0];
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("проверка", () => {
  it("редактор и автор проверить не могут", async () => {
    expect((await review("editor", ids.clean, { action: "verify" })).status).toBe(403);
    expect((await review("author", ids.clean, { action: "verify" })).status).toBe(403);
  });

  it("проверяющий: слово, значения, переводы, варианты → «проверено», с ревизиями и журналом", async () => {
    const res = await review("reviewer", ids.agyz, { action: "verify", note: "сверено с КР" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("verified");
    const st = await one(`SELECT
      (SELECT array_agg(DISTINCT review_status) FROM lang.senses WHERE lexeme_id = $1) AS senses,
      (SELECT array_agg(DISTINCT t.review_status) FROM lang.translations t JOIN lang.senses s ON s.id = t.sense_id WHERE s.lexeme_id = $1) AS tr,
      (SELECT array_agg(DISTINCT review_status) FROM lang.lexeme_variants WHERE lexeme_id = $1) AS vars`, [ids.agyz]);
    expect(st).toEqual({ senses: ["verified"], tr: ["verified"], vars: ["verified"] });
    expect(await one("SELECT action, note FROM lang.review_actions WHERE lexeme_id = $1", [ids.agyz]))
      .toEqual({ action: "verify", note: "сверено с КР" });
    // слово + 2 значения + 4 перевода + 1 вариант
    expect(Number((await one(`SELECT count(*) FROM ops.revisions WHERE new_value->>'review_status' = 'verified'
      AND actor_type = 'human'`)).count)).toBe(8);
  });

  it("четыре глаза: своё решение не проверить — ни через API, ни прямо в базе", async () => {
    const res = await review("reviewer", ids.own, { action: "verify" });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/решение принимали вы/);
    const card = await http().get(`/admin/dictionary/lexemes/${ids.own}`).set(as("reviewer"));
    expect(card.body.can).toMatchObject({ verify: false, own_decision: true });
    const reviewerId = (await one("SELECT id FROM learn.users WHERE email = 'reviewer@qirim.test'")).id;
    const api = new Client({ connectionString: TEST_API_URL });
    await api.connect();
    try {
      await api.query("BEGIN");
      await api.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewerId]);
      await expect(api.query("UPDATE lang.lexemes SET review_status = 'verified' WHERE id = $1", [ids.own]))
        .rejects.toMatchObject({ code: "42501" });
    } finally {
      await api.query("ROLLBACK");
      await api.end();
    }
  });
});

describe("возврат на доработку", () => {
  it("без комментария — нельзя", async () => {
    const res = await review("reviewer", ids.agyz, { action: "return", note: " " });
    expect(res.status).toBe(400);
  });

  it("вернуть одно значение: оно и слово — «требует проверки», остальное снова «импортировано»", async () => {
    const senses = (await db.query("SELECT id, sense_order FROM lang.senses WHERE lexeme_id = $1 ORDER BY sense_order", [ids.agyz])).rows;
    const res = await review("reviewer", ids.agyz, { action: "return", note: "значение 2: «жерло» — проверить", sense_ids: [senses[1].id] });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("needs_review");
    const st = (await db.query("SELECT sense_order, review_status FROM lang.senses WHERE lexeme_id = $1 ORDER BY 1", [ids.agyz])).rows;
    expect(st).toEqual([{ sense_order: 1, review_status: "imported" }, { sense_order: 2, review_status: "needs_review" }]);
    expect((await review("reviewer", ids.agyz, { action: "verify" })).status).toBe(409);
    const foreign = await review("reviewer", ids.clean, { action: "return", note: "x", sense_ids: [senses[0].id] });
    expect(foreign.status).toBe(400);
  });
});

describe("утверждение", () => {
  it("проверяющий не утверждает; владелец — только проверенное", async () => {
    expect((await review("reviewer", ids.clean, { action: "approve" })).status).toBe(403);
    expect((await review("owner", ids.clean, { action: "approve" })).status).toBe(409);       // ещё «импортировано»
    expect((await review("reviewer", ids.clean, { action: "verify" })).status).toBe(200);
    const res = await review("owner", ids.clean, { action: "approve" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("approved");
    expect(await one(`SELECT (SELECT array_agg(DISTINCT review_status) FROM lang.senses WHERE lexeme_id = $1) AS s`, [ids.clean]))
      .toEqual({ s: ["approved"] });
  });

  it("в базе «утверждено» может поставить только владелец", async () => {
    const reviewerId = (await one("SELECT id FROM learn.users WHERE email = 'reviewer@qirim.test'")).id;
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewerId]);
      await expect(db.query(
        "INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'тест', 'word', 'approved')"))
        .rejects.toMatchObject({ code: "42501", message: "Утверждает только владелец" });
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("открытое расхождение не даёт утвердить — ни по одному, ни пакетом", async () => {
    expect((await review("owner", ids.own, { action: "verify" })).status).toBe(200);    // владелец не принимал решение
    await db.query("INSERT INTO lang.conflicts(lexeme_id, description) VALUES ($1, 'тест')", [ids.own]);
    const single = await review("owner", ids.own, { action: "approve" });
    expect(single.status).toBe(409);
    expect(single.body.message).toMatch(/расхождения: 1/);
    const batch = await http().post("/admin/dictionary/batch-approve").set(as("owner")).send({ lexeme_ids: [ids.own, ids.clean] });
    expect(batch.body).toMatchObject({ approved: 0, failed: 2 });
    expect((await http().post("/admin/dictionary/batch-approve").set(as("reviewer")).send({ lexeme_ids: [ids.own] })).status).toBe(403);
    await db.query("UPDATE lang.conflicts SET status = 'resolved' WHERE lexeme_id = $1", [ids.own]);
    const ok = await http().post("/admin/dictionary/batch-approve").set(as("owner")).send({ lexeme_ids: [ids.own] });
    expect(ok.body).toMatchObject({ approved: 1, failed: 0 });
    expect((await one("SELECT in_batch FROM lang.review_actions WHERE lexeme_id = $1 AND action = 'approve'", [ids.own])).in_batch).toBe(true);
  });
});

describe("список и карточка", () => {
  it("сводка по статусам и фильтры", async () => {
    const summary = await http().get("/admin/dictionary/summary").set(as("author"));
    expect(summary.body).toMatchObject({ approved: 2, needs_review: 1, imported: 0, verified: 0 });
    const byTranslation = await http().get("/admin/dictionary/lexemes?status=all&q=дуло").set(as("author"));
    expect(byTranslation.body.items.map((l: { lemma: string }) => l.lemma)).toEqual(["агъыз"]);
    const returned = await http().get("/admin/dictionary/lexemes?status=needs_review").set(as("author"));
    expect(returned.body.items[0]).toMatchObject({ lemma: "агъыз", returned_senses: 1, sense_count: 2, sources: ["KR", "RK"] });
    expect(returned.body.items[0].decided.by).toBe(fx.users.editor.email);
    const byRk = await http().get("/admin/dictionary/lexemes?status=all&source=RK").set(as("author"));
    expect(byRk.body.items.map((l: { lemma: string }) => l.lemma)).toEqual(["агъыз"]);
  });

  it("карточка: значения, свидетельства, история проверки и правок", async () => {
    const res = await http().get(`/admin/dictionary/lexemes/${ids.agyz}`).set(as("reviewer"));
    expect(res.status).toBe(200);
    expect(res.body.senses.map((s: { review_status: string }) => s.review_status)).toEqual(["imported", "needs_review"]);
    expect(res.body.reviews.map((r: { action: string }) => r.action)).toEqual(["verify", "return"]);
    expect(res.body.attestations.map((a: { src: string }) => a.src).sort()).toEqual(["KR", "RK", "RK"]);
    expect(res.body.revisions.length).toBeGreaterThan(8);
    expect(res.body.can).toMatchObject({ verify: false, return: false, approve: false });
  });
});
