"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { ANSWER_KINDS, EXERCISE_TYPES, exerciseLabel, OUTCOMES } from "@/lib/labels";
import type { Exercise, ExerciseAnswer, ExerciseGrade, ExerciseResponse, ExerciseType, LessonBlock } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { MediaPicker, WordPicker } from "./block-editors";
import styles from "./lesson.module.css";

/**
 * Упражнения в конструкторе урока (этап 5, шаг 1): выбор типа, редактор по типу, вид «глазами ученика»
 * с проверкой ответа — той же, что в приложении. Словарные типы хранят только ссылки на слова, принимаемые
 * ответы им даёт словарь; остальным — автор (основной, допустимые, дополнительные, недопустимые).
 */

type Cfg = Record<string, unknown>;
type Word = { lexeme_id?: string; sense_id?: string | null };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const BLANK = "___";

// ---------------------------------------------------------------- выбор типа

export function ExerciseTypeMenu({ disabled, onPick, onCancel }: { disabled: boolean; onPick: (t: ExerciseType) => void; onCancel: () => void }) {
  return (
    <div className={styles.rows}>
      {(["Словарь", "Грамматика", "Чтение", "Перевод", "Письмо"] as const).map((g) => (
        <div key={g} className={styles.typeGroup}>
          <span className="hint">{g}</span>
          <div className={styles.paletteBtns}>
            {EXERCISE_TYPES.filter((t) => t.group === g).map((t) => (
              <button key={t.type} type="button" className="btn btn-sm" disabled={disabled} title={t.hint} onClick={() => onPick(t.type)}>{t.label}</button>
            ))}
          </div>
        </div>
      ))}
      <span className="hint">Аудирование появится, когда будут записи (решение владельца: аудио пока нет).</span>
      <div><button type="button" className="btn btn-sm" onClick={onCancel}>Отмена</button></div>
    </div>
  );
}

// ---------------------------------------------------------------- просмотр

/** Упражнение в конструкторе (кратко) и глазами ученика (с проверкой ответа). */
export function ExerciseView({ exercise, learner }: { exercise: Exercise | undefined; learner?: boolean }) {
  if (!exercise) return <p className="hint">Упражнение не выбрано</p>;
  const e = exercise;
  return (
    <div className={styles.rows}>
      {!learner && (
        <div className={styles.bh}>
          <span className="badge">{exerciseLabel(e.exercise_type)}</span>
          {e.title && <b>{e.title}</b>}
          {!e.ready && <span className={styles.problem}>не готово: {e.problems[0]}</span>}
        </div>
      )}
      {learner && e.title && <b>{e.title}</b>}
      {learner && !e.ready ? <p className="hint">Ученик пока не увидит это упражнение: {e.problems[0]}.</p> : <Try e={e} />}
    </div>
  );
}

function Try({ e }: { e: Exercise }) {
  const t = e.presented.task;
  const [r, setR] = useState<ExerciseResponse>({});
  const [res, setRes] = useState<ExerciseGrade | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: ExerciseResponse) => { setR({ ...r, ...patch }); setRes(null); };
  const ready = e.ready;

  async function go(resp = r) {
    setError(null);
    try {
      setRes(await api.exerciseCheck(e.id, resp));
    } catch (x) {
      setError(x instanceof ApiError ? x.message : "Проверка не удалась");
    }
  }
  const prompt = (t.prompt ?? {}) as { kt?: string; ru?: string; media_id?: string };
  const options = arr<string>(t.options);

  let body: React.ReactNode;
  switch (e.exercise_type) {
    case "choose_translation": case "choose_word": case "choose_form": case "reading_question":
      body = (
        <>
          {e.exercise_type === "reading_question" && <p className={styles.ktText}>{str(t.text)}</p>}
          {e.exercise_type === "reading_question" && <p>{str(t.question)}</p>}
          {e.exercise_type === "choose_form" && <p className={styles.kt}>{str(t.sentence)}</p>}
          {prompt.kt && <p className={styles.kt}>{prompt.kt}</p>}
          {prompt.ru && <p className={styles.ru}>{prompt.ru}</p>}
          {prompt.media_id && <p className="hint">[картинка из «Медиа»]</p>}
          <div className={styles.paletteBtns}>
            {options.map((o) => <button key={o} type="button" className="btn btn-sm" aria-pressed={r.choice === o} disabled={!ready} onClick={() => { set({ choice: o }); go({ choice: o }); }}>{o}</button>)}
          </div>
        </>
      );
      break;
    case "match": {
      const left = arr<string>(t.left), right = arr<string>(t.right);
      const pairs = new Map(r.pairs ?? []);
      body = (
        <div className={styles.rows}>
          {left.map((a) => (
            <div key={a} className={styles.row} style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
              <span className={styles.kt}>{a}</span>
              <select className="field" aria-label={`Пара к «${a}»`} value={pairs.get(a) ?? ""} disabled={!ready}
                onChange={(x) => { const m = new Map(pairs); m.set(a, x.target.value); set({ pairs: [...m.entries()] }); }}>
                <option value="">—</option>
                {right.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
          ))}
          <div><button type="button" className="btn btn-sm btn-primary" disabled={!ready} onClick={() => go()}>Проверить</button></div>
        </div>
      );
      break;
    }
    case "find_error":
      body = (
        <div className={styles.rows}>
          <span className="hint">Нажмите на слово с ошибкой, затем напишите, как правильно.</span>
          <div className={styles.paletteBtns}>
            {arr<string>(t.tokens).map((w, i) => <button key={i} type="button" className="btn btn-sm" aria-pressed={r.index === i} disabled={!ready} onClick={() => set({ index: i })}>{w}</button>)}
          </div>
          <Answer value={r.answer} disabled={!ready} onChange={(v) => set({ answer: v })} onGo={() => go()} placeholder="Как правильно (необязательно)" />
        </div>
      );
      break;
    case "fill_blanks": {
      const n = Number(t.count ?? 0);
      body = (
        <div className={styles.rows}>
          {str(t.prompt_ru) && <p className={styles.ru}>{str(t.prompt_ru)}</p>}
          <p className={styles.kt}>{str(t.text)}</p>
          {Array.from({ length: n }, (_, i) => (
            <input key={i} className="field" aria-label={`Пропуск ${i + 1}`} placeholder={`Пропуск ${i + 1}`} disabled={!ready}
              value={r.answers?.[i] ?? ""} onChange={(x) => { const a = [...(r.answers ?? Array(n).fill(""))]; a[i] = x.target.value; set({ answers: a }); }} />
          ))}
          <div><button type="button" className="btn btn-sm btn-primary" disabled={!ready} onClick={() => go()}>Проверить</button></div>
        </div>
      );
      break;
    }
    case "assemble":
      body = (
        <>
          {prompt.ru && <p className={styles.ru}>{prompt.ru}</p>}
          <div className={styles.paletteBtns}>
            {arr<string>(t.units).map((u, i) => <button key={i} type="button" className="btn btn-sm" disabled={!ready} onClick={() => set({ answer: (r.answer ?? "") + u })}>{u}</button>)}
          </div>
          <Answer value={r.answer} disabled={!ready} onChange={(v) => set({ answer: v })} onGo={() => go()} placeholder="Соберите слово" />
        </>
      );
      break;
    default:
      body = (
        <>
          {str(t.prompt_ru) && <p className={styles.ru}>{str(t.prompt_ru)}</p>}
          {str(t.prompt) && <p className={styles.ru}>{str(t.prompt)}</p>}
          {str(t.source_form) && <p className={styles.kt}>{str(t.source_form)}</p>}
          {str(t.source) && <p className={t.direction === "kt_to_ru" ? styles.kt : styles.ru}>{str(t.source)}</p>}
          {prompt.kt && <p className={styles.kt}>{prompt.kt}</p>}
          {prompt.ru && <p className={styles.ru}>{prompt.ru}</p>}
          <Answer value={r.answer} disabled={!ready} onChange={(v) => set({ answer: v })} onGo={() => go()}
            placeholder={e.exercise_type === "free_response" ? "Ответ" : "Ваш ответ"} multiline={e.exercise_type === "free_response"} />
        </>
      );
  }
  return (
    <div className={styles.rows}>
      {body}
      {error && <p className="alert alert-error">{error}</p>}
      {res && (
        <p className={`alert ${res.correct ? "alert-ok" : res.outcome === "submitted" ? "alert-info" : "alert-warn"}`} role="status">
          {OUTCOMES[res.outcome] ?? res.outcome}
          {res.expected && !["primary", "accepted"].includes(res.outcome) ? <> · правильно: <b>{res.expected}</b></> : null}
          {res.hint ? <> · {res.hint}</> : null}
        </p>
      )}
    </div>
  );
}

function Answer({ value, onChange, onGo, disabled, placeholder, multiline }: {
  value?: string; onChange: (v: string) => void; onGo: () => void; disabled: boolean; placeholder: string; multiline?: boolean;
}) {
  return (
    <div className={styles.search}>
      {multiline
        ? <textarea className="field" rows={3} aria-label={placeholder} placeholder={placeholder} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        : <input className="field" aria-label={placeholder} placeholder={placeholder} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onGo(); } }} />}
      <button type="button" className="btn btn-sm btn-primary" disabled={disabled} onClick={onGo}>Проверить</button>
    </div>
  );
}

// ---------------------------------------------------------------- редактор

export function ExerciseEditor({ exercise, readings, onSaved, onCancel }: {
  exercise: Exercise; readings: LessonBlock[]; onSaved: () => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState(exercise.title);
  const [c, setC] = useState<Cfg>(exercise.config);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Cfg) => setC({ ...c, ...patch });

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.exercisePatch(exercise.id, { title: title.trim(), config: c });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <div className={styles.editor}>
      <span className="badge">{exerciseLabel(exercise.exercise_type)}</span>
      <label className={styles.f}>Название (видно ученику, необязательно)
        <input className="field" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Например: «Переведите приветствие»" />
      </label>
      <Fields type={exercise.exercise_type} c={c} set={set} readings={readings} />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className={styles.btns}>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>Сохранить</button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>Отмена</button>
      </div>
    </div>
  );
}

function Direction({ c, set }: { c: Cfg; set: (p: Cfg) => void }) {
  return (
    <label className={styles.f}>Направление
      <select className="field" value={str(c.direction) || "kt_to_ru"} onChange={(e) => set({ direction: e.target.value })}>
        <option value="kt_to_ru">крымскотатарский → русский</option>
        <option value="ru_to_kt">русский → крымскотатарский</option>
      </select>
    </label>
  );
}

function OneWord({ label, w, onChange }: { label: string; w: Word | null | undefined; onChange: (w: Word) => void }) {
  return (
    <fieldset className={styles.fs}>
      <legend>{label}</legend>
      {w?.lexeme_id && <WordName id={w.lexeme_id} />}
      <WordPicker p={(w ?? {}) as Cfg} set={(patch) => onChange({ ...(w ?? {}), ...(patch as Word) })} />
    </fieldset>
  );
}

function WordName({ id }: { id: string }) {
  const lx = useApi(`dict:${id}`, () => api.dictLexeme(id));
  return <span>Выбрано: <b>{lx.data?.lemma ?? "…"}</b></span>;
}

function WordList({ label, words, min, onChange }: { label: string; words: Word[]; min: number; onChange: (w: Word[]) => void }) {
  const [adding, setAdding] = useState<Word>({});
  return (
    <fieldset className={styles.fs}>
      <legend>{label} <span className="hint">не меньше {min}</span></legend>
      <ul className={styles.chips}>
        {words.map((w, i) => (
          <li key={`${w.lexeme_id}-${i}`}>
            {w.lexeme_id && <WordName id={w.lexeme_id} />}
            <button type="button" className="btn btn-sm" aria-label="Убрать" onClick={() => onChange(words.filter((_, j) => j !== i))}>✕</button>
          </li>
        ))}
      </ul>
      <WordPicker p={adding as Cfg} set={(patch) => setAdding({ ...adding, ...(patch as Word) })} />
      <div><button type="button" className="btn btn-sm" disabled={!adding.lexeme_id} onClick={() => { onChange([...words, adding]); setAdding({}); }}>Добавить слово</button></div>
    </fieldset>
  );
}

function Answers({ label, answers, noPrimary, onChange }: { label: string; answers: ExerciseAnswer[]; noPrimary?: boolean; onChange: (a: ExerciseAnswer[]) => void }) {
  const upd = (i: number, patch: Partial<ExerciseAnswer>) => onChange(answers.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const kinds = ANSWER_KINDS.filter((k) => !noPrimary || k.kind !== "primary");
  return (
    <fieldset className={styles.fs}>
      <legend>{label}</legend>
      {answers.map((a, i) => (
        <div key={i} className={styles.row} style={{ gridTemplateColumns: "minmax(0,150px) minmax(0,1fr) minmax(0,1fr) auto" }}>
          <select className="field" aria-label={`Вид ответа ${i + 1}`} value={a.kind} onChange={(e) => upd(i, { kind: e.target.value as ExerciseAnswer["kind"] })}>
            {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <input className="field" aria-label={`Ответ ${i + 1}`} placeholder="Ответ" value={a.value} onChange={(e) => upd(i, { value: e.target.value })} />
          <input className="field" aria-label={`Подсказка ${i + 1}`} placeholder={a.kind === "rejected" ? "Почему нет — подсказка ученику" : "Подсказка (необязательно)"}
            value={a.hint ?? ""} onChange={(e) => upd(i, { hint: e.target.value || null })} />
          <button type="button" className="btn btn-sm" aria-label={`Убрать ответ ${i + 1}`} onClick={() => onChange(answers.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div><button type="button" className="btn btn-sm" onClick={() => onChange([...answers, { kind: answers.some((a) => a.kind === "primary") || noPrimary ? "accepted" : "primary", value: "" }])}>Добавить ответ</button></div>
      <span className="hint">Регистр, пробелы, дефис, кавычки и знаки в конце не важны. Скобки — необязательная часть: «яп(тыр)макъ» примет и «япмакъ», и «яптырмакъ». Опечатка в одну букву у слов от 4 букв засчитывается с пометкой.</span>
    </fieldset>
  );
}

function Strings({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  return (
    <fieldset className={styles.fs}>
      <legend>{label}</legend>
      {values.map((v, i) => (
        <div key={i} className={styles.row} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
          <input className="field" aria-label={`${label} ${i + 1}`} placeholder={placeholder} value={v} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} />
          <button type="button" className="btn btn-sm" aria-label={`Убрать ${i + 1}`} onClick={() => onChange(values.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div><button type="button" className="btn btn-sm" onClick={() => onChange([...values, ""])}>Добавить</button></div>
    </fieldset>
  );
}

function Text({ label, value, onChange, kt, rows, placeholder }: { label: string; value: unknown; onChange: (v: string) => void; kt?: boolean; rows?: number; placeholder?: string }) {
  return (
    <label className={styles.f}>{label}{kt && <span className="hint"> · крымскотатарский, кириллица</span>}
      {rows ? <textarea className="field" rows={rows} value={str(value)} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        : <input className="field" value={str(value)} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
    </label>
  );
}

function Fields({ type, c, set, readings }: { type: ExerciseType; c: Cfg; set: (p: Cfg) => void; readings: LessonBlock[] }) {
  switch (type) {
    case "choose_translation":
      return (<><Direction c={c} set={set} /><OneWord label="Слово" w={c.word as Word} onChange={(w) => set({ word: w })} />
        <WordList label="Неверные варианты — другие слова словаря" words={arr<Word>(c.distractors)} min={2} onChange={(d) => set({ distractors: d })} />
        <span className="hint">Варианты ответа — переводы этих слов из словаря. Берите слова той же части речи и темы, иначе ответ угадывается.</span></>);
    case "choose_word":
      return (<><MediaPicker kind="image" p={c} set={set} /><OneWord label="Слово на картинке" w={c.word as Word} onChange={(w) => set({ word: w })} />
        <WordList label="Неверные варианты" words={arr<Word>(c.distractors)} min={2} onChange={(d) => set({ distractors: d })} /></>);
    case "match":
      return (<WordList label="Пары: слово — его перевод из словаря" words={arr<Word>(c.pairs)} min={3} onChange={(p) => set({ pairs: p })} />);
    case "type_answer":
      return (<><Direction c={c} set={set} /><OneWord label="Слово" w={c.word as Word} onChange={(w) => set({ word: w })} />
        <Answers label="Свои ответы к словарным (основной даёт словарь)" noPrimary answers={arr<ExerciseAnswer>(c.answers)} onChange={(a) => set({ answers: a })} /></>);
    case "assemble":
      return (<><OneWord label="Слово" w={c.word as Word} onChange={(w) => set({ word: w })} />
        <label className={styles.f}>Из чего собирать
          <select className="field" value={str(c.unit) || "letter"} onChange={(e) => set({ unit: e.target.value })}>
            <option value="letter">из букв</option><option value="syllable">из слогов</option>
          </select>
        </label>
        {c.unit === "syllable" && <Text label="Слоги через дефис (по орфоэпическому словарю: «а-ба-дан»)" kt value={arr<string>(c.units).join("-")}
          onChange={(v) => set({ units: v.split("-").map((x) => x.trim()).filter(Boolean) })} />}</>);
    case "find_error": {
      const tokens = str(c.sentence).split(/\s+/).filter(Boolean);
      return (<><Text label="Предложение с ошибкой" kt value={c.sentence} onChange={(v) => set({ sentence: v })} />
        {tokens.length > 0 && (
          <div className={styles.rows}><span className="hint">Какое слово с ошибкой?</span>
            <div className={styles.paletteBtns}>{tokens.map((w, i) => <button key={i} type="button" className="btn btn-sm" aria-pressed={c.error_index === i} onClick={() => set({ error_index: i })}>{w}</button>)}</div>
          </div>)}
        <Text label="Как правильно" kt value={c.correction} onChange={(v) => set({ correction: v })} />
        <Text label="Объяснение ученику" value={c.explanation} onChange={(v) => set({ explanation: v })} rows={2} /></>);
    }
    case "choose_form":
      return (<><Text label="Задание" value={c.prompt_ru} onChange={(v) => set({ prompt_ru: v })} placeholder="Выберите окончание" />
        <Text label={`Предложение, пропуск — ${BLANK}`} kt value={c.sentence} onChange={(v) => set({ sentence: v })} placeholder={`Мен китап${BLANK} окъуйым.`} />
        <Text label="Правильный вариант" kt value={c.correct} onChange={(v) => set({ correct: v })} />
        <Strings label="Неверные варианты" values={arr<string>(c.distractors)} onChange={(v) => set({ distractors: v })} placeholder="вариант" />
        <Text label="Объяснение" value={c.explanation} onChange={(v) => set({ explanation: v })} rows={2} /></>);
    case "transform":
      return (<><Text label="Задание" value={c.prompt_ru} onChange={(v) => set({ prompt_ru: v })} placeholder="Поставьте во множественное число" />
        <Text label="Исходная форма" kt value={c.source_form} onChange={(v) => set({ source_form: v })} />
        <Answers label="Принимаемые ответы" answers={arr<ExerciseAnswer>(c.answers)} onChange={(a) => set({ answers: a })} /></>);
    case "fill_blanks": {
      const blanks = arr<{ answers: ExerciseAnswer[] }>(c.blanks);
      const n = Math.max(str(c.text).split(BLANK).length - 1, 0);
      const fit = Array.from({ length: n }, (_, i) => blanks[i] ?? { answers: [] });
      return (<><Text label="Задание" value={c.prompt_ru} onChange={(v) => set({ prompt_ru: v })} />
        <Text label={`Текст, пропуски — ${BLANK}`} kt rows={3} value={c.text} onChange={(v) => {
          const k = Math.max(v.split(BLANK).length - 1, 0);
          set({ text: v, blanks: Array.from({ length: k }, (_, i) => blanks[i] ?? { answers: [] }) });
        }} />
        {fit.map((b, i) => <Answers key={i} label={`Пропуск ${i + 1}`} answers={b.answers}
          onChange={(a) => set({ blanks: fit.map((x, j) => (j === i ? { answers: a } : x)) })} />)}</>);
    }
    case "reading_question":
      return (<><label className={styles.f}>Текст
          <select className="field" value={str(c.reading_block_id)} onChange={(e) => set({ reading_block_id: e.target.value || null })}>
            <option value="">свой текст (ниже)</option>
            {readings.map((b, i) => <option key={b.id} value={b.id}>блок «Чтение» {i + 1}: {str(b.props.title) || str(b.props.kt).slice(0, 40)}</option>)}
          </select>
        </label>
        {!c.reading_block_id && <Text label="Текст" kt rows={4} value={c.text} onChange={(v) => set({ text: v })} />}
        <Text label="Вопрос" value={c.question} onChange={(v) => set({ question: v })} />
        <Text label="Правильный ответ" value={c.correct} onChange={(v) => set({ correct: v })} />
        <Strings label="Неверные ответы" values={arr<string>(c.distractors)} onChange={(v) => set({ distractors: v })} placeholder="ответ" /></>);
    case "translate":
      return (<><Direction c={c} set={set} />
        <Text label="Что перевести" kt={c.direction === "kt_to_ru"} rows={2} value={c.source} onChange={(v) => set({ source: v })} />
        <Answers label="Принимаемые переводы (раздел 20 ТЗ: другой допустимый перевод — не ошибка)" answers={arr<ExerciseAnswer>(c.answers)} onChange={(a) => set({ answers: a })} /></>);
    case "free_response":
      return (<><Text label="Задание" rows={2} value={c.prompt} onChange={(v) => set({ prompt: v })} placeholder="Напишите 3 предложения о своей семье" />
        <label className={styles.f}>Не короче (знаков)
          <input className="field" type="number" min={0} max={2000} value={Number(c.min_length ?? 0)} onChange={(e) => set({ min_length: Number(e.target.value) || 0 })} />
        </label>
        <span className="hint">Автоматической проверки нет: ответ сохраняется для преподавателя.</span></>);
  }
}
