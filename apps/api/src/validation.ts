import { BadRequestException } from "@nestjs/common";
import { z, ZodTypeAny } from "zod";

/** Проверка входных данных: результат — с подставленными значениями по умолчанию; ошибка — 400 с перечнем полей. */
export function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const res = schema.safeParse(value);
  if (!res.success) {
    throw new BadRequestException({
      message: "Неверные данные запроса",
      issues: res.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return res.data;
}
