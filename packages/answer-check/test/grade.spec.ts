import { DictWord, grade, present } from "../src";

/** «Глазами ученика» и проверка по ключу — то, что приложение делает без сети по снимку релиза. */
const word = (id: string, lemma: string, ru: string, extra: Array<{ text: string; kind: string }> = []): DictWord => ({
  id, lemma, review_status: "approved", variants: [],
  senses: [{ id: `${id}-s`, translations: [{ text: ru, kind: "primary", language: "ru" }, ...extra.map((t) => ({ ...t, language: "ru" }))] }],
});
const words = new Map([
  ["w1", word("w1", "бала", "ребёнок", [{ text: "дитя", kind: "accepted" }])],
  ["w2", word("w2", "китап", "книга")],
  ["w3", word("w3", "эв", "дом")],
]);

describe("present + grade", () => {
  it("выбрать перевод: варианты перемешаны одинаково для всех, верный — по ключу", () => {
    const ex = { id: "e1", exercise_type: "choose_translation" as const, title: "",
      config: { direction: "kt_to_ru", word: { lexeme_id: "w1" }, distractors: [{ lexeme_id: "w2" }, { lexeme_id: "w3" }] } };
    const p = present(ex, words);
    expect(p.problems).toEqual([]);
    expect(p.task.prompt).toEqual({ kt: "бала" });
    expect([...(p.task.options as string[])].sort()).toEqual(["дом", "книга", "ребёнок"]);
    expect(present(ex, words).task.options).toEqual(p.task.options);
    expect(grade(p, { choice: "ребёнок" }).correct).toBe(true);
    expect(grade(p, { choice: "дом" }).outcome).toBe("rejected");
    expect(grade(p, {}).outcome).toBe("empty");
    expect(p.trains).toEqual([{ lexeme_id: "w1", sense_id: "w1-s" }]);   // дистракторы не тренируются
  });

  it("ввести перевод: допустимый перевод из словаря — верно, опечатка — помечена", () => {
    const p = present({ id: "e2", exercise_type: "type_answer", title: "",
      config: { direction: "kt_to_ru", word: { lexeme_id: "w1" }, answers: [] } }, words);
    expect(grade(p, { answer: "Ребёнок!" }).outcome).toBe("primary");
    expect(grade(p, { answer: "дитя" }).outcome).toBe("accepted");
    expect(grade(p, { answer: "ребёнко" }).outcome).toBe("typo_tolerant");
  });

  it("сопоставить: частично — partial", () => {
    const p = present({ id: "e3", exercise_type: "match", title: "",
      config: { pairs: [{ lexeme_id: "w1" }, { lexeme_id: "w2" }] } }, words);
    expect(grade(p, { pairs: [["бала", "ребёнок"], ["китап", "книга"]] }).outcome).toBe("primary");
    expect(grade(p, { pairs: [["бала", "ребёнок"], ["китап", "дом"]] }).outcome).toBe("partial");
    expect(p.trains.map((t) => t.lexeme_id)).toEqual(["w1", "w2"]);
  });

  it("неутверждённое слово — в замечаниях (в релиз не войдёт)", () => {
    const draft = new Map([["w9", { ...word("w9", "янъы", "новый"), review_status: "verified" }]]);
    const p = present({ id: "e4", exercise_type: "type_answer", title: "",
      config: { direction: "ru_to_kt", word: { lexeme_id: "w9" }, answers: [] } }, draft);
    expect(p.problems).toEqual(["слово «янъы» не утверждено"]);
  });

  it("свободный ответ — сохраняется без оценки", () => {
    const p = present({ id: "e5", exercise_type: "free_response", title: "", config: { prompt: "Напишите о себе", min_length: 5 } }, words);
    expect(grade(p, { answer: "Мен" }).outcome).toBe("rejected");
    expect(grade(p, { answer: "Мен талебе" }).outcome).toBe("submitted");
  });
});
