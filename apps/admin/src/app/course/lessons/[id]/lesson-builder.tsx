"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { blockLabel, BLOCKS, formatDate, LESSON_STATUSES } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { BlockType, ExerciseType, LessonBlock, LessonDetail, SourceRef } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { BlockEditor, BlockView } from "./block-editors";
import { ExerciseEditor, ExerciseTypeMenu, ExerciseView } from "./exercise-editors";
import styles from "./lesson.module.css";

const WRITE = ["owner", "editor", "author"];

export function LessonBuilderScreen() {
  return <Shell>{(session) => <Builder session={session} />}</Shell>;
}

type Flash = { kind: "ok" | "error"; text: string } | null;

function Builder({ session }: { session: Session }) {
  const { id } = useParams<{ id: string }>();
  const lesson = useApi(`lesson:${id}`, () => api.lesson(id));
  const l = lesson.data && lesson.data.id === id ? lesson.data : undefined;
  const canWrite = WRITE.includes(session.user.role);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setFlash(null);
    try {
      await fn();
      if (done) setFlash({ kind: "ok", text: done });
      lesson.reload();
    } catch (e) {
      setFlash({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось сохранить" });
    } finally {
      setBusy(false);
    }
  }

  if (lesson.error) return <main className={styles.main}><p className="alert alert-error">{lesson.error.message}</p></main>;
  if (!l) return <p className="loading">Загрузка урока…</p>;
  const st = LESSON_STATUSES[l.status];
  const back = `/course?topic=${l.topic_id}`;

  async function add(type: BlockType) {
    if (type === "exercise") { setPicking(true); return; }     // упражнение — сначала выбрать тип
    await run(async () => {
      const { id: blockId } = await api.blockAdd(l!.id, { block_type: type });
      setEditing(blockId);
    });
  }
  async function addExercise(type: ExerciseType) {
    setPicking(false);
    await run(async () => {
      const { block_id } = await api.exerciseCreate(l!.id, { exercise_type: type });
      setEditing(block_id);
    });
  }
  const readings = l.blocks.filter((b) => b.block_type === "reading");
  const exerciseOf = (b: LessonBlock) => l.exercises.find((e) => e.id === b.exercise_id);

  return (
    <main className={styles.main}>
      <div className={styles.crumbs}><Link href={back}>Курс</Link> › {l.level} › {l.section} › {l.topic} › {l.title}</div>
      {flash && <div className={`alert alert-${flash.kind}`} role="status">{flash.text}</div>}
      {l.status !== "draft" && canWrite && (
        <div className="alert alert-warn">Урок {l.status === "reviewed" ? "проверен" : "на проверке"}: любая правка блоков вернёт его в черновик — потом снова на проверку.</div>
      )}

      <div className={styles.grid}>
        <div className={styles.col}>
          <div className={styles.modeBar}>
            <div className={styles.seg} role="group" aria-label="Режим">
              <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Конструктор</button>
              <button type="button" aria-pressed={preview} onClick={() => { setPreview(true); setEditing(null); }}>Глазами ученика</button>
            </div>
            <span className="hint">Блоков: {l.blocks.length}</span>
          </div>

          {preview ? <LearnerPreview l={l} /> : (
            <ol className={styles.blocks}>
              {l.blocks.map((b, i) => (
                <li key={b.id} draggable={canWrite && !busy && editing !== b.id}
                  className={`${styles.block} ${b.problems.length ? styles.flag : ""} ${drag === b.id ? styles.dragging : ""} ${over === i && drag !== b.id ? styles.dropTarget : ""}`}
                  onDragStart={(e) => { setDrag(b.id); e.dataTransfer.effectAllowed = "move"; }}
                  onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(i); } }}
                  onDragLeave={() => setOver((o) => (o === i ? null : o))}
                  onDragEnd={() => { setDrag(null); setOver(null); }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const moved = drag;
                    setDrag(null);
                    setOver(null);
                    if (moved && moved !== b.id) run(() => api.blockMove(moved, i));
                  }}>
                  <span className={styles.grip} aria-hidden="true">{canWrite ? "⠿" : ""}</span>
                  <div className={styles.body}>
                    <div className={styles.bh}>
                      <span className={styles.bt}>{i + 1}. {blockLabel(b.block_type)}</span>
                      <SourceTag source={b.props.source as SourceRef | null | undefined} />
                      <span className={styles.sp} />
                      {canWrite && editing !== b.id && (
                        <span className={styles.btns}>
                          <button type="button" className="btn btn-sm" title="Выше" aria-label={`Блок ${i + 1} выше`} disabled={busy || i === 0}
                            onClick={() => run(() => api.blockMove(b.id, i - 1))}>↑</button>
                          <button type="button" className="btn btn-sm" title="Ниже" aria-label={`Блок ${i + 1} ниже`} disabled={busy || i === l.blocks.length - 1}
                            onClick={() => run(() => api.blockMove(b.id, i + 1))}>↓</button>
                          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setEditing(b.id)}>Править</button>
                          <DeleteBtn disabled={busy} onConfirm={() => run(() => api.blockDelete(b.id), `Блок «${blockLabel(b.block_type)}» удалён.`)} />
                        </span>
                      )}
                    </div>
                    {b.block_type === "exercise" ? (editing === b.id && exerciseOf(b) ? (
                      <ExerciseEditor exercise={exerciseOf(b)!} readings={readings} onCancel={() => setEditing(null)}
                        onSaved={() => { setEditing(null); lesson.reload(); }} />
                    ) : <ExerciseView exercise={exerciseOf(b)} />) : editing === b.id ? (
                      <BlockEditor type={b.block_type} props={b.props}
                        onCancel={() => setEditing(null)}
                        onSave={async (props) => {
                          await api.blockPatch(b.id, props);
                          setEditing(null);
                          lesson.reload();
                        }} />
                    ) : (
                      <BlockView type={b.block_type} props={b.props} words={l.words} grammar={l.grammar} media={l.media} />
                    )}
                    {b.problems.length > 0 && editing !== b.id && <span className={styles.problem}>Не заполнен: {b.problems.join("; ")}</span>}
                  </div>
                </li>
              ))}
              {l.blocks.length === 0 && <li className={`hint ${styles.empty}`}>В уроке пока нет блоков — добавьте первый ниже.</li>}
            </ol>
          )}

          {canWrite && !preview && (
            <div className={`panel ${styles.palette}`}>
              <h2 className={styles.blockH}>Добавить блок</h2>
              {picking ? <ExerciseTypeMenu disabled={busy} onPick={addExercise} onCancel={() => setPicking(false)} /> : <div className={styles.paletteBtns}>
                {BLOCKS.map((b) => (
                  <button key={b.type} type="button" className="btn btn-sm" disabled={busy} title={b.later} onClick={() => add(b.type)}>{b.label}</button>
                ))}
                <Link className="btn btn-sm btn-primary" href={`/library?lesson=${l.id}`}>Из библиотеки…</Link>
                {l.blocks.some((b) => b.block_type === "word_card") && (
                  <button type="button" className="btn btn-sm" disabled={busy} title="На каждое слово — «выбрать перевод» и «ввести перевод», на урок — «сопоставить»"
                    onClick={() => run(async () => {
                      const r = await api.exercisesFromWords(l.id);
                      setFlash({ kind: "ok", text: r.created ? `Сделано заготовок: ${r.created}. Это черновики — проверьте и при необходимости поправьте.` : "Новых заготовок нет: по всем словам урока упражнения уже есть." });
                    })}>Упражнения из слов урока</button>
                )}
              </div>}
              <span className="hint">Латиницы в блоках нет (решение владельца). Картинки и видео — из «Медиа», аудио — пока без записей. Упражнение проверяется вместе с уроком.</span>
            </div>
          )}
        </div>

        <aside className={styles.side}>
          <div className={`panel ${styles.pad} ${styles.meta}`}>
            <div className={styles.badges}><span className={`pill ${st.pill}`}>{st.label}</span><span className="badge">{l.level} · {l.topic}</span>{l.is_hidden && <span className="badge">скрыт</span>}</div>
            <h1 className={styles.h1}>{l.title}</h1>
            {l.goal ? <div className={styles.goal}>{l.goal}</div> : <span className="hint">Цель урока «Могу…» не задана — её задают в «Курсе».</span>}
            <ol className={styles.steps}>
              {(["draft", "in_review", "reviewed"] as const).map((s) => (
                <li key={s} className={l.status === s ? styles.now : undefined}>{LESSON_STATUSES[s].label}</li>
              ))}
              <li>В релизе <span className="hint">· публикует владелец</span></li>
            </ol>
            <span className="hint">{l.created_by ? `Автор ${l.created_by} · ` : ""}изменён {formatDate(l.updated_at)}{l.updated_by ? ` · ${l.updated_by}` : ""}</span>
          </div>

          <div className={`panel ${styles.pad}`}>
            <h2 className={styles.blockH}>Перед проверкой и публикацией</h2>
            {l.checks.length === 0 ? <p className={styles.ok}>Замечаний нет.</p> : (
              <ul className={styles.checks}>
                {l.checks.map((c, i) => <li key={i}><span className={styles.bad}>!</span>{c.text}</li>)}
              </ul>
            )}
            <span className="hint">Неутверждённое слово не мешает проверке — только релизу. Публикует владелец в разделе «Публикация».</span>
          </div>

          <ReviewPanel l={l} onDone={(text) => { setFlash({ kind: "ok", text }); lesson.reload(); }} />
        </aside>
      </div>
    </main>
  );
}

function SourceTag({ source }: { source: SourceRef | null | undefined }) {
  if (!source) return null;
  return <span className="badge" title={source.label}>из библиотеки</span>;
}

/** Удаление в два нажатия: первое показывает «Точно удалить?». */
function DeleteBtn({ disabled, onConfirm }: { disabled: boolean; onConfirm: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => setAsk(true)}>Удалить</button>;
  return (
    <>
      <button type="button" className="btn btn-sm btn-danger" disabled={disabled} onClick={() => { setAsk(false); onConfirm(); }}>Точно удалить</button>
      <button type="button" className="btn btn-sm" onClick={() => setAsk(false)}>Нет</button>
    </>
  );
}

/** Урок глазами ученика: только содержимое, без статусов и служебных пометок. */
function LearnerPreview({ l }: { l: LessonDetail }) {
  const shown = l.blocks.filter((b: LessonBlock) => !b.problems.length);
  return (
    <article className={`panel ${styles.preview}`}>
      <h2 className={styles.previewTitle}>{l.title}</h2>
      {l.goal && <p className="hint">{l.goal}</p>}
      {shown.map((b) => <section key={b.id} className={styles.previewBlock}>{b.block_type === "exercise"
        ? <ExerciseView exercise={l.exercises.find((e) => e.id === b.exercise_id)} learner />
        : <BlockView type={b.block_type} props={b.props} words={l.words} grammar={l.grammar} media={l.media} learner />}</section>)}
      {shown.length < l.blocks.length && <p className="hint">Незаполненные блоки ученик не видит: {l.blocks.length - shown.length}.</p>}
    </article>
  );
}

const REVIEW_LABELS = { submit: "Отправлено на проверку", approve: "Проверено", return: "Возвращено автору" } as const;

/** Проверка урока (шаг 4): кнопки по правам и статусу, комментарий, история. */
function ReviewPanel({ l, onDone }: { l: LessonDetail; onDone: (text: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const can = l.can;

  async function go(action: "submit" | "approve" | "return", done: string) {
    setBusy(true);
    setError(null);
    try {
      await api.lessonAction(l.id, action, note.trim() || null);
      setNote("");
      onDone(done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }
  const blocking = l.checks.filter((c) => !["unapproved_word", "exercise", "media"].includes(c.kind));
  const any = can && (can.submit || can.approve || can.return);

  return (
    <div className={`panel ${styles.pad} ${styles.meta}`}>
      <h2 className={styles.blockH}>Проверка урока</h2>
      {l.status === "draft" && !can?.submit && blocking.length > 0 && <span className="hint">Чтобы отправить на проверку, заполните блоки из списка выше.</span>}
      {l.status === "in_review" && can?.own_edit && <div className="alert alert-warn">Этот урок составляли вы — проверить его должен другой человек (четыре глаза).</div>}
      {l.status === "in_review" && !can?.approve && !can?.own_edit && <span className="hint">Урок на проверке — его проверяет проверяющий или владелец.</span>}
      {l.status === "reviewed" && <span className="hint">Урок проверен и войдёт в следующий релиз, если все его слова утверждены.</span>}
      {any && (
        <label className={styles.f}>Комментарий {can?.return ? <span className="hint">обязателен, если возвращаете</span> : <span className="hint">необязательно</span>}
          <textarea className="field" rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}
            placeholder={can?.return ? "Что исправить: например, «блок 3 — реплика не из этого диалога»" : ""} />
        </label>
      )}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className={styles.btns}>
        {can?.submit && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => go("submit", "Отправлено на проверку.")}>Отправить на проверку</button>}
        {can?.approve && <button type="button" className="btn btn-ok" disabled={busy} onClick={() => go("approve", "Проверено. Урок войдёт в релиз, когда все его слова утвердят.")}>Проверено</button>}
        {can?.return && <button type="button" className="btn btn-warn" disabled={busy || !note.trim()} onClick={() => go("return", "Возвращено автору.")}>Вернуть автору</button>}
      </div>
      {l.reviews.length > 0 && (
        <ul className={styles.history}>
          {l.reviews.map((r) => (
            <li key={r.id}>
              <span className="hint">{formatDate(r.created_at)} · {r.by}</span>
              <span>{REVIEW_LABELS[r.action]}{r.note ? <span className="hint"> — «{r.note}»</span> : null}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
