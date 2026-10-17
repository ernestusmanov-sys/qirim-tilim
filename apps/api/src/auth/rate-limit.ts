import { HttpException, HttpStatus } from "@nestjs/common";
import type { Request } from "express";
import { isIPv4, isIPv6 } from "node:net";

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
/** Сколько ключей просмотреть, освобождая место, — не весь словарь на каждом запросе. */
const EVICT_SCAN = 1000;
const hits = new Map<string, number[]>();
let lastSweep = 0;

/**
 * Ключ клиента. IPv6 — по сети /64 (у абонента их миллионы адресов — иначе лимит обходится сменой
 * адреса): адрес разворачивается полностью (8 групп, «::», ведущие нули, зона), чтобы одна сеть в
 * разной записи давала один ключ. IPv4 внутри IPv6 (::ffff:a.b.c.d) — как IPv4.
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return "?";
  const bare = ip.split("%")[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped && isIPv4(mapped[1])) return mapped[1];
  if (isIPv4(bare)) return bare;
  if (!isIPv6(bare)) return `?${bare.slice(0, 64)}`;
  // Встроенный IPv4 в хвосте (…:1.2.3.4) — две последние группы.
  const tail4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(bare);
  const text = tail4 ? bare.slice(0, tail4.index) +
    [((+tail4[1] << 8) | +tail4[2]).toString(16), ((+tail4[3] << 8) | +tail4[4]).toString(16)].join(":") : bare;
  const [left, right] = text.split("::");
  const l = left ? left.split(":") : [];
  const r = right !== undefined ? (right ? right.split(":") : []) : [];
  const groups = right !== undefined ? [...l, ...Array(8 - l.length - r.length).fill("0"), ...r] : l;
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

export function rateLimit(req: Request, bucket: string, maxKeys = MAX_KEYS) {
  const configured = Number(process.env.AUTH_RATE_LIMIT ?? 20);
  const limit = Number.isInteger(configured) && configured > 0 ? configured : 20;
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
  // Переполнение: освобождаем место, вытесняя самые старые ключи, но не те, что упёрлись в лимит
  // (иначе перебор с множества адресов сбрасывал бы собственную блокировку). Проход ограничен; если
  // места так и нет — новый адрес получает отказ: граница памяти жёсткая.
  if (!hits.has(key) && hits.size >= maxKeys) {
    let steps = 0;
    for (const [k, v] of hits) {
      if (hits.size < maxKeys || ++steps > EVICT_SCAN) break;
      if (v.length < limit) hits.delete(k);
    }
    if (hits.size >= maxKeys) {
      throw new HttpException("Слишком много попыток — подождите несколько минут", HttpStatus.TOO_MANY_REQUESTS);
    }
  }
  recent.push(now);
  hits.delete(key);          // в конец очереди вытеснения
  hits.set(key, recent);
}

/** Тестам — сбросить счётчики. */
export function resetRateLimit() {
  hits.clear();
}
