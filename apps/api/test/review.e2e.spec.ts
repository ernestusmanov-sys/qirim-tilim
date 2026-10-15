process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;   // приложение — с правами qirim_api

let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};

async function login(email: string, password = PASSWORD) {
  return request(app.getHttpServer()).post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password });
}
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  for (const who of ["editor", "author"] as const) tokens[who] = (await login(fx.users[who].email)).body.access_token;
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("вход сотрудника", () => {
  it("неверный пароль и несуществующий адрес — одинаковый ответ 401", async () => {
    const wrong = await login(fx.users.editor.email, "nope");
    const missing = await login("nobody@qirim.test");
    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(wrong.body.message).toBe(missing.body.message);
  });

  it("ученик в админку не входит", async () => {
    expect((await login(fx.users.learner.email)).status).toBe(401);
  });

  it("без токена — 401", async () => {
    expect((await request(app.getHttpServer()).get("/admin/review/summary")).status).toBe(401);
  });
});

describe("очередь и карточка", () => {
  it("список уровня А с фильтром по букве и поиском по переводу", async () => {
    const res = await request(app.getHttpServer()).get("/admin/review/groups?tier=A&letter=а").set(as("author"));
    expect(res.status).toBe(200);
    expect(res.body.items.map((g: { group_key: string }) => g.group_key)).toEqual(["агъа", "агъланмакъ", "агъыз"]);
    const byRu = await request(app.getHttpServer()).get("/admin/review/groups?q=дуло").set(as("author"));
    expect(byRu.body.items.map((g: { group_key: string }) => g.group_key)).toContain("агъыз");
    const clean = await request(app.getHttpServer()).get("/admin/review/groups?clean=true&tier=A").set(as("author"));
    expect(clean.body.items.map((g: { group_key: string }) => g.group_key)).toEqual(["агъланмакъ"]);
  });

  it("карточка отдаёт предложение и записи источников", async () => {
    const res = await request(app.getHttpServer()).get(`/admin/review/groups/${fx.groups.agyz}`).set(as("author"));
    expect(res.status).toBe(200);
    expect(res.body.proposal.lexemes[0].senses).toHaveLength(2);
    expect(res.body.entries.map((e: { location: string }) => e.location).sort())
      .toEqual(["абзац 2130", "абзац 456", "абзац 822", "абзац 823"]);
  });

  it("автор читает, но решать не может (05-security.md)", async () => {
    const res = await request(app.getHttpServer()).post(`/admin/review/groups/${fx.groups.agyz}/decision`)
      .set(as("author")).send({ action: "postpone" });
    expect(res.status).toBe(403);
  });
});

describe("решения", () => {
  it("свидетельство не из этой группы — 400, ничего не записано", async () => {
    const res = await request(app.getHttpServer()).post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor"))
      .send({ action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word",
        senses: [{ ru: ["рот"], attestations: [fx.candidates.foreign] }] }] });
    expect(res.status).toBe(400);
    expect(Number((await one("SELECT count(*) FROM lang.lexemes")).count)).toBe(0);
  });

  it("создать: слово, варианты, значения, переводы, свидетельства, журнал — одной транзакцией", async () => {
    const res = await request(app.getHttpServer()).post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor"))
      .send({ action: "create", note: "проверено по КР", lexemes: [{
        lemma: "агъыз", lexeme_kind: "word", grammar_note: "агъзы", source_entry: fx.entries.kr,
        variants: [{ text: "авыз", kind: "dialect" }],
        senses: [
          { ru: ["рот", "уста"], attestations: [fx.candidates.rkRot, fx.candidates.rkRotovoy] },
          { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] },
        ] }] });
    expect(res.status).toBe(200);
    const [lexemeId] = res.body.lexeme_ids;
    const lx = await one("SELECT lemma_cyrillic, review_status, grammar_note FROM lang.lexemes WHERE id = $1", [lexemeId]);
    expect(lx).toEqual({ lemma_cyrillic: "агъыз", review_status: "imported", grammar_note: "агъзы" });
    const senses = (await db.query(
      `SELECT s.sense_order, array_agg(t.text ORDER BY t.kind DESC, t.text) AS ru FROM lang.senses s
       JOIN lang.translations t ON t.sense_id = s.id WHERE s.lexeme_id = $1 GROUP BY s.sense_order ORDER BY 1`, [lexemeId])).rows;
    expect(senses).toEqual([{ sense_order: 1, ru: ["рот", "уста"] }, { sense_order: 2, ru: ["дуло", "жерло"] }]);
    expect(await one("SELECT text, variant_kind FROM lang.lexeme_variants WHERE lexeme_id = $1", [lexemeId]))
      .toEqual({ text: "авыз", variant_kind: "dialect" });
    // свидетельства: статья КР у слова + 3 статьи РК у значений
    expect(Number((await one("SELECT count(*) FROM lang.attestations")).count)).toBe(4);
    expect(Number((await one("SELECT count(*) FROM src.lexeme_candidates WHERE resolution_status = 'created_new'")).count)).toBe(4);
    expect((await one("SELECT status FROM src.review_groups WHERE id = $1", [fx.groups.agyz])).status).toBe("decided");
    const rev = await one("SELECT count(*), bool_and(actor_type = 'human') AS human FROM ops.revisions");
    expect(Number(rev.count)).toBe(1 + 1 + 2 + 4);            // слово, вариант, 2 значения, 4 перевода
    expect(rev.human).toBe(true);
    expect((await one("SELECT note, in_batch FROM src.review_decisions WHERE group_id = $1", [fx.groups.agyz])))
      .toEqual({ note: "проверено по КР", in_batch: false });
  });

  it("повторное решение по той же группе — 409", async () => {
    const res = await request(app.getHttpServer()).post(`/admin/review/groups/${fx.groups.agyz}/decision`)
      .set(as("editor")).send({ action: "reject" });
    expect(res.status).toBe(409);
  });

  it("то же слово второй раз — 409 с id существующего; объединение дописывает значения в конец", async () => {
    const dup = await request(app.getHttpServer()).post(`/admin/review/groups/${fx.groups.existing}/decision`).set(as("editor"))
      .send({ action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", senses: [{ ru: ["дерево"] }] }] });
    expect(dup.status).toBe(409);
    const existingId = dup.body.existing_lexeme_id;
    expect(existingId).toBeTruthy();
    const merge = await request(app.getHttpServer()).post(`/admin/review/groups/${fx.groups.existing}/decision`).set(as("editor"))
      .send({ action: "merge", target_lexeme_id: existingId, senses: [{ ru: ["лезвие"] }] });
    expect(merge.status).toBe(200);
    expect((await one("SELECT max(sense_order) AS m FROM lang.senses WHERE lexeme_id = $1", [existingId])).m).toBe(3);
  });

  it("пакет: чистая группа подтверждается, группа с замечаниями — нет", async () => {
    const res = await request(app.getHttpServer()).post("/admin/review/batch-confirm").set(as("editor"))
      .send({ group_ids: [fx.groups.clean, fx.groups.withIssues] });
    expect(res.status).toBe(200);
    expect(res.body.confirmed).toBe(1);
    expect(res.body.results.find((r: { group_id: string }) => r.group_id === fx.groups.withIssues).error).toMatch(/замечания/);
    expect((await one("SELECT in_batch FROM src.review_decisions WHERE group_id = $1", [fx.groups.clean])).in_batch).toBe(true);
    expect((await one("SELECT status FROM src.review_groups WHERE id = $1", [fx.groups.withIssues])).status).toBe("pending");
  });

  it("отложить, затем отклонить: кандидаты получают статус rejected", async () => {
    const url = `/admin/review/groups/${fx.groups.withIssues}/decision`;
    expect((await request(app.getHttpServer()).post(url).set(as("editor")).send({ action: "postpone" })).body.status).toBe("postponed");
    expect((await request(app.getHttpServer()).post(url).set(as("editor")).send({ action: "reject", note: "омонимы — позже" })).body.status)
      .toBe("rejected");
  });

  it("поиск слова для объединения", async () => {
    const res = await request(app.getHttpServer()).get("/admin/lexemes?q=агъ").set(as("author"));
    expect(res.body.map((l: { lemma: string }) => l.lemma)).toEqual(expect.arrayContaining(["агъыз", "агъланмакъ"]));
  });
});
