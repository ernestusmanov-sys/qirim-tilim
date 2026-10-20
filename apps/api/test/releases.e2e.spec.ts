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

/** Готовность урока и публикация курса (этап 4, шаг 4; без проверяющего — 0032, решение владельца 2026-10-19). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const act = (who: string, lesson: string, action: string, body: object = {}) =>
  http().post(`/admin/lessons/${lesson}/${action}`).set(as(who)).send(body);
const block = (who: string, lesson: string, block_type: string, props?: object) =>
  http().post(`/admin/lessons/${lesson}/blocks`).set(as(who)).send({ block_type, props });
type Preview = { lessons: Array<{ title: string; verdict: string; reasons: string[] }>; diff: { added: string[]; changed: string[]; removed: string[] }; next_version: number };
const preview = async (): Promise<Preview> => (await http().get("/admin/releases/preview").set(as("author"))).body;
const verdicts = async () => Object.fromEntries((await preview()).lessons.map((l) => [l.title, [l.verdict, ...l.reasons]]));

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
  // Слово «агъыз» из очереди — импортировано.
  const res = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`).set(as("editor")).send({
    action: "create", lexemes: [{ lemma: "агъыз", lexeme_kind: "word", source_entry: fx.entries.kr,
      senses: [{ ru: ["рот", "уста"], attestations: [fx.candidates.rkRot] }, { ru: ["дуло", "жерло"], attestations: [fx.candidates.rkDulo] }] }] });
  ids.word = res.body.lexeme_ids[0];
  // Курс: «Приветствие» (слово + текст + упражнение), «Прощание» (текст, правит владелец), «Семья» (черновик), «Пустой».
  const a0 = (await one("SELECT id FROM content.levels WHERE code = 'A0'")).id;
  const sec = (await http().post("/admin/course/sections").set(as("author")).send({ level_id: a0, title: "Первые слова" })).body.id;
  const topic = (await http().post("/admin/course/topics").set(as("author")).send({ section_id: sec, title: "Знакомство" })).body.id;
  for (const t of ["Приветствие", "Прощание", "Семья", "Пустой"]) {
    ids[t] = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: t })).body.id;
  }
  await block("author", ids["Приветствие"], "text", { ru: "Приветствие — мераба («здравствуй»)." });
  await block("author", ids["Приветствие"], "word_card", { lexeme_id: ids.word });
  // Упражнение (этап 5): в релиз — с ключом проверки.
  await http().post(`/admin/lessons/${ids["Приветствие"]}/exercises`).set(as("author")).send({ exercise_type: "translate", title: "Переведите",
    config: { direction: "ru_to_kt", source: "Здравствуй!", answers: [{ kind: "primary", value: "Мераба!" }, { kind: "accepted", value: "Селям!" }] } });
  await block("owner", ids["Прощание"], "example", { items: [{ kt: "Огъурлы ёллар олсун!", ru: "Счастливого пути!" }] });
  await block("author", ids["Семья"], "text", { ru: "Мама и папа." });
  await block("author", ids["Пустой"], "text");
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("проверка урока", () => {
  it("«готово»: незаполненный блок не пускает; неутверждённое слово — пускает; сразу «проверено»", async () => {
    const bad = await act("author", ids["Пустой"], "submit");
    expect(bad.status).toBe(409);
    expect(bad.body.message).toMatch(/не заполнен/);
    expect((await act("author", ids["Приветствие"], "submit")).body).toEqual({ status: "reviewed" });
    expect((await act("author", ids["Приветствие"], "submit")).status).toBe(409);
    expect((await act("author", ids["Прощание"], "submit")).status).toBe(200);
  });

  it("вернуть — только с комментарием; история проверки", async () => {
    await act("author", ids["Семья"], "submit");
    expect((await act("reviewer", ids["Семья"], "return", { note: " " })).status).toBe(400);
    expect((await act("reviewer", ids["Семья"], "return", { note: "добавьте карточки слов" })).body).toEqual({ status: "draft" });
    const card = (await http().get(`/admin/lessons/${ids["Семья"]}`).set(as("author"))).body;
    expect(card.reviews.map((r: { action: string; note: string | null }) => [r.action, r.note])).toEqual([["submit", null], ["return", "добавьте карточки слов"]]);
    expect(card.can).toMatchObject({ submit: true, approve: false });
    expect(await one("SELECT status FROM content.lessons WHERE id = $1", [ids["Прощание"]])).toEqual({ status: "reviewed" });
  });
});

describe("публикация", () => {
  it("предпросмотр: что войдёт, что задержано и почему", async () => {
    expect(await verdicts()).toEqual({
      "Приветствие": ["held", "слово «агъыз» не утверждено"],
      "Прощание": ["included"],
      "Семья": ["skipped", "черновик"],
      "Пустой": ["skipped", "черновик"],
    });
  });

  it("публикует только владелец; снимок без ссылок наружу; релиз неизменяем", async () => {
    expect((await http().post("/admin/releases").set(as("reviewer")).send({})).status).toBe(403);
    const res = await http().post("/admin/releases").set(as("owner")).send({ note: "Первые уроки A0" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ version: 1, lessons: 1, held: 1, added: ["Прощание"], changed: [], removed: [] });
    const r = (await http().get("/admin/releases/1").set(as("author"))).body;
    const lesson = r.snapshot.levels[0].sections[0].topics[0].lessons[0];
    expect(lesson).toMatchObject({ title: "Прощание", blocks: [{ type: "example", items: [{ kt: "Огъурлы ёллар олсун!", ru: "Счастливого пути!" }] }] });
    await expect(db.query("UPDATE content.releases SET note = 'x'")).rejects.toMatchObject({ message: /неизменяем/ });
    await expect(db.query("DELETE FROM content.releases")).rejects.toMatchObject({ message: /неизменяем/ });
    expect((await http().post("/admin/releases").set(as("owner")).send({})).status).toBe(409);   // ничего не изменилось
  });

  it("слово утверждено — урок входит во второй релиз; карточка развёрнута; упражнение-заглушка не попадает", async () => {
    await http().post(`/admin/dictionary/lexemes/${ids.word}/review`).set(as("reviewer")).send({ action: "verify" });
    for (const c of (await http().get(`/admin/conflicts?lexeme_id=${ids.word}`).set(as("reviewer"))).body.items) {
      await http().post(`/admin/conflicts/${c.id}/resolve`).set(as("reviewer")).send({ resolution: "rejected" });
    }
    expect((await http().post(`/admin/dictionary/lexemes/${ids.word}/review`).set(as("owner")).send({ action: "approve" })).status).toBe(200);
    const p = await preview();
    expect(p.diff).toEqual({ added: ["Приветствие"], changed: [], removed: [] });
    expect(p.next_version).toBe(2);
    const res = await http().post("/admin/releases").set(as("owner")).send({});
    expect(res.body.version).toBe(2);
    const snap = (await http().get("/admin/releases/2").set(as("author"))).body.snapshot;
    const greet = snap.levels[0].sections[0].topics[0].lessons.find((l: { title: string }) => l.title === "Приветствие");
    expect(greet.blocks.map((b: { type: string }) => b.type)).toEqual(["text", "word_card", "exercise"]);
    expect(greet.blocks[2].exercise).toMatchObject({ type: "translate", title: "Переведите", task: { source: "Здравствуй!" },
      key: { rules: [{ kind: "primary", value: "Мераба!" }, { kind: "accepted", value: "Селям!" }] } });
    expect(greet.blocks[1].word).toMatchObject({ lemma: "агъыз" });
    expect(greet.blocks[1].word.senses[0].translations.map((t: { text: string }) => t.text).sort()).toEqual(["рот", "уста"]);
    expect((await http().get("/admin/releases").set(as("author"))).body.map((x: { version: number }) => x.version)).toEqual([2, 1]);
  });

  it("перестановка урока — изменение курса: его можно опубликовать; вернули на место — публиковать нечего", async () => {
    const card = (await http().get(`/admin/lessons/${ids["Прощание"]}`).set(as("author"))).body;
    const topicId = card.topic_id ?? card.lesson?.topic_id;
    expect(topicId).toBeTruthy();
    const move = (position: number) => http().post(`/admin/course/lessons/${ids["Прощание"]}/move`).set(as("author")).send({ topic_id: topicId, position });
    expect((await move(0)).status).toBe(200);
    expect((await preview()).diff).toEqual({ added: [], changed: [], removed: [], reordered: true });
    expect((await move(1)).status).toBe(200);
    expect((await preview()).diff).toEqual({ added: [], changed: [], removed: [] });
    expect((await http().post("/admin/releases").set(as("owner")).send({})).status).toBe(409);
  });

  it("правка урока после релиза: релиз прежний, урок — черновик и уйдёт из следующего", async () => {
    const card = (await http().get(`/admin/lessons/${ids["Прощание"]}`).set(as("author"))).body;
    await http().patch(`/admin/lesson-blocks/${card.blocks[0].id}`).set(as("author")).send({ props: { items: [{ kt: "Сагълыкънен къалынъыз!", ru: "До свидания!" }] } });
    expect((await preview()).diff).toEqual({ added: [], changed: [], removed: ["Прощание"] });
    const old = (await http().get("/admin/releases/2").set(as("author"))).body.snapshot.levels[0].sections[0].topics[0].lessons;
    expect(old.map((l: { title: string }) => l.title)).toContain("Прощание");
  });

  it("правка темы грамматики возвращает уроки со ссылкой на неё в черновик", async () => {
    const g = (await http().post("/admin/grammar").set(as("author")).send({ title: "Вежливое обращение на «вы»" })).body.id;
    await block("author", ids["Семья"], "rule", { grammar_topic_id: g });
    await act("author", ids["Семья"], "submit");
    expect((await one("SELECT status FROM content.lessons WHERE id = $1", [ids["Семья"]])).status).toBe("reviewed");
    const res = await http().patch(`/admin/grammar/${g}`).set(as("author")).send({ title: "Обращение на «вы»", explanation_md: "", examples: [] });
    expect(res.body).toEqual({ changed: 1, lessons_back_to_draft: 1 });
    expect((await one("SELECT status FROM content.lessons WHERE id = $1", [ids["Семья"]])).status).toBe("draft");
  });

  it("журнал решений показывает проверку уроков и релизы", async () => {
    const j = (await http().get("/admin/journal?period=all").set(as("author"))).body.items as Array<{ action: string; target: string }>;
    const acts = j.map((x) => `${x.action}:${x.target}`);
    expect(acts).toEqual(expect.arrayContaining(["release_published:Релиз 2", "release_published:Релиз 1",
      "lesson_submitted:Прощание", "lesson_returned:Семья", "lesson_submitted:Приветствие"]));
  });
});
