process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** «Курс» (этап 4, шаг 1): дерево курса и его правка. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const post = (who: string, path: string, body: object = {}) => http().post(`/admin/course${path}`).set(as(who)).send(body);
const patch = (who: string, path: string, body: object) => http().patch(`/admin/course${path}`).set(as(who)).send(body);
type Tree = { title: string; levels: Array<{ id: string; code: string; sections: Array<{ id: string; title: string;
  topics: Array<{ id: string; title: string; goal: string | null; lessons: Array<{ id: string; title: string; status: string; is_hidden: boolean; order: number }> }> }> }> };
const tree = async (): Promise<Tree> => (await http().get("/admin/course").set(as("author"))).body;
const lessonTitles = async (topicId: string) => (await tree()).levels.flatMap((l) => l.sections.flatMap((s) => s.topics))
  .find((t) => t.id === topicId)!.lessons.map((l) => l.title);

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
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("дерево курса", () => {
  it("курс и уровни A0, A1 — из миграции (решение владельца 2)", async () => {
    const t = await tree();
    expect(t.title).toBe("Крымскотатарский язык для русскоговорящих");
    expect(t.levels.map((l) => l.code)).toEqual(["A0", "A1"]);
    ids.a0 = t.levels[0].id;
    ids.a1 = t.levels[1].id;
  });

  it("автор создаёт раздел, темы и уроки; всё в ревизиях", async () => {
    ids.sec = (await post("author", "/sections", { level_id: ids.a0, title: "Первые слова" })).body.id;
    ids.meet = (await post("author", "/topics", { section_id: ids.sec, title: "Знакомство",
      goal: "Может установить простейший социальный контакт: приветствие, прощание, «спасибо»" })).body.id;
    ids.family = (await post("author", "/topics", { section_id: ids.sec, title: "Семья" })).body.id;
    for (const title of ["Приветствие", "Как тебя зовут?", "Прощание"]) {
      const res = await post("author", "/lessons", { topic_id: ids.meet, title, goal: title === "Приветствие" ? "Могу поздороваться" : undefined });
      expect(res.status).toBe(201);
      ids[title] = res.body.id;
    }
    const t = await tree();
    const meet = t.levels[0].sections[0].topics[0];
    expect(meet).toMatchObject({ title: "Знакомство", goal: expect.stringContaining("социальный контакт") });
    expect(meet.lessons.map((l) => [l.title, l.status, l.order])).toEqual([
      ["Приветствие", "draft", 1], ["Как тебя зовут?", "draft", 2], ["Прощание", "draft", 3]]);
    const revs = (await db.query("SELECT entity_table, count(*)::int AS n FROM ops.revisions WHERE entity_table LIKE 'content.%' GROUP BY 1 ORDER BY 1")).rows;
    expect(revs).toEqual([{ entity_table: "content.lessons", n: 3 }, { entity_table: "content.sections", n: 1 }, { entity_table: "content.topics", n: 2 }]);
  });

  it("без названия и чужим ролям — нельзя", async () => {
    expect((await post("author", "/lessons", { topic_id: ids.meet, title: " " })).status).toBe(400);
    expect((await post("author", "/lessons", { topic_id: "00000000-0000-0000-0000-000000000000", title: "x" })).status).toBe(400);
    expect((await http().get("/admin/course")).status).toBe(401);
  });
});

describe("перемещение", () => {
  it("урок вверх в той же теме — порядок соседей пересчитан", async () => {
    expect((await post("author", `/lessons/${ids["Прощание"]}/move`, { topic_id: ids.meet, position: 0 })).body).toEqual({ order: 1 });
    expect(await lessonTitles(ids.meet)).toEqual(["Прощание", "Приветствие", "Как тебя зовут?"]);
  });

  it("урок в другую тему — и в старой теме порядок без дыр", async () => {
    await post("author", `/lessons/${ids["Прощание"]}/move`, { topic_id: ids.family, position: 99 });
    expect(await lessonTitles(ids.family)).toEqual(["Прощание"]);
    const meet = (await tree()).levels[0].sections[0].topics[0].lessons;
    expect(meet.map((l) => [l.title, l.order])).toEqual([["Приветствие", 1], ["Как тебя зовут?", 2]]);
    await post("author", `/lessons/${ids["Прощание"]}/move`, { topic_id: ids.meet, position: 2 });
  });

  it("тема в раздел другого уровня того же курса; раздел — вниз", async () => {
    const a1sec = (await post("editor", "/sections", { level_id: ids.a1, title: "Повседневное" })).body.id;
    expect((await post("editor", `/topics/${ids.family}/move`, { section_id: a1sec, position: 0 })).status).toBe(200);
    const t = await tree();
    expect(t.levels[1].sections[0].topics.map((x) => x.title)).toEqual(["Семья"]);
    await post("editor", `/topics/${ids.family}/move`, { section_id: ids.sec, position: 1 });
    const second = (await post("editor", "/sections", { level_id: ids.a0, title: "Вежливость" })).body.id;
    await post("editor", `/sections/${second}/move`, { position: 0 });
    expect((await tree()).levels[0].sections.map((s) => s.title)).toEqual(["Вежливость", "Первые слова"]);
    ids.empty = second;
  });
});

describe("правка, копия, скрытие, удаление", () => {
  it("правка названия проверенного урока возвращает его в черновик; скрытие — нет", async () => {
    await db.query("UPDATE content.lessons SET status = 'reviewed' WHERE id = $1", [ids["Приветствие"]]);
    expect((await patch("author", `/lessons/${ids["Приветствие"]}`, { is_hidden: true })).body).toEqual({ changed: 1 });
    expect((await db.query("SELECT status, is_hidden FROM content.lessons WHERE id = $1", [ids["Приветствие"]])).rows[0])
      .toEqual({ status: "reviewed", is_hidden: true });
    await patch("author", `/lessons/${ids["Приветствие"]}`, { is_hidden: false, title: "Приветствие и ответ" });
    expect((await db.query("SELECT status, title FROM content.lessons WHERE id = $1", [ids["Приветствие"]])).rows[0])
      .toEqual({ status: "draft", title: "Приветствие и ответ" });
    expect((await patch("author", `/lessons/${ids["Приветствие"]}`, { title: "Приветствие и ответ" })).body).toEqual({ changed: 0 });
  });

  it("копия — сразу после исходного, черновиком, с блоками", async () => {
    await db.query(`INSERT INTO content.lesson_blocks(lesson_id, block_type, "order", props) VALUES ($1, 'text', 1, '{"ru":"пример"}')`, [ids["Приветствие"]]);
    const res = await post("author", `/lessons/${ids["Приветствие"]}/copy`);
    expect(res.status).toBe(201);
    expect(res.body.blocks).toBe(1);
    expect(await lessonTitles(ids.meet)).toEqual(["Приветствие и ответ", "Приветствие и ответ (копия)", "Как тебя зовут?", "Прощание"]);
    expect((await db.query("SELECT copied_from, status FROM content.lessons WHERE id = $1", [res.body.id])).rows[0])
      .toEqual({ copied_from: ids["Приветствие"], status: "draft" });
  });

  it("тема с уроками и раздел с темами не удаляются; пустые — удаляются", async () => {
    expect((await http().delete(`/admin/course/topics/${ids.meet}`).set(as("author"))).status).toBe(409);
    expect((await http().delete(`/admin/course/sections/${ids.sec}`).set(as("author"))).status).toBe(409);
    expect((await http().delete(`/admin/course/sections/${ids.empty}`).set(as("author"))).status).toBe(200);
    expect((await tree()).levels[0].sections.map((s) => [s.title])).toEqual([["Первые слова"]]);
  });

  it("переименование раздела и правка цели темы — с ревизией", async () => {
    await patch("editor", `/sections/${ids.sec}`, { title: "Первые шаги" });
    await patch("editor", `/topics/${ids.meet}`, { goal: null });
    const r = (await db.query(`SELECT old_value, new_value FROM ops.revisions WHERE entity_id = $1 ORDER BY version DESC LIMIT 1`, [ids.meet])).rows[0];
    expect(r.new_value).toEqual({ goal: null });
    expect(r.old_value.goal).toMatch(/социальный контакт/);
  });
});
