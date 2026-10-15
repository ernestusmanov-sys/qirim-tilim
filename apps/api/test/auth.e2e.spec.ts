process.env.NODE_ENV = "test";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client } from "pg";
import request from "supertest";
import { migrate } from "../scripts/migrate";
import { Fixture, PASSWORD, seed, TEST_API_URL, TEST_URL } from "./fixtures";

process.env.DATABASE_URL = TEST_URL;
process.env.API_DATABASE_URL = TEST_API_URL;   // приложение — с правами qirim_api

/** Вход, обновление и выход сотрудника (05-security.md «Аутентификация», миграция 0006). */
let app: INestApplication;
let fx: Fixture;
let db: Client;

const http = () => request(app.getHttpServer());
const CSRF = { "x-qirim-csrf": "1" };

/** Значение cookie qt_refresh из ответа и её атрибуты. */
function refreshCookie(res: request.Response) {
  const raw = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("qt_refresh="));
  if (!raw) return null;
  const value = decodeURIComponent(raw.split(";")[0].slice("qt_refresh=".length));
  return { raw, value, header: `qt_refresh=${encodeURIComponent(value)}` };
}

async function staffLogin(device = "web-admin") {
  const res = await http().post("/auth/staff/login").set(CSRF).send({ email: fx.users.editor.email, password: PASSWORD, device_id: device });
  expect(res.status).toBe(200);
  return { res, cookie: refreshCookie(res)! };
}

beforeAll(async () => {
  await migrate(TEST_URL, false, () => undefined);
  fx = await seed();
  db = new Client({ connectionString: TEST_URL });
  await db.connect();
  await db.query("TRUNCATE learn.refresh_tokens");
  const { AppModule } = await import("../src/app.module");
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = mod.createNestApplication();
  await app.init();
});

afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("вход сотрудника", () => {
  it("refresh-токен приходит только в httpOnly-cookie, не в теле", async () => {
    const { res, cookie } = await staffLogin();
    expect(res.body.access_token).toBeTruthy();
    expect(res.body.refresh_token).toBeUndefined();
    expect(cookie.raw).toMatch(/HttpOnly/i);
    expect(cookie.raw).toMatch(/SameSite=Strict/i);
    expect(cookie.raw).toMatch(/Path=\/auth/i);
    // в базе — только хеш
    const row = (await db.query("SELECT token_hash FROM learn.refresh_tokens WHERE revoked_at IS NULL")).rows[0];
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.token_hash).not.toBe(cookie.value);
  });

  it("повторный вход с того же устройства отзывает прежний токен", async () => {
    const first = await staffLogin("laptop");
    await staffLogin("laptop");
    const r = await http().post("/auth/refresh").set(CSRF).set("Cookie", first.cookie.header);
    expect(r.status).toBe(401);
  });
});

describe("обновление", () => {
  it("cookie + заголовок CSRF → новая пара, старый токен заменён", async () => {
    const { cookie } = await staffLogin("rotate");
    const r = await http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header);
    expect(r.status).toBe(200);
    expect(r.body.access_token).toBeTruthy();
    expect(r.body.user.role).toBe("editor");
    const next = refreshCookie(r)!;
    expect(next.value).not.toBe(cookie.value);
    const summary = await http().get("/admin/review/summary").set("Authorization", `Bearer ${r.body.access_token}`);
    expect(summary.status).toBe(200);
  });

  it("без заголовка CSRF cookie не принимается (чужая страница так не сможет)", async () => {
    const { cookie } = await staffLogin("csrf");
    const r = await http().post("/auth/refresh").set("Cookie", cookie.header);
    expect(r.status).toBe(403);
  });

  it("повторное предъявление уже заменённого токена — кража: отзывается весь вход", async () => {
    const { cookie: stolen } = await staffLogin("theft");
    const legit = await http().post("/auth/refresh").set(CSRF).set("Cookie", stolen.header);
    const legitNext = refreshCookie(legit)!;
    // копию предъявили позже окна гонки (10 с)
    await db.query("UPDATE learn.refresh_tokens SET revoked_at = now() - interval '1 minute' WHERE device_id = 'theft' AND revoked_reason = 'rotated'");
    const replay = await http().post("/auth/refresh").set(CSRF).set("Cookie", stolen.header);
    expect(replay.status).toBe(401);
    // и законная ветка тоже больше не работает
    const after = await http().post("/auth/refresh").set(CSRF).set("Cookie", legitNext.header);
    expect(after.status).toBe(401);
    const reasons = (await db.query(
      `SELECT revoked_reason, count(*)::int AS n FROM learn.refresh_tokens t
       WHERE family_id = (SELECT family_id FROM learn.refresh_tokens WHERE device_id = 'theft' LIMIT 1) GROUP BY 1 ORDER BY 1`)).rows;
    expect(reasons).toEqual([{ revoked_reason: "reuse_detected", n: 1 }, { revoked_reason: "rotated", n: 1 }]);
  });

  it("одновременное обновление из двух вкладок — не кража: вход сохраняется", async () => {
    const { cookie } = await staffLogin("tabs");
    const [a, b] = await Promise.all([
      http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header),
      http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
    // проигравший ответ не должен стирать cookie — иначе он затёр бы свежую cookie победителя
    expect(refreshCookie(a.status === 401 ? a : b)).toBeNull();
    const winner = refreshCookie(a.status === 200 ? a : b)!;
    expect((await http().post("/auth/refresh").set(CSRF).set("Cookie", winner.header)).status).toBe(200);
  });

  it("истёкший, неизвестный и мусорный токены — одинаковый 401", async () => {
    const { cookie } = await staffLogin("expired");
    await db.query("UPDATE learn.refresh_tokens SET expires_at = now() - interval '1 second' WHERE device_id = 'expired'");
    for (const header of [cookie.header, "qt_refresh=nope", "qt_refresh=%E0%A4%A"]) {
      const r = await http().post("/auth/refresh").set(CSRF).set("Cookie", header);
      expect(r.status).toBe(401);
    }
    expect((await http().post("/auth/refresh").set(CSRF)).status).toBe(401);
  });

  it("у сотрудника отняли роль — не обновиться ни через cookie, ни через тело; вход отозван", async () => {
    const viaCookie = await staffLogin("demoted-cookie");
    const viaBody = await staffLogin("demoted-body");
    await db.query("UPDATE learn.users SET role = 'learner' WHERE id = $1", [fx.users.editor.id]);
    try {
      expect((await http().post("/auth/refresh").set(CSRF).set("Cookie", viaCookie.cookie.header)).status).toBe(401);
      expect((await http().post("/auth/refresh").send({ refresh_token: viaBody.cookie.value })).status).toBe(401);
      const reasons = (await db.query(
        "SELECT DISTINCT revoked_reason FROM learn.refresh_tokens WHERE device_id LIKE 'demoted-%'")).rows.map((r) => r.revoked_reason);
      expect(reasons).toEqual(["role_changed"]);
    } finally {
      await db.query("UPDATE learn.users SET role = 'editor' WHERE id = $1", [fx.users.editor.id]);
    }
  });

  it("заблокированный аккаунт (пароль снят) не обновляется", async () => {
    const { cookie } = await staffLogin("disabled");
    const saved = (await db.query("SELECT password_hash FROM learn.users WHERE id = $1", [fx.users.editor.id])).rows[0].password_hash;
    await db.query("UPDATE learn.users SET password_hash = NULL WHERE id = $1", [fx.users.editor.id]);
    try {
      expect((await http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header)).status).toBe(401);
      expect((await db.query("SELECT revoked_reason FROM learn.refresh_tokens WHERE device_id = 'disabled'")).rows[0].revoked_reason)
        .toBe("account_disabled");
    } finally {
      await db.query("UPDATE learn.users SET password_hash = $2 WHERE id = $1", [fx.users.editor.id, saved]);
    }
  });

  it("токен в теле запроса (мобильный клиент) — ответ тоже в теле, без cookie", async () => {
    const { cookie } = await staffLogin("mobile");
    const r = await http().post("/auth/refresh").send({ refresh_token: cookie.value });
    expect(r.status).toBe(200);
    expect(r.body.refresh_token).toBeTruthy();
    expect(refreshCookie(r)).toBeNull();
  });
});

describe("вход без защитного заголовка", () => {
  it("403 — вход ставит cookie, чужая страница не должна уметь его вызвать", async () => {
    const res = await http().post("/auth/staff/login").send({ email: fx.users.editor.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(refreshCookie(res)).toBeNull();
  });
});

describe("отзыв действует сразу, не через 20 минут", () => {
  const summary = (access: string) => http().get("/admin/review/summary").set("Authorization", `Bearer ${access}`);

  it("после выхода выданный access-токен больше не работает", async () => {
    const { res, cookie } = await staffLogin("instant-logout");
    expect((await summary(res.body.access_token)).status).toBe(200);
    await http().post("/auth/logout").set(CSRF).set("Cookie", cookie.header);
    expect((await summary(res.body.access_token)).status).toBe(401);
  });

  it("после обнаружения кражи access-токены этого входа не работают", async () => {
    const { res, cookie } = await staffLogin("instant-theft");
    await http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header);
    await db.query("UPDATE learn.refresh_tokens SET revoked_at = now() - interval '1 minute' WHERE device_id = 'instant-theft' AND revoked_reason = 'rotated'");
    expect((await http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header)).status).toBe(401);
    expect((await summary(res.body.access_token)).status).toBe(401);
  });

  it("понижение роли действует на уже выданный access-токен", async () => {
    const { res } = await staffLogin("instant-demote");
    await db.query("UPDATE learn.users SET role = 'analyst' WHERE id = $1", [fx.users.editor.id]);
    try {
      const decide = await http().post(`/admin/review/groups/${fx.groups.agyz}/decision`)
        .set("Authorization", `Bearer ${res.body.access_token}`).send({ action: "postpone" });
      expect(decide.status).toBe(403);                 // в токене всё ещё editor, но роль берётся из базы
      expect((await summary(res.body.access_token)).status).toBe(200);
    } finally {
      await db.query("UPDATE learn.users SET role = 'editor' WHERE id = $1", [fx.users.editor.id]);
    }
  });
});

describe("выход", () => {
  it("отзывает токен и стирает cookie; повторный выход — тоже 204", async () => {
    const { cookie } = await staffLogin("logout");
    const out = await http().post("/auth/logout").set(CSRF).set("Cookie", cookie.header);
    expect(out.status).toBe(204);
    expect(refreshCookie(out)?.raw).toMatch(/Expires=Thu, 01 Jan 1970/i);
    expect((await http().post("/auth/refresh").set(CSRF).set("Cookie", cookie.header)).status).toBe(401);
    expect((await http().post("/auth/logout").set(CSRF).set("Cookie", cookie.header)).status).toBe(204);
  });
});
