import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDecision, draftReducer, hasUkrainian, initialDraft, labelProblem, mergeDecision, problems, resolvedSenses, type Draft,
} from "./draft.ts";
import type { Attestation, GroupCard } from "./types.ts";

const att = (candidate: string, ru: string, src: Attestation["src"] = "RK"): Attestation => ({
  candidate, entry: `e-${candidate}`, ru, src, kind: "translation", sense: null, usage: null, labels: [], location: "абзац 1",
});

// Упрощённая «агъыз»: два значения, повтор «жерло», одно неразложенное свидетельство.
const card: Pick<GroupCard, "proposal" | "display" | "lexeme_kind"> = {
  display: "агъыз",
  lexeme_kind: "word",
  proposal: {
    lexemes: [{
      entry: "kr-456", lemma: "агъыз", homonym: null, location: "абзац 456", grammar_note: null, stress_positions: [],
      variants: [{ text: "авыз", usage: "dialect" }, { text: "агъзы", usage: null }],
      duplicate_translations: ["жерло"],
      senses: [
        { order: 1, number: null, ru: ["рот", "уста"], labels: [], attestations: [att("c1", "рот"), att("c2", "рот", "UR")] },
        { order: 2, number: 2, ru: ["дуло", "жерло"], labels: ["перен."], government_ru: null, attestations: [att("c3", "дуло")] },
      ],
    }],
    unmapped: [att("u1", "ротовой")],
    phrases: [],
    candidates: ["c1", "c2", "c3", "u1"],
  },
};

const unmapped = card.proposal.unmapped;

test("без правок решение совпадает с предложением генератора", () => {
  const d = createDecision(initialDraft(card), unmapped, "  ");
  assert.equal(d.action, "create");
  if (d.action !== "create") return;
  assert.equal(d.note, null);
  assert.deepEqual(d.lexemes, [{
    lemma: "агъыз", lexeme_kind: "word", homonym_index: null, grammar_note: null, stress_positions: null,
    variants: [{ text: "авыз", kind: "dialect" }, { text: "агъзы", kind: "alternative" }],
    senses: [
      { ru: ["рот", "уста"], labels: [], government_ru: null, gloss_ru: null, attestations: ["c1", "c2"] },
      { ru: ["дуло", "жерло"], labels: ["перен."], government_ru: null, gloss_ru: null, attestations: ["c3"] },
    ],
    source_entry: "kr-456",
  }]);
});

test("снятое значение и вариант не уходят, правка перевода делится по «;»", () => {
  let d = initialDraft(card);
  d = draftReducer(d, { type: "sense", lex: "l0", sense: "l0s1", include: false });
  d = draftReducer(d, { type: "variant", lex: "l0", index: 1, include: false });
  d = draftReducer(d, { type: "sense", lex: "l0", sense: "l0s0", ruText: "рот;  уста ; губы;" });
  const out = createDecision(d, unmapped, "");
  assert.ok(out.action === "create");
  assert.deepEqual(out.lexemes[0].senses.map((s) => s.ru), [["рот", "уста", "губы"]]);
  assert.deepEqual(out.lexemes[0].variants, [{ text: "авыз", kind: "dialect" }]);
});

test("перевод, возвращённый к исходному, снова считается нетронутым", () => {
  let d = initialDraft(card);
  d = draftReducer(d, { type: "sense", lex: "l0", sense: "l0s0", ruText: "рот" });
  assert.equal(d.lexemes[0].senses[0].ruText, "рот");
  d = draftReducer(d, { type: "sense", lex: "l0", sense: "l0s0", ruText: "рот; уста" });
  assert.equal(d.lexemes[0].senses[0].ruText, null);
});

test("неразложенное свидетельство: в существующее значение или новым значением", () => {
  let d = draftReducer(initialDraft(card), { type: "assign", candidate: "u1", target: "l0/l0s0" });
  let senses = resolvedSenses(d, d.lexemes[0], unmapped);
  assert.deepEqual(senses[0].attestations.map((a) => a.candidate), ["c1", "c2", "u1"]);
  assert.equal(senses.length, 2);

  d = draftReducer(d, { type: "assign", candidate: "u1", target: "l0/+" });
  senses = resolvedSenses(d, d.lexemes[0], unmapped);
  assert.equal(senses.length, 3);
  assert.deepEqual(senses[2].ru, ["ротовой"]);
  assert.deepEqual(senses[2].attestations.map((a) => a.candidate), ["u1"]);
  assert.deepEqual(senses[0].attestations.map((a) => a.candidate), ["c1", "c2"]);

  d = draftReducer(d, { type: "assign", candidate: "u1", target: "" });
  assert.equal(resolvedSenses(d, d.lexemes[0], unmapped).length, 2);
});

test("нет статьи КР: редактор собирает значения сам", () => {
  const bare = { ...card, proposal: { ...card.proposal, lexemes: [], unmapped: [att("u1", "устный"), att("u2", "словесный", "TS")] } };
  let d: Draft = initialDraft(bare);
  assert.equal(d.lexemes.length, 1);
  assert.equal(d.lexemes[0].lemma, "агъыз");
  assert.deepEqual(problems(d, bare.proposal.unmapped).map((p) => p.text), ["«агъыз»: нужно хотя бы одно значение"]);

  d = draftReducer(d, { type: "assign", candidate: "u1", target: "l0/+" });
  d = draftReducer(d, { type: "addSense", lex: "l0", ruText: "вербальный" });
  assert.deepEqual(problems(d, bare.proposal.unmapped), []);
  const out = createDecision(d, bare.proposal.unmapped, "собрано вручную");
  assert.ok(out.action === "create");
  assert.deepEqual(out.lexemes[0].senses.map((s) => [s.ru, s.attestations]), [[["вербальный"], []], [["устный"], ["u1"]]]);
  assert.equal(out.lexemes[0].source_entry, null);
  assert.equal(out.note, "собрано вручную");
});

test("удалённое добавленное значение снимает назначения на него", () => {
  let d = draftReducer(initialDraft(card), { type: "addSense", lex: "l0", ruText: "зев" });
  const added = d.lexemes[0].senses[2].key;
  d = draftReducer(d, { type: "assign", candidate: "u1", target: `l0/${added}` });
  d = draftReducer(d, { type: "removeSense", lex: "l0", sense: added });
  assert.equal(d.lexemes[0].senses.length, 2);
  assert.equal(d.assignments.u1, "");
  // Значение из предложения удалить нельзя — только снять отметку.
  d = draftReducer(d, { type: "removeSense", lex: "l0", sense: "l0s0" });
  assert.equal(d.lexemes[0].senses.length, 2);
});

test("омонимы: одинаковые номера и объединение нескольких слов не проходят", () => {
  const two = {
    ...card,
    proposal: {
      ...card.proposal,
      lexemes: [
        { ...card.proposal.lexemes[0], homonym: "1" },
        { ...card.proposal.lexemes[0], homonym: "2", entry: "kr-457" },
      ],
    },
  };
  let d = initialDraft(two);
  assert.deepEqual(problems(d, unmapped), []);
  d = draftReducer(d, { type: "lexeme", lex: "l1", homonym_index: 1 });
  assert.deepEqual(problems(d, unmapped).map((p) => p.text), ["Омонимам нужны разные номера"]);
  assert.throws(() => mergeDecision(d, unmapped, "target", ""), /одно слово/);

  d = draftReducer(d, { type: "lexeme", lex: "l1", include: false });
  const m = mergeDecision(d, unmapped, "target", "");
  assert.ok(m.action === "merge");
  assert.equal(m.target_lexeme_id, "target");
  assert.equal(m.senses.length, 2);
});

test("значение без перевода не даёт отправить решение", () => {
  const d = draftReducer(initialDraft(card), { type: "sense", lex: "l0", sense: "l0s1", ruText: " ; " });
  assert.deepEqual(problems(d, unmapped).map((p) => p.text), ["«агъыз», значение 2: нет перевода"]);
});

test("слишком длинная помета (толкование с украинской частью) блокирует решение, пока её не уберут", () => {
  const long = "этн. орнаментальный мотив крт. войлочного ковра / орнаментальний мотив крт. повстяного килима";
  const withLabel = {
    ...card,
    proposal: {
      ...card.proposal,
      lexemes: [{ ...card.proposal.lexemes[0], senses: [{ ...card.proposal.lexemes[0].senses[1], labels: ["перен.", long] }] }],
    },
  };
  let d = initialDraft(withLabel);
  d = draftReducer(d, { type: "addSense", lex: "l0", ruText: "узор" });
  d = draftReducer(d, { type: "sense", lex: "l0", sense: d.lexemes[0].senses[1].key, include: false });
  d = draftReducer(d, { type: "sense", lex: "l0", sense: d.lexemes[0].senses[1].key, include: true });
  assert.equal(problems(d, unmapped).length, 1);
  assert.match(problems(d, unmapped)[0].text, /значение 1: в помете украинский текст/);
  d = draftReducer(d, { type: "removeLabel", lex: "l0", sense: "l0s0", index: 1 });
  assert.deepEqual(problems(d, unmapped), []);
  const out = createDecision(d, unmapped, "");
  assert.ok(out.action === "create");
  assert.deepEqual(out.lexemes[0].senses[0].labels, ["перен."]);
});

test("номер значения в подсказке совпадает с экраном, даже если раньше снято другое", () => {
  let d = draftReducer(initialDraft(card), { type: "sense", lex: "l0", sense: "l0s0", include: false });
  d = draftReducer(d, { type: "sense", lex: "l0", sense: "l0s1", ruText: ";" });
  assert.deepEqual(problems(d, unmapped).map((p) => p.text), ["«агъыз», значение 2: нет перевода"]);
});

test("помета: украинская часть, толкование вместо пометы, обычная помета", () => {
  assert.equal(labelProblem("наслідування кипіння густої маси"), "ukrainian");
  assert.equal(labelProblem("сорт груш / сорт груш"), "ukrainian");
  assert.equal(labelProblem("крылатый конь, который согласно мусульманской легенде перенёс Мухаммеда"), "long");
  assert.equal(labelProblem("перен."), null);
  assert.equal(hasUkrainian("ставить точку на «і»"), true);
  assert.equal(hasUkrainian("рот, уста"), false);
});
