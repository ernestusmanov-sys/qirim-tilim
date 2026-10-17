import { HttpException, HttpStatus } from "@nestjs/common";
import type { Request } from "express";

/**
 * Ограничение частоты для входа и регистрации: не больше AUTH_RATE_LIMIT попыток (по умолчанию 20)
 * за 10 минут с одного адреса на один эндпоинт. Перебор паролей и перебор адресов через «адрес уже
 * зарегистрирован» (ревью безопасности этапа 6) упираются в него. В памяти процесса: на один
 * экземпляр API этого достаточно; при нескольких — общий счётчик (Key Value), когда понадобится.
 * За прокси (Render) адрес клиента — из X-Forwarded-For: TRUST_PROXY=1 (main.ts).
 */
const WINDOW_MS = 10 * 60_000;
const hits = new Map<string, number[]>();

export function rateLimit(req: Request, bucket: string) {
  const limit = Number(process.env.AUTH_RATE_LIMIT ?? 20);
  const key = `${bucket}:${req.ip ?? "?"}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    throw new HttpException("Слишком много попыток — подождите несколько минут", HttpStatus.TOO_MANY_REQUESTS);
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 50_000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
}

/** Тестам — сбросить счётчики. */
export function resetRateLimit() {
  hits.clear();
}
