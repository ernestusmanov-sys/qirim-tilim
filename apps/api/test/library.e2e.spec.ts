process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { splitTurns } from "../src/library/library.service";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** Библиотека материалов (этап 4, шаг 3): поиск по материалам владельца и вставка в урок. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  // Настоящие тексты, как их загрузил import-worker (load_phase0.load_lessons / load_etiquette / load_errors).
  const src = async (title: string, type: string) => {
    const s = (await one(`INSERT INTO src.sources(title, kind, content_type) VALUES ($1, 'owner_dictionary', $2) RETURNING id`, [title, type])).id;
    const f = (await one(`INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, edition_role, edition_date)
      VALUES ($1, $2, $2, 'docx', $2, 'primary', '2018-01-24') RETURNING id`, [s, `${type}.docx`])).id;
    return (await one("INSERT INTO src.import_batches(source_file_id, status) VALUES ($1, 'preview_ready') RETURNING id", [f])).id;
  };
  const entry = async (b: string, ordinal: number, kind: string, head: string | null, body: string, loc: string, section: string, parsed: object) =>
    (await one(`INSERT INTO src.source_entries(import_batch_id, ordinal, entry_kind, headword_raw, body_raw, headword_spans, body_spans,
      parse_status, location, section, parsed) VALUES ($1, $2, $3, $4, $5, '[]', '[]', 'auto_parsed', $6, $7, $8) RETURNING id`,
      [b, ordinal, kind, head, body, loc, section, JSON.stringify(parsed)])).id;
  const lessons = await src("Сейран оджанынъ дерслери (газета «Маариф ишлери»)", "lessons");
  const pairs = ["Хош кельдинъ(из)! – Добро пожаловать!", "Огъурлы ёллар олсун! – Счастливого пути!"];
  ids.pairs = await entry(lessons, 1, "lesson_block", "Тылсымлы, юрекке яткъан сёзлеримиз", pairs.join("\n"), "абзац 2501", "урок 14",
    { lesson: 14, rubric: "Тылсымлы, юрекке яткъан сёзлеримиз", type: "pair_list", text: pairs,
      items: [{ kt: "Хош кельдинъ(из)!", ru: "Добро пожаловать!" }, { kt: "Огъурлы ёллар олсун!", ru: "Счастливого пути!" }] });
  await entry(lessons, 2, "lesson_block", null, "", "абзац 2500", "урок 14", { lesson: 14, type: "heading_only", text: [] });
  const dialogue = ["– Акъам, къоразынъ къозлаймы? – деп сорай.", "– Вай, сен шаштынъмы шо? Къораз да къозлармы?"];
  ids.dialogue = await entry(lessons, 3, "lesson_block", "Чёльде:", dialogue.join("\n"), "абзац 261", "урок 2",
    { lesson: 2, rubric: "Чёльде:", type: "dialogue", text: dialogue });
  const etiquette = await src("Этикет крымских татар (выдержки)", "etiquette");
  ids.etiquette = await entry(etiquette, 1, "etiquette_section", "Диалог, содержащий приветствие знакомого",
    "- Огъур ола, Рефат, къайда ашыкъасынъ? (Счастливо, Рефат, куда торопишься?) - Алейкум селям! (Спасибо!).", "абзац 262", "dialogue",
    { type: "dialogue", formulas: [{ kt: "Огъур ола, Рефат, къайда ашыкъасынъ?", ru: "Счастливо, Рефат, куда торопишься?" }] });
  const speech = await src("Культура крымскотатарской речи", "speech_culture");
  ids.error = await entry(speech, 1, "error_example", "Ярдым косьтердинъиз", "1. «Ярдым косьтердинъиз» демеси янълыш, догърусы: «Ярдым эттинъиз».",
    "абзац 140", "тема 1: Сёзлернинъ ерсиз къулланмасынен багълы янълышлар", { wrong: ["Ярдым косьтердинъиз"], right: ["Ярдым эттинъиз"] });

  // Решение владельца 2026-10-16: пособия и тексты Сейрана оджи — тоже библиотека (раздел книги целиком).
  const book = await src("Масаллар (2012)", "reading");
  ids.tale = await entry(book, 1, "reading_text", "Бабанынъ насиаты", "Узакъ кечмиште бир падишанынъ алты огълу бар экен.",
    "абзац 3", "Масаллар (2012)", { kind: "reading", book: "Масаллар (2012)", title: "Бабанынъ насиаты", type: "text",
      text: ["Узакъ кечмиште бир падишанынъ алты огълу бар экен."] });

  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  tokens.author = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email: fx.users.author.email, password: PASSWORD })).body.access_token;
  const a0 = (await one("SELECT id FROM content.levels WHERE code = 'A0'")).id;
  const sec = (await http().post("/admin/course/sections").set(as("author")).send({ level_id: a0, title: "Первые слова" })).body.id;
  const topic = (await http().post("/admin/course/topics").set(as("author")).send({ section_id: sec, title: "Знакомство" })).body.id;
  ids.lesson = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: "Приветствие" })).body.id;
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("библиотека", () => {
  it("сводка: материалы и типы; служебные заголовки уроков не считаются", async () => {
    const s = (await http().get("/admin/library/summary").set(as("author"))).body;
    expect(s.lessons).toMatchObject({ total: 2, types: { pair_list: 1, dialogue: 1 } });
    expect(s.etiquette.total).toBe(1);
    expect(s.speech_errors.total).toBe(1);
    expect(s.speech_appendix.total).toBe(0);
    expect(s.reading).toMatchObject({ label: "Стихи, сказки и тексты Сейрана оджи", total: 1 });
    expect(s.textbooks.total).toBe(0);
  });

  it("тексты Сейрана оджи: раздел книги — только как текст для чтения; книга — в источнике", async () => {
    const t = (await http().get(`/admin/library/${ids.tale}`).set(as("author"))).body;
    expect(t).toMatchObject({ material: "reading", type: "text", title: "Бабанынъ насиаты", pairs: [], formats: ["reading"],
      label: "Масаллар (2012) · «Бабанынъ насиаты» · абзац 3" });
    expect((await http().get("/admin/library?material=reading").set(as("author"))).body.total).toBe(1);
  });

  it("поиск по тексту и фильтры", async () => {
    const hit = (await http().get(`/admin/library?q=${encodeURIComponent("хош кельдинъ")}`).set(as("author"))).body;
    expect(hit.items.map((x: { id: string }) => x.id)).toEqual([ids.pairs]);
    expect(hit.items[0]).toMatchObject({ material: "lessons", type: "pair_list", lesson: 14, used_in: 0,
      label: "Сейран оджанынъ дерслери (газета «Маариф ишлери»), урок 14 · «Тылсымлы, юрекке яткъан сёзлеримиз» · абзац 2501" });
    const dlg = (await http().get("/admin/library?material=lessons&type=dialogue").set(as("author"))).body;
    expect(dlg.total).toBe(1);
    expect((await http().get("/admin/library?material=nope").set(as("author"))).status).toBe(400);
  });

  it("карточка: пары, доступные виды вставки; ошибка речи — «неверно / верно»", async () => {
    const p = (await http().get(`/admin/library/${ids.pairs}`).set(as("author"))).body;
    expect(p.pairs).toEqual([{ kt: "Хош кельдинъ(из)!", ru: "Добро пожаловать!" }, { kt: "Огъурлы ёллар олсун!", ru: "Счастливого пути!" }]);
    expect(p.formats).toEqual(["example", "table", "reading"]);
    expect((await http().get(`/admin/library/${ids.dialogue}`).set(as("author"))).body.formats).toEqual(["dialogue", "reading"]);
    const e = (await http().get(`/admin/library/${ids.error}`).set(as("author"))).body;
    expect(e).toMatchObject({ material: "speech_errors", wrong: ["Ярдым косьтердинъиз"], right: ["Ярдым эттинъиз"], formats: ["reading", "find_error"] });
  });

  it("вставка в урок: копия текста и ссылка на запись; материал не меняется; «где используется»", async () => {
    const before = (await one("SELECT body_raw FROM src.source_entries WHERE id = $1", [ids.pairs])).body_raw;
    const res = await http().post(`/admin/library/${ids.pairs}/insert`).set(as("author")).send({ lesson_id: ids.lesson, as: "example" });
    expect(res.status).toBe(201);
    const block = await one("SELECT block_type, props FROM content.lesson_blocks WHERE id = $1", [res.body.block_id]);
    expect(block.block_type).toBe("example");
    expect(block.props.items).toHaveLength(2);
    expect(block.props.source).toMatchObject({ kind: "library", ref: ids.pairs });
    expect((await one("SELECT body_raw FROM src.source_entries WHERE id = $1", [ids.pairs])).body_raw).toBe(before);
    const card = (await http().get(`/admin/library/${ids.pairs}`).set(as("author"))).body;
    expect(card.used_in).toEqual([expect.objectContaining({ id: ids.lesson, title: "Приветствие" })]);
    expect((await http().post(`/admin/library/${ids.pairs}/insert`).set(as("author")).send({ lesson_id: ids.lesson, as: "dialogue" })).status).toBe(400);
  });

  it("диалог из «Этикета» — реплики по тире; таблица — две колонки", async () => {
    const d = await http().post(`/admin/library/${ids.etiquette}/insert`).set(as("author")).send({ lesson_id: ids.lesson, as: "dialogue" });
    const turns = (await one("SELECT props FROM content.lesson_blocks WHERE id = $1", [d.body.block_id])).props.turns;
    expect(turns.map((t: { kt: string }) => t.kt)).toEqual([
      "Огъур ола, Рефат, къайда ашыкъасынъ? (Счастливо, Рефат, куда торопишься?)", "Алейкум селям! (Спасибо!)."]);
    const t = await http().post(`/admin/library/${ids.pairs}/insert`).set(as("author")).send({ lesson_id: ids.lesson, as: "table", position: 0 });
    const lesson = (await http().get(`/admin/lessons/${ids.lesson}`).set(as("author"))).body;
    expect(lesson.blocks[0]).toMatchObject({ id: t.body.block_id, block_type: "table", problems: [] });
  });

  it("реплики: тире в начале и внутри строки, дефис в слове не режет", () => {
    expect(splitTurns(["– Баба, не ичюн? – деп сорай.", "сагъ-селямет"])).toEqual(["Баба, не ичюн?", "деп сорай.", "сагъ-селямет"]);
  });
});
