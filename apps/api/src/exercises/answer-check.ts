/**
 * Проверка ответа ученика (этап 5, шаг 2; разделы 19–20 ТЗ, `03-exercise-types.md`).
 *
 * Не «строка == строка»: нормализация (пробелы, дефисы, кавычки, апострофы, конечная пунктуация,
 * регистр), основной / допустимые / дополнительные / недопустимые ответы, опечатка в одну букву.
 * Модуль без зависимостей и без обращения к базе: та же функция будет проверять ответы в приложении
 * без сети (этап 6) — поэтому только чистые функции над правилами, которые лежат в релизе.
 */

export type AnswerKind = "primary" | "accepted" | "extra" | "rejected";
export interface AnswerRule {
  kind: AnswerKind;
  value: string;
  /** Подсказка ученику: «это другой падеж», «так говорят в диалекте». У недопустимых — обязательна по смыслу. */
  hint?: string | null;
}
export type Outcome = "primary" | "accepted" | "typo_tolerant" | "wrong_form" | "rejected" | "empty";
export interface CheckResult {
  outcome: Outcome;
  correct: boolean;
  /** Какое правило совпало (нормализованный вид не показываем — ученику показываем исходный). */
  matched?: AnswerRule;
  hint?: string | null;
  /** Основной ответ — чтобы показать «правильно: …» при ошибке и опечатке. */
  expected?: string;
}
export interface CheckOptions {
  /** «ё» и «е» — разные буквы (решение по умолчанию этапа 5); true — считать одной. */
  foldYo?: boolean;
  /** Опечатка допускается для слов от этой длины (по умолчанию 4: «ал» и «ол» — разные слова). */
  typoMinLength?: number;
  /** Другие формы того же слова (для «известная, но не та форма»): значение → подсказка. */
  otherForms?: Array<{ value: string; hint?: string | null }>;
}

const DASHES = /[‐-―−-]+/g;
const QUOTES = /[«»„“”"‚‘’'`´ʹʼ]/g;
const EDGE_PUNCT = /^[\s.,;:!?…]+|[\s.,;:!?…]+$/g;

/**
 * Нормализация для сравнения. Дефис и тире → пробел («агъа-къардаш» = «агъа къардаш»), кавычки и
 * апострофы убираются, пробелы схлопываются, конечная и начальная пунктуация не учитывается,
 * знак ударения (U+0301) убирается. Регистр — для кириллицы обычный; для латиницы с турецкими
 * İ/ı будет отдельная функция, когда латиница появится (решение владельца 9).
 */
export function normalize(s: string, opts: CheckOptions = {}): string {
  let t = (s ?? "").normalize("NFC").replace(/́/g, "");
  t = t.replace(QUOTES, "").replace(DASHES, " ").replace(/\s+/g, " ");
  t = t.replace(EDGE_PUNCT, "").replace(/\s*([,;:])\s*/g, "$1 ").replace(/\s+/g, " ").trim();
  t = t.toLocaleLowerCase("ru-RU");
  if (opts.foldYo) t = t.replace(/ё/g, "е");
  return t;
}

/**
 * Факультативная часть в скобках разворачивается в варианты: «яп(тыр)макъ» → «япмакъ», «яптырмакъ»;
 * «(меним) битам» → «битам», «меним битам». Делается при сохранении правил, не при ответе.
 */
export function expandOptional(value: string, limit = 16): string[] {
  const m = /\(([^()]{1,40})\)/.exec(value);
  if (!m) return [value.replace(/\s+/g, " ").trim()];
  const before = value.slice(0, m.index), after = value.slice(m.index + m[0].length);
  const out = new Set<string>();
  for (const v of [before + after, before + m[1] + after]) {
    for (const x of expandOptional(v, limit)) {
      if (out.size >= limit) break;
      out.add(x.replace(/\s+/g, " ").trim());
    }
  }
  return [...out];
}

/** Расстояние Дамерау–Левенштейна (оптимальное выравнивание строк) — для «опечатка в одну букву». */
export function damerauLevenshtein(a: string, b: string): number {
  const A = [...a], B = [...b];
  const d: number[][] = Array.from({ length: A.length + 1 }, (_, i) => Array.from({ length: B.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= A.length; i++) {
    for (let j = 1; j <= B.length; j++) {
      const cost = A[i - 1] === B[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && A[i - 1] === B[j - 2] && A[i - 2] === B[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[A.length][B.length];
}

const PRIORITY: Record<AnswerKind, number> = { primary: 0, accepted: 1, extra: 2, rejected: 3 };

/** Проверить ответ по правилам упражнения. */
export function checkAnswer(answer: string, rules: AnswerRule[], opts: CheckOptions = {}): CheckResult {
  const primary = rules.find((r) => r.kind === "primary");
  const expected = primary?.value;
  const given = normalize(answer, opts);
  if (!given) return { outcome: "empty", correct: false, expected };

  const sorted = [...rules].sort((x, y) => PRIORITY[x.kind] - PRIORITY[y.kind]);
  const variants = sorted.flatMap((r) => expandOptional(r.value).map((v) => ({ rule: r, norm: normalize(v, opts) })));

  // 3–4, 7 (недопустимые): точное совпадение после нормализации.
  const exact = variants.find((v) => v.norm === given);
  if (exact) {
    if (exact.rule.kind === "rejected") return { outcome: "rejected", correct: false, matched: exact.rule, hint: exact.rule.hint, expected };
    const outcome = exact.rule.kind === "primary" ? "primary" : "accepted";   // дополнительный — тоже «принят»
    return { outcome, correct: true, matched: exact.rule, hint: exact.rule.hint, expected };
  }

  // 7: другая форма того же слова — «не та форма», с подсказкой.
  for (const f of opts.otherForms ?? []) {
    if (expandOptional(f.value).some((v) => normalize(v, opts) === given)) {
      return { outcome: "wrong_form", correct: false, hint: f.hint ?? null, expected };
    }
  }

  // 6: опечатка в одну букву — только у правильных вариантов и только у достаточно длинных слов.
  const minLen = opts.typoMinLength ?? 4;
  if ([...given.replace(/\s/g, "")].length >= minLen) {
    const typo = variants.find((v) => v.rule.kind !== "rejected" && damerauLevenshtein(v.norm, given) === 1);
    if (typo) return { outcome: "typo_tolerant", correct: true, matched: typo.rule, hint: typo.rule.hint, expected: typo.rule.value };
  }
  return { outcome: "rejected", correct: false, expected };
}
