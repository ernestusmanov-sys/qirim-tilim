import { labelProblem } from "./draft.ts";
import type { DictLexeme, EditInput, TranslationKind, VariantKind } from "./types";

/**
 * Черновик правки слова в «Словаре» (этап 3, шаг 1б). Строки с id — существующие (их свидетельства
 * источников сохраняются при правке и переносе), без id — новые. Объединение значений переносит
 * переводы в значение-приёмник и запоминает влитое в merged_from — API перенесёт и его свидетельства.
 */

export interface EditTranslation { key: string; id?: string; text: string; kind: TranslationKind }
export interface EditSense {
  key: string;
  id?: string;
  merged_from: string[];
  labels: string;                 // через запятую, как в карточке
  government: string;
  translations: EditTranslation[];
  attested: boolean;              // есть свидетельства источников — удалить нельзя, только объединить
}
export interface EditVariant { key: string; id?: string; text: string; kind: VariantKind }
export interface EditDraft { senses: EditSense[]; variants: EditVariant[]; note: string; seq: number }

const LABEL_SEPARATOR = /\s*,\s*/;

export function initialEdit(lx: DictLexeme): EditDraft {
  const attestedSenses = new Set<string>();
  const trSense = new Map(lx.senses.flatMap((s) => s.translations.map((t) => [t.id, s.id] as const)));
  for (const a of lx.attestations) {
    if (a.sense_id) attestedSenses.add(a.sense_id);
    if (a.translation_id && trSense.has(a.translation_id)) attestedSenses.add(trSense.get(a.translation_id)!);
  }
  return {
    seq: 0,
    note: "",
    senses: lx.senses.map((s) => ({
      key: s.id,
      id: s.id,
      merged_from: [],
      labels: (s.labels_raw ?? []).join(", "),
      government: s.government_ru ?? "",
      translations: s.translations.map((t) => ({ key: t.id, id: t.id, text: t.text, kind: asKind(t.kind) })),
      attested: attestedSenses.has(s.id),
    })),
    variants: lx.variants.map((v) => ({ key: v.id, id: v.id, text: v.text, kind: v.variant_kind })),
  };
}

const asKind = (k: string): TranslationKind => (k === "primary" || k === "extra" ? k : "accepted");
const splitLabels = (s: string) => s.split(LABEL_SEPARATOR).map((x) => x.trim()).filter(Boolean);

export type EditAction =
  | { type: "sense.add" }
  | { type: "sense.move"; index: number; dir: -1 | 1 }
  | { type: "sense.remove"; index: number }
  | { type: "sense.merge"; from: number; into: number }
  | { type: "sense.labels"; index: number; value: string }
  | { type: "sense.government"; index: number; value: string }
  | { type: "tr.add"; sense: number }
  | { type: "tr.text"; sense: number; index: number; value: string }
  | { type: "tr.kind"; sense: number; index: number; value: TranslationKind }
  | { type: "tr.remove"; sense: number; index: number }
  | { type: "var.add" }
  | { type: "var.text"; index: number; value: string }
  | { type: "var.kind"; index: number; value: VariantKind }
  | { type: "var.remove"; index: number }
  | { type: "note"; value: string };

export function editReducer(d: EditDraft, a: EditAction): EditDraft {
  const senses = d.senses.slice();
  const setSense = (i: number, patch: Partial<EditSense>) => {
    senses[i] = { ...senses[i], ...patch };
    return { ...d, senses };
  };
  const setTr = (si: number, ti: number, patch: Partial<EditTranslation>) => {
    const translations = senses[si].translations.slice();
    translations[ti] = { ...translations[ti], ...patch };
    return setSense(si, { translations });
  };
  const newKey = () => `new-${d.seq + 1}`;
  switch (a.type) {
    case "sense.add":
      return { ...d, seq: d.seq + 1, senses: [...senses, {
        key: newKey(), merged_from: [], labels: "", government: "", attested: false,
        translations: [{ key: `${newKey()}-t`, text: "", kind: "primary" }],
      }] };
    case "sense.move": {
      const j = a.index + a.dir;
      if (j < 0 || j >= senses.length) return d;
      [senses[a.index], senses[j]] = [senses[j], senses[a.index]];
      return { ...d, senses };
    }
    case "sense.remove":
      if (senses[a.index].attested || senses.length === 1) return d;
      senses.splice(a.index, 1);
      return { ...d, senses };
    case "sense.merge": {
      if (a.from === a.into || !senses[a.from] || !senses[a.into]) return d;
      const from = senses[a.from], into = senses[a.into];
      const texts = new Set(into.translations.map((t) => t.text.trim().toLowerCase()));
      const hasPrimary = into.translations.some((t) => t.kind === "primary");
      const incoming = from.translations
        // Повтор перевода не переносим — в приёмнике он уже есть (у повтора без id нечего терять).
        .filter((t) => t.id || !texts.has(t.text.trim().toLowerCase()))
        // Основной перевод у значения один — основной из влитого становится допустимым.
        .map((t) => (hasPrimary && t.kind === "primary" ? { ...t, kind: "accepted" as const } : t));
      senses[a.into] = {
        ...into,
        translations: [...into.translations, ...incoming],
        merged_from: [...into.merged_from, ...(from.id ? [from.id] : []), ...from.merged_from],
        labels: [...new Set([...splitLabels(into.labels), ...splitLabels(from.labels)])].join(", "),
        attested: into.attested || from.attested,
      };
      senses.splice(a.from, 1);
      return { ...d, senses };
    }
    case "sense.labels": return setSense(a.index, { labels: a.value });
    case "sense.government": return setSense(a.index, { government: a.value });
    case "tr.add":
      return { ...setSense(a.sense, { translations: [...senses[a.sense].translations, { key: newKey(), text: "", kind: "accepted" }] }), seq: d.seq + 1 };
    case "tr.text": return setTr(a.sense, a.index, { text: a.value });
    case "tr.kind": return setTr(a.sense, a.index, { kind: a.value });
    case "tr.remove":
      return setSense(a.sense, { translations: senses[a.sense].translations.filter((_, i) => i !== a.index) });
    case "var.add": return { ...d, seq: d.seq + 1, variants: [...d.variants, { key: newKey(), text: "", kind: "alternative" }] };
    case "var.text": return { ...d, variants: d.variants.map((v, i) => (i === a.index ? { ...v, text: a.value } : v)) };
    case "var.kind": return { ...d, variants: d.variants.map((v, i) => (i === a.index ? { ...v, kind: a.value } : v)) };
    case "var.remove": return { ...d, variants: d.variants.filter((_, i) => i !== a.index) };
    case "note": return { ...d, note: a.value };
  }
}

/** Что мешает сохранить — те же правила, что проверяет API (dictionary.schemas.ts EditIn). */
export function editProblems(d: EditDraft): string[] {
  const out: string[] = [];
  d.senses.forEach((s, i) => {
    const n = i + 1;
    const texts = s.translations.map((t) => t.text.trim()).filter(Boolean);
    if (!texts.length) out.push(`Значение ${n}: нет перевода`);
    if (s.translations.some((t) => !t.text.trim())) out.push(`Значение ${n}: пустая строка перевода — заполните или уберите`);
    const lower = texts.map((t) => t.toLowerCase());
    if (new Set(lower).size !== lower.length) out.push(`Значение ${n}: один перевод дважды`);
    for (const l of splitLabels(s.labels)) {
      const p = labelProblem(l);
      if (p === "ukrainian") out.push(`Значение ${n}: в помете украинская часть — «${l}»`);
      if (p === "long") out.push(`Значение ${n}: «помета» длиннее 60 знаков — это толкование, перенесите его в перевод`);
    }
  });
  if (d.variants.some((v) => !v.text.trim())) out.push("Пустой вариант — заполните или уберите");
  return out;
}

export function editInput(d: EditDraft): EditInput {
  return {
    senses: d.senses.map((s) => ({
      ...(s.id ? { id: s.id } : {}),
      merged_from: s.merged_from,
      labels: splitLabels(s.labels),
      government_ru: s.government.trim() || null,
      translations: s.translations.map((t) => ({ ...(t.id ? { id: t.id } : {}), text: t.text.trim(), kind: t.kind })),
    })),
    variants: d.variants.map((v) => ({ ...(v.id ? { id: v.id } : {}), text: v.text.trim(), kind: v.kind })),
    note: d.note.trim() || null,
  };
}

/** Изменилось ли что-нибудь относительно карточки (заметка правки — не изменение). */
export const editDirty = (d: EditDraft, lx: DictLexeme) =>
  JSON.stringify({ ...editInput(d), note: null }) !== JSON.stringify({ ...editInput(initialEdit(lx)), note: null });
