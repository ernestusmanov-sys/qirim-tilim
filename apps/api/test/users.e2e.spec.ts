process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { resetRateLimit } from "../src/auth/rate-limit";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;

/** Этап 7, шаг 1: раздел «Пользователи» (22-stage7-users-plan.md, 0034). */
let app: INestApplication;
let fx: Fixture;
let db: Client;
let api: Client;
const http = () => request(app.getHttpServer());
const CSRF = { "x-qirim-csrf": "1" };
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];
const ids: Record<string, string> = {};
const tok: Record<string, string> = {};

async function staffLogin(email: string, password = PASSWORD) {
  return http().post("/auth/staff/login").set(CSRF).send({ email, password });
}

async function learnerLogin(email: string, password: string, device = "phone-1") {
  return http().post("/auth/login").send({ email, password, device_id: device });
}

/** Прямой SQL от имени API (qirim_api) с заданным актором — проверка триггера 0034 мимо API. */
async function asApi(actor: string | null, sql: string, p: unknown[] = []) {
  await api.query("BEGIN");
  try {
    if (actor) await api.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [actor]);
    await api.query(sql, p);
    await api.query("COMMIT");
  } catch (e) {
    await api.query("ROLLBACK");
    throw e;
  }
}

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  api = new Client({ connectionString: TEST_API_URL });
  await api.connect();
  const staff = async (email: string, role: string) => (await one(
    `INSERT INTO learn.users(email, password_hash, display_name, role)
     SELECT $2, password_hash, $2, $3 FROM learn.users WHERE email = $1 RETURNING id`, [fx.users.editor.email, email, role])).id as string;
  ids.owner = await staff("owner@qirim.test", "owner");
  ids.support = await staff("support@qirim.test", "support");
  ids.analyst = await staff("analyst@qirim.test", "analyst");
  ids.editor = fx.users.editor.id;
  ids.author = fx.users.author.id;
  ids.learner = fx.users.learner.id;
  await db.query("UPDATE learn.users SET display_name = 'Ученик' WHERE id = $1", [ids.learner]);   // имя ≠ почта
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
  for (const who of ["owner", "support", "analyst", "editor", "author"]) {
    const email = who === "editor" ? fx.users.editor.email : who === "author" ? fx.users.author.email : `${who}@qirim.test`;
    tok[who] = (await staffLogin(email)).body.access_token;
  }
});

beforeEach(() => resetRateLimit());

afterAll(async () => {
  await db?.end();
  await api?.end();
  await app?.close();
});

describe("список и карточка ученика", () => {
  it("видят владелец, редактор, аналитик, поддержка; автор — нет", async () => {
    for (const who of ["owner", "editor", "analyst", "support"]) {
      const res = await http().get("/admin/users/learners").set(bearer(tok[who]));
      expect(res.status).toBe(200);
      expect(res.body.items.map((u: { id: string }) => u.id)).toContain(ids.learner);
    }
    expect((await http().get("/admin/users/learners").set(bearer(tok.author))).status).toBe(403);
  });

  it("аналитик не видит почту и не ищет по ней (решение 4)", async () => {
    const list = await http().get("/admin/users/learners").set(bearer(tok.analyst));
    expect(list.body.items[0].email).toBeNull();
    const byEmail = await http().get("/admin/users/learners").query({ q: "learner@qirim" }).set(bearer(tok.analyst));
    expect(byEmail.body.items).toHaveLength(0);
    const card = await http().get(`/admin/users/learners/${ids.learner}`).set(bearer(tok.analyst));
    expect(card.status).toBe(200);
    expect(card.body.user.email).toBeNull();
    const asOwner = await http().get(`/admin/users/learners/${ids.learner}`).set(bearer(tok.owner));
    expect(asOwner.body.user.email).toBe(fx.users.learner.email);
    expect(asOwner.body.xp.total).toBe(0);
  });

  it("отклонённые сервером события — в карточке и в списке (0037)", async () => {
    const a = await http().post("/auth/register").send({ email: "rejected@qirim.test", password: "пароль ученика 1", device_id: "emu" });
    const ev = { client_event_id: "8c7f0a6e-6d1e-4a52-9a77-0d6c2f1d4e11", occurred_at: new Date().toISOString(),
      kind: "progress", lesson_id: "4a6336c9-d6e1-4f1c-8b40-2458edf813d5", release_version: 17, status: "completed" };
    await http().post("/sync/push").set(bearer(a.body.access_token)).send({ app_version: "0.3.7", events: [ev, { kind: "что-то" }] });
    const card = await http().get(`/admin/users/learners/${a.body.user.id}`).set(bearer(tok.analyst));
    expect(card.body.rejected).toMatchObject({ total: 2, last_7d: 2 });
    expect(card.body.rejected.reasons).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "unknown_release", kind: "progress", n: 1 })]));
    expect(card.body.rejected.recent[0]).toMatchObject({ device_id: "emu", app_version: "0.3.7" });
    const list = await http().get("/admin/users/learners").query({ q: "rejected@qirim" }).set(bearer(tok.owner));
    expect(list.body.items[0].rejected_7d).toBe(2);
  });

  it("сотрудник — не ученик: карточка ученика 404", async () => {
    expect((await http().get(`/admin/users/learners/${ids.editor}`).set(bearer(tok.owner))).status).toBe(404);
  });
});

describe("сотрудники — только владелец", () => {
  it("список сотрудников: владелец — да, остальные — 403", async () => {
    expect((await http().get("/admin/users/staff").set(bearer(tok.owner))).status).toBe(200);
    for (const who of ["support", "editor", "analyst"]) expect((await http().get("/admin/users/staff").set(bearer(tok[who]))).status).toBe(403);
  });

  it("поддержка не блокирует сотрудника и не меняет роль", async () => {
    expect((await http().post(`/admin/users/${ids.editor}/block`).set(bearer(tok.support))).status).toBe(403);
    expect((await http().patch(`/admin/users/staff/${ids.editor}/role`).set(bearer(tok.support)).send({ role: "owner" })).status).toBe(403);
  });

  it("владелец меняет роль — права меняются сразу; в журнал пишется", async () => {
    expect((await http().patch(`/admin/users/staff/${ids.author}/role`).set(bearer(tok.owner)).send({ role: "analyst" })).status).toBe(204);
    expect((await http().get("/admin/users/learners").set(bearer(tok.author))).status).toBe(200);   // аналитик видит учеников
    const card = await http().get(`/admin/users/staff/${ids.author}`).set(bearer(tok.owner));
    expect(card.body.actions[0]).toMatchObject({ action: "user.role", detail: { from: "author", to: "analyst" } });
    await http().patch(`/admin/users/staff/${ids.author}/role`).set(bearer(tok.owner)).send({ role: "author" });
  });

  it("себе роль не меняют; последнего владельца не понизить и не заблокировать", async () => {
    expect((await http().patch(`/admin/users/staff/${ids.owner}/role`).set(bearer(tok.owner)).send({ role: "editor" })).status).toBe(403);
    expect((await http().post(`/admin/users/${ids.owner}/block`).set(bearer(tok.owner))).status).toBe(403);
    // Мимо API: триггер держит и себя, и последнего владельца.
    await expect(asApi(ids.owner, "UPDATE learn.users SET role = 'editor' WHERE id = $1", [ids.owner])).rejects.toThrow(/Себе роль/);
  });

  it("мимо API: без владельца сотрудника не тронуть, ученика в сотрудники не превратить", async () => {
    await expect(asApi(ids.support, "UPDATE learn.users SET role = 'owner' WHERE id = $1", [ids.support])).rejects.toThrow(/только владелец/);
    await expect(asApi(null, "UPDATE learn.users SET disabled_at = now() WHERE id = $1", [ids.editor])).rejects.toThrow(/только владелец/);
    await expect(asApi(ids.support, "INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ('x@x.test', 'h', 'x', 'owner')"))
      .rejects.toThrow(/только владелец/);
    await expect(asApi(ids.owner, "UPDATE learn.users SET role = 'editor' WHERE id = $1", [ids.learner])).rejects.toThrow(/разные аккаунты/);
    await expect(asApi(ids.owner, "DELETE FROM learn.users WHERE id = $1", [ids.editor])).rejects.toThrow(/блокируют/);
  });

  it("приглашение: временный пароль один раз, вход пускает только к смене пароля", async () => {
    const inv = await http().post("/admin/users/staff").set(bearer(tok.owner))
      .send({ email: "New.Editor@qirim.test", display_name: "Новый редактор", role: "editor" });
    expect(inv.status).toBe(201);
    expect(inv.body.password).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    expect((await http().post("/admin/users/staff").set(bearer(tok.owner))
      .send({ email: "new.editor@qirim.test", display_name: "x", role: "editor" })).status).toBe(409);

    const login = await staffLogin("new.editor@qirim.test", inv.body.password);
    expect(login.status).toBe(200);
    expect(login.body.user.must_change_password).toBe(true);
    const t = login.body.access_token;
    const blocked = await http().get("/admin/journal").set(bearer(t));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("password_change_required");

    expect((await http().post("/auth/staff/password").set(bearer(t))
      .send({ current_password: inv.body.password, new_password: "short" })).status).toBe(400);
    expect((await http().post("/auth/staff/password").set(bearer(t))
      .send({ current_password: "wrong", new_password: "новый длинный пароль" })).status).toBe(401);
    expect((await http().post("/auth/staff/password").set(bearer(t))
      .send({ current_password: inv.body.password, new_password: "новый длинный пароль" })).status).toBe(204);
    expect((await http().get("/admin/journal").set(bearer(t))).status).toBe(200);
    expect((await staffLogin("new.editor@qirim.test", "новый длинный пароль")).status).toBe(200);
  });
});

describe("действия над учеником", () => {
  let learnerToken = "";
  const learnerPassword = "пароль ученика 1";

  beforeAll(async () => {
    const reg = await http().post("/auth/register").send({ email: "emine@qirim.test", password: learnerPassword, device_id: "phone-1" });
    ids.emine = reg.body.user.id;
    learnerToken = reg.body.access_token;
  });

  it("редактор и аналитик смотрят, но не блокируют", async () => {
    for (const who of ["editor", "analyst"]) expect((await http().post(`/admin/users/${ids.emine}/block`).set(bearer(tok[who]))).status).toBe(403);
  });

  it("блокировка выбивает действующий вход и не пускает снова; разблокировка — пускает", async () => {
    expect((await http().get("/me").set(bearer(learnerToken))).status).toBe(200);
    expect((await http().post(`/admin/users/${ids.emine}/block`).set(bearer(tok.support)).send({ reason: "спам" })).status).toBe(204);
    expect((await http().get("/me").set(bearer(learnerToken))).status).toBe(401);
    const again = await learnerLogin("emine@qirim.test", learnerPassword);
    expect(again.status).toBe(401);
    expect(again.body.message).toMatch(/заблокирован/);
    const filtered = await http().get("/admin/users/learners").query({ filter: "disabled" }).set(bearer(tok.owner));
    expect(filtered.body.items.map((u: { id: string }) => u.id)).toEqual([ids.emine]);
    expect((await http().post(`/admin/users/${ids.emine}/block`).set(bearer(tok.support))).status).toBe(409);
    expect((await http().post(`/admin/users/${ids.emine}/unblock`).set(bearer(tok.support))).status).toBe(204);
    const back = await learnerLogin("emine@qirim.test", learnerPassword);
    expect(back.status).toBe(200);
    learnerToken = back.body.access_token;
  });

  it("выйти на всех устройствах", async () => {
    expect((await http().post(`/admin/users/${ids.emine}/sign-out`).set(bearer(tok.support))).status).toBe(204);
    expect((await http().get("/me").set(bearer(learnerToken))).status).toBe(401);
  });

  it("временный пароль: старый не подходит, до смены — только профиль и смена пароля", async () => {
    const res = await http().post(`/admin/users/${ids.emine}/temporary-password`).set(bearer(tok.support));
    expect(res.status).toBe(201);
    expect((await learnerLogin("emine@qirim.test", learnerPassword)).status).toBe(401);
    const login = await learnerLogin("emine@qirim.test", res.body.password);
    expect(login.status).toBe(200);
    expect(login.body.user.must_change_password).toBe(true);
    const t = login.body.access_token;
    expect((await http().get("/me").set(bearer(t))).body.must_change_password).toBe(true);
    const sync = await http().get("/sync/pull").set(bearer(t));
    expect(sync.status).toBe(403);
    expect(sync.body.code).toBe("password_change_required");
    expect((await http().post("/me/password").set(bearer(t))
      .send({ current_password: res.body.password, new_password: "мой новый пароль" })).status).toBe(204);
    expect((await http().get("/sync/pull").set(bearer(t))).status).toBe(200);
    const card = await http().get(`/admin/users/learners/${ids.emine}`).set(bearer(tok.owner));
    expect(card.body.actions.map((a: { action: string }) => a.action)).toEqual(
      ["user.temp_password", "user.sign_out", "user.unblock", "user.block"]);
    expect(JSON.stringify(card.body.actions)).not.toContain(res.body.password);
  });

  it("смена пароля закрывает прочие входы, текущий остаётся (0035)", async () => {
    const a = await http().post("/auth/register").send({ email: "aliye@qirim.test", password: "пароль Алие 1", device_id: "phone-1" });
    const b = await learnerLogin("aliye@qirim.test", "пароль Алие 1", "phone-2");
    expect((await http().post("/me/password").set(bearer(a.body.access_token))
      .send({ current_password: "пароль Алие 1", new_password: "новый пароль Алие" })).status).toBe(204);
    expect((await http().get("/me").set(bearer(a.body.access_token))).status).toBe(200);
    expect((await http().get("/me").set(bearer(b.body.access_token))).status).toBe(401);
    expect((await http().post("/auth/refresh").send({ refresh_token: b.body.refresh_token })).status).toBe(401);
    expect((await one("SELECT revoked_reason FROM learn.refresh_tokens WHERE user_id = $1 AND device_id = 'phone-2'",
      [a.body.user.id])).revoked_reason).toBe("password_changed");
  });

  it("удаление: только владелец, с вводом почты; данные ученика уходят каскадом", async () => {
    expect((await http().delete(`/admin/users/learners/${ids.emine}`).set(bearer(tok.support))
      .send({ confirm_email: "emine@qirim.test" })).status).toBe(403);
    expect((await http().delete(`/admin/users/learners/${ids.emine}`).set(bearer(tok.owner))
      .send({ confirm_email: "other@qirim.test" })).status).toBe(400);
    expect((await http().delete(`/admin/users/learners/${ids.emine}`).set(bearer(tok.owner))
      .send({ confirm_email: "EMINE@qirim.test" })).status).toBe(204);
    expect(await one("SELECT 1 FROM learn.users WHERE id = $1", [ids.emine])).toBeUndefined();
    expect(await one("SELECT 1 FROM learn.devices WHERE user_id = $1", [ids.emine])).toBeUndefined();
    expect((await one("SELECT action FROM ops.admin_audit WHERE target_id = $1 ORDER BY occurred_at DESC LIMIT 1", [ids.emine])).action)
      .toBe("user.delete");
  });

  it("сотрудника удалить нельзя", async () => {
    expect((await http().delete(`/admin/users/learners/${ids.editor}`).set(bearer(tok.owner))
      .send({ confirm_email: fx.users.editor.email })).status).toBe(400);
  });
});
