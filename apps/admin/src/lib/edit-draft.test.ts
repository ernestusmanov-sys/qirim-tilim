import assert from "node:assert/strict";
import { test } from "node:test";
import { editDirty, editInput, editProblems, editReducer, initialEdit } from "./edit-draft.ts";
import type { DictLexeme } from "./types.ts";

// «агъыз»: значение 1 подтверждено РК, значение 2 — без свидетельств, повтор «жерло» во втором.
const lx = {
  id: "lx", lemma: "агъыз", lexeme_kind: "word", homonym_index: null, grammar_note: null, review_status: "needs_review",
  open_conflicts: 0, decided: null, reviews: [], revisions: [],
  can: { verify: false, return: false, approve: false, edit: true, own_decision: false, own_edit: false, own_verify: false },
  variants: [{ id: "v1", text: "авыз", variant_kind: "dialect", review_status: "imported" }],
  senses: [
    { id: "s1", sense_order: 1, gloss_ru: null, government_ru: null, labels_raw: null, review_status: "imported",
      translations: [{ id: "t1", text: "рот", kind: "primary", review_status: "imported" }, { id: "t2", text: "уста", kind: "accepted", review_status: "imported" }] },
    { id: "s2", sense_order: 2, gloss_ru: null, government_ru: null, labels_raw: ["перен."], review_status: "needs_review",
      translations: [{ id: "t3", text: "дуло", kind: "primary", review_status: "imported" }, { id: "t4", text: "рот", kind: "accepted", review_status: "imported" }] },
  ],
  attestations: [
    { id: "a1", lexeme_id: null, sense_id: null, translation_id: "t1", src: "RK", source: "РК", entry_id: "e1", headword_raw: "рот", location: "абзац 822", parse_status: "auto_parsed" },
  ],
} as unknown as DictLexeme;

test("исходная правка совпадает с карточкой и ничего не меняет", () => {
  const d = initialEdit(lx);
  assert.equal(editDirty(d, lx), false);
  assert.deepEqual(editProblems(d), []);
  assert.deepEqual(d.senses.map((s) => s.attested), [true, false]);
  assert.deepEqual(editInput(d).senses[1], {
    id: "s2", merged_from: [], labels: ["перен."], government_ru: null,
    translations: [{ id: "t3", text: "дуло", kind: "primary" }, { id: "t4", text: "рот", kind: "accepted" }],
  });
});

test("значение со свидетельствами не удаляется, без — удаляется", () => {
  const d = initialEdit(lx);
  assert.equal(editReducer(d, { type: "sense.remove", index: 0 }).senses.length, 2);
  assert.deepEqual(editReducer(d, { type: "sense.remove", index: 1 }).senses.map((s) => s.id), ["s1"]);
});

test("объединение: переводы переходят, влитое — в merged_from, пометы сливаются", () => {
  const d = editReducer(initialEdit(lx), { type: "sense.merge", from: 1, into: 0 });
  assert.equal(d.senses.length, 1);
  const out = editInput(d).senses[0];
  assert.deepEqual(out.merged_from, ["s2"]);
  assert.deepEqual(out.translations.map((t) => t.id), ["t1", "t2", "t3", "t4"]);
  assert.deepEqual(out.translations.map((t) => t.kind), ["primary", "accepted", "accepted", "accepted"]);
  assert.deepEqual(out.labels, ["перен."]);
  // «рот» с id из значения 2 перенесён (у него могут быть свидетельства), значит повтор — это видно.
  assert.deepEqual(editProblems(d), ["Значение 1: один перевод дважды"]);
  const fixed = editReducer(d, { type: "tr.remove", sense: 0, index: 3 });
  assert.deepEqual(editProblems(fixed), []);
  assert.equal(editDirty(fixed, lx), true);
});

test("порядок, новые значения и переводы, варианты", () => {
  let d = editReducer(initialEdit(lx), { type: "sense.move", index: 1, dir: -1 });
  assert.deepEqual(d.senses.map((s) => s.id), ["s2", "s1"]);
  d = editReducer(d, { type: "sense.add" });
  assert.deepEqual(editProblems(d), ["Значение 3: нет перевода", "Значение 3: пустая строка перевода — заполните или уберите"]);
  d = editReducer(d, { type: "tr.text", sense: 2, index: 0, value: " лезвие " });
  d = editReducer(d, { type: "var.remove", index: 0 });
  d = editReducer(d, { type: "var.add" });
  d = editReducer(d, { type: "var.text", index: 0, value: "ауз" });
  const out = editInput(d);
  assert.deepEqual(out.senses[2], { merged_from: [], labels: [], government_ru: null, translations: [{ text: "лезвие", kind: "primary" }] });
  assert.deepEqual(out.variants, [{ text: "ауз", kind: "alternative" }]);
  assert.deepEqual(editProblems(d), []);
});

test("пометы: украинская часть и толкование вместо пометы", () => {
  let d = editReducer(initialEdit(lx), { type: "sense.labels", index: 0, value: "анат., рот / рота" });
  assert.match(editProblems(d)[0], /украинская часть/);
  d = editReducer(d, { type: "sense.labels", index: 0, value: "крылатый конь, который согласно мусульманской легенде" });
  assert.deepEqual(editProblems(d), []);   // запятые делят на две пометы, каждая короче 60
  d = editReducer(d, { type: "sense.labels", index: 0, value: "крылатый конь который согласно мусульманской легенде перенёс пророка из Мекки" });
  assert.match(editProblems(d)[0], /длиннее 60/);
});
