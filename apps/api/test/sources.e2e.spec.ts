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

describe("утвердить импорт источника целиком (0029)", () => {
  const ids: Record<string, string> = {};
  const status = async (table: string, id: string) => (await one(`SELECT review_status FROM ${table} WHERE id = $1`, [id])).review_status;

  beforeAll(async () => {
    ids.src = (await one(`INSERT INTO src.sources(title, kind, direction, content_type)
      VALUES ('КРУ тест', 'owner_dictionary', 'multilingual', 'general_dictionary') RETURNING id`)).id;
    const f = (await one(`INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, edition_role)
      VALUES ($1, 'kru.db', 'kru', 'sqlite', 'dictionary.db', 'primary') RETURNING id`, [ids.src])).id;
    ids.batch = (await one("INSERT INTO src.import_batches(source_file_id, status) VALUES ($1, 'preview_ready') RETURNING id", [f])).id;
    const entry = async (head: string) => (await one(`INSERT INTO src.source_entries(import_batch_id, ordinal, headword_raw, body_raw,
      headword_spans, body_spans, parse_status) VALUES ($1, 1, $2, $2, '[]', '[]', 'auto_parsed') RETURNING id`, [ids.batch, head])).id;
    const word = async (lemma: string) => {
      const se = await entry(lemma);
      const id = (await one("INSERT INTO lang.lexemes(language, lemma_cyrillic, review_status) VALUES ('kt', $1, 'imported') RETURNING id", [lemma])).id;
      const sense = (await one("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, 'imported') RETURNING id", [id])).id;
      await db.query(`INSERT INTO lang.attestations(source_id, source_entry_id, lexeme_id) VALUES ($1, $2, $3)`, [ids.src, se, id]);
      await db.query(`INSERT INTO lang.attestations(source_id, source_entry_id, sense_id) VALUES ($1, $2, $3)`, [ids.src, se, sense]);
      await db.query("INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', $2, 'primary', 'imported')", [sense, `${lemma}-ru`]);
      return { id, sense, se };
    };
    const ev = await word("эв");
    Object.assign(ids, { ev: ev.id, evSense: ev.sense });
    ids.evVariant = (await one("INSERT INTO lang.lexeme_variants(lexeme_id, text, variant_kind, review_status) VALUES ($1, 'уй', 'dialect', 'imported') RETURNING id", [ev.id])).id;
    await db.query("INSERT INTO lang.attestations(source_id, source_entry_id, variant_id) VALUES ($1, $2, $3)", [ids.src, ev.se, ids.evVariant]);
    ids.ui = (await word("уй")).id;
    await db.query("INSERT INTO lang.lexeme_relations(from_lexeme_id, to_lexeme_id, relation, review_status) VALUES ($1, $2, 'see', 'imported')", [ids.ui, ids.ev]);
    ids.disputed = (await word("бала")).id;
    await db.query("INSERT INTO lang.conflicts(lexeme_id, description) VALUES ($1, 'две статьи')", [ids.disputed]);
    // Слово, которое редактор поправил после импорта, — только обычным путём (проверено → утверждено).
    ids.edited = (await word("китап")).id;
    await db.query("INSERT INTO lang.review_actions(lexeme_id, action, actor_id) VALUES ($1, 'edit', $2)", [ids.edited, fx.users.editor.id]);
    // Значение того же слова из другого источника — не утверждается вместе с этим.
    ids.foreignSense = (await one("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 2, 'imported') RETURNING id", [ids.ev])).id;
  });

  it("не владелец — 403; не то заглавие — 400; не словарь владельца — 400", async () => {
    for (const who of ["reviewer", "editor"]) {
      expect((await http().post(`/admin/sources/${ids.src}/approve-import`).set(as(who)).send({ confirm_title: "КРУ тест" })).status).toBe(403);
    }
    expect((await http().post(`/admin/sources/${ids.src}/approve-import`).set(as("owner")).send({ confirm_title: "КРУ" })).status).toBe(400);
    await db.query("UPDATE src.sources SET kind = 'secondary_db' WHERE id = $1", [ids.src]);
    expect((await http().post(`/admin/sources/${ids.src}/approve-import`).set(as("owner")).send({ confirm_title: "КРУ тест" })).status).toBe(400);
    await db.query("UPDATE src.sources SET kind = 'owner_dictionary' WHERE id = $1", [ids.src]);
    expect(await status("lang.lexemes", ids.ev)).toBe("imported");
  });

  it("список показывает, сколько слов ждут утверждения", async () => {
    const res = await http().get("/admin/sources").set(as("owner"));
    expect(res.body.items.find((s: { id: string }) => s.id === ids.src)).toMatchObject({ kind: "owner_dictionary", imported_lexemes: 4 });
  });

  it("владелец утверждает частями; расхождение и чужое значение остаются; отсылка — когда утверждены оба слова", async () => {
    const first = await http().post(`/admin/sources/${ids.src}/approve-import`).set(as("owner")).send({ confirm_title: "КРУ тест", limit: 1 });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ lexemes: 1, remaining: 1, held: 2 });
    const rest = await http().post(`/admin/sources/${ids.src}/approve-import`).set(as("owner")).send({ confirm_title: "КРУ тест" });
    expect(rest.body).toMatchObject({ lexemes: 1, remaining: 0, held: 2, relations: 1 });
    for (const id of [ids.ev, ids.ui]) expect(await status("lang.lexemes", id)).toBe("approved");
    expect(await status("lang.senses", ids.evSense)).toBe("approved");
    expect(await status("lang.lexeme_variants", ids.evVariant)).toBe("approved");
    expect(await status("lang.senses", ids.foreignSense)).toBe("imported");
    expect(await status("lang.lexemes", ids.disputed)).toBe("imported");
    expect(await status("lang.lexemes", ids.edited)).toBe("imported");
    expect((await one("SELECT review_status FROM lang.lexeme_relations WHERE from_lexeme_id = $1", [ids.ui])).review_status).toBe("approved");
    expect((await one("SELECT count(*)::int AS n FROM lang.translations t JOIN lang.senses s ON s.id = t.sense_id WHERE s.lexeme_id = ANY($1::uuid[]) AND t.review_status = 'approved'",
      [[ids.ev, ids.ui]])).n).toBe(2);
    const log = await one("SELECT count(*)::int AS n, min(note) AS note FROM lang.review_actions WHERE action = 'approve' AND in_batch AND lexeme_id = ANY($1::uuid[])", [[ids.ev, ids.ui]]);
    expect(log.n).toBe(2);
    expect(log.note).toContain("КРУ тест");
    expect((await one("SELECT status FROM src.import_batches WHERE id = $1", [ids.batch])).status).toBe("confirmed");
    expect((await one("SELECT count(*)::int AS n FROM ops.admin_audit WHERE action = 'source.approve_import'")).n).toBe(2);
    const again = await http().post(`/admin/sources/${ids.src}/approve-import`).set(as("owner")).send({ confirm_title: "КРУ тест" });
    expect(again.body).toMatchObject({ lexemes: 0, remaining: 0 });
  });
});
