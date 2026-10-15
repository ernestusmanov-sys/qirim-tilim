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

/** «Источники» и режим «Источник» (этап 3, шаг 2; ТЗ, разделы 33, 44). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
type Src = { id: string; title: string; entries: number; files: Array<{ name: string }>; rights_status: string; author: string | null };

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const pw = await hash(PASSWORD, ARGON2_OPTIONS);
  for (const who of ["reviewer", "owner"]) {
    await db.query("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)", [`${who}@qirim.test`, pw, who, who]);
  }
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["editor", "author", "reviewer", "owner"]) {
    const email = ["reviewer", "owner"].includes(who) ? `${who}@qirim.test` : fx.users[who as "editor" | "author"].email;
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

const legal = { author: "С. М. Усеинов", year: 2012, publisher: null, rights_status: "granted",
  license_note: "Права на архив — решение владельца 5", redistribution_allowed: false, notes: null };

describe("источники", () => {
  it("список: записи, файлы, права", async () => {
    const res = await http().get("/admin/sources").set(as("author"));
    expect(res.status).toBe(200);
    const kr = (res.body.items as Src[]).find((s) => s.title === "КР тест")!;
    expect(kr).toMatchObject({ entries: 1, rights_status: "unknown", author: null });
    expect(kr.files.map((f) => f.name)).toEqual(["kr.docx"]);
  });

  it("сведения заполняет только владелец; правка — в ревизиях; без изменений — ничего", async () => {
    const id = (await one("SELECT id FROM src.sources WHERE title = 'КР тест'")).id;
    expect((await http().put(`/admin/sources/${id}/legal`).set(as("reviewer")).send(legal)).status).toBe(403);
    expect((await http().put(`/admin/sources/${id}/legal`).set(as("owner")).send({ ...legal, rights_status: "maybe" })).status).toBe(400);
    const res = await http().put(`/admin/sources/${id}/legal`).set(as("owner")).send(legal);
    expect(res.body).toEqual({ changed: 4 });   // автор, год, права, примечание; redistribution_allowed и так false
    expect(await one("SELECT author, year, rights_status, legal_updated_by IS NOT NULL AS by FROM src.sources WHERE id = $1", [id]))
      .toEqual({ author: "С. М. Усеинов", year: 2012, rights_status: "granted", by: true });
    expect((await one("SELECT new_value FROM ops.revisions WHERE entity_table = 'src.sources' AND entity_id = $1", [id])).new_value)
      .toMatchObject({ author: "С. М. Усеинов", rights_status: "granted" });
    expect((await http().put(`/admin/sources/${id}/legal`).set(as("owner")).send(legal)).body).toEqual({ changed: 0 });
  });

  it("в базе от роли API сведения меняет только владелец", async () => {
    const reviewerId = (await one("SELECT id FROM learn.users WHERE email = 'reviewer@qirim.test'")).id;
    const api = new Client({ connectionString: TEST_API_URL });
    await api.connect();
    try {
      await api.query("BEGIN");
      await api.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [reviewerId]);
      await expect(api.query("UPDATE src.sources SET author = 'x'")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await api.query("ROLLBACK");
      await api.end();
    }
    // Записи источников роль API не меняет вовсе (правило 5).
    await expect(db.query("SET ROLE qirim_api; UPDATE src.source_entries SET body_raw = 'x'")).rejects.toMatchObject({ code: "42501" });
    await db.query("RESET ROLE");
  });
});

describe("режим «Источник»", () => {
  it("запись с оформлением, соседи, файл и редакция; слова со ссылкой на неё", async () => {
    await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
      action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr,
        senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
    const kr = await http().get(`/admin/source-entries/${fx.entries.kr}`).set(as("author"));
    expect(kr.status).toBe(200);
    expect(kr.body).toMatchObject({ headword_raw: "агъыз", location: "абзац 456", file: "kr.docx", source: "КР тест" });
    expect(kr.body.lexemes).toEqual([expect.objectContaining({ lemma: "агъыз", level: "lexeme" })]);
    const rk = await http().get(`/admin/source-entries/${fx.entries.rkRot}`).set(as("author"));
    expect(rk.body.neighbours.map((n: { headword_raw: string }) => n.headword_raw).sort()).toEqual(["дуло", "рот", "ротов/ой"]);
    expect(rk.body.lexemes).toEqual([expect.objectContaining({ lemma: "агъыз", level: "sense", sense_order: 1 })]);
    expect((await http().get("/admin/source-entries/00000000-0000-0000-0000-000000000000").set(as("author"))).status).toBe(404);
  });
});
