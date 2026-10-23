import { grade, Presented } from "@qirim/answer-check";
import type { Block, Lesson } from "./course";
import { buildPart, buildTopicTest, lessonPhrases, lessonWords, passed, phraseTilesExercise, planLesson, Step, wordUnits } from "./engine";

const card = (id: string, lemma: string, ru: string): Block => ({
  type: "word_card", word: { id, lemma, homonym_index: null, senses: [{ id: `s-${id}`, labels: null, translations: [{ text: ru, kind: "primary" }] }] },
});
const WORDS: Array<[string, string]> = [["агъа", "старший брат"], ["баба", "отец"], ["бала", "ребёнок"], ["ана", "мать"], ["апте", "старшая сестра"],
  ["къардаш", "младший брат"], ["къыз", "дочь"], ["огълу", "сын"], ["эв", "дом"], ["агъач", "дерево"], ["сув", "вода"]];
const lesson = (n: number, extra: Block[] = []): Lesson => ({
  id: "L1", title: "Семья", goal: null,
  blocks: [{ type: "table", columns: ["Слово", "Перевод"], rows: [] }, ...WORDS.slice(0, n).map(([l, r], i) => card(`w${i}`, l, r)), ...extra],
});
const phrases: Block = { type: "example", items: [
  { kt: "таныш олунъыз, меним агъам Мидат", ru: "познакомьтесь, мой брат Мидат" },
  { kt: "бу – агъамнынъ къызы", ru: "это моя племянница" },
  { kt: "Бу ким? (или Ким бу?)", ru: "Это кто?" },
] };
const exercises = (steps: Step[]) => steps.filter((s): s is Extract<Step, { kind: "exercise" }> => s.kind === "exercise").map((s) => s.exercise);
const asPresented = (e: { type: string }) => ({ ...e, problems: [], trains: [] }) as unknown as Presented;

describe("слова и фразы урока", () => {
  it("слова — из карточек, таблица не показывается", () => {
    expect(lessonWords(lesson(3)).map((w) => w.lemma)).toEqual(["агъа", "баба", "бала"]);
    expect(planLesson(lesson(3))[0].info).toEqual([]);
  });
  it("фразы: сравнения через тире и пояснения в скобках пропускаются", () => {
    expect(lessonPhrases(lesson(1, [phrases])).map((p) => p.ru)).toEqual(["познакомьтесь, мой брат Мидат"]);
  });
  it("«гъ», «къ» — одной плиткой", () => {
    expect(wordUnits("агъач")).toEqual(["а", "гъ", "а", "ч"]);
  });
});

describe("деление на мини-уроки (не больше 5 новых слов)", () => {
  it("11 слов → 4 + 4 + 3", () => {
    expect(planLesson(lesson(11)).map((p) => p.words.length)).toEqual([4, 4, 3]);
  });
  it("5 слов — одна часть; фраза попадает к своему слову", () => {
    const plan = planLesson(lesson(5, [phrases]));
    expect(plan).toHaveLength(1);
    expect(plan[0].phrases[0].kt).toContain("агъам");
  });
  it("правило и диалог — в первой части, перевод автора — в последней", () => {
    const rule: Block = { type: "rule", note: "", grammar: null };
    const translate: Block = { type: "exercise", exercise: { id: "e1", type: "translate", title: "", task: {}, key: { rules: [] } } } as unknown as Block;
    const typed: Block = { type: "exercise", exercise: { id: "e2", type: "type_answer", title: "", task: {}, key: {} } } as unknown as Block;
    const plan = planLesson(lesson(8, [rule, translate, typed]));
    expect(plan[0].info.map((b) => b.type)).toEqual(["rule"]);
    expect(plan[1].authored.map((e) => e.id)).toEqual(["e1"]);
  });
});

describe("задания части", () => {
  const steps = buildPart(lesson(5, [phrases]), 0, []);
  const exs = exercises(steps);
  it("каждое новое слово — в задании с подсказкой, до всех остальных", () => {
    const intro = steps.filter((s) => s.kind === "exercise" && s.intro).length;
    expect(intro).toBe(5);
    expect(exs[0].title).toBe("Как сказать «старший брат»?");
  });
  it("трудность растёт: выбор → пары → собрать → написать", () => {
    const types = exs.map((e) => e.type);
    expect(types.indexOf("match")).toBeGreaterThan(types.lastIndexOf("choose_translation"));
    expect(types.indexOf("type_answer")).toBeGreaterThan(types.indexOf("match"));
    expect(types.filter((t) => t === "type_answer")).toHaveLength(5);
  });
  it("12–15 заданий на 5 слов", () => {
    expect(exs.length).toBeGreaterThanOrEqual(12);
    expect(exs.length).toBeLessThanOrEqual(15);
  });
  it("номера заданий короче 100 знаков и не повторяются", () => {
    expect(new Set(exs.map((e) => e.id)).size).toBe(exs.length);
    expect(Math.max(...exs.map((e) => e.id.length))).toBeLessThanOrEqual(100);
  });
  it("ответы проверяются: выбор, письмо и пары", () => {
    const choose = exs[0];
    expect(grade(asPresented(choose), { choice: "агъа" }).correct).toBe(true);
    const write = exs.find((e) => e.type === "type_answer")!;
    expect(grade(asPresented(write), { answer: String((write.key.rules as Array<{ value: string }>)[0].value) }).correct).toBe(true);
  });
  it("в одном уроке всего 2 слова — неверные варианты берутся из запаса", () => {
    const pool = lessonWords(lesson(11));
    const exs2 = exercises(buildPart(lesson(2), 0, pool));
    expect(exs2[0].type).toBe("choose_translation");
    expect((exs2[0].task.options as string[]).length).toBeGreaterThanOrEqual(3);
  });
});

describe("«Собери фразу»", () => {
  const ex = phraseTilesExercise("x", { kt: "таныш олунъыз, меним агъам Мидат.", ru: "познакомьтесь, мой брат Мидат" }, ["бу", "къызы", "меним"]);
  it("плитки без знаков, лишние — не из фразы", () => {
    expect((ex!.task.units as string[]).sort()).toEqual(["Мидат", "агъам", "бу", "къызы", "меним", "олунъыз", "таныш"].sort());
  });
  it("собранная фраза — верно, перепутанная — неверно", () => {
    expect(grade(asPresented(ex!), { answer: "таныш олунъыз меним агъам Мидат" }).correct).toBe(true);
    expect(grade(asPresented(ex!), { answer: "меним таныш олунъыз агъам Мидат" }).correct).toBe(false);
  });
});

describe("урок из одних фраз", () => {
  const l: Lesson = { id: "L2", title: "Приветствие", goal: null, blocks: [{ type: "example", items: [
    { kt: "Селям алейкум!", ru: "Здравствуй(те)!" }, { kt: "Эйиликлерде корюшейик!", ru: "До встречи!" }, { kt: "Хайырлы акъшамлар!", ru: "Добрый вечер!" },
  ] }] };
  it("фраза вводится новой, потом плитки", () => {
    const steps = buildPart(l, 0, []);
    const first = steps[0];
    expect(first.kind === "exercise" && first.intro?.what).toBe("phrase");
    expect(exercises(steps).filter((e) => e.type === "assemble")).toHaveLength(3);
  });
});

describe("проверка темы", () => {
  it("до 10 слов и фразы; сдана от 80%", () => {
    const steps = buildTopicTest([lesson(11, [phrases])], [], "topic");
    expect(exercises(steps).length).toBeLessThanOrEqual(12);
    expect(exercises(steps).some((e) => e.type === "assemble")).toBe(true);
    expect(passed(8, 10)).toBe(true);
    expect(passed(7, 10)).toBe(false);
    expect(passed(0, 0)).toBe(false);
  });
});
