import type { Request } from "express";
import { clientKey, rateLimit, resetRateLimit } from "../src/auth/rate-limit";

/** Ключ ограничения частоты: IPv4 — адрес, IPv6 — сеть /64 (ревью безопасности 6d920f1). */
describe("clientKey", () => {
  it("IPv4 и IPv4 в IPv6", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });
  it("IPv6 — по /64: соседние адреса абонента — один ключ", () => {
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8:1:2:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientKey(undefined)).toBe("?");
  });
  it("одна сеть в разной записи — один ключ: ведущие нули, «::» с обеих сторон, регистр, зона", () => {
    const k = "2001:db8:0:5::/64";
    expect(clientKey("2001:0db8:0000:0005:0000:0000:0000:0001")).toBe(k);
    expect(clientKey("2001:DB8:0:5::1")).toBe(k);
    expect(clientKey("2001:db8:0:5:1::")).toBe(k);
    expect(clientKey("2001:db8::5:0:0:0:1")).toBe(k);     // «::» — одна группа нулей
    expect(clientKey("2001:db8:0:5::1%eth0")).toBe(k);
    expect(clientKey("1::2:3:4:5:6:7")).toBe("1:0:2:3::/64");
    expect(clientKey("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(clientKey("2001:db8:0:5::1.2.3.4")).toBe(k);
  });
});

describe("граница памяти", () => {
  const req = (ip: string) => ({ ip }) as Request;
  afterEach(() => { resetRateLimit(); delete process.env.AUTH_RATE_LIMIT; });

  it("переполнение: сначала вытесняются незаблокированные; новому клиенту не отказывают; эндпоинты раздельно", () => {
    process.env.AUTH_RATE_LIMIT = "1";
    resetRateLimit();
    rateLimit(req("10.0.0.1"), "t", 2);                       // 10.0.0.1 упёрся в лимит
    rateLimit(req("10.0.0.2"), "t", 2);                       // и 10.0.0.2
    expect(() => rateLimit(req("10.0.0.3"), "t", 2)).not.toThrow();   // таблица полна, но новый клиент проходит
    expect(() => rateLimit(req("10.0.0.3"), "t", 2)).toThrow("Слишком много попыток");
    expect(() => rateLimit(req("10.0.0.3"), "other", 2)).not.toThrow();  // другой эндпоинт — своя таблица
  });

  it("неверный AUTH_RATE_LIMIT — значение по умолчанию", () => {
    process.env.AUTH_RATE_LIMIT = "-5";
    resetRateLimit();
    for (let i = 0; i < 20; i++) rateLimit(req("10.0.0.9"), "u");
    expect(() => rateLimit(req("10.0.0.9"), "u")).toThrow("Слишком много попыток");
  });
});
