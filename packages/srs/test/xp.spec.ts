import { XP, goalDays, levelForXp, localDay, longestStreak, streak, summarizeXp, xpByDay, xpForAnswer } from "../src";

describe("XP", () => {
  it("верно — 2, опечатка и частично — 1 (решение 11), ошибка — 0", () => {
    expect(xpForAnswer("primary")).toBe(XP.correct);
    expect(xpForAnswer("accepted")).toBe(XP.correct);
    expect(xpForAnswer("typo_tolerant")).toBe(XP.partial);
    expect(xpForAnswer("partial")).toBe(XP.partial);
    expect(xpForAnswer("rejected")).toBe(0);
    expect(xpForAnswer("submitted")).toBe(0);
  });

  it("уровни: 2-й со 100, 3-й с 300, 4-й с 600", () => {
    expect(levelForXp(0)).toEqual({ level: 1, from: 0, to: 100 });
    expect(levelForXp(99).level).toBe(1);
    expect(levelForXp(100)).toEqual({ level: 2, from: 100, to: 300 });
    expect(levelForXp(300).level).toBe(3);
    expect(levelForXp(600).level).toBe(4);
  });
});

describe("день, цель, серия", () => {
  it("день — по часовому поясу ученика", () => {
    expect(localDay("2026-10-16T22:30:00Z", "Europe/Simferopol")).toBe("2026-10-17"); // UTC+3
    expect(localDay("2026-10-16T22:30:00Z", "UTC")).toBe("2026-10-16");
  });

  it("XP по дням и дни с выполненной целью", () => {
    const byDay = xpByDay([
      { occurred_at: "2026-10-15T08:00:00Z", amount: 12 },
      { occurred_at: "2026-10-15T18:00:00Z", amount: 10 },
      { occurred_at: "2026-10-16T08:00:00Z", amount: 6 },
    ], "Europe/Simferopol");
    expect(byDay.get("2026-10-15")).toBe(22);
    expect([...goalDays(byDay, 20)]).toEqual(["2026-10-15"]);
  });

  it("серия: дни подряд; сегодня без цели серию ещё не обрывает; пропуск обнуляет", () => {
    const days = new Set(["2026-10-14", "2026-10-15", "2026-10-16"]);
    expect(streak(days, "2026-10-16")).toBe(3);
    expect(streak(days, "2026-10-17")).toBe(3);   // сегодня цель ещё не выполнена
    expect(streak(days, "2026-10-18")).toBe(0);   // вчера пропущено
    expect(streak(new Set(["2026-10-14", "2026-10-16"]), "2026-10-16")).toBe(1);
  });

  it("серия через смену месяца и года", () => {
    expect(streak(new Set(["2026-12-31", "2027-01-01"]), "2027-01-01")).toBe(2);
    expect(streak(new Set(["2026-02-28", "2026-03-01"]), "2026-03-01")).toBe(2);
  });
});

describe("summarizeXp", () => {
  const tz = "Europe/Simferopol";
  it("ответы + первое прохождение урока + бонус за цель; серия и самая длинная серия", () => {
    const s = summarizeXp({
      answers: [
        { occurred_at: "2026-10-15T08:00:00Z", outcome: "primary" },        // 2
        { occurred_at: "2026-10-15T08:01:00Z", outcome: "typo_tolerant" },  // 1
        { occurred_at: "2026-10-15T08:02:00Z", outcome: "rejected" },       // 0
        { occurred_at: "2026-10-16T08:00:00Z", outcome: "accepted" },       // 2
      ],
      completions: [{ occurred_at: "2026-10-15T08:10:00Z" }],               // 10
      dailyGoal: 10, timeZone: tz, now: new Date("2026-10-16T12:00:00Z"),
    });
    expect(s.by_day).toEqual({ "2026-10-15": 13 + 5, "2026-10-16": 2 });
    expect(s.total).toBe(20);
    expect(s.today).toBe(2);
    expect(s.goal_met_today).toBe(false);
    expect(s.streak).toBe(1);          // вчера цель выполнена, сегодня ещё нет
    expect(s.longest_streak).toBe(1);
    expect(s.level.level).toBe(1);
  });

  it("самая длинная серия — не текущая", () => {
    expect(longestStreak(new Set(["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-10"]))).toBe(3);
    expect(longestStreak(new Set())).toBe(0);
  });
});
