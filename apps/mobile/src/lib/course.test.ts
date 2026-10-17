import { deriveState, flatten, lessonStatuses, nextLesson, PullState, Snapshot } from "./course";

const lesson = (id: string) => ({ id, title: id, goal: null, blocks: [] });
const snap: Snapshot = {
  version: 3, course: { id: "c", title: "Курс" },
  levels: [
    { code: "A0", title: "A0", sections: [{ title: "С1", topics: [{ title: "Т1", goal: null, lessons: [lesson("a"), lesson("b")] }] }] },
    { code: "A1", title: "A1", sections: [{ title: "С2", topics: [{ title: "Т2", goal: null, lessons: [lesson("c"), lesson("d")] }] }] },
  ],
};
const day = (iso: string) => iso.slice(0, 10);

describe("порядок уроков (решение владельца 2026-10-17: по порядку)", () => {
  const lessons = flatten(snap);
  it("уроки — в порядке курса", () => {
    expect(lessons.map((l) => `${l.level}:${l.id}`)).toEqual(["A0:a", "A0:b", "A1:c", "A1:d"]);
  });
  it("открыт первый; следующий — после прохождения предыдущего", () => {
    const st = lessonStatuses(lessons, new Map(), null);
    expect([...st.values()]).toEqual(["open", "locked", "locked", "locked"]);
    const st2 = lessonStatuses(lessons, new Map([["a", "completed"]]), null);
    expect([...st2.values()]).toEqual(["completed", "open", "locked", "locked"]);
    expect(nextLesson(lessons, st2)?.id).toBe("b");
  });
  it("начатый урок открыт, даже если перед ним вставили новый", () => {
    const st = lessonStatuses(lessons, new Map([["a", "completed"], ["c", "in_progress"]]), null);
    expect(st.get("b")).toBe("open");
    expect(st.get("c")).toBe("in_progress");
    expect(st.get("d")).toBe("locked");
  });
  it("начавший с A1: уроки A0 открыты, первый урок A1 — тоже", () => {
    const st = lessonStatuses(lessons, new Map(), "A1");
    expect([...st.values()]).toEqual(["open", "open", "open", "locked"]);
  });
});

describe("состояние: сервер + неотправленное", () => {
  const pulled: PullState = {
    settings: { daily_goal_xp: 20, goal: "self", start_level: "A0", time_zone: "Europe/Simferopol", onboarded: true },
    items: [], favorites: ["w1"], achievements: [],
    progress: [{ lesson_id: "a", status: "completed", release_version: 2 }],
    xp: { total: 100, today: 8, daily_goal: 20, streak: 3, goal_met_today: false },
  };
  const now = new Date("2026-10-17T10:00:00Z");
  it("завершённый урок не откатывается; новый урок — +10 XP один раз", () => {
    const s = deriveState(pulled, [
      { kind: "progress", occurred_at: "2026-10-17T09:00:00Z", lesson_id: "a", status: "in_progress", release_version: 3 },
      { kind: "progress", occurred_at: "2026-10-17T09:01:00Z", lesson_id: "b", status: "in_progress", release_version: 3 },
      { kind: "progress", occurred_at: "2026-10-17T09:05:00Z", lesson_id: "b", status: "completed", release_version: 3 },
    ], day, now);
    expect(s.progress.get("a")).toBe("completed");
    expect(s.progress.get("b")).toBe("completed");
    expect(s.startedOn.get("a")).toBe(2);       // начат на релизе 2 — так и остаётся
    expect(s.startedOn.get("b")).toBe(3);
    expect(s.xp.total).toBe(110);
  });
  it("ответы — XP по результату; цель дня выполнена — бонус и серия +1", () => {
    const answers = ["primary", "primary", "typo_tolerant", "accepted", "primary", "primary", "primary"].map((outcome, i) =>
      ({ kind: "answer", occurred_at: `2026-10-17T09:0${i}:00Z`, outcome }));
    const s = deriveState(pulled, answers, day, now);
    expect(s.xp.today).toBe(8 + 13 + 5);     // 21 ≥ 20 — бонус за цель
    expect(s.xp.streak).toBe(4);
  });
  it("настройки и избранное — последнее действие", () => {
    const s = deriveState(pulled, [
      { kind: "setting", occurred_at: "2026-10-17T09:00:00Z", field: "daily_goal_xp", value: 30 },
      { kind: "favorite", occurred_at: "2026-10-17T09:01:00Z", lexeme_id: "w1", action: "remove" },
      { kind: "favorite", occurred_at: "2026-10-17T09:02:00Z", lexeme_id: "w2", action: "add" },
    ], day, now);
    expect(s.settings.daily_goal_xp).toBe(30);
    expect([...s.favorites]).toEqual(["w2"]);
  });
  it("«учить», «убрать» и ответ в уроке — слово в изучении по последнему действию", () => {
    const s = deriveState(pulled, [
      { kind: "study", occurred_at: "2026-10-17T09:00:00Z", sense_id: "s1", action: "add" },
      { kind: "answer", occurred_at: "2026-10-17T09:01:00Z", sense_id: "s2", outcome: "primary" },
      { kind: "study", occurred_at: "2026-10-17T09:02:00Z", sense_id: "s2", action: "remove" },
    ], day, now);
    const st = new Map(s.items.map((i) => [i.sense_id, i.studying]));
    expect(st.get("s1")).toBe(true);
    expect(st.get("s2")).toBe(false);
  });
  it("неотправленный ответ двигает SRS слова так же, как сервер", () => {
    const s = deriveState(pulled, [
      { kind: "answer", occurred_at: "2026-10-17T09:00:00Z", sense_id: "s9", outcome: "primary", response_ms: 5000 },
    ], day, now);
    const it = s.items.find((i) => i.sense_id === "s9")!;
    expect(it.srs_state.reviews).toBe(1);
    expect(it.next_review_at).toBe("2026-10-18T09:00:00.000Z");   // «хорошо» → 1 день
  });
  it("без данных с сервера — значения по умолчанию, первый запуск не пройден", () => {
    const s = deriveState(null, [], day, now);
    expect(s.settings.onboarded).toBe(false);
    expect(s.xp.total).toBe(0);
  });
});
