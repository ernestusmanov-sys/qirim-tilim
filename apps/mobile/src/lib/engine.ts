import { DictWord as CheckWord, normalize, present, shuffle } from "@qirim/answer-check";
import type { Block, Lesson, Snapshot, SnapshotExercise } from "./course";

/**
 * Мини-уроки (`21-learning-redesign.md`, решения владельца 2026-10-23): урок курса делится на части
 * не больше чем по 5 новых слов; задания собираются на телефоне из карточек слов, фраз и упражнений
 * урока. Слово вводится прямо в задании (без таблицы в начале), трудность растёт: узнать → пары →
 * собрать слово → собрать фразу из плиток → написать самому. Сервер и релизы не меняются: прогресс
 * урока — как раньше, «пройден» после последней части. Чистые функции — покрыты тестами.
 */
export const NEW_PER_PART = 5;
export const PHRASES_PER_PART = 2;
/** «Проверка темы»: сдана — от 80% верных (решение владельца 2026-10-23). */
export const TOPIC_PASS = 0.8;

export interface LessonWord { lexeme_id: string; sense_id: string; lemma: string; ru: string; check: CheckWord }
export interface Phrase { kt: string; ru: string }

export type Step =
  | { kind: "info"; block: Block }
  | { kind: "exercise"; exercise: SnapshotExercise; intro?: { lemma: string; ru: string; what: "word" | "phrase" } };

/** Упражнения, которые движок собирает сам из слов урока; остальные (перевод, формы, чтение…) берутся как есть. */
const REBUILT = new Set(["choose_translation", "match", "type_answer", "assemble"]);
const INFO = new Set(["text", "rule", "reading", "dialogue", "image", "video", "audio"]);

type CardSense = { id: string; translations: Array<{ text: string; kind: string }> };

function cardWord(block: Block): LessonWord | null {
  const w = block.word as { id: string; lemma: string; senses: CardSense[] } | undefined;
  const s = w?.senses?.[0];
  if (!w || !s) return null;
  const ru = s.translations.find((t) => t.kind === "primary")?.text;
  if (!ru) return null;
  const check: CheckWord = {
    id: w.id, lemma: w.lemma, review_status: "approved", variants: [],
    senses: w.senses.map((x) => ({ id: x.id, translations: x.translations.map((t) => ({ text: t.text, kind: t.kind, language: "ru" })) })),
  };
  return { lexeme_id: w.id, sense_id: s.id, lemma: w.lemma, ru, check };
}

/** Новые слова урока — из карточек, в порядке урока, без повторов. */
export function lessonWords(lesson: Lesson): LessonWord[] {
  const out: LessonWord[] = [];
  for (const b of lesson.blocks) {
    if (b.type !== "word_card") continue;
    const w = cardWord(b);
    if (w && !out.some((x) => x.lexeme_id === w.lexeme_id)) out.push(w);
  }
  return out;
}

const wordsCache = new WeakMap<Snapshot, LessonWord[]>();

/** Слова всех уроков релиза — запас неверных вариантов, когда в уроке слов мало. Считается раз на снимок. */
export function snapshotWords(s: Snapshot): LessonWord[] {
  const cached = wordsCache.get(s);
  if (cached) return cached;
  const seen = new Set<string>();
  const out: LessonWord[] = [];
  for (const lv of s.levels) for (const sc of lv.sections) for (const tp of sc.topics) for (const l of tp.lessons) {
    for (const w of lessonWords(l)) if (!seen.has(w.lexeme_id)) { seen.add(w.lexeme_id); out.push(w); }
  }
  wordsCache.set(s, out);
  return out;
}

/** Слово фразы без знаков препинания по краям: плитка «Мидат.» → «Мидат». */
function cleanToken(s: string) {
  return s.replace(/^[«»"„“”'(\[.,!?;:…—–-]+|[«»"„“”')\].,!?;:…—–-]+$/g, "");
}

export function phraseTokens(kt: string): string[] {
  return kt.split(/\s+/).map(cleanToken).filter(Boolean);
}

/**
 * Фразы урока для плиток: примеры и реплики диалогов. Пропускаются пары с пояснениями в скобках,
 * через тире или «/» (это не одна фраза, а сравнение) и слишком короткие или длинные.
 */
export function lessonPhrases(lesson: Lesson): Phrase[] {
  const out: Phrase[] = [];
  const add = (kt: unknown, ru: unknown) => {
    if (typeof kt !== "string" || typeof ru !== "string" || !ru.trim()) return;
    if (/[()\/–—]|\s-\s/.test(kt)) return;
    const n = phraseTokens(kt).length;
    if (n < 2 || n > 7) return;
    if (!out.some((p) => p.kt === kt)) out.push({ kt: kt.trim(), ru: ru.trim() });
  };
  for (const b of lesson.blocks) {
    if (b.type === "example") for (const it of (b.items as Array<{ kt: unknown; ru: unknown }>) ?? []) add(it.kt, it.ru);
    if (b.type === "dialogue") for (const it of (b.turns as Array<{ kt: unknown; ru: unknown }>) ?? []) add(it.kt, it.ru);
  }
  return out;
}

/** Слово фразы — форма знакомого слова: «агъам» от «агъа», «кельди» от «кельмек» (основа без двух последних букв). */
function formOf(token: string, lemma: string) {
  const t = normalize(token);
  const l = normalize(lemma);
  if (t === l) return true;
  if (l.length <= 3) return t.startsWith(l);
  const base = l.replace(/(мек|макъ)$/, "");
  return t.startsWith(base.length >= 3 && base !== l ? base : l.slice(0, Math.max(3, l.length - 1)));
}

const taughtCache = new WeakMap<Snapshot, Map<string, Phrase[]>>();

/**
 * Фразы, которые ученик может выучить в уроке (замечание владельца 2026-10-28: «фразы в уроке не изучаются, а в
 * конце их требуется перевести»): в уроке со словами — только фразы, где каждое слово — форма слова этого или
 * прежних уроков (по порядку курса); имя собственное (с заглавной не в начале) не мешает. Урок из одних фраз
 * (приветствия) сам их и учит — его фразы все. Считается раз на снимок; тем же списком пользуются проверка темы
 * и «Мои слова», так что там встречаются только фразы, которые уже вводились.
 */
export function taughtPhrases(s: Snapshot, lesson: Lesson): Phrase[] {
  let byLesson = taughtCache.get(s);
  if (!byLesson) {
    byLesson = new Map();
    const known: string[] = [];
    for (const lv of s.levels) for (const sc of lv.sections) for (const tp of sc.topics) for (const l of tp.lessons) {
      const words = lessonWords(l);
      known.push(...words.map((w) => w.lemma));
      const all = lessonPhrases(l);
      const kept = words.length ? all.filter((p) => phraseTokens(p.kt).every((tok, i) =>
        (i > 0 && /^\p{Lu}/u.test(tok)) || known.some((k) => formOf(tok, k)))) : all;
      if (!words.length) known.push(...all.flatMap((p) => phraseTokens(p.kt)));
      byLesson.set(l.id, kept);
    }
    taughtCache.set(s, byLesson);
  }
  return byLesson.get(lesson.id) ?? lessonPhrases(lesson);
}

/** Плитки слова: крымскотатарские «гъ», «къ», «нъ» и т. п. — одной плиткой. */
export function wordUnits(lemma: string): string[] {
  const out: string[] = [];
  for (const ch of lemma) {
    if ((ch === "ъ" || ch === "ь") && out.length) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
}

export interface PartPlan { words: LessonWord[]; phrases: Phrase[]; info: Block[]; authored: SnapshotExercise[] }

/** Делит n на k почти равных частей: 7 → 4 + 3, 11 → 4 + 4 + 3. */
function sizes(n: number, k: number) {
  return Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
}

/**
 * Части урока. Объяснения (правило, текст, диалог, картинки) — в первой части, свои упражнения автора — в последней.
 * phrases — фразы, которые урок учит (`taughtPhrases`); без них — все фразы урока (тесты). Число частей от фраз
 * не зависит, пока в уроке есть слова, — путь (`partCount`) считается без снимка.
 */
export function planLesson(lesson: Lesson, phrases: Phrase[] = lessonPhrases(lesson)): PartPlan[] {
  const words = lessonWords(lesson);
  const info = lesson.blocks.filter((b) => INFO.has(b.type));
  const authored = lesson.blocks.filter((b) => b.type === "exercise")
    .map((b) => (b as unknown as { exercise: SnapshotExercise }).exercise)
    .filter((e) => e && !REBUILT.has(e.type));
  const k = words.length ? Math.ceil(words.length / NEW_PER_PART) : Math.max(1, Math.ceil(phrases.length / 4));
  const parts: PartPlan[] = [];
  let at = 0;
  for (const n of sizes(words.length, k)) { parts.push({ words: words.slice(at, at + n), phrases: [], info: [], authored: [] }); at += n; }
  if (words.length) {
    // Фраза — не раньше части, где введено последнее её слово этого урока (иначе — по кругу); не больше двух на
    // часть; места нет — в следующую часть, а нет и там — фраза не берётся.
    let rr = 0;
    for (const p of phrases) {
      const toks = phraseTokens(p.kt);
      const from = parts.reduce((m, pt, i) => (pt.words.some((w) => toks.some((t) => formOf(t, w.lemma))) ? i : m), -1);
      let i = -1;
      if (from >= 0) i = parts.findIndex((pt, j) => j >= from && pt.phrases.length < PHRASES_PER_PART);
      else for (let j = 0; j < k && i < 0; j++, rr++) if (parts[rr % k].phrases.length < PHRASES_PER_PART) i = rr % k;
      if (i >= 0) parts[i].phrases.push(p);
    }
  } else {
    sizes(phrases.length, k).reduce((from, n, i) => { parts[i].phrases = phrases.slice(from, from + n); return from + n; }, 0);
  }
  parts[0].info = info;
  parts[k - 1].authored = authored;
  return parts;
}

const counted = new WeakMap<Lesson, number>();

/** Число частей урока; путь пересчитывается после каждого ответа, а снимок релиза тот же — запоминаем. */
export function partCount(lesson: Lesson) {
  let n = counted.get(lesson);
  if (n === undefined) { n = planLesson(lesson).length; counted.set(lesson, n); }
  return n;
}

// ---------------------------------------------------------------- задания

function asExercise(p: ReturnType<typeof present>, title = ""): SnapshotExercise | null {
  if (p.problems.length) return null;
  return { id: p.id, type: p.type, title: title || p.title, task: p.task, key: p.key, trains: p.trains };
}

/** Неверные варианты: другие слова (сначала того же урока), не совпадающие ни словом, ни переводом. */
function distractors(w: LessonWord, near: LessonWord[], pool: LessonWord[], n: number, seed: string): LessonWord[] {
  const ok = (x: LessonWord) => x.lexeme_id !== w.lexeme_id && normalize(x.lemma) !== normalize(w.lemma) && normalize(x.ru) !== normalize(w.ru);
  const a = near.filter(ok);
  // Из запаса (сотни слов) — не перемешивать весь: окно из 40 слов с места, зависящего от номера задания.
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const start = pool.length ? h % pool.length : 0;
  const window = a.length >= n * 2 ? [] : Array.from({ length: Math.min(40, pool.length) }, (_, i) => pool[(start + i) % pool.length]);
  const b = shuffle(window.filter((x) => ok(x) && !a.includes(x)), seed);
  const out: LessonWord[] = [];
  for (const x of [...shuffle(a, seed), ...b]) {
    if (out.length >= n) break;
    if (!out.some((y) => normalize(y.lemma) === normalize(x.lemma) || normalize(y.ru) === normalize(x.ru))) out.push(x);
  }
  return out;
}

function wordsMap(ws: LessonWord[]) {
  return new Map(ws.map((w) => [w.lexeme_id, w.check]));
}

export function chooseExercise(id: string, w: LessonWord, direction: "kt_to_ru" | "ru_to_kt", near: LessonWord[], pool: LessonWord[], title = "") {
  const ds = distractors(w, near, pool, 3, id);
  if (ds.length < 2) return null;
  return asExercise(present({ id, exercise_type: "choose_translation", title,
    config: { direction, word: { lexeme_id: w.lexeme_id, sense_id: w.sense_id }, distractors: ds.map((d) => ({ lexeme_id: d.lexeme_id })) } },
  wordsMap([w, ...ds])));
}

export function typeExercise(id: string, w: LessonWord) {
  return asExercise(present({ id, exercise_type: "type_answer", title: "",
    config: { direction: "ru_to_kt", word: { lexeme_id: w.lexeme_id, sense_id: w.sense_id }, answers: [] } }, wordsMap([w])));
}

export function matchExercise(id: string, ws: LessonWord[]) {
  if (ws.length < 3) return null;
  const uniq = ws.filter((w, i) => ws.findIndex((x) => normalize(x.ru) === normalize(w.ru) || normalize(x.lemma) === normalize(w.lemma)) === i);
  if (uniq.length < 3) return null;
  return asExercise(present({ id, exercise_type: "match", title: "",
    config: { pairs: uniq.slice(0, 5).map((w) => ({ lexeme_id: w.lexeme_id, sense_id: w.sense_id })) } }, wordsMap(uniq)));
}

export function assembleWordExercise(id: string, w: LessonWord) {
  const units = wordUnits(w.lemma);
  if (units.length < 3 || units.length > 10 || /\s/.test(w.lemma)) return null;
  return asExercise(present({ id, exercise_type: "assemble", title: "Соберите слово",
    config: { word: { lexeme_id: w.lexeme_id, sense_id: w.sense_id }, unit: "syllable", units } }, wordsMap([w])));
}

/** «Собери фразу»: плитки фразы и 2–3 лишних слова из того же урока. Проверка — как у «собери слово». */
export function phraseTilesExercise(id: string, p: Phrase, extra: string[]): SnapshotExercise | null {
  const tokens = phraseTokens(p.kt);
  if (tokens.length < 2) return null;
  const inPhrase = new Set(tokens.map((t) => normalize(t)));
  const spare = shuffle([...new Set(extra.map(cleanToken).filter((x) => x && !inPhrase.has(normalize(x))))], id).slice(0, 3);
  return { id, type: "assemble", title: "Переведите", trains: [],
    task: { unit: "word", units: shuffle([...tokens, ...spare], id), prompt: { ru: p.ru } }, key: { target: tokens.join(" ") } };
}

/** Что значит фраза: варианты — переводы других фраз урока. */
export function phraseMeaningExercise(id: string, p: Phrase, others: Phrase[]): SnapshotExercise | null {
  const opts = [...new Set(others.filter((o) => normalize(o.ru) !== normalize(p.ru)).map((o) => o.ru))];
  const ds = shuffle(opts, id).slice(0, 3);
  if (ds.length < 1) return null;
  return { id, type: "choose_translation", title: "Что это значит?", trains: [],
    task: { direction: "kt_to_ru", prompt: { kt: p.kt }, options: shuffle([p.ru, ...ds], id) }, key: { correct: p.ru } };
}

function tilesExtra(lessonPhrasesAll: Phrase[], words: LessonWord[]) {
  return [...lessonPhrasesAll.flatMap((x) => phraseTokens(x.kt)), ...words.filter((w) => !/\s/.test(w.lemma)).map((w) => w.lemma)];
}

/**
 * Задания части урока. Порядок: новые слова (каждое — в задании с подсказкой) → пары → собрать слово
 * → новые фразы (каждая — с подсказкой и переводом, «что это значит?») → написать слова, между ними
 * собрать уже показанные фразы → упражнения автора. Фразу не просят собрать, пока её не показали.
 * Номер задания — урок, часть и шаг: ответ уходит на сервер с ним, а SRS получает значения слов (`trains`).
 */
export function buildPart(lesson: Lesson, part: number, pool: LessonWord[], phrases?: Phrase[]): Step[] {
  const plan = planLesson(lesson, phrases);
  const pt = plan[Math.min(part, plan.length - 1)];
  const all = plan.flatMap((p) => p.words);
  const allPhrases = plan.flatMap((p) => p.phrases);
  const id = (k: string) => `l:${lesson.id}:${part}:${k}`;
  const steps: Step[] = pt.info.map((block) => ({ kind: "info" as const, block }));
  const push = (exercise: SnapshotExercise | null, intro?: Extract<Step, { kind: "exercise" }>["intro"]) => {
    if (exercise) steps.push({ kind: "exercise", exercise, intro });
  };
  const extra = tilesExtra(allPhrases, all);
  /** Фраза i показана заданием «что это значит?» (а не сразу в «собери»). */
  const shown = (i: number) => steps.some((s) => s.kind === "exercise" && s.exercise.id === id(`pm:${i}`));

  if (pt.words.length) {
    for (const w of pt.words) {
      const ex = chooseExercise(id(`new:${w.lexeme_id}`), w, "ru_to_kt", all, pool, `Как сказать «${w.ru}»?`);
      push(ex ?? typeExercise(id(`new:${w.lexeme_id}`), w), { lemma: w.lemma, ru: w.ru, what: "word" });
    }
    push(matchExercise(id("match"), pt.words.length >= 3 ? pt.words : all.slice(0, Math.max(5, pt.words.length))));
    // «Соберите слово» — на каждое слово (владелец 2026-10-28), а не только на самое длинное.
    for (const w of pt.words) push(assembleWordExercise(id(`build:${w.lexeme_id}`), w));
    // Неверные варианты — переводы других фраз урока; их мало — добавляются переводы слов урока.
    const others = allPhrases.length >= 4 ? allPhrases : [...allPhrases, ...all.map((w) => ({ kt: w.lemma, ru: w.ru }))];
    pt.phrases.forEach((p, i) => {
      const intro = { lemma: p.kt, ru: p.ru, what: "phrase" as const };
      const meaning = phraseMeaningExercise(id(`pm:${i}`), p, others);
      // Не нашлось неверных вариантов — фраза показывается прямо в задании «собери».
      if (meaning) push(meaning, intro);
      else push(phraseTilesExercise(id(`ph:${i}`), p, extra), intro);
    });
    pt.words.forEach((w, i) => {
      push(typeExercise(id(`write:${w.lexeme_id}`), w));
      const p = pt.phrases[i];
      if (p && shown(i)) push(phraseTilesExercise(id(`ph:${i}`), p, extra));
    });
    pt.phrases.forEach((p, i) => { if (i >= pt.words.length && shown(i)) push(phraseTilesExercise(id(`ph:${i}`), p, extra)); });
  } else {
    // Урок из одних фраз (приветствия, счёт): фраза — новой, потом «что это значит», потом плитки.
    pt.phrases.forEach((p, i) => push(phraseMeaningExercise(id(`pm:${i}`), p, allPhrases), { lemma: p.kt, ru: p.ru, what: "phrase" }));
    pt.phrases.forEach((p, i) => push(phraseTilesExercise(id(`ph:${i}`), p, extra)));
  }
  for (const e of pt.authored) push(e);
  return steps;
}

/**
 * «Проверка темы» и «Повторение темы»: до 10 слов темы (половина — выбрать перевод, половина —
 * написать) и до двух фраз. Новых подсказок нет, ошибки не возвращаются.
 */
export function buildTopicTest(lessons: Lesson[], pool: LessonWord[], seed: string,
  phrasesOf: (l: Lesson) => Phrase[] = lessonPhrases): Step[] {
  const words = lessons.flatMap(lessonWords);
  const phrases = lessons.flatMap(phrasesOf);
  const picked = shuffle(words, seed).slice(0, 10);
  const out: Step[] = [];
  picked.forEach((w, i) => {
    const eid = `t:${seed}:${w.lexeme_id}`;
    const ex = i % 2 ? typeExercise(eid, w) : chooseExercise(eid, w, "kt_to_ru", words, pool) ?? typeExercise(eid, w);
    if (ex) out.push({ kind: "exercise", exercise: ex });
  });
  const extra = tilesExtra(phrases, words);
  shuffle(phrases, seed).slice(0, 2).forEach((p, i) => {
    const ex = phraseTilesExercise(`t:${seed}:ph${i}`, p, extra);
    if (ex) out.splice(Math.min(out.length, 3 + i * 4), 0, { kind: "exercise", exercise: ex });
  });
  return out;
}

/** Сдана ли проверка: верных (опечатка — тоже верно) от 80% заданий. */
export function passed(right: number, total: number) {
  return total > 0 && right / total >= TOPIC_PASS;
}
