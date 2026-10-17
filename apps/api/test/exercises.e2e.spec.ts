process.env.NODE_ENV = "test";
import { hash } from "@node-rs/argon2";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { ARGON2_OPTIONS } from "../src/auth/roles";
import { Fixture, markLessonReviewed, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** Упражнения (этап 5, шаг 1): объект урока, типы, словарные данные, проверка ответа, четыре глаза. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const create = (lesson: string, body: object, who = "author") => http().post(`/admin/lessons/${lesson}/exercises`).set(as(who)).send(body);
const patch = (id: string, body: object, who = "author") => http().patch(`/admin/exercises/${id}`).set(as(who)).send(body);
const check = (id: string, body: object) => http().post(`/admin/exercises/${id}/check`).set(as("author")).send(body);
const lesson = async (id: string) => (await http().get(`/admin/lessons/${id}`).set(as("author"))).body;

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
  // Утверждённые слова — как их оставляет владелец после проверки (барьер 0009: «утверждено» ставит только
  // владелец); путь через очередь и расхождения проверяют dictionary/conflicts.e2e.
  const owner = (await one("SELECT id FROM learn.users WHERE email = 'owner@qirim.test'")).id;
  const word = async (lemma: string, ru: string[], status: string) => {
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [owner]);
      const l = (await db.query("INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', $1, 'word', $2) RETURNING id",
        [lemma, status])).rows[0].id;
      const s = (await db.query("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, $2) RETURNING id", [l, status])).rows[0].id;
      for (const [i, t] of ru.entries()) {
        await db.query("INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', $2, $3, $4)",
          [s, t, i === 0 ? "primary" : "accepted", status]);
      }
      await db.query("COMMIT");
      return l as string;
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    }
  };
  ids.agyz = await word("агъа", ["старший брат", "брат"], "approved");
  ids.agach = await word("агъач", ["дерево"], "approved");
  ids.aglan = await word("агъланмакъ", ["сетовать"], "imported");     // не утверждено
  const a0 = (await one("SELECT id FROM content.levels WHERE code = 'A0'")).id;
  const sec = (await http().post("/admin/course/sections").set(as("author")).send({ level_id: a0, title: "Первые слова" })).body.id;
  const topic = (await http().post("/admin/course/topics").set(as("author")).send({ section_id: sec, title: "Тело" })).body.id;
  ids.lesson = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: "Лицо" })).body.id;
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("упражнение — объект урока", () => {
  it("пустая заготовка создаётся вместе с блоком «упражнение»; незаполненное не пускает урок на проверку", async () => {
    const res = await create(ids.lesson, { exercise_type: "choose_translation", title: "Что значит «агъа»?" });
    expect(res.status).toBe(201);
    ids.choose = res.body.id;
    expect(await one("SELECT block_type, exercise_id FROM content.lesson_blocks WHERE id = $1", [res.body.block_id]))
      .toEqual({ block_type: "exercise", exercise_id: ids.choose });
    const l = await lesson(ids.lesson);
    expect(l.exercises).toHaveLength(1);
    expect(l.checks).toEqual([expect.objectContaining({ kind: "incomplete", text: expect.stringMatching(/упражнение/) })]);
    expect(l.can.submit).toBe(false);
  });

  it("заполнение: схема типа и ссылки на словарь проверяются", async () => {
    expect((await patch(ids.choose, { config: { direction: "kt_to_ru", word: { lexeme_id: ids.agyz }, distractors: [] } })).body.message)
      .toMatch(/хотя бы 2/);
    expect((await patch(ids.choose, { config: { direction: "kt_to_ru", word: { lexeme_id: fx.groups.agyz }, distractors: [{ lexeme_id: ids.agach }, { lexeme_id: ids.aglan }] } })).status)
      .toBe(400);                                        // не слово словаря
    const ok = await patch(ids.choose, { config: { direction: "kt_to_ru", word: { lexeme_id: ids.agyz }, distractors: [{ lexeme_id: ids.agach }, { lexeme_id: ids.aglan }] } });
    expect(ok.body).toEqual({ changed: 1 });
    const e = (await http().get(`/admin/exercises/${ids.choose}`).set(as("author"))).body;
    expect(e.presented.task.prompt).toEqual({ kt: "агъа" });
    expect([...e.presented.task.options].sort()).toEqual(["дерево", "сетовать", "старший брат"]);
    // «агъланмакъ» не утверждено — урок на проверку можно, в релиз — нет.
    expect(e.problems).toEqual(["слово «агъланмакъ» не утверждено"]);
    const l = await lesson(ids.lesson);
    expect(l.checks.map((c: { kind: string }) => c.kind)).toEqual(["exercise"]);
    expect(l.can.submit).toBe(true);
  });

  it("проверка ответа: выбор, ввод перевода (основной, допустимый, опечатка), не готовое — не проверяется", async () => {
    expect((await check(ids.choose, { choice: "старший брат" })).status).toBe(400);  // слово не утверждено
    await patch(ids.choose, { config: { direction: "kt_to_ru", word: { lexeme_id: ids.agyz }, distractors: [{ lexeme_id: ids.agach }, { lexeme_id: ids.agach }] } });
    expect((await check(ids.choose, { choice: "старший брат" })).body).toMatchObject({ outcome: "primary", correct: true });
    expect((await check(ids.choose, { choice: "дерево" })).body).toMatchObject({ outcome: "rejected", correct: false, expected: "старший брат" });

    ids.typed = (await create(ids.lesson, { exercise_type: "type_answer", config: {
      direction: "kt_to_ru", word: { lexeme_id: ids.agyz }, answers: [{ kind: "rejected", value: "сестра", hint: "«сестра» — апте, къызкъардаш" }] } })).body.id;
    expect((await check(ids.typed, { answer: "Старший брат!" })).body).toMatchObject({ outcome: "primary", correct: true });
    expect((await check(ids.typed, { answer: "брат" })).body).toMatchObject({ outcome: "accepted", correct: true });
    expect((await check(ids.typed, { answer: "брта" })).body).toMatchObject({ outcome: "typo_tolerant", correct: true });
    expect((await check(ids.typed, { answer: "сестра" })).body).toMatchObject({ outcome: "rejected", hint: "«сестра» — апте, къызкъардаш" });
    // Основной ответ словарного упражнения задаёт словарь, не автор.
    expect((await patch(ids.typed, { config: { direction: "kt_to_ru", word: { lexeme_id: ids.agyz }, answers: [{ kind: "primary", value: "губа" }] } })).status).toBe(400);
  });

  it("упражнения автора: пропуски, найди ошибку, перевод; схема проверяет пропуски и номер слова", async () => {
    expect((await create(ids.lesson, { exercise_type: "fill_blanks", config: { text: "Мен ___ кетем.", blanks: [] } })).status).toBe(400);
    const fill = (await create(ids.lesson, { exercise_type: "fill_blanks", config: { text: "Мен ___ кетем, сен ___ кетесинъ.",
      blanks: [{ answers: [{ kind: "primary", value: "эвге" }] }, { answers: [{ kind: "primary", value: "мектепке" }, { kind: "accepted", value: "мектепе" }] }] } })).body.id;
    expect((await check(fill, { answers: ["эвге", "мектепе"] })).body).toMatchObject({ outcome: "primary", correct: true });
    expect((await check(fill, { answers: ["эвге", "базаргъа"] })).body).toMatchObject({ outcome: "partial", correct: false });

    expect((await create(ids.lesson, { exercise_type: "find_error", config: { sentence: "Ярдым косьтердинъиз", error_index: 5, correction: "эттинъиз" } })).status).toBe(400);
    const fe = (await create(ids.lesson, { exercise_type: "find_error", config: { sentence: "Ярдым косьтердинъиз", error_index: 1,
      correction: "эттинъиз", explanation: "«Ярдым косьтермек» — калька; говорят «ярдым этмек»" } })).body.id;
    expect((await check(fe, { index: 1, answer: "эттинъиз" })).body).toMatchObject({ outcome: "primary", correct: true });
    expect((await check(fe, { index: 0 })).body).toMatchObject({ outcome: "rejected", hint: expect.stringMatching(/калька/) });

    const tr = (await create(ids.lesson, { exercise_type: "translate", config: { direction: "ru_to_kt", source: "Добро пожаловать!",
      answers: [{ kind: "primary", value: "Хош кельдинъиз!" }, { kind: "accepted", value: "Хош кельдинъ!" }] } })).body.id;
    expect((await check(tr, { answer: "хош кельдинъ" })).body).toMatchObject({ outcome: "accepted", correct: true });
  });
});

describe("урок и упражнения", () => {
  it("правка упражнения проверенного урока возвращает урок в черновик; правивший — составитель урока", async () => {
    await markLessonReviewed(db, ids.lesson);
    await patch(ids.typed, { title: "Переведите" }, "owner");
    expect((await one("SELECT status FROM content.lessons WHERE id = $1", [ids.lesson])).status).toBe("draft");
    const owner = (await one("SELECT id FROM learn.users WHERE email = 'owner@qirim.test'")).id;
    expect((await db.query("SELECT content.lesson_editors($1) AS id", [ids.lesson])).rows.map((r) => r.id)).toContain(owner);
  });

  it("копия урока — со своими упражнениями; удаление блока удаляет его упражнение", async () => {
    const copy = (await http().post(`/admin/course/lessons/${ids.lesson}/copy`).set(as("author")).send({})).body.id;
    const mine = (await db.query("SELECT id FROM content.exercises WHERE lesson_id = $1", [ids.lesson])).rows.map((r) => r.id);
    const theirs = (await db.query("SELECT id FROM content.exercises WHERE lesson_id = $1", [copy])).rows.map((r) => r.id);
    expect(theirs).toHaveLength(mine.length);
    expect(theirs.some((x: string) => mine.includes(x))).toBe(false);
    const blocks = (await db.query("SELECT exercise_id FROM content.lesson_blocks WHERE lesson_id = $1 AND block_type = 'exercise'", [copy])).rows;
    expect(blocks.every((b) => theirs.includes(b.exercise_id))).toBe(true);

    const block = (await one("SELECT id FROM content.lesson_blocks WHERE exercise_id = $1", [ids.choose])).id;
    expect((await http().delete(`/admin/lesson-blocks/${block}`).set(as("author"))).status).toBe(200);
    expect(await one("SELECT count(*)::int AS n FROM content.exercises WHERE id = $1", [ids.choose])).toEqual({ n: 0 });
  });

  it("вопрос к тексту: текст только из «чтения» своего урока; копия ссылается на своё «чтение»", async () => {
    const reading = (await http().post(`/admin/lessons/${ids.lesson}/blocks`).set(as("author"))
      .send({ block_type: "reading", props: { title: "Мераба", kt: "Мераба, агъа!", ru: "" } })).body.id;
    const q = (await create(ids.lesson, { exercise_type: "reading_question", config: { reading_block_id: reading,
      question: "Кому говорят «мераба»?", correct: "старшему брату", distractors: ["сестре"] } })).body.id;
    expect((await http().get(`/admin/exercises/${q}`).set(as("author"))).body.presented.task.text).toBe("Мераба, агъа!");
    const copy = (await http().post(`/admin/course/lessons/${ids.lesson}/copy`).set(as("author")).send({})).body.id;
    const copied = await one("SELECT e.config->>'reading_block_id' AS r, b.lesson_id FROM content.exercises e JOIN content.lesson_blocks b ON b.id = (e.config->>'reading_block_id')::uuid WHERE e.lesson_id = $1 AND e.exercise_type = 'reading_question'", [copy]);
    expect(copied).toMatchObject({ lesson_id: copy });
    expect(copied.r).not.toBe(reading);
    // Ссылку на чужое «чтение» не сохранить; а если она всё же есть в базе — текст не показывается.
    const other = (await one("SELECT id FROM content.exercises WHERE lesson_id = $1 AND exercise_type = 'reading_question'", [copy])).id;
    expect((await patch(other, { config: { reading_block_id: reading, question: "?", correct: "а", distractors: ["б"] } })).status).toBe(400);
    await db.query("UPDATE content.exercises SET config = jsonb_set(config, '{reading_block_id}', to_jsonb($2::text)) WHERE id = $1", [other, reading]);
    const v = (await http().get(`/admin/exercises/${other}`).set(as("author"))).body;
    expect(v.problems).toContain("блок «чтение» не найден в уроке");
    expect(v.presented.task.text).toBe("");
  });

  it("заготовки из карточек слов: выбрать и ввести перевод на слово, сопоставить на урок; повторно — не дублируются", async () => {
    const topic = (await one("SELECT topic_id FROM content.lessons WHERE id = $1", [ids.lesson])).topic_id;
    const l = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: "Слова" })).body.id;
    expect((await http().post(`/admin/lessons/${l}/exercises/from-words`).set(as("author"))).status).toBe(400);   // нет карточек
    for (const w of [ids.agyz, ids.agach, ids.aglan]) {
      await http().post(`/admin/lessons/${l}/blocks`).set(as("author")).send({ block_type: "word_card", props: { lexeme_id: w } });
    }
    const r = (await http().post(`/admin/lessons/${l}/exercises/from-words`).set(as("author"))).body;
    expect(r.created).toBe(7);                     // 3 × (выбрать + ввести) + сопоставить
    const types = (await db.query("SELECT exercise_type, count(*)::int AS n FROM content.exercises WHERE lesson_id = $1 GROUP BY 1 ORDER BY 1", [l])).rows;
    expect(types).toEqual([{ exercise_type: "choose_translation", n: 3 }, { exercise_type: "match", n: 1 }, { exercise_type: "type_answer", n: 3 }]);
    expect((await http().post(`/admin/lessons/${l}/exercises/from-words`).set(as("author"))).body.created).toBe(0);
  });

  it("«найди ошибку» из «Культуры речи» в библиотеке", async () => {
    const s = (await one("INSERT INTO src.sources(title, kind, content_type) VALUES ('Культура речи (тест)', 'owner_textbook', 'speech_culture') RETURNING id")).id;
    const f = (await one(`INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, edition_role)
      VALUES ($1, 'kr.docx', 'kr.docx', 'docx', 'kr.docx', 'primary') RETURNING id`, [s])).id;
    const b = (await one("INSERT INTO src.import_batches(source_file_id, status) VALUES ($1, 'preview_ready') RETURNING id", [f])).id;
    const e = (await one(`INSERT INTO src.source_entries(import_batch_id, ordinal, entry_kind, headword_raw, body_raw, headword_spans, body_spans,
      parse_status, location, section, parsed) VALUES ($1, 1, 'error_example', 'Ярдым косьтердинъиз',
      '1. «Ярдым косьтердинъиз» демеси янълыш, догърусы: «Ярдым эттинъиз».', '[]', '[]', 'auto_parsed', 'абзац 140', 'тема 1', $2) RETURNING id`,
      [b, JSON.stringify({ wrong: ["Ярдым косьтердинъиз"], right: ["Ярдым эттинъиз"] })])).id;
    expect((await http().get(`/admin/library/${e}`).set(as("author"))).body.formats).toContain("find_error");
    const res = (await http().post(`/admin/library/${e}/insert`).set(as("author")).send({ lesson_id: ids.lesson, as: "find_error" })).body;
    const x = (await http().get(`/admin/exercises/${res.exercise_id}`).set(as("author"))).body;
    expect(x).toMatchObject({ exercise_type: "find_error", ready: true, config: { sentence: "Ярдым косьтердинъиз", error_index: 1, correction: "эттинъиз",
      source: { kind: "library", ref: e } } });
  });

  it("права: проверяющий видит и проверяет ответ, но не пишет", async () => {
    expect((await http().get(`/admin/lessons/${ids.lesson}/exercises`).set(as("reviewer"))).status).toBe(200);
    expect((await create(ids.lesson, { exercise_type: "free_response" }, "reviewer")).status).toBe(403);
    expect((await http().post(`/admin/exercises/${ids.typed}/check`).set(as("reviewer")).send({ answer: "брат" })).body.correct).toBe(true);
  });
});
