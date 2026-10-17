import { AGAIN, EASY, GOOD, HARD, ReviewEvent, isDue, levelFor, ratingFor, schedule, sm2 } from "../src";

const DAY = 24 * 3600_000;
const t0 = Date.parse("2026-10-01T09:00:00Z");
const at = (ms: number) => new Date(t0 + ms).toISOString();
const ev = (ms: number, rating: ReviewEvent["rating"], id?: string, response_ms?: number): ReviewEvent =>
  ({ occurred_at: at(ms), rating, client_event_id: id, response_ms });

describe("SM-2", () => {
  it("интервалы растут: 1 → 3 → ~7,5 дня при «хорошо»", () => {
    let d = sm2.initial();
    const days: number[] = [];
    for (let i = 0; i < 3; i++) { const r = sm2.apply(d, GOOD); d = r.data; days.push(r.interval_minutes / 1440); }
    expect(days).toEqual([1, 3, 7.5]);
  });

  it("«не знаю» сбрасывает серию, снижает лёгкость, возвращает слово через 10 минут", () => {
    const r = sm2.apply({ ease: 2.5, interval: 7.5, streak: 3 }, AGAIN);
    expect(r).toEqual({ data: { ease: 2.3, interval: 0, streak: 0 }, interval_minutes: 10 });
  });

  it("лёгкость не опускается ниже 1,3; «трудно» растит медленнее, «легко» — быстрее", () => {
    expect(sm2.apply({ ease: 1.35, interval: 0, streak: 0 }, AGAIN).data.ease).toBe(1.3);
    const base = { ease: 2.5, interval: 10, streak: 3 };
    const hard = sm2.apply(base, HARD).interval_minutes;
    const good = sm2.apply(base, GOOD).interval_minutes;
    const easy = sm2.apply(base, EASY).interval_minutes;
    expect(hard).toBeLessThan(good);
    expect(good).toBeLessThan(easy);
  });
});

describe("schedule: состояние из лога", () => {
  it("поля раздела 21 ТЗ: дата изучения, повторения, верные, ошибки, время, уровень, следующее повторение", () => {
    const s = schedule([ev(0, GOOD, "a", 4000), ev(DAY, GOOD, "b", 2000), ev(4 * DAY, AGAIN, "c")]);
    expect(s.first_seen_at).toBe(at(0));
    expect(s.reviews).toBe(3);
    expect(s.correct).toBe(2);
    expect(s.errors).toBe(1);
    expect(s.lapses).toBe(1);             // слово было выучено (уровень 2) и забыто
    expect(s.avg_response_ms).toBe(3000); // по двум ответам со временем
    expect(s.level).toBe(0);
    expect(s.next_review_at).toBe(at(4 * DAY + 10 * 60_000));
  });

  it("порядок — по времени ответа, а не по порядку прихода; дубли по ключу считаются один раз", () => {
    const events = [ev(DAY, GOOD, "b"), ev(0, GOOD, "a"), ev(DAY, GOOD, "b")];
    const shuffled = schedule(events);
    const ordered = schedule([ev(0, GOOD, "a"), ev(DAY, GOOD, "b")]);
    expect(shuffled).toEqual(ordered);
    expect(shuffled.reviews).toBe(2);
  });

  it("два устройства офлайн: лог сливается, итог не зависит от того, кто синхронизировался первым", () => {
    const phone = [ev(0, GOOD, "p1"), ev(3 * DAY, GOOD, "p2")];
    const tablet = [ev(DAY, GOOD, "t1"), ev(6 * DAY, HARD, "t2")];
    expect(schedule([...phone, ...tablet])).toEqual(schedule([...tablet, ...phone]));
  });

  it("верный ответ раньше срока (то же слово в уроке ещё раз) не растит интервал, но идёт в статистику", () => {
    const once = schedule([ev(0, GOOD, "a")]);
    const thrice = schedule([ev(0, GOOD, "a"), ev(60_000, GOOD, "b"), ev(120_000, EASY, "c")]);
    expect(thrice.next_review_at).toBe(once.next_review_at);
    expect(thrice.data).toEqual(once.data);
    expect(thrice.reviews).toBe(3);
    expect(thrice.correct).toBe(3);
  });

  it("ошибка раньше срока учитывается всегда", () => {
    const s = schedule([ev(0, GOOD, "a"), ev(60_000, AGAIN, "b")]);
    expect(s.level).toBe(0);
    expect(s.next_review_at).toBe(at(60_000 + 10 * 60_000));
  });

  it("пустой лог — новое слово, в очередь повторения не попадает", () => {
    const s = schedule([]);
    expect(s.reviews).toBe(0);
    expect(isDue(s)).toBe(false);
  });

  it("isDue — после срока", () => {
    const s = schedule([ev(0, GOOD, "a")]);
    expect(isDue(s, new Date(t0 + DAY - 1))).toBe(false);
    expect(isDue(s, new Date(t0 + DAY))).toBe(true);
  });

  it("неверное время события — ошибка, а не тихий NaN", () => {
    expect(() => schedule([{ occurred_at: "вчера", rating: GOOD }])).toThrow("Некорректное время");
  });

  it("уровень запоминания по интервалу", () => {
    expect([0, 10, 1440, 3 * 1440, 7 * 1440, 21 * 1440].map(levelFor)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("оценка по результату проверки", () => {
  it("опечатка — «трудно» (решение 11), ошибка и «не та форма» — «не знаю», свободный ответ — вне SRS", () => {
    expect(ratingFor("typo_tolerant")).toBe(HARD);
    expect(ratingFor("partial")).toBe(HARD);
    expect(ratingFor("wrong_form")).toBe(AGAIN);
    expect(ratingFor("rejected")).toBe(AGAIN);
    expect(ratingFor("empty")).toBe(AGAIN);
    expect(ratingFor("submitted")).toBeNull();
  });

  it("верно — «хорошо», быстро и верно — «легко»", () => {
    expect(ratingFor("primary", 5000)).toBe(GOOD);
    expect(ratingFor("accepted")).toBe(GOOD);
    expect(ratingFor("primary", 1500)).toBe(EASY);
  });
});
