import { grade } from "@qirim/answer-check";
import { emptyState, schedule } from "@qirim/srs";
import { DictWord } from "./dictionary";
import { buildExercise, pickSession, pickTrainer, ReviewItem, segmentOf, trainerExercise } from "./review";

const w = (id: string, lemma: string, ru: string, pos = "сущ."): DictWord => ({
  id, lemma, homonym_index: null, kind: "word", pos, stress: null, grammar_note: null, sources: [], variants: [],
  senses: [{ id: `${id}-s`, order: 1, labels: null, government_ru: null, translations: [{ text: ru, kind: "primary", usage_label: null }] }],
});
const bala = w("w1", "бала", "ребёнок");
const pool = [bala, w("w2", "китап", "книга"), w("w3", "эв", "дом"), w("w4", "агъач", "дерево"), w("w5", "бармакъ", "идти", "гл.")];
const day = "2026-10-17";

const answered = (iso: string, rating: 0 | 1 | 2 | 3): ReviewItem["srs_state"] => schedule([{ occurred_at: iso, rating }]);

describe("какие слова повторять", () => {
  const now = new Date("2026-10-20T10:00:00Z");
  it("просроченные — первыми, затем новые; не в изучении — нет", () => {
    const items: ReviewItem[] = [
      { sense_id: "late", srs_state: answered("2026-10-15T10:00:00Z", 2), studying: true },
      { sense_id: "later", srs_state: answered("2026-10-10T10:00:00Z", 2), studying: true },
      { sense_id: "future", srs_state: answered("2026-10-20T09:00:00Z", 2), studying: true },
      { sense_id: "new", srs_state: emptyState(), studying: true },
      { sense_id: "removed", srs_state: answered("2026-10-10T10:00:00Z", 2), studying: false },
    ];
    expect(pickSession(items, now).map((i) => i.sense_id)).toEqual(["later", "late", "new"]);
  });
});

describe("задание из словаря", () => {
  it("слабо запомнено — выбрать перевод: варианты той же части речи, ответ проверяется", () => {
    const ex = buildExercise({ sense_id: "w1-s", srs_state: emptyState(), studying: true }, bala, pool, day)!;
    expect(ex.type).toBe("choose_translation");
    expect((ex.task.options as string[]).sort()).toEqual(["дерево", "дом", "книга", "ребёнок"]);   // «идти» — глагол
    expect(ex.trains).toEqual([{ lexeme_id: "w1", sense_id: "w1-s" }]);
    expect(grade({ ...ex, type: "choose_translation", problems: [], trains: ex.trains! }, { choice: "ребёнок" }).correct).toBe(true);
  });
  it("запомнено (уровень ≥ 2) — написать по-крымскотатарски; опечатка — помечена", () => {
    const st = { ...answered("2026-10-15T10:00:00Z", 2), level: 2 };
    const ex = buildExercise({ sense_id: "w1-s", srs_state: st, studying: true }, bala, pool, day)!;
    expect(ex.type).toBe("type_answer");
    expect(ex.task.prompt).toEqual({ ru: "ребёнок" });
    const p = { ...ex, type: "type_answer" as const, problems: [], trains: ex.trains! };
    expect(grade(p, { answer: "Бала" }).outcome).toBe("primary");
  });
  it("нет основного перевода — задания нет", () => {
    const bad: DictWord = { ...bala, senses: [{ ...bala.senses[0], translations: [{ text: "дитя", kind: "accepted", usage_label: null }] }] };
    expect(buildExercise({ sense_id: "w1-s", srs_state: emptyState(), studying: true }, bad, pool, day)).toBeNull();
  });
});

describe("«Мои слова» и тренажёры", () => {
  const now = new Date("2026-10-20T10:00:00Z");
  it("новое / учу / выучено", () => {
    expect(segmentOf({ sense_id: "a", srs_state: emptyState(), studying: true })).toBe("new");
    expect(segmentOf({ sense_id: "a", srs_state: { ...answered("2026-10-15T10:00:00Z", 2), level: 3 }, studying: true })).toBe("learning");
    expect(segmentOf({ sense_id: "a", srs_state: { ...answered("2026-10-15T10:00:00Z", 2), level: 5 }, studying: true })).toBe("learned");
  });
  it("тренажёр: сначала срок, потом слабые; можно и без срока", () => {
    const items: ReviewItem[] = [
      { sense_id: "strong", srs_state: { ...answered("2026-10-19T10:00:00Z", 3), level: 4 }, studying: true },
      { sense_id: "weak", srs_state: { ...answered("2026-10-20T09:00:00Z", 1), level: 1 }, studying: true },
      { sense_id: "due", srs_state: answered("2026-10-10T10:00:00Z", 2), studying: true },
    ];
    expect(pickTrainer(items, "kt_ru", now).map((i) => i.sense_id)).toEqual(["due", "weak", "strong"]);
  });
  it("слово — перевод, перевод — слово, собери слово", () => {
    const item = { sense_id: "w1-s", srs_state: emptyState(), studying: true };
    const a = trainerExercise("kt_ru", item, bala, pool, day)!;
    expect(a.task.prompt).toEqual({ kt: "бала" });
    const b = trainerExercise("ru_kt", item, bala, pool, day)!;
    expect(b.task.prompt).toEqual({ ru: "ребёнок" });
    expect(grade({ ...b, type: "choose_translation", problems: [], trains: b.trains! }, { choice: "бала" }).correct).toBe(true);
    const c = trainerExercise("letters", { ...item, sense_id: "w4-s" }, pool[3], pool, day)!;
    expect((c.task.units as string[]).sort()).toEqual(["а", "а", "гъ", "ч"]);
    expect(c.trains).toEqual([{ lexeme_id: "w4", sense_id: "w4-s" }]);
  });
});
