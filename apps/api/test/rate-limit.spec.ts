import { clientKey } from "../src/auth/rate-limit";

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
});
