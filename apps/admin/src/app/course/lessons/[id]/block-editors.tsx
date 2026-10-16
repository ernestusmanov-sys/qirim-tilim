"use client";

import Link from "next/link";
import { useState } from "react";
import { MediaThumb } from "@/components/media";
import { api, ApiError } from "@/lib/api";
import { lexemeStatusLabel } from "@/lib/labels";
import type { BlockType, DictItem, DictLexeme, LessonDetail, LessonWord, MediaKind } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./lesson.module.css";

type Props = Record<string, unknown>;
type Pair = { kt: string; ru: string };
type Turn = { speaker: string; kt: string; ru: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

// ---------------------------------------------------------------- просмотр (и предпросмотр ученика)

export function BlockView({ type, props, words, grammar, media = [], learner }: {
  type: BlockType; props: Props; words: LessonWord[]; grammar: Array<{ id: string; title: string }>; media?: LessonDetail["media"]; learner?: boolean;
}) {
  switch (type) {
    case "text":
      return <p className={styles.ru}>{str(props.ru) || <span className="hint">Пусто</span>}</p>;
    case "example":
      return (
        <ul className={styles.pairs}>
          {arr<Pair>(props.items).map((p, i) => <li key={i}><span className={styles.kt}>{p.kt || "—"}</span><span className={styles.ru}>{p.ru}</span></li>)}
        </ul>
      );
    case "dialogue":
      return (
        <dl className={styles.turns}>
          {arr<Turn>(props.turns).map((t, i) => (
            <div key={i} className={styles.turn}>
              <dt>{t.speaker || "—"}</dt>
              <dd><span className={styles.kt}>{t.kt || "—"}</span>{t.ru && <><br /><span className={styles.ru}>{t.ru}</span></>}</dd>
            </div>
          ))}
        </dl>
      );
    case "reading":
      return (
        <div className={styles.reading}>
          {str(props.title) && <b>{str(props.title)}</b>}
          <p className={styles.ktText}>{str(props.kt) || "—"}</p>
          {str(props.ru) && <p className={styles.ru}>{str(props.ru)}</p>}
        </div>
      );
    case "table": {
      const cols = arr<string>(props.columns);
      return (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr>{cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{arr<string[]>(props.rows).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    case "word_card": {
      const w = words.find((x) => x.id === props.lexeme_id);
      if (!props.lexeme_id) return <p className="hint">Слово не выбрано</p>;
      if (!w) return <p className="alert alert-error">Слово не найдено в словаре</p>;
      const sense = w.senses.find((s) => s.id === props.sense_id);
      const shown = sense ? [sense] : w.senses.slice(0, 3);
      return (
        <div className={styles.wcard}>
          <div className={styles.wcardHead}>
            <span className={styles.lemma}>{w.lemma}{w.homonym_index ? <sup>{w.homonym_index}</sup> : null}</span>
            {!learner && <span className={`pill st-${w.review_status}`}>{lexemeStatusLabel(w.review_status)}</span>}
          </div>
          {shown.map((s) => (
            <div key={s.id}>{s.labels?.length ? <i className="muted">{s.labels.join(", ")} </i> : null}{s.translations.join(", ")}</div>
          ))}
          {!learner && <span className="hint">Из словаря, не перепечатано{w.skeleton_location ? ` · КР, ${w.skeleton_location}` : ""}{sense ? ` · значение ${sense.sense_order}` : " · все значения"}</span>}
        </div>
      );
    }
    case "rule": {
      const g = grammar.find((x) => x.id === props.grammar_topic_id);
      return (
        <div>
          {g ? <>Тема грамматики: <b>{g.title}</b></> : <span className="hint">Тема грамматики не выбрана</span>}
          {str(props.note) && <p className={styles.ru}>{str(props.note)}</p>}
        </div>
      );
    }
    case "image": case "audio": case "video": {
      const m = media.find((x) => x.id === props.media_id);
      if (!props.media_id) return <div className={styles.placeholder}>Файл не выбран{type === "audio" ? " (записей пока нет)" : ""}</div>;
      if (!m) return <p className="alert alert-error">Файл не найден в «Медиа»</p>;
      return (
        <figure className={styles.figure}>
          <div className={styles.figureMedia}><MediaThumb id={m.id} kind={m.kind} externalUrl={m.external_url} caption={m.caption_ru} /></div>
          <figcaption>
            {str(props.caption) || m.caption_ru || <span className="hint">Без подписи</span>}
            {!learner && m.problems.length > 0 && <span className={styles.problem}> · для релиза не хватает: {m.problems.join(", ")}</span>}
            {m.external_url && <> · <a href={m.external_url} target="_blank" rel="noreferrer">открыть видео</a></>}
          </figcaption>
        </figure>
      );
    }
    default:
      return <div className={styles.placeholder}>{str(props.note) || "Место под упражнение"} · конструктор упражнений — этап 5</div>;
  }
}

// ---------------------------------------------------------------- редакторы

export function BlockEditor({ type, props, onSave, onCancel }: {
  type: BlockType; props: Props; onSave: (props: Props) => Promise<void>; onCancel: () => void;
}) {
  const [p, setP] = useState<Props>(props);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Props) => setP({ ...p, ...patch });

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(p);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <div className={styles.editor}>
      <Fields type={type} p={p} set={set} />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className={styles.btns}>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>Сохранить</button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>Отмена</button>
      </div>
    </div>
  );
}

function Fields({ type, p, set }: { type: BlockType; p: Props; set: (patch: Props) => void }) {
  switch (type) {
    case "text":
      return <label className={styles.f}>Текст (по-русски; крымскотатарские слова — как в словаре)
        <textarea className="field" rows={4} value={str(p.ru)} onChange={(e) => set({ ru: e.target.value })} /></label>;
    case "example":
      return <Rows rows={arr<Pair>(p.items)} empty={{ kt: "", ru: "" }} onChange={(items) => set({ items })} cols={[["kt", "Крымскотатарский"], ["ru", "Перевод"]]} add="+ пример" />;
    case "dialogue":
      return <Rows rows={arr<Turn>(p.turns)} empty={{ speaker: "", kt: "", ru: "" }} onChange={(turns) => set({ turns })}
        cols={[["speaker", "Кто"], ["kt", "Реплика"], ["ru", "Перевод"]]} add="+ реплика" />;
    case "reading":
      return (
        <>
          <label className={styles.f}>Заголовок<input className="field" value={str(p.title)} onChange={(e) => set({ title: e.target.value })} /></label>
          <label className={styles.f}>Текст на крымскотатарском<textarea className="field" rows={5} value={str(p.kt)} onChange={(e) => set({ kt: e.target.value })} /></label>
          <label className={styles.f}>Перевод<textarea className="field" rows={3} value={str(p.ru)} onChange={(e) => set({ ru: e.target.value })} /></label>
        </>
      );
    case "table":
      return <TableFields p={p} set={set} />;
    case "word_card":
      return <WordPicker p={p} set={set} />;
    case "rule":
      return <RuleFields p={p} set={set} />;
    case "image": case "audio": case "video":
      return <MediaPicker kind={type} p={p} set={set} />;
    default:
      return <label className={styles.f}>Пометка для конструктора упражнений<input className="field" value={str(p.note)} onChange={(e) => set({ note: e.target.value })} /></label>;
  }
}

function Rows<T extends Record<string, string>>({ rows, empty, onChange, cols, add }: {
  rows: T[]; empty: T; onChange: (rows: T[]) => void; cols: Array<[keyof T & string, string]>; add: string;
}) {
  const upd = (i: number, k: keyof T, v: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className={styles.rows}>
      {rows.map((r, i) => (
        <div key={i} className={styles.row} style={{ gridTemplateColumns: `${cols.map(([k]) => (k === "speaker" ? "minmax(0,120px)" : "minmax(0,1fr)")).join(" ")} auto` }}>
          {cols.map(([k, label]) => (
            <input key={k} className="field" aria-label={`${label} ${i + 1}`} placeholder={label} value={r[k] ?? ""} onChange={(e) => upd(i, k, e.target.value)} />
          ))}
          <button type="button" className="btn btn-sm" aria-label={`Убрать строку ${i + 1}`} disabled={rows.length === 1}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button type="button" className="btn btn-sm" onClick={() => onChange([...rows, { ...empty }])}>{add}</button>
    </div>
  );
}

function TableFields({ p, set }: { p: Props; set: (patch: Props) => void }) {
  const cols = arr<string>(p.columns);
  const rows = arr<string[]>(p.rows);
  const setCols = (c: string[]) => set({ columns: c, rows: rows.map((r) => c.map((_, i) => r[i] ?? "")) });
  return (
    <div className={styles.rows}>
      <div className={styles.row} style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0,1fr)) auto` }}>
        {cols.map((c, i) => <input key={i} className="field" aria-label={`Столбец ${i + 1}`} placeholder={`Столбец ${i + 1}`} value={c}
          onChange={(e) => setCols(cols.map((x, j) => (j === i ? e.target.value : x)))} />)}
        <span className={styles.btns}>
          <button type="button" className="btn btn-sm" disabled={cols.length >= 8} onClick={() => setCols([...cols, ""])}>+ столбец</button>
          <button type="button" className="btn btn-sm" disabled={cols.length <= 1} onClick={() => setCols(cols.slice(0, -1))}>− столбец</button>
        </span>
      </div>
      {rows.map((r, i) => (
        <div key={i} className={styles.row} style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0,1fr)) auto` }}>
          {r.map((c, j) => <input key={j} className="field" aria-label={`Строка ${i + 1}, столбец ${j + 1}`} value={c}
            onChange={(e) => set({ rows: rows.map((x, k) => (k === i ? x.map((y, m) => (m === j ? e.target.value : y)) : x)) })} />)}
          <button type="button" className="btn btn-sm" aria-label={`Убрать строку ${i + 1}`} onClick={() => set({ rows: rows.filter((_, k) => k !== i) })}>✕</button>
        </div>
      ))}
      <button type="button" className="btn btn-sm" onClick={() => set({ rows: [...rows, cols.map(() => "")] })}>+ строка</button>
    </div>
  );
}

/** Карточка слова: найти слово в «Словаре» и выбрать значение — данные слова не копируются. */
export function WordPicker({ p, set }: { p: Props; set: (patch: Props) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DictItem[] | null>(null);
  const [card, setCard] = useState<DictLexeme | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    setError(null);
    try {
      setHits((await api.dictList({ status: "all", q: q.trim() })).items.slice(0, 12));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Поиск не удался");
    }
  }
  async function pick(id: string) {
    const lx = await api.dictLexeme(id);
    setCard(lx);
    set({ lexeme_id: id, sense_id: null });
  }

  return (
    <div className={styles.rows}>
      <div className={styles.search}>
        <input className="field" aria-label="Найти слово" placeholder="Слово или русский перевод" value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }} />
        <button type="button" className="btn btn-sm" disabled={!q.trim()} onClick={search}>Найти в словаре</button>
      </div>
      {error && <p className="alert alert-error">{error}</p>}
      {hits && (
        <ul className={styles.hits}>
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" aria-pressed={p.lexeme_id === h.id} onClick={() => pick(h.id)}>
                <b>{h.lemma}</b> <span className={`pill st-${h.review_status}`}>{lexemeStatusLabel(h.review_status)}</span>
                <span className="hint"> {h.senses_preview}</span>
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="hint">Ничего не найдено — слово сначала должно попасть в «Словарь» через очередь.</li>}
        </ul>
      )}
      {card && (
        <label className={styles.f}>Значение
          <select className="field" value={str(p.sense_id)} onChange={(e) => set({ sense_id: e.target.value || null })}>
            <option value="">Все значения</option>
            {card.senses.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.translations.map((t) => t.text).join(", ")}</option>)}
          </select>
        </label>
      )}
      <span className="hint">Ученик увидит слово, только когда его утвердят в «Словаре»; до этого урок не войдёт в релиз.</span>
    </div>
  );
}

function RuleFields({ p, set }: { p: Props; set: (patch: Props) => void }) {
  const grammar = useApi("grammar", api.grammar);
  const topics = grammar.data;
  const [title, setTitle] = useState("");
  return (
    <div className={styles.rows}>
      <label className={styles.f}>Тема справочника грамматики
        <select className="field" value={str(p.grammar_topic_id)} onChange={(e) => set({ grammar_topic_id: e.target.value || null })}>
          <option value="">Не выбрана</option>
          {(topics ?? []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
      </label>
      <div className={styles.search}>
        <input className="field" aria-label="Новая тема грамматики" placeholder="Новая тема, например «Вежливое обращение на «вы»»" value={title}
          onChange={(e) => setTitle(e.target.value)} />
        <button type="button" className="btn btn-sm" disabled={!title.trim()} onClick={async () => {
          const { id } = await api.grammarCreate({ title: title.trim() });
          setTitle("");
          grammar.reload();
          set({ grammar_topic_id: id });
        }}>Добавить тему</button>
      </div>
      <label className={styles.f}>Пояснение к правилу в этом уроке (необязательно)
        <textarea className="field" rows={2} value={str(p.note)} onChange={(e) => set({ note: e.target.value })} /></label>
    </div>
  );
}

/** Выбор файла из «Медиа» того же вида; загрузка нового — в разделе «Медиа» (там же сведения и лицензия). */
export function MediaPicker({ kind, p, set }: { kind: MediaKind; p: Props; set: (patch: Props) => void }) {
  const list = useApi(`media:${kind}`, () => api.mediaList(kind));
  const items = list.data ?? [];
  return (
    <div className={styles.rows}>
      {items.length === 0 && list.data && <span className="hint">Файлов этого вида пока нет.</span>}
      <div className={styles.mediaGrid}>
        {items.map((m) => (
          <button key={m.id} type="button" className={styles.mediaChoice} aria-pressed={p.media_id === m.id} onClick={() => set({ media_id: m.id })}>
            <MediaThumb id={m.id} kind={m.kind} externalUrl={m.external_url} caption={m.caption_ru} />
            <span>{m.caption_ru || "Без подписи"}</span>
            {m.problems.length > 0 && <span className={styles.problem}>не в релиз: {m.problems[0]}</span>}
          </button>
        ))}
      </div>
      <label className={styles.f}>Подпись в этом уроке (необязательно — иначе подпись файла)
        <input className="field" value={str(p.caption)} onChange={(e) => set({ caption: e.target.value })} />
      </label>
      <span className="hint">Нужного файла нет? <Link href="/media" target="_blank">Загрузите его в «Медиа»</Link> — там указывают происхождение и лицензию.</span>
    </div>
  );
}
