import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { StaffRole } from "./roles";

export interface Actor {
  id: string;
  role: StaffRole;
}

export const ROLES_KEY = "roles";
/** Какие роли пускать в эндпоинт. Без декоратора — любой вошедший сотрудник. */
export const Roles = (...roles: StaffRole[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(JwtService) private readonly jwt: JwtService, @Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { actor?: Actor }>();
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException("Нужен вход");
    let payload: { sub: string; role: StaffRole };
    try {
      payload = await this.jwt.verifyAsync(token, { algorithms: ["RS256"] });
    } catch {
      throw new UnauthorizedException("Сессия недействительна или истекла");
    }
    const allowed = this.reflector.getAllAndOverride<StaffRole[] | undefined>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (allowed && !allowed.includes(payload.role)) throw new ForbiddenException("Недостаточно прав для этого действия");
    req.actor = { id: payload.sub, role: payload.role };
    return true;
  }
}
