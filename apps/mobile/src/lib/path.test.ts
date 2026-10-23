import { flatten, lessonStatuses, Snapshot } from "./course";
import { buildPath, currentNode, findTopic, PartNode } from "./path";

const card = (i: number) => ({ type: "word_card", word: { id: `w${i}`, lemma: `сёз${i}`, homonym_index: null,
  senses: [{ id: `s${i}`, labels: null, translations: [{ text: `слово ${i}`, kind: "primary" }] }] } });
const lesson = (id: string, words: number) => ({ id, title: id, goal: null, blocks: Array.from({ length: words }, (_, i) => card(i)) });
const snap: Snapshot = {
  version: 1, course: { id: "c", title: "Курс" },
  levels: [{ code: "A0", title: "A0", sections: [{ title: "Ступень 1", topics: [
    { title: "Семья", goal: null, lessons: [lesson("a", 8), lesson("b", 3)] },
    { title: "Дом", goal: null, lessons: [lesson("c", 5)] },
  ] }] }],
};
const parts = (p: ReturnType<typeof buildPath>, i: number) => p[i].nodes.filter((n): n is PartNode => n.kind === "part");

describe("путь", () => {
  const lessons = flatten(snap);
  it("урок на 8 слов — два кружка; открыт первый, остальное закрыто", () => {
    const path = buildPath(snap, lessonStatuses(lessons, new Map(), null), {});
    expect(parts(path, 0).map((n) => `${n.lessonId}${n.part}:${n.state}`)).toEqual(["a0:current", "a1:locked", "b0:locked"]);
    expect(path[0].nodes.at(-1)).toEqual({ kind: "topic", mode: "test" });
    expect(path[1].nodes.at(-1)).toEqual({ kind: "topic", mode: "locked" });
  });
  it("пройдена одна часть — текущая вторая", () => {
    const path = buildPath(snap, lessonStatuses(lessons, new Map([["a", "in_progress"]]), null), { a: 1 });
    expect(currentNode(path)).toMatchObject({ lessonId: "a", part: 1 });
  });
  it("последняя часть не считается пройденной без отметки урока на сервере", () => {
    const path = buildPath(snap, lessonStatuses(lessons, new Map([["a", "in_progress"]]), null), { a: 5 });
    expect(currentNode(path)).toMatchObject({ lessonId: "a", part: 1 });
  });
  it("тема пройдена — «Повторение темы»", () => {
    const path = buildPath(snap, lessonStatuses(lessons, new Map([["a", "completed"], ["b", "completed"]]), null), {});
    expect(path[0].nodes.at(-1)).toEqual({ kind: "topic", mode: "review" });
    expect(currentNode(path)).toMatchObject({ lessonId: "c", part: 0 });
  });
  it("тема по ключу", () => {
    expect(findTopic(snap, path0Key())?.topic.title).toBe("Дом");
  });
});

function path0Key() {
  return buildPath(snap, new Map(), {})[1].key;
}
