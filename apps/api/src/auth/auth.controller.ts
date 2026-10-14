import { Body, Controller, HttpCode, Inject, Post, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { hash, verify } from "@node-rs/argon2";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { DbService } from "../db/db.service";
import { parse } from "../validation";
import { ARGON2_OPTIONS, STAFF_ROLES } from "./roles";

const Login = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });

let dummy: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  dummy ??= hash(randomBytes(32).toString("hex"), ARGON2_OPTIONS);
  return dummy;
}

/** Срок жизни access-токена — ACCESS_TOKEN_TTL_MIN (infra/.env.example, по умолчанию 20 минут). */
const TTL_MIN = Number(process.env.ACCESS_TOKEN_TTL_MIN ?? 20);

@Controller("auth")
export class AuthController {
  constructor(@Inject(DbService) private readonly db: DbService, @Inject(JwtService) private readonly jwt: JwtService) {}

  /** Вход сотрудника. Ученики в админку не входят (решение владельца: аккаунты разделены). */
  @Post("staff/login")
  @HttpCode(200)
  async login(@Body() body: unknown) {
    const { email, password } = parse(Login, body);
    const [user] = await this.db.query<{ id: string; password_hash: string | null; role: string; display_name: string }>(
      "SELECT id, password_hash, role, display_name FROM learn.users WHERE email = $1",
      [email.toLowerCase()],
    );
    // Одинаковый ответ и одинаковое время для «нет такого» и «не тот пароль» — не подсказываем,
    // какие адреса есть: для отсутствующего пользователя проверяем пароль против фиктивного хэша.
    const stored = user?.password_hash ?? (await dummyHash());
    const valid = await verify(stored, password).catch(() => false);
    const ok = valid && !!user?.password_hash && (STAFF_ROLES as readonly string[]).includes(user.role);
    if (!ok) throw new UnauthorizedException("Неверный адрес или пароль");
    const token = await this.jwt.signAsync({ sub: user.id, role: user.role }, { algorithm: "RS256", expiresIn: `${TTL_MIN}m` });
    return { access_token: token, expires_in: TTL_MIN * 60, user: { id: user.id, name: user.display_name, role: user.role } };
  }
}
