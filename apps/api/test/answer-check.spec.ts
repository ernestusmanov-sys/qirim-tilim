import { checkAnswer, damerauLevenshtein, expandOptional, normalize } from "../src/exercises/answer-check";

/** Проверка ответа (этап 5, шаг 2): без базы — чистые функции, которые пойдут и в приложение. */
describe("нормализация", () => {
  it("регистр, пробелы, дефис и тире, кавычки, апострофы, конечная пунктуация, ударение", () => {
    expect(normalize("  Хош  кельдинъ(из)!  ")).toBe("хош кельдинъ(из)");
    expect(normalize("агъа–къардаш")).toBe(normalize("агъа къардаш"));
    expect(normalize("«Селям алейкум»")).toBe("селям алейкум");
    expect(normalize("ачыкъ-ачыкъкъа")).toBe("ачыкъ ачыкъкъа");
    expect(normalize("бала́")).toBe("бала");
  });

  it("ё и е различаются по умолчанию, свёртка — настройкой", () => {
    expect(normalize("ёл")).not.toBe(normalize("ел"));
    expect(normalize("ёл", { foldYo: true })).toBe("ел");
  });
});

describe("факультативная часть", () => {
  it("«яп(тыр)макъ» и «(меним) битам» разворачиваются в варианты", () => {
    expect(expandOptional("яп(тыр)макъ").sort()).toEqual(["япмакъ", "яптырмакъ"]);
    expect(expandOptional("(меним) битам").sort()).toEqual(["битам", "меним битам"]);
    expect(expandOptional("озен(нинъ) суву ташты").sort()).toEqual(["озен суву ташты", "озеннинъ суву ташты"]);
  });
});

describe("проверка ответа", () => {
  const rules = [
    { kind: "primary" as const, value: "агъа" },
    { kind: "accepted" as const, value: "къардаш" },
    { kind: "extra" as const, value: "агъачыкъ" },
    { kind: "rejected" as const, value: "апте", hint: "«апте» — старшая сестра" },
  ];

  it("основной, допустимый и дополнительный — верно; недопустимый — с подсказкой", () => {
    expect(checkAnswer("Агъа!", rules)).toMatchObject({ outcome: "primary", correct: true });
    expect(checkAnswer("къардаш", rules)).toMatchObject({ outcome: "accepted", correct: true });
    expect(checkAnswer("агъачыкъ", rules)).toMatchObject({ outcome: "accepted", correct: true });
    expect(checkAnswer("апте", rules)).toMatchObject({ outcome: "rejected", correct: false, hint: "«апте» — старшая сестра", expected: "агъа" });
  });

  it("опечатка в одну букву у длинного слова — засчитана и помечена; у короткого — нет", () => {
    expect(checkAnswer("къардащ", rules)).toMatchObject({ outcome: "typo_tolerant", correct: true, expected: "къардаш" });
    expect(checkAnswer("къардша", rules)).toMatchObject({ outcome: "typo_tolerant" });      // перестановка
    expect(checkAnswer("агъ", rules)).toMatchObject({ outcome: "rejected" });               // 3 буквы
    expect(checkAnswer("ал", [{ kind: "primary", value: "ол" }])).toMatchObject({ outcome: "rejected" });
    expect(checkAnswer("апто", rules)).toMatchObject({ outcome: "rejected", correct: false }); // рядом только недопустимый
  });

  it("другая форма того же слова — «не та форма»; пустой ответ", () => {
    const r = checkAnswer("китапны", [{ kind: "primary", value: "китапкъа" }],
      { otherForms: [{ value: "китапны", hint: "Это винительный падеж; нужен дательный — «куда?»" }] });
    expect(r).toMatchObject({ outcome: "wrong_form", correct: false, hint: "Это винительный падеж; нужен дательный — «куда?»" });
    expect(checkAnswer("   ", rules)).toMatchObject({ outcome: "empty", correct: false });
  });

  it("вариант с факультативной частью принимается в обоих видах", () => {
    const r = [{ kind: "primary" as const, value: "(меним) битам" }];
    expect(checkAnswer("битам", r).correct).toBe(true);
    expect(checkAnswer("Меним битам.", r).correct).toBe(true);
  });

  it("расстояние Дамерау–Левенштейна", () => {
    expect(damerauLevenshtein("къардаш", "къардша")).toBe(1);
    expect(damerauLevenshtein("бала", "бала")).toBe(0);
    expect(damerauLevenshtein("ана", "баба")).toBe(2);
  });
});
