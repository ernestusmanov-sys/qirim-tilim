import { AnswerRule, checkAnswer, CheckResult, normalize } from "./answer-check";
import { BLANK, ExerciseType } from "./exercise-types";

/**
 * Упражнение «глазами ученика» и проверка ответа (этап 5, шаги 1–4). Чистые функции без базы:
 * `present` собирает задание и ключ из config и слов словаря, `grade` проверяет ответ по ключу.
 * То же самое лежит в релизе (шаг 4) и будет работать в приложении без сети (этап 6).
 */

export interface DictWord {
  id: string;
  lemma: string;
  review_status: string;
  senses: Array<{ id: string; translations: Array<{ text: string; kind: string; language: string }> }>;
  variants: Array<{ text: string; variant_kind: string; review_status: string }>;
}
export interface WordRef { lexeme_id: string; sense_id?: string | null }

export interface Presented {
  id: string;
  type: ExerciseType;
  title: string;
  /** Что видит ученик. */
  task: Record<string, unknown>;
  /** Ключ проверки — в релизе нужен приложению для проверки без сети. */
  key: Record<string, unknown>;
  /** Что не так с данными: слова нет, не утверждено, нет перевода — упражнение не войдёт в релиз. */
  problems: string[];
  /** Какие значения слов тренирует упражнение — ответ идёт в их SRS (этап 6). Дистракторы — нет. */
  trains: Array<{ lexeme_id: string; sense_id: string }>;
}

export type Grade = Omit<CheckResult, "outcome"> & { outcome: CheckResult["outcome"] | "partial" | "submitted"; details?: unknown };

/** Детерминированное перемешивание по id упражнения: у всех учеников один порядок вариантов, но
 * правильный — не всегда первый. */
export function shuffle<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const ACCEPT_KINDS = new Set(["primary", "accepted", "extra", "rejected"]);

function sense(w: DictWord, ref: WordRef) {
  return (ref.sense_id ? w.senses.find((s) => s.id === ref.sense_id) : undefined) ?? w.senses[0];
}

/** Основной русский перевод значения (раздел 20 ТЗ: основной / допустимые / дополнительные / недопустимые). */
function ruRules(w: DictWord, ref: WordRef): AnswerRule[] {
  const s = sense(w, ref);
  return (s?.translations ?? []).filter((t) => t.language === "ru" && ACCEPT_KINDS.has(t.kind))
    .map((t) => ({ kind: t.kind as AnswerRule["kind"], value: t.text }));
}

/** Крымскотатарские ответы: лемма — основной, утверждённые варианты — допустимые (диалектные — дополнительные). */
function ktRules(w: DictWord): AnswerRule[] {
  return [{ kind: "primary", value: w.lemma },
    ...w.variants.filter((v) => v.review_status === "approved")
      .map((v) => ({ kind: (v.variant_kind === "alternative" || v.variant_kind === "spelling" ? "accepted" : "extra") as AnswerRule["kind"], value: v.text }))];
}

function label(w: DictWord, ref: WordRef, lang: "ru" | "kt"): string | null {
  if (lang === "kt") return w.lemma;
  return ruRules(w, ref).find((r) => r.kind === "primary")?.value ?? null;
}

export function present(ex: { id: string; exercise_type: ExerciseType; title: string; config: Record<string, unknown> },
  words: Map<string, DictWord>, readings: Map<string, { kt: string; title: string }> = new Map()): Presented {
  const c = ex.config;
  const problems: string[] = [];
  const word = (ref: WordRef | null | undefined): DictWord | null => {
    if (!ref?.lexeme_id) { problems.push("не выбрано слово"); return null; }
    const w = words.get(ref.lexeme_id);
    if (!w) { problems.push("слово не найдено в словаре"); return null; }
    if (w.review_status !== "approved") problems.push(`слово «${w.lemma}» не утверждено`);
    return w;
  };
  const trains: Presented["trains"] = [];
  const train = (w: DictWord | null, ref: WordRef) => {
    const s = w ? sense(w, ref) : undefined;
    if (w && s && !trains.some((t) => t.sense_id === s.id)) trains.push({ lexeme_id: w.id, sense_id: s.id });
  };
  const base = { id: ex.id, type: ex.exercise_type, title: ex.title };
  const done = (task: Record<string, unknown>, key: Record<string, unknown>): Presented =>
    ({ ...base, task, key, problems: [...new Set(problems)], trains });

  switch (ex.exercise_type) {
    case "choose_translation":
    case "choose_word": {
      const dir = ex.exercise_type === "choose_word" ? "ru_to_kt" : String(c.direction);
      const target = c.word as WordRef;
      const w = word(target);
      train(w, target);
      const optLang = dir === "kt_to_ru" ? "ru" : "kt";
      const correct = w ? label(w, target, optLang) : null;
      if (w && !correct) problems.push(`у слова «${w.lemma}» нет основного перевода`);
      const others = ((c.distractors as WordRef[]) ?? []).map((d) => { const dw = word(d); return dw ? label(dw, d, optLang) : null; })
        .filter((x): x is string => !!x && x !== correct);
      const options = shuffle([...(correct ? [correct] : []), ...new Set(others)], ex.id);
      const prompt = ex.exercise_type === "choose_word" ? { media_id: c.media_id }
        : w ? { [dir === "kt_to_ru" ? "kt" : "ru"]: dir === "kt_to_ru" ? w.lemma : label(w, target, "ru") } : {};
      return done({ direction: dir, prompt, options }, { correct });
    }
    case "match": {
      const pairs = ((c.pairs as WordRef[]) ?? []).map((p) => { const w = word(p); train(w, p); return w ? [w.lemma, label(w, p, "ru")] as [string, string | null] : null; })
        .filter((p): p is [string, string] => !!p && !!p[1]);
      return done({ left: pairs.map((p) => p[0]), right: shuffle(pairs.map((p) => p[1]), ex.id) }, { pairs });
    }
    case "type_answer": {
      const target = c.word as WordRef;
      const w = word(target);
      train(w, target);
      const dir = String(c.direction);
      const dict = w ? (dir === "kt_to_ru" ? ruRules(w, target) : ktRules(w)) : [];
      if (w && !dict.some((r) => r.kind === "primary")) problems.push(`у слова «${w.lemma}» нет основного перевода`);
      const prompt = w ? (dir === "kt_to_ru" ? { kt: w.lemma } : { ru: label(w, target, "ru") }) : {};
      return done({ direction: dir, prompt }, { rules: [...dict, ...((c.answers as AnswerRule[]) ?? [])] });
    }
    case "assemble": {
      const w = word(c.word as WordRef);
      train(w, c.word as WordRef);
      const target = w?.lemma ?? "";
      const units = c.unit === "syllable" && (c.units as string[])?.length ? (c.units as string[]) : [...target];
      if (w && c.unit === "syllable" && normalize(units.join("")) !== normalize(target)) problems.push("слоги не складываются в слово");
      return done({ unit: c.unit, units: shuffle(units, ex.id), prompt: w ? { ru: label(w, c.word as WordRef, "ru") } : {} }, { target });
    }
    case "find_error": {
      const tokens = String(c.sentence).split(/\s+/).filter(Boolean);
      return done({ tokens }, { error_index: c.error_index, correction: c.correction, explanation: c.explanation });
    }
    case "choose_form":
      return done({ prompt_ru: c.prompt_ru, sentence: c.sentence, blank: BLANK,
        options: shuffle([String(c.correct), ...((c.distractors as string[]) ?? [])], ex.id) },
      { correct: c.correct, explanation: c.explanation });
    case "transform":
      return done({ prompt_ru: c.prompt_ru, source_form: c.source_form }, { rules: c.answers });
    case "fill_blanks":
      return done({ prompt_ru: c.prompt_ru, text: c.text, blank: BLANK, count: ((c.blanks as unknown[]) ?? []).length },
        { blanks: ((c.blanks as Array<{ answers: AnswerRule[] }>) ?? []).map((b) => b.answers) });
    case "reading_question": {
      let text = String(c.text ?? "");
      if (c.reading_block_id) {
        const r = readings.get(String(c.reading_block_id));
        if (!r) problems.push("блок «чтение» не найден в уроке");
        else text = r.kt;
      }
      return done({ text, question: c.question, options: shuffle([String(c.correct), ...((c.distractors as string[]) ?? [])], ex.id) },
        { correct: c.correct });
    }
    case "translate":
      return done({ direction: c.direction, source: c.source }, { rules: c.answers });
    case "free_response":
      return done({ prompt: c.prompt, min_length: c.min_length }, { min_length: c.min_length });
  }
}

export interface Response { answer?: string; choice?: string; index?: number; pairs?: Array<[string, string]>; answers?: string[] }

/** Проверить ответ ученика по ключу собранного упражнения. */
export function grade(p: Presented, r: Response): Grade {
  const k = p.key;
  const choice = (correct: unknown): Grade => {
    if (!r.choice) return { outcome: "empty", correct: false, expected: String(correct ?? "") };
    const ok = r.choice === correct;
    return { outcome: ok ? "primary" : "rejected", correct: ok, expected: String(correct ?? ""), hint: (k.explanation as string) || null };
  };
  switch (p.type) {
    case "choose_translation":
    case "choose_word":
    case "choose_form":
    case "reading_question":
      return choice(k.correct);
    case "match": {
      const want = new Map((k.pairs as Array<[string, string]>).map(([a, b]) => [a, b]));
      const given = r.pairs ?? [];
      const right = given.filter(([a, b]) => want.get(a) === b).length;
      const all = right === want.size && given.length === want.size;
      return { outcome: all ? "primary" : right ? "partial" : "rejected", correct: all, details: { right, total: want.size } };
    }
    case "type_answer":
    case "transform":
    case "translate":
      return checkAnswer(r.answer ?? "", k.rules as AnswerRule[]);
    case "assemble": {
      const ok = !!r.answer && normalize(r.answer) === normalize(String(k.target));
      return { outcome: !r.answer ? "empty" : ok ? "primary" : "rejected", correct: ok, expected: String(k.target) };
    }
    case "find_error": {
      if (r.index === undefined) return { outcome: "empty", correct: false };
      const found = r.index === k.error_index;
      if (!found) return { outcome: "rejected", correct: false, hint: (k.explanation as string) || null, details: { error_index: k.error_index } };
      if (!r.answer) return { outcome: "primary", correct: true, hint: (k.explanation as string) || null, expected: String(k.correction) };
      const fix = checkAnswer(r.answer, [{ kind: "primary", value: String(k.correction) }]);
      return { ...fix, outcome: fix.correct ? fix.outcome : "partial", correct: fix.correct, hint: (k.explanation as string) || null };
    }
    case "fill_blanks": {
      const blanks = k.blanks as AnswerRule[][];
      const res = blanks.map((rules, i) => checkAnswer(r.answers?.[i] ?? "", rules));
      const right = res.filter((x) => x.correct).length;
      const all = right === blanks.length;
      return { outcome: all ? (res.some((x) => x.outcome === "typo_tolerant") ? "typo_tolerant" : "primary") : right ? "partial" : "rejected",
        correct: all, details: res };
    }
    case "free_response": {
      const len = (r.answer ?? "").trim().length;
      if (!len) return { outcome: "empty", correct: false };
      if (len < Number(k.min_length ?? 0)) return { outcome: "rejected", correct: false, hint: `Нужно не меньше ${k.min_length} знаков` };
      return { outcome: "submitted", correct: false, hint: "Ответ сохранён для преподавателя" };
    }
  }
}
