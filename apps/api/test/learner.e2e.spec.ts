process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { SEARCH_FORMAT, SearchableWord, searchText } from "@qirim/answer-check";
import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { resetRateLimit } from "../src/auth/rate-limit";
import { DictionaryPackages } from "../src/learn/dictionary-packages.service";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;   // приложение — с правами qirim_api

/** Этап 6, шаг 2: вход ученика, контент для приложения, синхронизация (04-offline-sync.md, 0023). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
const http = () => request(app.getHttpServer());
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];

const ids: Record<string, string> = {};
let release = 0;
let staffToken = "";
let packages: DictionaryPackages;

async function asOwner<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  try {
    await db.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [ids.owner]);
    const r = await fn();
    await db.query("COMMIT");
    return r;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
}

async function register(email: string, device = "phone-1") {
  const res = await http().post("/auth/register").send({ email, password: "длинный пароль", device_id: device, display_name: "Эмине" });
  expect(res.status).toBe(201);
  return res.body as { access_token: string; refresh_token: string; user: { id: string } };
}

const at = (iso: string) => ({ client_event_id: randomUUID(), occurred_at: iso });
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  ids.owner = (await one(`INSERT INTO learn.users(email, password_hash, display_name, role)
    SELECT 'owner-learn@qirim.test', password_hash, 'Владелец', 'owner' FROM learn.users WHERE email = $1 RETURNING id`, [fx.users.editor.email])).id;
  await asOwner(async () => {
    const l = (await one("INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'бала', 'word', 'approved') RETURNING id")).id;
    const s = (await one("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, 'approved') RETURNING id", [l])).id;
    await db.query("INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', 'ребёнок', 'primary', 'approved'), ($1, 'ru', 'дитя', 'accepted', 'approved'), ($1, 'ru', 'малец', 'accepted', 'imported')", [s]);
    ids.bala = l;
    ids.balaSense = s;
    const draft = (await one("INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('kt', 'янъы', 'word', 'verified') RETURNING id")).id;
    await db.query("INSERT INTO lang.senses(lexeme_id, sense_order, review_status) VALUES ($1, 1, 'approved')", [draft]);
    ids.lesson = randomUUID();
    const course = (await one("SELECT id FROM content.courses ORDER BY created_at LIMIT 1")).id;
    release = (await one("SELECT coalesce(max(version), 0) + 1 AS v FROM content.releases")).v;
    const snapshot = { course: { id: course, title: "Курс" }, version: release, levels: [{ code: "A0", title: "A0", sections: [{ title: "Раздел",
      topics: [{ title: "Тема", goal: null, lessons: [{ id: ids.lesson, title: "Урок", goal: null, blocks: [] }] }] }] }] };
    await db.query("INSERT INTO content.releases(course_id, version, snapshot, published_by) VALUES ($1, $2, $3, $4)",
      [course, release, JSON.stringify(snapshot), ids.owner]);
  });
  await db.query("TRUNCATE content.dictionary_packages");     // пакет хранится в базе — от прошлого прогона не нужен
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  packages = app.get(DictionaryPackages);
  staffToken = (await http().post("/auth/staff/login").set("x-qirim-csrf", "1")
    .send({ email: fx.users.editor.email, password: PASSWORD })).body.access_token;
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("вход ученика", () => {
  it("регистрация: всегда ученик, refresh-токен в теле, настройки по умолчанию, устройство записано", async () => {
    const t = await register("emine@qirim.test");
    expect(t.refresh_token).toBeTruthy();
    const u = await one("SELECT role, display_name FROM learn.users WHERE id = $1", [t.user.id]);
    expect(u).toEqual({ role: "learner", display_name: "Эмине" });
    expect((await one("SELECT daily_goal_xp FROM learn.user_settings WHERE user_id = $1", [t.user.id])).daily_goal_xp).toBe(20);
    expect(await one("SELECT device_id FROM learn.devices WHERE user_id = $1", [t.user.id])).toEqual({ device_id: "phone-1" });
  });

  it("тот же адрес — 409, короткий пароль — 400, лишнее поле «роль» не действует", async () => {
    expect((await http().post("/auth/register").send({ email: "EMINE@qirim.test", password: "длинный пароль", device_id: "x" })).status).toBe(409);
    expect((await http().post("/auth/register").send({ email: "short@qirim.test", password: "123", device_id: "x" })).status).toBe(400);
    const res = await http().post("/auth/register").send({ email: "role@qirim.test", password: "длинный пароль", device_id: "x", role: "owner" });
    expect(res.status).toBe(201);
    expect((await one("SELECT role FROM learn.users WHERE email = 'role@qirim.test'")).role).toBe("learner");
  });

  it("вход ученика; сотрудник этим входом не входит, ученик — входом сотрудника", async () => {
    expect((await http().post("/auth/login").send({ email: "emine@qirim.test", password: "длинный пароль", device_id: "tablet" })).status).toBe(200);
    expect((await http().post("/auth/login").send({ email: fx.users.editor.email, password: PASSWORD, device_id: "x" })).status).toBe(401);
    expect((await http().post("/auth/staff/login").set("x-qirim-csrf", "1")
      .send({ email: "emine@qirim.test", password: "длинный пароль" })).status).toBe(401);
  });

  it("токен ученика не открывает админку, токен сотрудника — приложение", async () => {
    const t = await register("split@qirim.test");
    expect((await http().get("/admin/releases").set(bearer(t.access_token))).status).toBe(401);
    expect((await http().get("/admin/dictionary/summary").set(bearer(t.access_token))).status).toBe(401);
    expect((await http().get("/me").set(bearer(staffToken))).status).toBe(401);
    expect((await http().get("/me").set(bearer(t.access_token))).body.email).toBe("split@qirim.test");
  });

  it("обновление токена ученика — через тело, с новым access", async () => {
    const t = await register("refresh@qirim.test");
    const res = await http().post("/auth/refresh").send({ refresh_token: t.refresh_token });
    expect(res.status).toBe(200);
    expect((await http().get("/me").set(bearer(res.body.access_token))).status).toBe(200);
  });

  it("ученика повысили до сотрудника — его вход ученика отзывается", async () => {
    const t = await register("promoted@qirim.test");
    await db.query("UPDATE learn.users SET role = 'author' WHERE id = $1", [t.user.id]);
    expect((await http().get("/me").set(bearer(t.access_token))).status).toBe(401);
    expect((await http().post("/auth/refresh").send({ refresh_token: t.refresh_token })).status).toBe(401);
  });
});

describe("ограничение частоты входа и регистрации", () => {
  it("после лимита — 429, другой эндпоинт считается отдельно", async () => {
    const saved = process.env.AUTH_RATE_LIMIT;
    process.env.AUTH_RATE_LIMIT = "2";
    resetRateLimit();
    try {
      const bad = { email: "nobody@qirim.test", password: "не тот пароль", device_id: "x" };
      expect((await http().post("/auth/login").send(bad)).status).toBe(401);
      expect((await http().post("/auth/login").send(bad)).status).toBe(401);
      expect((await http().post("/auth/login").send(bad)).status).toBe(429);
      expect((await http().post("/auth/register").send({ ...bad, email: "rl@qirim.test" })).status).toBe(201);
    } finally {
      process.env.AUTH_RATE_LIMIT = saved;
      resetRateLimit();
    }
  });
});

describe("барьер базы: API создаёт и удаляет только учеников (0023)", () => {
  let api: Client;
  beforeAll(async () => { api = new Client({ connectionString: TEST_API_URL }); await api.connect(); });
  afterAll(async () => { await api.end(); });

  it("роль при вставке API не задаёт", async () => {
    await expect(api.query("INSERT INTO learn.users(email, role) VALUES ('x@qirim.test', 'owner')")).rejects.toMatchObject({ code: "42501" });   // нет права на колонку role
  });
  it("сотрудника API не удаляет и не переименовывает", async () => {
    await expect(api.query("DELETE FROM learn.users WHERE id = $1", [fx.users.editor.id])).rejects.toMatchObject({ code: "42501", message: expect.stringMatching(/не удаляют — его блокируют/) });
    await expect(api.query("UPDATE learn.users SET display_name = 'x' WHERE id = $1", [fx.users.editor.id])).rejects.toMatchObject({ code: "42501", message: expect.stringMatching(/меняет только владелец/) });
  });
});

describe("контент для приложения", () => {
  let token = "";
  beforeAll(async () => { token = (await register("content@qirim.test")).access_token; });

  it("последний релиз и его снимок", async () => {
    const c = await http().get("/learn/course").set(bearer(token));
    expect(c.body.latest.version).toBe(release);
    const r = await http().get(`/learn/releases/${release}`).set(bearer(token));
    expect(r.body.snapshot.levels[0].code).toBe("A0");
    expect((await http().get("/learn/releases/9999").set(bearer(token))).status).toBe(404);
    expect((await http().get("/learn/course")).status).toBe(401);
  });

  it("словарь: только утверждённое; та же версия — 304", async () => {
    const res = await http().get("/learn/dictionary").set(bearer(token));
    expect(res.status).toBe(200);
    const words = res.body.words as Array<{ lemma: string; senses: Array<{ translations: Array<{ text: string }> }> }>;
    expect(words.map((w) => w.lemma)).toEqual(["бала"]);                      // «янъы» не утверждено
    expect(words[0].senses[0].translations.map((t) => t.text).sort()).toEqual(["дитя", "ребёнок"]);   // «малец» не утверждён
    const again = await http().get("/learn/dictionary").set(bearer(token)).set("If-None-Match", res.headers.etag);
    expect(again.status).toBe(304);
  });

  it("пакет собран заранее: правка словаря не меняет его до пересборки; пересборка — после затишья", async () => {
    const before = (await http().get("/learn/dictionary").set(bearer(token))).body.version;
    await asOwner(async () => {
      await db.query("INSERT INTO lang.translations(sense_id, language, text, kind, review_status) VALUES ($1, 'ru', 'малыш', 'accepted', 'approved')", [ids.balaSense]);
    });
    // Ученик по-прежнему получает готовый пакет — сборки по запросу нет.
    expect((await http().get("/learn/dictionary").set(bearer(token))).body.version).toBe(before);
    const t0 = Date.now();
    expect(await packages.tick({ now: t0 })).toBe("waiting");                 // словарь только что менялся
    expect(await packages.tick({ now: t0 + 31_000 })).toBe("built");           // затих — пересобран
    expect(await packages.tick({ now: t0 + 32_000 })).toBe("fresh");
    const after = await http().get("/learn/dictionary").set(bearer(token));
    expect(after.body.version).not.toBe(before);
    expect(after.body.words[0].senses[0].translations.map((x: { text: string }) => x.text)).toContain("малыш");
    const rows = (await db.query("SELECT count(*)::int AS n FROM content.dictionary_packages")).rows[0].n;
    expect(rows).toBeLessThanOrEqual(2);                                       // хранятся два последних
  });

  it("словарь сжимается gzip, если клиент его принимает; без gzip — обычный JSON", async () => {
    const gz = await http().get("/learn/dictionary").set(bearer(token)).set("Accept-Encoding", "gzip");
    expect(gz.headers["content-encoding"]).toBe("gzip");
    expect(gz.body.words.map((w: { lemma: string }) => w.lemma)).toEqual(["бала"]);
    const plain = await http().get("/learn/dictionary").set(bearer(token)).set("Accept-Encoding", "identity");
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body.version).toBe(gz.body.version);
  });

  it("статья РУ→КТ — в пакете: русское заглавие, lang «ru», текст статьи (решение владельца 2026-10-19)", async () => {
    await db.query(
      `UPDATE src.sources SET redistribution_allowed = true WHERE id = (SELECT f.source_id FROM src.source_entries e
         JOIN src.import_batches b ON b.id = e.import_batch_id JOIN src.source_files f ON f.id = b.source_file_id WHERE e.id = $1)`,
      [fx.entries.rkRot]);
    const lx = (await db.query(
      "INSERT INTO lang.lexemes(language, lemma_cyrillic, lexeme_kind, review_status) VALUES ('ru', 'рот', 'word', 'approved') RETURNING id")).rows[0].id;
    await db.query(
      `INSERT INTO lang.attestations(source_id, source_entry_id, lexeme_id, attestation_kind, edition_role)
       SELECT f.source_id, e.id, $2, 'direct', 'primary' FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
       JOIN src.source_files f ON f.id = b.source_file_id WHERE e.id = $1`, [fx.entries.rkRot, lx]);
    await packages.tick({ force: true });
    const pkg = (await http().get("/learn/dictionary").set(bearer(token))).body;
    const words = pkg.words as Array<{ lemma: string; lang?: string; articles: string[]; sources: string[]; src?: number[] }>;
    // компактный пакет: язык «kt» не пишется, источники — номерами в общем списке
    expect(words.map((w) => [w.lang ?? "kt", w.lemma])).toEqual([["kt", "бала"], ["ru", "рот"]]);
    expect(words[1].articles).toEqual(["агъыз, (диал. авыз)"]);
    expect(words[1].sources).toEqual([]);
    expect(words[1].src!.map((i) => pkg.sources[i]).length).toBe(1);
  });

  it("словарь готовой базой SQLite — те же слова, поисковая строка как на телефоне, версия та же (0033)", async () => {
    const pkg = (await http().get("/learn/dictionary").set(bearer(token))).body;
    const res = await http().get("/learn/dictionary.sqlite").set(bearer(token))
      .buffer(true).parse((r, cb) => { const b: Buffer[] = []; r.on("data", (c: Buffer) => b.push(c)); r.on("end", () => cb(null, Buffer.concat(b))); });
    expect(res.status).toBe(200);
    expect(res.headers["content-encoding"]).toBe("gzip");
    const file = join(tmpdir(), `dict-${randomUUID()}.db`);
    writeFileSync(file, res.body as Buffer);
    const lite = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = lite.prepare("SELECT id, lemma, search, data FROM dictionary ORDER BY rowid").all() as Array<{ id: string; lemma: string; search: string; data: string }>;
      expect(rows.map((r) => JSON.parse(r.data))).toEqual(pkg.words);
      expect(rows.map((r) => r.search)).toEqual(pkg.words.map((w: SearchableWord) => searchText(w)));
      const meta = Object.fromEntries((lite.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>)
        .map((m) => [m.key, JSON.parse(m.value)]));
      expect(meta).toEqual({ version: pkg.version, sources: pkg.sources, search_format: SEARCH_FORMAT });
    } finally {
      lite.close();
      rmSync(file, { force: true });
    }
    const again = await http().get("/learn/dictionary.sqlite").set(bearer(token)).set("If-None-Match", `"${pkg.version}"`);
    expect(again.status).toBe(304);
    expect((await http().get("/learn/dictionary.sqlite")).status).toBe(401);
  });

  it("версия приложения — без входа", async () => {
    process.env.APP_LATEST_VERSION = "0.1.0";
    expect((await http().get("/app/version")).body).toEqual({ latest: "0.1.0", min_supported: null, apk_url: null });
    delete process.env.APP_LATEST_VERSION;
  });
});

describe("синхронизация", () => {
  let phone: { access_token: string; user: { id: string } };
  let tablet = "";

  beforeAll(async () => {
    phone = await register("sync@qirim.test", "phone");
    tablet = (await http().post("/auth/login").send({ email: "sync@qirim.test", password: "длинный пароль", device_id: "tablet" })).body.access_token;
    // Устройства зарегистрированы «час назад» — события до входа на устройстве невозможны.
    await db.query("UPDATE learn.devices SET registered_at = now() - interval '1 hour' WHERE user_id = $1", [phone.user.id]);
  });
  const push = (token: string, events: unknown[]) => http().post("/sync/push").set(bearer(token)).send({ events, app_version: "0.1.0" });
  const answer = (iso: string, outcome: string, extra: object = {}) =>
    ({ ...at(iso), kind: "answer", source: "lesson", sense_id: ids.balaSense, lesson_id: ids.lesson, release_version: release, outcome, ...extra });

  it("пачка: каждое событие отдельно; дубль — duplicate, кривое — rejected, остальное принято", async () => {
    const a = answer(minutesAgo(50), "primary", { response_ms: 4000 });
    const res = await push(phone.access_token, [
      a, a,
      { ...at(minutesAgo(49)), kind: "answer", source: "lesson", outcome: "чудо" },
      answer(minutesAgo(48), "accepted", { release_version: 9999 }),
      { ...at(minutesAgo(47)), kind: "setting", field: "daily_goal_xp", value: 100000 },
      { kind: "progress" },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.statuses.map((s: { status: string; reason?: string }) => s.reason ? `${s.status}:${s.reason}` : s.status))
      .toEqual(["accepted", "duplicate", expect.stringMatching(/^rejected/), "rejected:unknown_release", expect.stringMatching(/^rejected/),
        expect.stringMatching(/^rejected/)]);
    expect((await one("SELECT count(*)::int AS n FROM learn.review_events WHERE user_id = $1", [phone.user.id])).n).toBe(1);
    // Отклонённое остаётся на сервере с причиной (0037): телефон его удалит, ошибку видно в админке.
    const saved = (await db.query(
      "SELECT kind, reason, device_id, app_version, event FROM learn.sync_rejections WHERE user_id = $1 ORDER BY reason", [phone.user.id])).rows;
    expect(saved).toHaveLength(4);
    expect(saved.every((r) => r.device_id === "phone" && r.app_version === "0.1.0")).toBe(true);
    expect(saved.find((r) => r.reason === "unknown_release")).toMatchObject({ kind: "answer", event: expect.objectContaining({ release_version: 9999 }) });
    expect(saved.map((r) => r.kind).sort()).toEqual(["answer", "answer", "progress", "setting"]);
  });

  it("отклонённое из-за ошибки базы — с текстом ошибки; длинное событие обрезается до признака", async () => {
    const me = await register("rejections@qirim.test", "emu");
    const long = answer(minutesAgo(5), "primary", { answer: "а".repeat(3900), exercise_id: "x".repeat(100) });
    await db.query("ALTER TABLE learn.review_events ADD CONSTRAINT tmp_no_answers CHECK (outcome <> 'primary') NOT VALID");
    try {
      const res = await push(me.access_token, [long]);
      expect(res.body.statuses[0]).toMatchObject({ status: "rejected", reason: "23514" });
    } finally {
      await db.query("ALTER TABLE learn.review_events DROP CONSTRAINT tmp_no_answers");
    }
    const r = await one("SELECT reason, event FROM learn.sync_rejections WHERE user_id = $1", [me.user.id]);
    expect(r.reason).toMatch(/^23514: .*tmp_no_answers/);
    expect(r.event).toMatchObject({ kind: "answer" });

    const huge = { ...answer(minutesAgo(4), "primary"), answer: "я".repeat(20_000) };
    expect((await push(me.access_token, [huge])).body.statuses[0].status).toBe("rejected");
    const t = await one("SELECT kind, event FROM learn.sync_rejections WHERE user_id = $1 AND client_event_id = $2", [me.user.id, huge.client_event_id]);
    expect(t).toMatchObject({ kind: "answer", event: { truncated: true } });
  });

  it("ответ на задание, собранное телефоном (мини-урок, 0.3.x): номер задания — не uuid, ответ принят", async () => {
    // Регрессия 2026-11-05: learn.review_events.exercise_id был uuid, задания мини-урока — «урок:p0:new:слово»;
    // сервер отклонял каждый ответ, телефон удалял отклонённое — ответы и XP пропадали.
    const id = `${ids.lesson}:p0:new:${ids.bala}`;
    const res = await push(phone.access_token, [answer(minutesAgo(46), "primary", { exercise_id: id, exercise_type: "choose_word", sense_id: null })]);
    expect(res.body.statuses[0].status).toBe("accepted");
    expect((await one("SELECT exercise_id FROM learn.review_events WHERE user_id = $1 AND exercise_id = $2", [phone.user.id, id]))
      .exercise_id).toBe(id);
  });

  it("SRS — из всего лога; оценка — с сервера (опечатка → «трудно»); слово в изучении", async () => {
    await push(tablet, [answer(minutesAgo(45), "typo_tolerant")]);
    const item = await one("SELECT srs_state, studying FROM learn.user_items WHERE user_id = $1 AND sense_id = $2", [phone.user.id, ids.balaSense]);
    expect(item.studying).toBe(true);
    expect(item.srs_state.reviews).toBe(2);
    expect(item.srs_state.correct).toBe(2);
    expect((await one("SELECT rating FROM learn.review_events WHERE user_id = $1 AND outcome = 'typo_tolerant'", [phone.user.id])).rating).toBe(1);
  });

  it("время события: из будущего — к часам сервера, до входа на устройстве — ко времени входа", async () => {
    const future = answer(new Date(Date.now() + 5 * 86_400_000).toISOString(), "rejected", { sense_id: null });
    const past = answer("2020-01-01T00:00:00Z", "rejected", { sense_id: null });
    await push(phone.access_token, [future, past]);
    const rows = (await db.query("SELECT client_event_id::text, occurred_at FROM learn.review_events WHERE client_event_id = ANY($1::uuid[])",
      [[future.client_event_id, past.client_event_id]])).rows;
    const t = (id: string) => rows.find((r) => r.client_event_id === id).occurred_at.getTime();
    expect(t(future.client_event_id)).toBeLessThanOrEqual(Date.now() + 10 * 60_000);
    expect(t(past.client_event_id)).toBeGreaterThan(Date.now() - 2 * 3600_000);
  });

  it("прогресс: «завершён» побеждает «в процессе», даже пришедший позже и с более поздним временем", async () => {
    await push(phone.access_token, [{ ...at(minutesAgo(40)), kind: "progress", lesson_id: ids.lesson, release_version: release, status: "completed" }]);
    await push(tablet, [{ ...at(minutesAgo(5)), kind: "progress", lesson_id: ids.lesson, release_version: release, status: "in_progress" }]);
    const p = await one("SELECT status FROM learn.user_progress WHERE user_id = $1 AND lesson_id = $2", [phone.user.id, ids.lesson]);
    expect(p.status).toBe("completed");
  });

  it("избранное: итог — по времени действия, а не по порядку синхронизации", async () => {
    // Телефон убрал в 10:05, планшет добавил в 10:00, но синхронизировался позже — итог «убрано».
    await push(phone.access_token, [{ ...at(minutesAgo(30)), kind: "favorite", lexeme_id: ids.bala, action: "remove" }]);
    await push(tablet, [{ ...at(minutesAgo(35)), kind: "favorite", lexeme_id: ids.bala, action: "add" }]);
    expect((await db.query("SELECT 1 FROM learn.user_favorites WHERE user_id = $1", [phone.user.id])).rowCount).toBe(0);
    await push(tablet, [{ ...at(minutesAgo(20)), kind: "favorite", lexeme_id: ids.bala, action: "add" }]);
    expect((await db.query("SELECT 1 FROM learn.user_favorites WHERE user_id = $1", [phone.user.id])).rowCount).toBe(1);
  });

  it("настройки — по полю: два устройства меняли разные поля — оба изменения живы", async () => {
    await push(phone.access_token, [{ ...at(minutesAgo(15)), kind: "setting", field: "daily_goal_xp", value: 10 }]);
    await push(tablet, [
      { ...at(minutesAgo(16)), kind: "setting", field: "goal", value: "heritage" },
      { ...at(minutesAgo(25)), kind: "setting", field: "daily_goal_xp", value: 50 },     // старее — проигрывает
      { ...at(minutesAgo(14)), kind: "setting", field: "script_mode", value: "latin_only" },  // латиницы пока нет
    ]);
    const s = await one("SELECT daily_goal_xp, goal, script_mode FROM learn.user_settings WHERE user_id = $1", [phone.user.id]);
    expect(s).toEqual({ daily_goal_xp: 10, goal: "heritage", script_mode: "cyrillic_only" });
  });

  it("«убрать из изучения» — слово не в изучении, но его SRS сохранён", async () => {
    await push(phone.access_token, [{ ...at(minutesAgo(10)), kind: "study", sense_id: ids.balaSense, action: "remove" }]);
    const item = await one("SELECT srs_state, studying FROM learn.user_items WHERE user_id = $1 AND sense_id = $2", [phone.user.id, ids.balaSense]);
    expect(item.studying).toBe(false);
    expect(item.srs_state.reviews).toBe(2);
  });

  it("pull: всё состояние; одинаково с обоих устройств; XP — из событий, достижение «первый урок»", async () => {
    const a = (await http().get("/sync/pull").set(bearer(phone.access_token))).body;
    const b = (await http().get("/sync/pull").set(bearer(tablet))).body;
    expect({ ...a, server_time: null }).toEqual({ ...b, server_time: null });
    expect(a.settings.daily_goal_xp).toBe(10);
    expect(a.favorites).toEqual([ids.bala]);
    expect(a.progress).toEqual([expect.objectContaining({ lesson_id: ids.lesson, status: "completed", release_version: release })]);
    expect(a.items).toEqual([expect.objectContaining({ sense_id: ids.balaSense, studying: false })]);
    // primary 2 + typo 1 + урок 10 = 13 ≥ цели 10 → +5 (время событий — в пределах часа, тот же день почти всегда)
    expect(a.xp.total).toBeGreaterThanOrEqual(13);
    expect(a.achievements.map((x: { code: string }) => x.code)).toEqual(expect.arrayContaining(["first_lesson", "a0_done"]));
    const n = (await one("SELECT count(*)::int AS n FROM learn.user_achievements WHERE user_id = $1", [phone.user.id])).n;
    await http().get("/sync/pull").set(bearer(phone.access_token));
    expect((await one("SELECT count(*)::int AS n FROM learn.user_achievements WHERE user_id = $1", [phone.user.id])).n).toBe(n);
  });
});

describe("профиль и удаление аккаунта", () => {
  it("имя меняется; удаление — только с паролем, удаляет всё; вход после этого не работает", async () => {
    const t = await register("bye@qirim.test");
    expect((await http().patch("/me").set(bearer(t.access_token)).send({ display_name: "Сеит" })).body.display_name).toBe("Сеит");
    await http().post("/sync/push").set(bearer(t.access_token))
      .send({ events: [{ ...at(new Date().toISOString()), kind: "favorite", lexeme_id: ids.bala, action: "add" }] });
    expect((await http().delete("/me").set(bearer(t.access_token)).send({ password: "не тот" })).status).toBe(401);
    expect((await http().delete("/me").set(bearer(t.access_token)).send({ password: "длинный пароль" })).status).toBe(204);
    expect((await db.query("SELECT 1 FROM learn.users WHERE id = $1", [t.user.id])).rowCount).toBe(0);
    expect((await db.query("SELECT 1 FROM learn.favorite_events WHERE user_id = $1", [t.user.id])).rowCount).toBe(0);
    expect((await http().get("/me").set(bearer(t.access_token))).status).toBe(401);
    expect((await http().post("/auth/refresh").send({ refresh_token: t.refresh_token })).status).toBe(401);
  });
});
