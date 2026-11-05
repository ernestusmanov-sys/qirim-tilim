import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, HttpCode, Inject, Post, Req, Res, UnauthorizedException, UseGuards } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import type { CookieOptions, Request, Response } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { DbService } from "../db/db.service";
import { parse } from "../validation";
import { Actor, AllowPendingPassword, AuthGuard } from "./auth.guard";
import { ARGON2_OPTIONS, LEARNER_ROLE, STAFF_ROLES } from "./roles";
import { rateLimit } from "./rate-limit";
import { IssuedTokens, TokensService } from "./tokens.service";

const DeviceId = z.string().trim().min(1).max(100).regex(/^[\w.:-]+$/);
const Login = z.object({ email: z.string().email(), password: z.string().min(1).max(200), device_id: DeviceId.optional() });
const LearnerLogin = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(200), device_id: DeviceId });
const Register = LearnerLogin.extend({
  password: z.string().min(8, "Пароль — не короче 8 знаков").max(200),
  display_name: z.string().trim().max(100).optional(),
});
const PasswordChange = z.object({
  current_password: z.string().min(1).max(200),
  new_password: z.string().min(8, "Пароль — не короче 8 знаков").max(200),
});
const StaffPasswordChange = PasswordChange.extend({ new_password: z.string().min(12, "Пароль — не короче 12 знаков").max(200) });
export { PasswordChange };
const TokenBody = z.object({ refresh_token: z.string().min(1).max(200).optional() }).default({});

/**
 * refresh-токен сотрудника живёт в httpOnly-cookie: JavaScript админки его не видит, так что XSS
 * не унесёт долгоживущий доступ. Cookie ограничена путём /auth и SameSite; запросы, которые
 * опираются на cookie, обязаны прислать заголовок CSRF_HEADER — он вызывает CORS-preflight,
 * а CORS пускает только адрес админки (ADMIN_ORIGIN). Мобильное приложение получит и вернёт
 * refresh-токен в теле запроса — для него cookie не нужна.
 */
export const REFRESH_COOKIE = "qt_refresh";
export const CSRF_HEADER = "x-qirim-csrf";
const COOKIE_PATH = "/auth";

function cookieOptions(expires?: Date): CookieOptions {
  const sameSite = (process.env.REFRESH_COOKIE_SAMESITE ?? "strict") as CookieOptions["sameSite"];
  // SameSite=None браузер принимает только вместе с Secure.
  const secure = process.env.REFRESH_COOKIE_SECURE ? process.env.REFRESH_COOKIE_SECURE === "true"
    : process.env.NODE_ENV === "production" || sameSite === "none";
  return { httpOnly: true, secure, sameSite, path: COOKIE_PATH, ...(expires && { expires }) };
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * Сменить пароль: проверка текущего, новый не равен текущему, временный пароль снимается, прочие входы закрываются. Общая для
 * сотрудника (auth/staff/password) и ученика (me/password).
 */
export async function changePassword(db: DbService, userId: string, current: string, next: string, keepSid: string | undefined) {
  const [u] = await db.query<{ password_hash: string | null }>("SELECT password_hash FROM learn.users WHERE id = $1", [userId]);
  if (!u?.password_hash || !(await verify(u.password_hash, current).catch(() => false))) {
    throw new UnauthorizedException("Неверный текущий пароль");
  }
  if (current === next) throw new BadRequestException("Новый пароль должен отличаться от текущего");
  const hashed = await hash(next, ARGON2_OPTIONS);
  await db.tx(userId, async (c) => {
    await c.query("UPDATE learn.users SET password_hash = $2, must_change_password = false WHERE id = $1", [userId, hashed]);
    // Пароль меняют и потому, что его узнал кто-то ещё: все прочие входы закрываются, остаётся этот (0035).
    await c.query(
      `UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = 'password_changed'
       WHERE user_id = $1 AND revoked_at IS NULL AND family_id IS DISTINCT FROM $2::uuid`, [userId, keepSid ?? null]);
  });
}

let dummy: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  dummy ??= hash(randomBytes(32).toString("hex"), ARGON2_OPTIONS);
  return dummy;
}

type LoginRow = {
  id: string; password_hash: string | null; role: string; display_name: string; disabled_at: Date | null; must_change_password: boolean;
};

@Controller("auth")
export class AuthController {
  constructor(@Inject(DbService) private readonly db: DbService, @Inject(TokensService) private readonly tokens: TokensService) {}

  /** Вход сотрудника. Ученики в админку не входят (решение владельца: аккаунты разделены). */
  @Post("staff/login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // Вход ставит cookie — тот же заголовок защиты, что у refresh/logout: иначе чужая страница
    // могла бы «войти» жертву в чужой аккаунт (login CSRF).
    if (req.headers[CSRF_HEADER] !== "1") throw new ForbiddenException("Нет заголовка защиты от подделки запроса");
    rateLimit(req, "staff-login");
    const { email, password, device_id } = parse(Login, body);
    const [user] = await this.db.query<LoginRow>(
      "SELECT id, password_hash, role, display_name, disabled_at, must_change_password FROM learn.users WHERE email = $1",
      [email.toLowerCase()],
    );
    // Одинаковый ответ и одинаковое время для «нет такого» и «не тот пароль» — не подсказываем,
    // какие адреса есть: для отсутствующего пользователя проверяем пароль против фиктивного хэша.
    const stored = user?.password_hash ?? (await dummyHash());
    const valid = await verify(stored, password).catch(() => false);
    const ok = valid && !!user?.password_hash && (STAFF_ROLES as readonly string[]).includes(user.role);
    if (!ok) throw new UnauthorizedException("Неверный адрес или пароль");
    // Заблокирован — говорим только тому, кто знает пароль (0034).
    if (user.disabled_at) throw new UnauthorizedException("Аккаунт заблокирован — обратитесь к владельцу");
    const issued = await this.tokens.issueForLogin(user, device_id ?? "web-admin", "staff");
    return this.respond(issued, res, true);
  }

  /**
   * Регистрация ученика (этап 6; раздел 50 ТЗ). Аккаунт — всегда ученик: API вставляет только почту,
   * хеш и имя, роль остаётся по умолчанию (миграция 0023, два барьера). refresh-токен — в теле:
   * приложение хранит его в защищённом хранилище устройства.
   * «Адрес уже зарегистрирован» говорит, что адрес занят (ревью безопасности): перебор ограничен
   * частотой (rate-limit.ts); полностью закроет подтверждение почты, когда появится отправка писем.
   */
  @Post("register")
  @HttpCode(201)
  async register(@Body() body: unknown, @Req() req: Request) {
    rateLimit(req, "register");
    const { email, password, device_id, display_name } = parse(Register, body);
    const passwordHash = await hash(password, ARGON2_OPTIONS);
    const user = await this.db.transaction(async (c) => {
      const { rows } = await c.query<{ id: string; role: string; display_name: string }>(
        `INSERT INTO learn.users(email, password_hash, display_name) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING RETURNING id, role, display_name`,
        [email.toLowerCase(), passwordHash, display_name || email.split("@")[0]]);
      if (!rows[0]) throw new ConflictException("Этот адрес уже зарегистрирован — войдите");
      await c.query("INSERT INTO learn.user_settings(user_id) VALUES ($1)", [rows[0].id]);
      return rows[0];
    });
    await this.registerDevice(user.id, device_id);
    return this.tokens.issueForLogin(user, device_id, "learner");
  }

  /** Вход ученика. Сотрудник этим входом не входит (решение 7) — ответ тот же, что на неверный пароль. */
  @Post("login")
  @HttpCode(200)
  async learnerLogin(@Body() body: unknown, @Req() req: Request) {
    rateLimit(req, "login");
    const { email, password, device_id } = parse(LearnerLogin, body);
    const [user] = await this.db.query<LoginRow>(
      "SELECT id, password_hash, role, display_name, disabled_at, must_change_password FROM learn.users WHERE email = $1",
      [email.toLowerCase()]);
    const stored = user?.password_hash ?? (await dummyHash());
    const valid = await verify(stored, password).catch(() => false);
    if (!(valid && !!user?.password_hash && user.role === LEARNER_ROLE)) throw new UnauthorizedException("Неверный адрес или пароль");
    if (user.disabled_at) throw new UnauthorizedException("Аккаунт заблокирован — обратитесь в поддержку");
    await this.registerDevice(user.id, device_id);
    return this.tokens.issueForLogin(user, device_id, "learner");
  }

  /** Устройство — с первого входа: время регистрации ограничивает время событий снизу (04-offline-sync.md). */
  private async registerDevice(userId: string, deviceId: string) {
    await this.db.query(
      "INSERT INTO learn.devices(user_id, device_id) VALUES ($1, $2) ON CONFLICT (user_id, device_id) DO NOTHING", [userId, deviceId]);
  }

  /**
   * Смена пароля сотрудником — в том числе временного из админки (0034). Действие от своего имени
   * (app.actor_id = сам): триггер разрешает сотруднику без владельца менять только себе пароль.
   */
  @Post("staff/password")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  @AllowPendingPassword()
  async staffPassword(@Body() body: unknown, @Req() req: Request & { actor: Actor }) {
    rateLimit(req, "change-password", undefined, req.actor.id);
    const { current_password, new_password } = parse(StaffPasswordChange, body);
    await changePassword(this.db, req.actor.id, current_password, new_password, req.actor.sid);
  }

  /**
   * Новая пара токенов. Токен — из cookie (админка, нужен заголовок CSRF) или из тела (мобильное
   * приложение). Ответ — тем же каналом, каким пришёл токен.
   */
  @Post("refresh")
  @HttpCode(200)
  async refresh(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { refresh_token: fromBody } = parse(TokenBody, body ?? {});
    const fromCookie = fromBody ? undefined : this.cookieToken(req);
    const token = fromBody ?? fromCookie;
    if (!token) throw new UnauthorizedException("Сессия истекла — войдите заново");
    // При ошибке cookie не стираем: проигравшая гонку вкладка стёрла бы свежую cookie соседней.
    // Недействительная cookie безвредна — следующий вход её заменит.
    // Проверки входа (роль сотрудника, аккаунт не заблокирован) rotate повторяет сам — по любому каналу.
    const issued = await this.tokens.rotate(token);
    return this.respond(issued, res, !!fromCookie);
  }

  /** Выход: отзываем refresh-токен и стираем cookie. Всегда 204 — ничего не подсказываем. */
  @Post("logout")
  @HttpCode(204)
  async logout(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { refresh_token: fromBody } = parse(TokenBody, body ?? {});
    const token = fromBody ?? this.cookieToken(req);
    if (token) await this.tokens.revoke(token);
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
  }

  /** Токен из cookie — только вместе с заголовком CSRF: чужая страница его прислать не сможет. */
  private cookieToken(req: Request): string | undefined {
    const token = readCookie(req, REFRESH_COOKIE);
    if (token && req.headers[CSRF_HEADER] !== "1") throw new ForbiddenException("Нет заголовка защиты от подделки запроса");
    return token;
  }

  private respond(issued: IssuedTokens, res: Response, viaCookie: boolean) {
    const { refresh_token, refresh_expires_at, ...rest } = issued;
    if (viaCookie) {
      res.cookie(REFRESH_COOKIE, refresh_token, cookieOptions(refresh_expires_at));
      return rest;
    }
    return { ...rest, refresh_token, refresh_expires_at };
  }
}
