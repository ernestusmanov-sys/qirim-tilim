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

/** «Журнал решений» (этап 3, шаг 4): одна лента всех решений людей, только чтение. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
let agyz: string;
type Item = { kind: string; action: string; target: string; lemma: string | null; note: string | null; actor: string; extra: Record<string, unknown> };

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const journal = async (qs = ""): Promise<Item[]> => (await http().get(`/admin/journal?period=all${qs}`).set(as("author"))).body.items;

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const pw = await hash(PASSWORD, ARGON2_OPTIONS);
  for (const who of ["reviewer", "owner"]) {
    await db.query("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)", [`${who}@qirim.test`, pw, `Тест ${who}`, who]);
  }
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["editor", "author", "reviewer", "owner"]) {
    const email = ["reviewer", "owner"].includes(who) ? `${who}@qirim.test` : fx.users[who as "editor" | "author"].email;
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
  // Короткая история: создано в очереди → отложено → возвращено → расхождение → сведения об источнике.
  const res = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
    action: "create", note: "каркас КР", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr,
      senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
  agyz = res.body.lexeme_ids[0];
  await http().post(`/admin/review/groups/${fx.groups.withIssues}/decision`).set(as("editor")).send({ action: "postpone", note: "омонимы — позже" });
  await http().post(`/admin/dictionary/lexemes/${agyz}/review`).set(as("reviewer")).send({ action: "return", note: "значение 2 — проверить «жерло»" });
  const [c] = (await http().get(`/admin/conflicts?lexeme_id=${agyz}`).set(as("reviewer"))).body.items;
  await http().post(`/admin/conflicts/${c.id}/resolve`).set(as("reviewer")).send({ resolution: "rejected", note: "«ротовой» — прилагательное" });
  const src = (await db.query("SELECT id FROM src.sources WHERE title = 'КР тест'")).rows[0].id;
  const legal = await http().put(`/admin/sources/${src}/legal`).set(as("owner")).send({ author: "С. М. Усеинов", rights_status: "granted" });
  expect(legal.status).toBe(200);   // без redistribution_allowed — «нельзя» (NOT NULL в базе), а не 500
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("журнал решений", () => {
  it("все решения одной лентой, новые сверху, с комментариями и предметом", async () => {
    const items = await journal();
    expect(items.map((i) => [i.action, i.target])).toEqual([
      ["source", "КР тест"],
      ["conflict", "агъыз"],
      ["returned", "агъыз"],
      ["postponed", "агъа"],
      ["created", "агъыз"],
    ]);
    expect(items.find((i) => i.action === "returned")).toMatchObject({ note: "значение 2 — проверить «жерло»", actor: "Тест reviewer" });
    expect(items.find((i) => i.action === "conflict")).toMatchObject({ note: "«ротовой» — прилагательное", extra: { resolution: "rejected", rule: "unattached" } });
    expect(items.find((i) => i.action === "created")).toMatchObject({ note: "каркас КР", lemma: "агъыз" });
  });

  it("фильтры: кто, действие, слово, период", async () => {
    const reviewer = (await db.query("SELECT id FROM learn.users WHERE email = 'reviewer@qirim.test'")).rows[0].id;
    expect((await journal(`&actor=${reviewer}`)).map((i) => i.action)).toEqual(["conflict", "returned"]);
    expect((await journal("&action=postponed")).map((i) => i.target)).toEqual(["агъа"]);
    expect((await journal(`&lexeme=${agyz}`)).map((i) => i.action)).toEqual(["conflict", "returned", "created"]);
    expect((await http().get("/admin/journal?period=today").set(as("author"))).body.total).toBe(5);
    await db.query("UPDATE lang.review_actions SET created_at = now() - interval '40 days'");
    expect((await http().get("/admin/journal?period=month").set(as("author"))).body.total).toBe(4);
    expect((await http().get("/admin/journal?action=undo").set(as("author"))).status).toBe(400);
  });

  it("сотрудники для фильтра — только те, у кого есть решения", async () => {
    const res = await http().get("/admin/journal/actors").set(as("author"));
    expect(res.body.map((a: { name: string }) => a.name).sort()).toEqual([fx.users.editor.email, "Тест owner", "Тест reviewer"].sort());
  });

  it("без входа журнал недоступен", async () => {
    expect((await http().get("/admin/journal")).status).toBe(401);
  });
});
