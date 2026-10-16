process.env.NODE_ENV = "test";
import { hash } from "@node-rs/argon2";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { ARGON2_OPTIONS } from "../src/auth/roles";
import { Fixture, markLessonReviewed, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;
process.env.MEDIA_DIR = mkdtempSync(join(tmpdir(), "qirim-media-test-"));

/** Медиа (этап 4, шаг 5): загрузка, происхождение и лицензия, блоки урока, релиз и доступ ученику. */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

const http = () => request(app.getHttpServer());
const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
// Наименьший настоящий PNG (1×1): тип распознаётся по сигнатуре.
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
  "1f15c4890000000d49444154789c6360000002000154a24f5f0000000049454e44ae426082", "hex");
const upload = (fields: Record<string, string>, file = PNG, name = "greeting.png") => {
  const r = http().post("/admin/media").set(as("author")).attach("file", file, name);
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  return r;
};

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  const pw = await hash(PASSWORD, ARGON2_OPTIONS);
  await db.query("INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ('owner@qirim.test', $1, 'owner', 'owner')", [pw]);
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const [who, email] of [["author", fx.users.author.email], ["owner", "owner@qirim.test"]]) {
    tokens[who] = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1").send({ email, password: PASSWORD })).body.access_token;
  }
  const a0 = (await one("SELECT id FROM content.levels WHERE code = 'A0'")).id;
  const sec = (await http().post("/admin/course/sections").set(as("author")).send({ level_id: a0, title: "Первые слова" })).body.id;
  const topic = (await http().post("/admin/course/topics").set(as("author")).send({ section_id: sec, title: "Знакомство" })).body.id;
  ids.lesson = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: "Приветствие" })).body.id;
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("загрузка", () => {
  it("картинка из сети без лицензии — загружается, но с замечаниями", async () => {
    const res = await upload({ origin: "web", caption_ru: "Двое здороваются у калитки" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ kind: "image", problems: ["нет свободной лицензии (CC0, CC BY, CC BY-SA)", "не указана страница источника", "не указан автор"] });
    ids.web = res.body.id;
    const m = await one("SELECT mime, size_bytes, sha256, storage_key FROM content.media WHERE id = $1", [ids.web]);
    expect(m).toMatchObject({ mime: "image/png", size_bytes: String(PNG.length) });
    expect(m.storage_key).toMatch(/^[0-9a-f-]{36}\.png$/);
  });

  it("тип — по содержимому: SVG и текст под видом картинки не принимаются", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await upload({ origin: "generated", generator: "x" }, svg, "a.svg")).status).toBe(400);
    expect((await upload({ origin: "generated", generator: "x" }, Buffer.from("not really a png at all"), "a.png")).status).toBe(400);
    expect((await upload({ origin: "web", source_page: "javascript:alert(1)" })).status).toBe(400);
  });

  it("сгенерированная — достаточно подписи и «чем сгенерировано»; видео — только ссылкой https", async () => {
    const gen = await upload({ origin: "generated", caption_ru: "Семья за столом", generator: "генератор изображений", generated_on: "2026-10-16" });
    expect(gen.body.problems).toEqual([]);
    ids.gen = gen.body.id;
    expect((await http().post("/admin/media/link").set(as("author")).send({ origin: "web", external_url: "http://example.org/v" })).status).toBe(400);
    const v = await http().post("/admin/media/link").set(as("author")).send({ origin: "own", external_url: "https://example.org/video", caption_ru: "Приветствие в семье", author: "Автор 1" });
    expect(v.body).toMatchObject({ kind: "video", problems: [] });
  });

  it("список и файл — для сотрудников; без входа — нет", async () => {
    const list = (await http().get("/admin/media?kind=image").set(as("author"))).body;
    expect(list.map((m: { id: string }) => m.id).sort()).toEqual([ids.web, ids.gen].sort());
    const f = await http().get(`/admin/media/${ids.gen}/file`).set(as("author"));
    expect(f.status).toBe(200);
    expect(f.headers["content-type"]).toBe("image/png");
    expect(f.headers["x-content-type-options"]).toBe("nosniff");
    expect((await http().get(`/admin/media/${ids.gen}/file`)).status).toBe(401);
  });
});

describe("в уроке и в релизе", () => {
  it("блок «изображение» ссылается на файл; вид должен совпадать; замечание о лицензии", async () => {
    expect((await http().post(`/admin/lessons/${ids.lesson}/blocks`).set(as("author")).send({ block_type: "video", props: { media_id: ids.web } })).status).toBe(400);
    const b = await http().post(`/admin/lessons/${ids.lesson}/blocks`).set(as("author")).send({ block_type: "image", props: { media_id: ids.web, caption: "" } });
    expect(b.status).toBe(201);
    await http().post(`/admin/lessons/${ids.lesson}/blocks`).set(as("author")).send({ block_type: "text", props: { ru: "Приветствие — мераба." } });
    const l = (await http().get(`/admin/lessons/${ids.lesson}`).set(as("author"))).body;
    expect(l.media[0]).toMatchObject({ id: ids.web, problems: expect.arrayContaining(["не указан автор"]) });
    expect(l.checks.map((c: { kind: string }) => c.kind)).toEqual(["media"]);
  });

  it("без лицензии урок задержан; файл до релиза ученику не виден", async () => {
    await markLessonReviewed(db, ids.lesson);
    const p = (await http().get("/admin/releases/preview").set(as("author"))).body;
    expect(p.lessons[0]).toMatchObject({ verdict: "held", reasons: [expect.stringMatching(/нет свободной лицензии/)] });
    expect((await http().get(`/media/${ids.web}`)).status).toBe(404);
  });

  it("сведения заполнены — урок снова к проверке; после релиза файл доступен без входа", async () => {
    const res = await http().patch(`/admin/media/${ids.web}`).set(as("author")).send({ origin: "web", caption_ru: "Двое здороваются у калитки",
      author: "Фотограф", source_page: "https://example.org/photo", license: "cc_by" });
    expect(res.body).toMatchObject({ lessons_back_to_draft: 1 });
    await markLessonReviewed(db, ids.lesson);
    const rel = await http().post("/admin/releases").set(as("owner")).send({});
    expect(rel.status).toBe(201);
    const snap = (await http().get("/admin/releases/1").set(as("author"))).body.snapshot;
    const img = snap.levels[0].sections[0].topics[0].lessons[0].blocks[0];
    expect(img).toMatchObject({ type: "image", media: { id: ids.web, url: `/media/${ids.web}`, attribution: { license: "cc_by", author: "Фотограф" } } });
    const pub = await http().get(`/media/${ids.web}`);
    expect(pub.status).toBe(200);
    expect(pub.headers["content-type"]).toBe("image/png");
    expect((await http().get(`/media/${ids.gen}`)).status).toBe(404);    // не в релизе
  });

  it("четыре глаза: кто загрузил или правил файл, тот урок с ним не проверяет", async () => {
    // Файл загружает владелец, урок составляет автор.
    const f = await http().post("/admin/media").set(as("owner")).attach("file", PNG, "o.png")
      .field("origin", "generated").field("caption_ru", "Семья").field("generator", "демо");
    const topic = (await one("SELECT topic_id FROM content.lessons WHERE id = $1", [ids.lesson])).topic_id;
    const l = (await http().post("/admin/course/lessons").set(as("author")).send({ topic_id: topic, title: "С картинкой" })).body.id;
    await http().post(`/admin/lessons/${l}/blocks`).set(as("author")).send({ block_type: "image", props: { media_id: f.body.id } });
    await http().post(`/admin/lessons/${l}/submit`).set(as("author")).send({});
    const res = await http().post(`/admin/lessons/${l}/approve`).set(as("owner")).send({});
    expect(res.status).toBe(403);
    const owner = (await one("SELECT id FROM learn.users WHERE email = 'owner@qirim.test'")).id;
    expect((await db.query("SELECT content.lesson_editors($1) AS id", [l])).rows.map((r) => r.id)).toContain(owner);
  });

  it("опубликованный файл перестаёт раздаваться ученику, как только сведения о нём неполны", async () => {
    expect((await http().get(`/media/${ids.web}`)).status).toBe(200);
    await http().patch(`/admin/media/${ids.web}`).set(as("author")).send({ origin: "web", caption_ru: "Двое здороваются у калитки",
      author: "Фотограф", source_page: "https://example.org/photo", license: "none" });
    expect((await http().get(`/media/${ids.web}`)).status).toBe(404);
    expect((await http().get(`/admin/media/${ids.web}/file`).set(as("author"))).status).toBe(200);   // сотрудникам — видно
  });
});
