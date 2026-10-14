/**
 * Черновик решения по группе: что редактор оставил из предложения генератора, как разложил
 * неразложенные свидетельства и что дописал сам. Чистые функции без React — их проверяют тесты
 * (draft.test.ts). Правило проекта: ничего не исправлять «от себя» — пока редактор не тронул
 * перевод, в решение уходит ровно то, что предложил генератор.
 */
import type {
  Attestation, DecisionInput, GroupCard, LexemeInput, LexemeKind, ProposedLexeme, SenseInput, VariantKind,
} from "./types";

export interface SenseDraft {
  key: string;
  include: boolean;
  number: number | null;
  /** Переводы из предложения; ruText !== null — редактор переписал их вручную. */
  ru: string[];
  ruText: string | null;
  labels: string[];
  government_ru: string | null;
  attestations: Attestation[];
  /** Значение, созданное из неразложенного свидетельства или вручную. */
  added: boolean;
}

export interface VariantDraft {
  text: string;
  kind: VariantKind;
  include: boolean;
}

export interface LexemeDraft {
  key: string;
  include: boolean;
  lemma: string;
  homonym_index: number | null;
  grammar_note: string | null;
  stress_positions: number[] | null;
  source_entry: string | null;
  location: string | null;
  variants: VariantDraft[];
  senses: SenseDraft[];
  duplicates: string[];
}

/** Куда отнести неразложенное свидетельство: "" — никуда, `${lexKey}/${senseKey}` — в значение, `${lexKey}/+` — новое значение. */
export type Assignment = string;

export interface Draft {
  kind: LexemeKind;
  lexemes: LexemeDraft[];
  assignments: Record<string, Assignment>;
}

const USAGE_TO_VARIANT: Record<string, VariantKind> = {
  dialect: "dialect", colloquial: "colloquial", vernacular: "vernacular", archaic: "archaic",
};

export const VARIANT_LABELS: Record<VariantKind, string> = {
  alternative: "вариант", dialect: "диал.", colloquial: "разг.", vernacular: "прост.", archaic: "устар.", spelling: "написание",
};

/** Предел длины пометы в API (SenseIn.labels в review.schemas.ts). */
export const LABEL_MAX = 60;

/** Буквы украинского, которых нет ни в русском, ни в крымскотатарской кириллице (как в генераторе). */
const UKRAINIAN = /[іїєґІЇЄҐ]/;

/** Что не так с пометой: украинская часть (её в словарь не переносим) или толкование вместо пометы. */
export function labelProblem(label: string): "ukrainian" | "long" | null {
  if (UKRAINIAN.test(label) || label.includes(" / ")) return "ukrainian";
  if (label.length > LABEL_MAX) return "long";
  return null;
}

/** Украинские буквы в переводе — только предупреждение: бывает и законно («точку над „і“»). */
export const hasUkrainian = (text: string) => UKRAINIAN.test(text);

/** Разделитель вариантов перевода в поле редактора. Запятая встречается внутри переводов, «;» — нет. */
export const RU_SEPARATOR = "; ";

export function splitRu(text: string): string[] {
  return text.split(";").map((s) => s.trim()).filter(Boolean);
}

export function senseRu(s: SenseDraft): string[] {
  return s.ruText === null ? s.ru : splitRu(s.ruText);
}

function lexemeFromProposal(lx: ProposedLexeme, i: number): LexemeDraft {
  const key = `l${i}`;
  return {
    key,
    include: true,
    lemma: lx.lemma,
    homonym_index: lx.homonym ? Number(lx.homonym) || null : null,
    grammar_note: lx.grammar_note ?? null,
    stress_positions: lx.stress_positions?.length ? lx.stress_positions : null,
    source_entry: lx.entry,
    location: lx.location,
    variants: (lx.variants ?? []).map((v) => ({ text: v.text, kind: USAGE_TO_VARIANT[v.usage ?? ""] ?? "alternative", include: true })),
    senses: lx.senses.map((s, j) => ({
      key: `${key}s${j}`,
      include: true,
      number: s.number,
      ru: s.ru,
      ruText: null,
      labels: s.labels ?? [],
      government_ru: s.government_ru ?? null,
      attestations: s.attestations,
      added: false,
    })),
    duplicates: lx.duplicate_translations ?? [],
  };
}

export function initialDraft(card: Pick<GroupCard, "proposal" | "display" | "lexeme_kind">): Draft {
  const lexemes = card.proposal.lexemes.map(lexemeFromProposal);
  if (lexemes.length === 0) {
    // Нет статьи крт.-рус. (no_skeleton): слово собирает редактор из свидетельств.
    lexemes.push({
      key: "l0", include: true, lemma: card.display, homonym_index: null, grammar_note: null, stress_positions: null,
      source_entry: null, location: null, variants: [], senses: [], duplicates: [],
    });
  }
  return { kind: card.lexeme_kind, lexemes, assignments: {} };
}

/** Значения, которые появятся из неразложенных свидетельств с назначением «новое значение». */
function senseFromAttestation(lexKey: string, a: Attestation): SenseDraft {
  return {
    key: `${lexKey}+${a.candidate}`, include: true, number: null, ru: [a.ru], ruText: null,
    labels: a.labels ?? [], government_ru: null, attestations: [a], added: true,
  };
}

/** Итоговые значения слова: предложенные + назначенные свидетельства + новые из свидетельств. */
export function resolvedSenses(draft: Draft, lx: LexemeDraft, unmapped: Attestation[]): SenseDraft[] {
  const extra = new Map<string, Attestation[]>();
  const created: SenseDraft[] = [];
  for (const a of unmapped) {
    const target = draft.assignments[a.candidate] ?? "";
    if (!target.startsWith(`${lx.key}/`)) continue;
    const senseKey = target.slice(lx.key.length + 1);
    if (senseKey === "+") created.push(senseFromAttestation(lx.key, a));
    else extra.set(senseKey, [...(extra.get(senseKey) ?? []), a]);
  }
  const own = lx.senses.map((s) => (extra.has(s.key) ? { ...s, attestations: [...s.attestations, ...extra.get(s.key)!] } : s));
  return [...own, ...created];
}

function senseInput(s: SenseDraft): SenseInput {
  return {
    ru: senseRu(s),
    labels: s.labels,
    government_ru: s.government_ru,
    gloss_ru: null,
    attestations: [...new Set(s.attestations.map((a) => a.candidate))],
  };
}

export interface DraftProblem {
  text: string;
}

/** Что мешает отправить решение «создать». Пустой список — можно отправлять. */
export function problems(draft: Draft, unmapped: Attestation[]): DraftProblem[] {
  const out: DraftProblem[] = [];
  const included = draft.lexemes.filter((l) => l.include);
  if (included.length === 0) out.push({ text: "Не выбрано ни одного слова" });
  for (const lx of included) {
    const name = lx.lemma.trim() || "без написания";
    if (!lx.lemma.trim()) out.push({ text: "У слова нет написания" });
    // Номера — как на экране: снятые значения остаются в списке и номер не сдвигают.
    const all = resolvedSenses(draft, lx, unmapped);
    if (!all.some((s) => s.include)) out.push({ text: `«${name}»: нужно хотя бы одно значение` });
    all.forEach((s, i) => {
      if (!s.include) return;
      if (senseRu(s).length === 0) out.push({ text: `«${name}», значение ${i + 1}: нет перевода` });
      const bad = s.labels.map(labelProblem);
      if (bad.includes("ukrainian")) {
        out.push({ text: `«${name}», значение ${i + 1}: в помете украинский текст — уберите помету` });
      } else if (bad.includes("long")) {
        out.push({ text: `«${name}», значение ${i + 1}: помета длиннее ${LABEL_MAX} символов — похоже на толкование, попавшее в пометы; уберите её` });
      }
    });
  }
  if (included.length > 1) {
    const keys = included.map((l) => `${l.lemma.trim()}#${l.homonym_index ?? 0}`);
    if (new Set(keys).size !== keys.length) out.push({ text: "Омонимам нужны разные номера" });
  }
  return out;
}

export function lexemeInput(draft: Draft, lx: LexemeDraft, unmapped: Attestation[]): LexemeInput {
  return {
    lemma: lx.lemma.trim(),
    lexeme_kind: draft.kind,
    homonym_index: lx.homonym_index,
    grammar_note: lx.grammar_note,
    stress_positions: lx.stress_positions,
    variants: lx.variants.filter((v) => v.include).map((v) => ({ text: v.text, kind: v.kind })),
    senses: resolvedSenses(draft, lx, unmapped).filter((s) => s.include).map(senseInput),
    source_entry: lx.source_entry,
  };
}

export function createDecision(draft: Draft, unmapped: Attestation[], note: string): DecisionInput {
  return {
    action: "create",
    lexemes: draft.lexemes.filter((l) => l.include).map((lx) => lexemeInput(draft, lx, unmapped)),
    note: note.trim() || null,
  };
}

/** Объединение: значения и варианты единственного выбранного слова добавляются к существующему. */
export function mergeDecision(draft: Draft, unmapped: Attestation[], targetId: string, note: string): DecisionInput {
  const included = draft.lexemes.filter((l) => l.include);
  if (included.length !== 1) throw new Error("Объединять можно одно слово — снимите отметку с остальных омонимов");
  const lx = lexemeInput(draft, included[0], unmapped);
  return { action: "merge", target_lexeme_id: targetId, senses: lx.senses, variants: lx.variants, note: note.trim() || null };
}

export type DraftAction =
  | { type: "reset"; draft: Draft }
  | { type: "lexeme"; lex: string; include?: boolean; lemma?: string; homonym_index?: number | null }
  | { type: "sense"; lex: string; sense: string; include?: boolean; ruText?: string | null }
  | { type: "removeLabel"; lex: string; sense: string; index: number }
  | { type: "variant"; lex: string; index: number; include: boolean }
  | { type: "addSense"; lex: string; ruText: string }
  | { type: "removeSense"; lex: string; sense: string }
  | { type: "assign"; candidate: string; target: Assignment };

let manualSeq = 0;

export function draftReducer(draft: Draft, action: DraftAction): Draft {
  const mapLex = (key: string, f: (l: LexemeDraft) => LexemeDraft) => ({
    ...draft,
    lexemes: draft.lexemes.map((l) => (l.key === key ? f(l) : l)),
  });
  switch (action.type) {
    case "reset":
      return action.draft;
    case "lexeme":
      return mapLex(action.lex, (l) => ({
        ...l,
        ...(action.include !== undefined && { include: action.include }),
        ...(action.lemma !== undefined && { lemma: action.lemma }),
        ...(action.homonym_index !== undefined && { homonym_index: action.homonym_index }),
      }));
    case "sense":
      return mapLex(action.lex, (l) => ({
        ...l,
        senses: l.senses.map((s) => {
          if (s.key !== action.sense) return s;
          let ruText = action.ruText === undefined ? s.ruText : action.ruText;
          // Вернул ровно исходный текст — считаем, что перевод не трогали.
          if (ruText !== null && splitRu(ruText).join("\u0000") === s.ru.join("\u0000")) ruText = null;
          return { ...s, ...(action.include !== undefined && { include: action.include }), ruText };
        }),
      }));
    case "removeLabel":
      return mapLex(action.lex, (l) => ({
        ...l,
        senses: l.senses.map((s) => (s.key === action.sense ? { ...s, labels: s.labels.filter((_, i) => i !== action.index) } : s)),
      }));
    case "variant":
      return mapLex(action.lex, (l) => ({
        ...l,
        variants: l.variants.map((v, i) => (i === action.index ? { ...v, include: action.include } : v)),
      }));
    case "addSense": {
      const ru = splitRu(action.ruText);
      if (ru.length === 0) return draft;
      manualSeq += 1;
      return mapLex(action.lex, (l) => ({
        ...l,
        senses: [...l.senses, {
          key: `${l.key}m${manualSeq}`, include: true, number: null, ru, ruText: null, labels: [],
          government_ru: null, attestations: [], added: true,
        }],
      }));
    }
    case "removeSense": {
      const target = `${action.lex}/${action.sense}`;
      const assignments = Object.fromEntries(Object.entries(draft.assignments).map(([c, t]) => [c, t === target ? "" : t]));
      return {
        ...draft,
        assignments,
        lexemes: draft.lexemes.map((l) =>
          l.key === action.lex ? { ...l, senses: l.senses.filter((s) => s.key !== action.sense || !s.added) } : l),
      };
    }
    case "assign":
      return { ...draft, assignments: { ...draft.assignments, [action.candidate]: action.target } };
  }
}

/** Короткая подпись свидетельства: «РК рот · абзац 822». */
export function attestationLabel(a: Attestation) {
  return `${a.ru} · ${a.location}`;
}
