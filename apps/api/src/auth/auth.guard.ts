import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { DbService } from "../db/db.service";
import { STAFF_ROLES, StaffRole } from "./roles";

export interface Actor {
  id: string;
  role: StaffRole;
  /** Вход (семья refresh-токенов), которым выдан access-токен: смена пароля закрывает остальные. */
  sid?: string;
}

export const ROLES_KEY = "roles";
/** Какие роли пускать в эндпоинт. Без декоратора — любой вошедший сотрудник. */
export const Roles = (...roles: StaffRole[]) => SetMetadata(ROLES_KEY, roles);

export const PENDING_PASSWORD_KEY = "allowPendingPassword";
/**
 * Эндпоинт доступен и с временным паролем (must_change_password, 0034) — только смена пароля и «кто я».
 * Остальное с временным паролем — 403 с code = "password_change_required".
 */
export const AllowPendingPassword = () => SetMetadata(PENDING_PASSWORD_KEY, true);

export const passwordChangeRequired = () =>
  new ForbiddenException({ message: "Задайте свой пароль вместо временного", code: "password_change_required" });

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DbService) private readonly db: DbService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { actor?: Actor }>();
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException("Нужен вход");
    let payload: { sub: string; role: StaffRole; sid?: string };
    try {
      // Только токен входа сотрудника: токен ученика сюда не пройдёт (миграция 0023, решение 7).
      payload = await this.jwt.verifyAsync(token, { algorithms: ["RS256"], audience: "staff" });
    } catch {
      throw new UnauthorizedException("Сессия недействительна или истекла");
    }
    // Подпись — ещё не всё: вход мог быть отозван (выход, кража, смена роли), аккаунт —
    // заблокирован. Проверяем по базе на каждом запросе и берём роль оттуда, а не из токена:
    // иначе отзыв и понижение роли действовали бы только через ACCESS_TTL_MIN минут.
    const [state] = payload.sid ? await this.db.query<{ role: StaffRole; live: boolean; must_change_password: boolean }>(
      `SELECT u.role, u.must_change_password, (u.password_hash IS NOT NULL AND u.disabled_at IS NULL AND EXISTS (
                SELECT 1 FROM learn.refresh_tokens t
                WHERE t.family_id = $2 AND t.user_id = u.id AND t.revoked_at IS NULL AND t.expires_at > now())) AS live
       FROM learn.users u WHERE u.id = $1`, [payload.sub, payload.sid]) : [];
    if (!state?.live) throw new UnauthorizedException("Сессия недействительна или истекла");
    if (!(STAFF_ROLES as readonly string[]).includes(state.role)) throw new ForbiddenException("Недостаточно прав для этого действия");
    if (state.must_change_password
        && !this.reflector.getAllAndOverride<boolean>(PENDING_PASSWORD_KEY, [ctx.getHandler(), ctx.getClass()])) {
      throw passwordChangeRequired();
    }
    const allowed = this.reflector.getAllAndOverride<StaffRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (allowed && !allowed.includes(state.role)) throw new ForbiddenException("Недостаточно прав для этого действия");
    req.actor = { id: payload.sub, role: state.role, sid: payload.sid };
    return true;
  }
}
