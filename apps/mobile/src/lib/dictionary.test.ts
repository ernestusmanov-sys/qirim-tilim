import { DictWord, normalizeSearch, rank, searchText, withStress } from "./dictionary";

const w = (lemma: string, ru: Array<[string, string]>, variants: string[] = []): DictWord => ({
  id: lemma, lemma, homonym_index: null, kind: "word", pos: null, stress: null, grammar_note: null, sources: [],
  variants: variants.map((text) => ({ text, kind: "spelling", source: null })),
  senses: [{ id: `${lemma}-1`, order: 1, labels: null, government_ru: null, translations: ru.map(([text, kind]) => ({ text, kind, usage_label: null })) }],
});

describe("поиск в словаре", () => {
  it("нормализация: регистр, ударение, пробелы; «ё» ≠ «е»", () => {
    expect(normalizeSearch("  Бала́   Чокъ ")).toBe("бала чокъ");
    expect(normalizeSearch("ёл")).not.toBe(normalizeSearch("ел"));
  });
  it("в поиске — лемма, варианты и видимые переводы; недопустимые и дополнительные — нет", () => {
    const s = searchText(w("бала", [["ребёнок", "primary"], ["дитя", "accepted"], ["малец", "extra"], ["мальчик", "rejected"]], ["бала́"]));
    expect(s).toContain("ребёнок");
    expect(s).toContain("дитя");
    expect(s).not.toContain("малец");
    expect(s).not.toContain("мальчик");
  });
  it("порядок: точная лемма → начало леммы → начало перевода → внутри", () => {
    const words = [w("балта", [["топор", "primary"]]), w("бала", [["ребёнок", "primary"]]), w("къабала", [["кабала", "primary"]]), w("ушакъ", [["балаган", "primary"]])];
    const q = "бала";
    const order = words.map((x) => ({ l: x.lemma, r: rank(q, x.lemma, searchText(x)) }))
      .filter((x) => searchText(words.find((y) => y.lemma === x.l)!).includes(q))
      .sort((a, b) => a.r - b.r || a.l.length - b.l.length).map((x) => x.l);
    expect(order).toEqual(["бала", "ушакъ", "къабала"]);
  });
});

describe("ударение", () => {
  it("знак — после ударной буквы; без позиций — как есть", () => {
    expect(withStress("бала", [3])).toBe("бала́");
    expect(withStress("бала", null)).toBe("бала");
    expect(normalizeSearch(withStress("бала", [3]))).toBe("бала");
  });
});
