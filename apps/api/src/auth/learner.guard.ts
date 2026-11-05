import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { DbService } from "../db/db.service";
import { passwordChangeRequired, PENDING_PASSWORD_KEY } from "./auth.guard";
import { LEARNER_ROLE } from "./roles";

export interface Learner {
  id: string;
  /** Устройство, с которого выдан вход (refresh_tokens.device_id). */
  device_id: string;
  /** Вход (семья refresh-токенов) — смена пароля закрывает остальные входы. */
  sid: string;
}
export type LearnerRequest = Request & { learner: Learner };

/**
 * Вход ученика (этап 6): только токен с audience = learner и только аккаунт ученика. Как и у
 * сотрудника, вход проверяется по базе на каждом запросе — выход и удаление аккаунта действуют сразу.
 */
@Injectable()
export class LearnerGuard implements CanActivate {
  constructor(
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { learner?: Learner }>();
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException("Нужен вход");
    let payload: { sub: string; sid?: string };
    try {
      payload = await this.jwt.verifyAsync(token, { algorithms: ["RS256"], audience: "learner" });
    } catch {
      throw new UnauthorizedException("Сессия недействительна или истекла");
    }
    const [state] = payload.sid ? await this.db.query<{ device_id: string; must_change_password: boolean }>(
      `SELECT t.device_id, u.must_change_password FROM learn.refresh_tokens t JOIN learn.users u ON u.id = t.user_id
       WHERE t.family_id = $2 AND t.user_id = $1 AND t.audience = 'learner' AND u.role = $3 AND u.password_hash IS NOT NULL
         AND u.disabled_at IS NULL AND t.revoked_at IS NULL AND t.expires_at > now()
       LIMIT 1`, [payload.sub, payload.sid, LEARNER_ROLE]) : [];
    if (!state) throw new UnauthorizedException("Сессия недействительна или истекла");
    // Временный пароль из админки (0034): до смены — только смена пароля и профиль.
    if (state.must_change_password
        && !this.reflector.getAllAndOverride<boolean>(PENDING_PASSWORD_KEY, [ctx.getHandler(), ctx.getClass()])) {
      throw passwordChangeRequired();
    }
    req.learner = { id: payload.sub, device_id: state.device_id, sid: payload.sid! };
    return true;
  }
}
