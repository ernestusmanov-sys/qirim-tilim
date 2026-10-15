process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** Конструктор урока (этап 4, шаг 2): блоки, карточки слов из словаря, справочник грамматики. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
type Lesson = { status: string; blocks: Array<{ id: string; block_type: string; order: number; props: Record<string, unknown>; problems: string[] }>;
  words: Array<{ id: string; lemma: string; review_status: string; senses: Array<{ id: string; translations: string[] }> }>;
  checks: Array<{ kind: string; text: string }>; grammar: Array<{ id: string; title: string }> };
const lesson = async (): Promise<Lesson> => (await http().get(`/admin/lessons/${ids.lesson}`).set(as("author"))).body;
const add = (body: object) => http().post(`/admin/lessons/${ids.lesson}/blocks`).set(as("author")).send(body);
const patchBlock = (id: string, props: object, who = "author") => http().patch(`/admin/lesson-blocks/${id}`).set(as(who)).send({ props });

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["editor", "author"] as const) {
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email: fx.users[who].email, password: PASSWORD })).body.access_token;
  }
  const a0 = (await db.query("SELECT id FROM content.levels WHERE code = 'A0'")).rows[0].id;
  const sec = (await http().post("/admin/course/sections").set(as("author")).send({ level_id: a0, title: "Первые слова" })).body.id;
  const topic = (await http().post("/admin/course/topics").set(as("author")).send({ section_id: sec, title: "Знакомство" })).body.id;
  ids.lesson = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: "Приветствие" })).body.id;
  // Слово из очереди (как в словаре): «агъыз», импортировано, не утверждено.
  const res = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
    action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr,
      senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
  ids.lexeme = res.body.lexeme_ids[0];
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("блоки урока", () => {
  it("пустой урок — замечание «нет блоков»", async () => {
    expect((await lesson()).checks.map((c) => c.kind)).toEqual(["empty"]);
  });

  it("пустая заготовка сохраняется, но видна как незаполненная", async () => {
    const res = await add({ block_type: "text" });
    expect(res.status).toBe(201);
    ids.text = res.body.id;
    const l = await lesson();
    expect(l.blocks[0]).toMatchObject({ block_type: "text", problems: ["Пустой текст"] });
    expect(l.checks[0]).toMatchObject({ kind: "incomplete", text: "Блок 1 не заполнен: Пустой текст" });
  });

  it("заполнить, неверная схема — 400 с понятной ошибкой", async () => {
    expect((await patchBlock(ids.text, { ru: "Приветствие — мераба («здравствуй»)." })).body).toEqual({ changed: 1 });
    const bad = await add({ block_type: "example", props: { items: [{ kt: "", ru: "x" }] } });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("Нужен крымскотатарский текст");
    const table = await add({ block_type: "table", props: { columns: ["КТ", "РУ"], rows: [["мераба"]] } });
    expect(table.body.message).toMatch(/столько ячеек/);
    expect((await add({ block_type: "nope" })).status).toBe(400);
  });

  it("карточка слова — ссылка на слово; данные — из словаря; неутверждённое слово в замечаниях", async () => {
    const senses = (await db.query("SELECT id FROM lang.senses WHERE lexeme_id = $1 ORDER BY sense_order", [ids.lexeme])).rows;
    expect((await add({ block_type: "word_card", props: { lexeme_id: ids.lexeme, sense_id: "00000000-0000-0000-0000-000000000000" } })).status).toBe(400);
    const res = await add({ block_type: "word_card", props: { lexeme_id: ids.lexeme, sense_id: senses[0].id } });
    expect(res.status).toBe(201);
    ids.card = res.body.id;
    const l = await lesson();
    expect(l.words).toEqual([expect.objectContaining({ lemma: "агъыз", review_status: "imported" })]);
    expect(l.words[0].senses[0].translations.sort()).toEqual(["рот", "уста"]);
    expect(l.checks.map((c) => c.kind)).toEqual(["unapproved_word"]);
  });

  it("диалог и примеры — вставка с источником; позиция; порядок пересчитан", async () => {
    const res = await add({ block_type: "dialogue", position: 1, props: {
      turns: [{ speaker: "Хайри", kt: "Амет эниште, мерабанъыз!", ru: "Дядя Амет, здравствуйте!" }],
      source: { kind: "library", ref: "etiquette:241", label: "«Этикет», абзац 241" } } });
    expect(res.status).toBe(201);
    ids.dialogue = res.body.id;
    const l = await lesson();
    expect(l.blocks.map((b) => [b.block_type, b.order])).toEqual([["text", 1], ["dialogue", 2], ["word_card", 3]]);
    expect(l.blocks[1].props.source).toMatchObject({ label: "«Этикет», абзац 241" });
  });

  it("перестановка и удаление", async () => {
    expect((await http().post(`/admin/lesson-blocks/${ids.card}/move`).set(as("author")).send({ position: 0 })).body).toEqual({ order: 1 });
    expect((await lesson()).blocks.map((b) => b.block_type)).toEqual(["word_card", "text", "dialogue"]);
    expect((await http().delete(`/admin/lesson-blocks/${ids.dialogue}`).set(as("author"))).status).toBe(200);
    expect((await lesson()).blocks.map((b) => [b.block_type, b.order])).toEqual([["word_card", 1], ["text", 2]]);
  });

  it("правка блока проверенного урока — снова черновик; без изменений — ничего", async () => {
    await db.query("UPDATE content.lessons SET status = 'reviewed' WHERE id = $1", [ids.lesson]);
    expect((await patchBlock(ids.text, { ru: "Приветствие — мераба («здравствуй»)." })).body).toEqual({ changed: 0 });
    expect((await lesson()).status).toBe("reviewed");
    await patchBlock(ids.text, { ru: "Приветствие — мераба («здравствуй»), вежливо — мерабанъыз." });
    expect((await lesson()).status).toBe("draft");
    const revs = (await db.query(`SELECT count(*)::int AS n FROM ops.revisions WHERE entity_table = 'content.lesson_blocks'`)).rows[0].n;
    expect(revs).toBeGreaterThanOrEqual(7);
  });

  it("чужие роли не правят", async () => {
    await db.query("UPDATE learn.users SET role = 'analyst' WHERE id = $1", [fx.users.editor.id]);
    expect((await patchBlock(ids.text, { ru: "x" }, "editor")).status).toBe(403);
    await db.query("UPDATE learn.users SET role = 'editor' WHERE id = $1", [fx.users.editor.id]);
  });
});

describe("справочник грамматики и блок «правило»", () => {
  it("статья, правка, ссылка из блока, счётчик использования", async () => {
    const g = await http().post("/admin/grammar").set(as("author")).send({ title: "Вежливое обращение на «вы»",
      explanation_md: "Пояснение пишет автор.", examples: [{ kt: "Мерабанъыз!", ru: "Здравствуйте!" }] });
    expect(g.status).toBe(201);
    expect((await http().post("/admin/grammar").set(as("author")).send({ title: " " })).status).toBe(400);
    const rule = await add({ block_type: "rule", props: { grammar_topic_id: g.body.id } });
    expect(rule.status).toBe(201);
    expect((await add({ block_type: "rule", props: { grammar_topic_id: "00000000-0000-0000-0000-000000000000" } })).status).toBe(400);
    expect((await lesson()).grammar).toEqual([{ id: g.body.id, title: "Вежливое обращение на «вы»" }]);
    const list = (await http().get("/admin/grammar").set(as("author"))).body;
    expect(list[0]).toMatchObject({ title: "Вежливое обращение на «вы»", used_in: 1 });
    expect((await http().patch(`/admin/grammar/${g.body.id}`).set(as("author")).send({ title: "Обращение на «вы»", explanation_md: "", examples: [] })).body)
      .toEqual({ changed: 1 });
  });
});
