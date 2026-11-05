import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PoolClient } from "pg";
import { DbService } from "../db/db.service";
import { LEARNER_ROLE, STAFF_ROLES } from "./roles";

/** Срок жизни access-токена — ACCESS_TOKEN_TTL_MIN (infra/.env.example, по умолчанию 20 минут). */
export const ACCESS_TTL_MIN = Number(process.env.ACCESS_TOKEN_TTL_MIN ?? 20);
/** Срок жизни refresh-токена — REFRESH_TOKEN_TTL_DAYS (по умолчанию 30 дней). */
export const REFRESH_TTL_DAYS = Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30);
/**
 * Повтор заменённого токена в первые секунды после замены — гонка, а не кража: две вкладки или
 * два запроса клиента обновлялись одновременно с одной и той же cookie. Тогда просто 401, без
 * отзыва всего входа (иначе пользователя выкидывало бы из всех вкладок).
 */
const REUSE_GRACE_SEC = 10;

export interface IssuedTokens {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_at: Date;
  /** must_change_password — вход по временному паролю из админки (0034): сначала сменить пароль. */
  user: { id: string; name: string; role: string; must_change_password: boolean };
}

type TokenUser = { id: string; role: string; display_name: string; must_change_password?: boolean };

/** Каким входом выдан токен: обновление повторяет проверки именно этого входа (миграция 0007). */
export type Audience = "staff" | "learner";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
/** Одинаковый ответ на любую проблему с refresh-токеном: не подсказываем, что именно не так. */
const invalid = () => new UnauthorizedException("Сессия истекла — войдите заново");

/**
 * access — RS256 JWT на ACCESS_TTL_MIN; refresh — непрозрачные 32 байта, в базе только sha256
 * (learn.refresh_tokens, миграция 0006). Ротация при каждом обновлении; повторное предъявление
 * заменённого токена = кража → отзываем всю семью (05-security.md, «Отзыв»).
 */
@Injectable()
export class TokensService {
  constructor(@Inject(DbService) private readonly db: DbService, @Inject(JwtService) private readonly jwt: JwtService) {}

  /** Новый вход: прежний токен этого устройства отзывается, начинается новая семья. */
  async issueForLogin(
    user: TokenUser, deviceId: string, audience: Audience = "staff",
  ): Promise<IssuedTokens> {
    const client = await this.db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = 'relogin'
         WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL`, [user.id, deviceId]);
      const { issued } = await this.insert(client, user, deviceId, randomUUID(), audience);
      await client.query("COMMIT");
      return issued;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * Обмен refresh-токена на новую пару. Повторяет проверки входа, которым токен выдан, — по любому
   * каналу (cookie или тело): аккаунт не заблокирован (есть пароль), у токена сотрудника — роль
   * сотрудника. Не прошёл — отзывается весь вход. Роль в новом access-токене — из базы.
   */
  async rotate(token: string): Promise<IssuedTokens> {
    if (!token || token.length > 200) throw invalid();
    const client = await this.db.pool.connect();
    let committed = false;
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{
        id: string; user_id: string; device_id: string; family_id: string; audience: Audience; expired: boolean;
        revoked_at: Date | null; revoked_reason: string | null; recent: boolean; role: string; display_name: string;
        active: boolean; must_change_password: boolean;
      }>(
        `SELECT t.id, t.user_id, t.device_id, t.family_id, t.audience, t.expires_at <= now() AS expired, t.revoked_at,
                t.revoked_reason, t.revoked_at > now() - make_interval(secs => ${REUSE_GRACE_SEC}) AS recent,
                u.role, u.display_name, u.must_change_password,
                u.password_hash IS NOT NULL AND u.disabled_at IS NULL AS active
         FROM learn.refresh_tokens t JOIN learn.users u ON u.id = t.user_id
         WHERE t.token_hash = $1 FOR UPDATE OF t`, [hashToken(token)]);
      const t = rows[0];
      if (!t) throw invalid();
      if (t.revoked_at) {
        if (t.revoked_reason === "rotated" && !t.recent) {
          // Этот токен уже обменяли — кто-то пользуется копией. Отзываем весь вход.
          await client.query(
            `UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = 'reuse_detected'
             WHERE family_id = $1 AND revoked_at IS NULL`, [t.family_id]);
          await client.query("COMMIT");
          committed = true;
        }
        throw invalid();
      }
      if (t.expired) throw invalid();
      const lost = !t.active ? "account_disabled"
        : t.audience === "staff" && !(STAFF_ROLES as readonly string[]).includes(t.role) ? "role_changed"
          : t.audience === "learner" && t.role !== LEARNER_ROLE ? "role_changed" : null;
      if (lost) {
        await client.query(
          "UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = $2 WHERE family_id = $1 AND revoked_at IS NULL",
          [t.family_id, lost]);
        await client.query("COMMIT");
        committed = true;
        throw invalid();
      }
      // Сначала отзываем старый (на устройстве может быть только один действующий токен), затем выдаём новый.
      await client.query(
        "UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = 'rotated' WHERE id = $1", [t.id]);
      const { id: newId, issued } = await this.insert(
        client, { id: t.user_id, role: t.role, display_name: t.display_name, must_change_password: t.must_change_password }, t.device_id, t.family_id, t.audience);
      await client.query("UPDATE learn.refresh_tokens SET replaced_by = $2 WHERE id = $1", [t.id, newId]);
      await client.query("COMMIT");
      return issued;
    } catch (e) {
      if (!committed) await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  /** Выход: отзываем предъявленный токен. Неизвестный или уже отозванный — молча (идемпотентно). */
  async revoke(token: string): Promise<void> {
    if (!token || token.length > 200) return;
    await this.db.query(
      `UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = 'logout'
       WHERE token_hash = $1 AND revoked_at IS NULL`, [hashToken(token)]);
  }

  private async insert(
    c: PoolClient, user: TokenUser, deviceId: string, familyId: string, audience: Audience,
  ) {
    const refresh = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + REFRESH_TTL_DAYS * 86_400_000);
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO learn.refresh_tokens(user_id, device_id, family_id, token_hash, expires_at, audience)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [user.id, deviceId, familyId, hashToken(refresh), expiresAt, audience]);
    // sid — id входа: AuthGuard проверяет по нему, что вход не отозван (выход, кража, смена роли).
    // aud — каким входом выдан: токен ученика не открывает админку, токен сотрудника — приложение.
    const access = await this.jwt.signAsync(
      { sub: user.id, role: user.role, sid: familyId }, { algorithm: "RS256", expiresIn: `${ACCESS_TTL_MIN}m`, audience });
    const issued: IssuedTokens = {
      access_token: access, expires_in: ACCESS_TTL_MIN * 60, refresh_token: refresh, refresh_expires_at: expiresAt,
      user: { id: user.id, name: user.display_name, role: user.role, must_change_password: !!user.must_change_password },
    };
    return { id: rows[0].id, issued };
  }
}
