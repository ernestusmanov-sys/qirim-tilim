import { answerEvents } from "./answers";

const ex = (trains?: Array<{ lexeme_id: string; sense_id: string }>) =>
  ({ id: "e1", type: "match", title: "", task: {}, key: {}, trains });

describe("ответ → события", () => {
  it("по событию на каждое тренируемое значение, с уроком и релизом", () => {
    const ev = answerEvents({ exercise: ex([{ lexeme_id: "l1", sense_id: "s1" }, { lexeme_id: "l2", sense_id: "s2" }]),
      outcome: "partial", responseMs: 5300.4, answer: "x", source: "lesson", lessonId: "L", releaseVersion: 4 });
    expect(ev.map((e) => e.sense_id)).toEqual(["s1", "s2"]);
    expect(ev[0]).toMatchObject({ kind: "answer", outcome: "partial", lesson_id: "L", release_version: 4, response_ms: 5300, source: "lesson" });
  });
  it("упражнение не по словарю — одно событие без значения", () => {
    const ev = answerEvents({ exercise: ex(), outcome: "primary", responseMs: 100, answer: null, source: "lesson" });
    expect(ev).toHaveLength(1);
    expect(ev[0].sense_id).toBeNull();
  });
  it("время и длина ответа — в пределах, которые примет сервер", () => {
    const [e] = answerEvents({ exercise: ex(), outcome: "rejected", responseMs: -5, answer: "я".repeat(5000), source: "review" });
    expect(e.response_ms).toBe(0);
    expect(String(e.answer).length).toBe(4000);
  });
});
