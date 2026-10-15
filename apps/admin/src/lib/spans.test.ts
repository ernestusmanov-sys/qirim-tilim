import assert from "node:assert/strict";
import { test } from "node:test";
import { hasUkrainianPart, segments } from "./spans.ts";

// Начало настоящей статьи «агъыз» (КР, абзац 456), как её хранит разбор Фазы 0.
const agyz = [
  { kind: "", text: " (агъзы) 1. (" }, { kind: "I", text: "диал" },
  { kind: "", text: ". авыз, авуз, ауз) рот, уста;  / рот, уста;  " },
  { kind: "B", text: "~ бошлугъы " }, { kind: "", text: "(" }, { kind: "I", text: "или" }, { kind: "B", text: " ~ ичи" },
];

test("украинская часть — от « / » до следующего жирного", () => {
  const segs = segments(agyz, true);
  assert.deepEqual(segs.filter((s) => s.ukrainian).map((s) => s.text), [" рот, уста;  "]);
  assert.equal(hasUkrainianPart(segs), true);
  assert.deepEqual(segs.filter((s) => s.bold).map((s) => s.text), ["~ бошлугъы ", " ~ ичи"]);
  assert.deepEqual(segs.filter((s) => s.italic).map((s) => s.text), ["диал", "или"]);
});

test("без пометки украинского (не КР) и без спанов", () => {
  const segs = segments(agyz, false);
  assert.equal(hasUkrainianPart(segs), false);
  assert.equal(segs.map((s) => s.text).join(""), agyz.map((s) => s.text).join(""));
  assert.deepEqual(segments(null, true), []);
});

test("косая черта внутри слова (ротов/ой) — не разделитель", () => {
  const segs = segments([{ kind: "", text: "ротов/ой — агъыз" }], true);
  assert.equal(hasUkrainianPart(segs), false);
});
