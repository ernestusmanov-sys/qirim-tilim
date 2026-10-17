import { HttpException, HttpStatus } from "@nestjs/common";
import type { Request } from "express";

/**
 * Ограничение частоты для входа и регистрации: не больше AUTH_RATE_LIMIT попыток (по умолчанию 20)
 * за 10 минут с одного адреса на один эндпоинт. Перебор паролей и перебор адресов через «адрес уже
 * зарегистрирован» (ревью безопасности этапа 6) упираются в него. В памяти процесса: на один
 * экземпляр API этого достаточно; при нескольких — общий счётчик (Key Value), когда понадобится.
 * За прокси (Render) адрес клиента — из X-Forwarded-For: TRUST_PROXY — число прокси перед API (main.ts);
 * в продакшене без него API не стартует — иначе все клиенты делили бы один счётчик.
 */
const WINDOW_MS = 10 * 60_000;
/** Не больше стольких адресов в памяти: при переполнении вытесняются самые старые (Map хранит порядок вставки). */
const MAX_KEYS = 50_000;
const SWEEP_MS = 60_000;
const hits = new Map<string, number[]>();
let lastSweep = 0;

/** IPv6 — по сети /64: у одного абонента их миллионы адресов, иначе лимит обходится сменой адреса. */
export function clientKey(ip: string | undefined): string {
  if (!ip) return "?";
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (!v4.includes(":")) return v4;
  const [head] = v4.split("::");
  const groups = v4.includes("::") ? head.split(":").filter(Boolean) : v4.split(":");
  return `${[...groups, "0", "0", "0", "0"].slice(0, 4).join(":")}::/64`;
}

export function rateLimit(req: Request, bucket: string) {
  const limit = Number(process.env.AUTH_RATE_LIMIT ?? 20);
  const key = `${bucket}:${clientKey(req.ip)}`;
  const now = Date.now();
  if (now - lastSweep > SWEEP_MS) {
    lastSweep = now;
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    throw new HttpException("Слишком много попыток — подождите несколько минут", HttpStatus.TOO_MANY_REQUESTS);
  }
  recent.push(now);
  hits.delete(key);          // в конец очереди вытеснения
  hits.set(key, recent);
  while (hits.size > MAX_KEYS) hits.delete(hits.keys().next().value!);
}

/** Тестам — сбросить счётчики. */
export function resetRateLimit() {
  hits.clear();
}
