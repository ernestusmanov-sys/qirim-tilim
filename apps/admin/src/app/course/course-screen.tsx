"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { formatDate, LESSON_STATUSES } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { CourseLesson, CourseTopic, CourseTree } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./course.module.css";

const WRITE = ["owner", "editor", "author"];

export function CourseScreen() {
  return <Shell>{(session) => <Course session={session} />}</Shell>;
}

type Flash = { kind: "ok" | "error"; text: string } | null;
type Field = { key: string; label: string; value?: string; required?: boolean; hint?: string; multiline?: boolean };
type FormSpec = { title: string; fields: Field[]; submit: string; onSubmit: (v: Record<string, string>) => Promise<unknown>; done?: string };
type OpenForm = (spec: FormSpec) => void;

function Course({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const course = useApi("course", api.course);
  const [flash, setFlash] = useState<Flash>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<FormSpec | null>(null);
  const canWrite = WRITE.includes(session.user.role);
  const t = course.data;
  const topics = t ? t.levels.flatMap((l) => l.sections.flatMap((s) => s.topics.map((tp) => ({ tp, s, l })))) : [];
  const selectedId = params.get("topic") ?? topics[0]?.tp.id ?? null;
  const selected = topics.find((x) => x.tp.id === selectedId);

  const select = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("topic", id);
    router.replace(`${pathname}?${next}`, { scroll: false });
  };

  /** Любое действие — запрос, затем перечитать дерево; ошибка API — в плашку. */
  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setFlash(null);
    try {
      await fn();
      if (done) setFlash({ kind: "ok", text: done });
      course.reload();
    } catch (e) {
      setFlash({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось сохранить" });
    } finally {
      setBusy(false);
    }
  }
  const openForm: OpenForm = (spec) => { setFlash(null); setForm(spec); };

  if (course.error) return <main className={styles.main}><p className="alert alert-error">{course.error.message}</p></main>;
  if (!t) return <p className="loading">Загрузка курса…</p>;

  return (
    <main className={styles.main}>
      <div className={styles.head}>
        <h1 className={styles.h1}>{t.title}</h1>
        <p className={styles.lead}>
          Курс → уровень → раздел → тема → урок. Уроки по шкале CEFR: у темы — ситуация общения, у урока — цель «Могу…».
          Перетащите урок, чтобы поменять порядок.
        </p>
      </div>
      {flash && <div className={`alert alert-${flash.kind}`} role="status">{flash.text}</div>}

      <div className={styles.grid}>
        <nav className={`panel ${styles.tree}`} aria-label="Структура курса">
          {t.levels.map((l) => (
            <div key={l.id} className={styles.level}>
              <div className={styles.row}>
                <span className={styles.kind}>уровень</span>
                <b className={styles.grow}>{l.code}{l.title ? ` — ${l.title}` : ""}</b>
                <span className="hint">{countLessons(l.sections.flatMap((s) => s.topics))} ур.</span>
              </div>
              {l.sections.map((s, si) => (
                <div key={s.id} className={styles.section}>
                  <div className={styles.row}>
                    <span className={styles.kind}>раздел</span>
                    <span className={styles.grow}>{s.title}</span>
                    {canWrite && (
                      <span className={styles.tools}>
                        <IconBtn label={`Раздел «${s.title}» выше`} disabled={busy || si === 0}
                          onClick={() => run(() => api.courseMove("sections", s.id, { position: si - 1 }))}>↑</IconBtn>
                        <IconBtn label={`Раздел «${s.title}» ниже`} disabled={busy || si === l.sections.length - 1}
                          onClick={() => run(() => api.courseMove("sections", s.id, { position: si + 1 }))}>↓</IconBtn>
                        <IconBtn label={`Переименовать раздел «${s.title}»`} disabled={busy} onClick={() => openForm({
                          title: "Переименовать раздел", submit: "Сохранить",
                          fields: [{ key: "title", label: "Название раздела", value: s.title, required: true }],
                          onSubmit: (v) => api.coursePatch("sections", s.id, { title: v.title }) })}>✎</IconBtn>
                        <IconBtn label={`Удалить раздел «${s.title}»`} disabled={busy || s.topics.length > 0}
                          onClick={() => run(() => api.courseDelete("sections", s.id), `Раздел «${s.title}» удалён.`)}>✕</IconBtn>
                      </span>
                    )}
                  </div>
                  {s.topics.map((tp) => (
                    <button key={tp.id} type="button" className={`${styles.row} ${styles.topic}`} aria-current={tp.id === selectedId ? "true" : undefined}
                      onClick={() => select(tp.id)}>
                      <span className={styles.kind}>тема</span>
                      <span className={styles.grow}>{tp.title}</span>
                      <span className="hint">{tp.lessons.length}</span>
                    </button>
                  ))}
                  {canWrite && (
                    <button type="button" className={`${styles.add} ${styles.indent}`} disabled={busy} onClick={() => openForm({
                      title: `Новая тема в разделе «${s.title}»`, submit: "Добавить тему",
                      fields: [{ key: "title", label: "Название темы", required: true, hint: "ситуация общения: «Знакомство», «Семья»…" },
                               { key: "goal", label: "Цель темы (дескриптор CEFR)", multiline: true }],
                      onSubmit: async (v) => select((await api.courseCreate("topics", { section_id: s.id, title: v.title, goal: v.goal || null })).id) })}>+ тема</button>
                  )}
                </div>
              ))}
              {l.sections.length === 0 && <div className={`${styles.row} hint`}><i>Разделов пока нет</i></div>}
              {canWrite && (
                <button type="button" className={styles.add} disabled={busy} onClick={() => openForm({
                  title: `Новый раздел уровня ${l.code}`, submit: "Добавить раздел", done: "Раздел добавлен.",
                  fields: [{ key: "title", label: "Название раздела", required: true }],
                  onSubmit: (v) => api.courseCreate("sections", { level_id: l.id, title: v.title }) })}>+ раздел</button>
              )}
            </div>
          ))}
        </nav>

        {selected ? (
          <TopicPanel key={selected.tp.id} topic={selected.tp} path={`${selected.l.code} › ${selected.s.title}`} tree={t}
            canWrite={canWrite} busy={busy} run={run} openForm={openForm} />
        ) : (
          <div className="panel"><p className={`hint ${styles.pad}`}>Создайте раздел и тему слева — уроки живут в темах.</p></div>
        )}
      </div>
      {form && <FormDialog spec={form} onClose={() => setForm(null)}
        onDone={(text) => { setForm(null); if (text) setFlash({ kind: "ok", text }); course.reload(); }} />}
    </main>
  );
}

function TopicPanel({ topic, path, tree, canWrite, busy, run, openForm }: {
  topic: CourseTopic; path: string; tree: CourseTree; canWrite: boolean; busy: boolean;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<void>; openForm: OpenForm;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const allTopics = tree.levels.flatMap((l) => l.sections.flatMap((s) => s.topics.map((t) => ({ t, label: `${l.code} › ${s.title} › ${t.title}` }))));

  return (
    <section className={styles.right}>
      <div className={`panel ${styles.pad} ${styles.topicHead}`}>
        <div className={styles.blockH}>Тема · {path}</div>
        <div className={styles.titleRow}>
          <h2 className={styles.h2}>{topic.title}</h2>
          {canWrite && (
            <span className={styles.tools}>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => openForm({
                title: "Тема", submit: "Сохранить",
                fields: [{ key: "title", label: "Название темы", value: topic.title, required: true },
                         { key: "goal", label: "Цель темы (дескриптор CEFR)", value: topic.goal ?? "", multiline: true }],
                onSubmit: (v) => api.coursePatch("topics", topic.id, { title: v.title, goal: v.goal || null }) })}>Править тему</button>
              <button type="button" className="btn btn-sm" disabled={busy || topic.lessons.length > 0}
                title={topic.lessons.length ? "Уроки не удаляются — перенесите или скройте их" : undefined}
                onClick={() => run(() => api.courseDelete("topics", topic.id), `Тема «${topic.title}» удалена.`)}>Удалить</button>
            </span>
          )}
        </div>
        {topic.goal ? <div className={styles.goal}>{topic.goal}</div> : <span className="hint">Цель темы (ситуация CEFR) не задана.</span>}
      </div>

      <div className="panel">
        <ol className={styles.lessons}>
          {topic.lessons.map((ls, i) => (
            <li key={ls.id} draggable={canWrite && !busy}
              className={`${drag === ls.id ? styles.dragging : ""} ${over === i && drag !== ls.id ? styles.dropTarget : ""}`}
              onDragStart={(e) => { setDrag(ls.id); e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(i); } }}
              onDragLeave={() => setOver((o) => (o === i ? null : o))}
              onDragEnd={() => { setDrag(null); setOver(null); }}
              onDrop={(e) => {
                e.preventDefault();
                const id = drag;
                setDrag(null);
                setOver(null);
                if (id && id !== ls.id) run(() => api.courseMove("lessons", id, { topic_id: topic.id, position: i }));
              }}>
              <span className={styles.grip} aria-hidden="true">{canWrite ? "⠿" : ""}</span>
              <LessonRow ls={ls} />
              {canWrite && (
                <span className={styles.acts}>
                  <IconBtn label={`«${ls.title}» выше`} disabled={busy || i === 0}
                    onClick={() => run(() => api.courseMove("lessons", ls.id, { topic_id: topic.id, position: i - 1 }))}>↑</IconBtn>
                  <IconBtn label={`«${ls.title}» ниже`} disabled={busy || i === topic.lessons.length - 1}
                    onClick={() => run(() => api.courseMove("lessons", ls.id, { topic_id: topic.id, position: i + 1 }))}>↓</IconBtn>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => openForm({
                    title: "Урок", submit: "Сохранить",
                    fields: lessonFields(ls.title, ls.goal ?? "", ls.status !== "draft"),
                    done: ls.status !== "draft" ? "Сохранено. Если поменялись название или цель, урок снова черновик." : "Сохранено.",
                    onSubmit: (v) => api.coursePatch("lessons", ls.id, { title: v.title, goal: v.goal || null }) })}>Править</button>
                  <button type="button" className="btn btn-sm" disabled={busy}
                    onClick={() => run(() => api.lessonCopy(ls.id), `Копия «${ls.title}» добавлена черновиком.`)}>Копировать</button>
                  <button type="button" className="btn btn-sm" disabled={busy}
                    onClick={() => run(() => api.coursePatch("lessons", ls.id, { is_hidden: !ls.is_hidden }),
                      ls.is_hidden ? `«${ls.title}» снова в курсе.` : `«${ls.title}» скрыт — в релиз не войдёт.`)}>
                    {ls.is_hidden ? "Показать" : "Скрыть"}
                  </button>
                  <select className={`field ${styles.moveSel}`} aria-label={`Перенести «${ls.title}» в тему`} value="" disabled={busy}
                    onChange={(e) => {
                      const to = e.target.value;
                      if (to) run(() => api.courseMove("lessons", ls.id, { topic_id: to, position: 10_000 }), `«${ls.title}» перенесён.`);
                    }}>
                    <option value="">В тему…</option>
                    {allTopics.filter((x) => x.t.id !== topic.id).map((x) => <option key={x.t.id} value={x.t.id}>{x.label}</option>)}
                  </select>
                </span>
              )}
            </li>
          ))}
          {topic.lessons.length === 0 && <li className={`hint ${styles.empty}`}>В теме пока нет уроков.</li>}
        </ol>
      </div>
      {canWrite && (
        <div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => openForm({
            title: `Новый урок в теме «${topic.title}»`, submit: "Добавить урок", done: "Урок добавлен черновиком.",
            fields: lessonFields("", "", false),
            onSubmit: (v) => api.courseCreate("lessons", { topic_id: topic.id, title: v.title, goal: v.goal || null }) })}>+ Урок в тему</button>
        </div>
      )}
      <p className="hint">Нажмите на название урока, чтобы открыть конструктор. Скрытый урок не войдёт в релиз; история правок сохраняется.</p>
    </section>
  );
}

function LessonRow({ ls }: { ls: CourseLesson }) {
  const st = LESSON_STATUSES[ls.status];
  return (
    <span className={styles.lesson}>
      <span className={styles.lessonTitle}>
        <Link href={`/course/lessons/${ls.id}`} className={styles.lessonLink}><b>{ls.title}</b></Link>{" "}
        {ls.is_hidden ? <span className={`pill ${styles.hidden}`}>Скрыт</span> : <span className={`pill ${st.pill}`}>{st.label}</span>}
      </span>
      <span className="hint">
        {ls.goal ?? "цель не задана"} · блоков: {ls.blocks}
        {ls.created_by ? ` · автор ${ls.created_by}` : ""} · изменён {formatDate(ls.updated_at)}{ls.copied_from ? " · копия" : ""}
      </span>
    </span>
  );
}

function IconBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: string }) {
  return <button type="button" className={`btn btn-sm ${styles.icon}`} title={label} aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
}

const countLessons = (topics: CourseTopic[]) => topics.reduce((n, t) => n + t.lessons.length, 0);

const lessonFields = (title: string, goal: string, warn: boolean): Field[] => [
  { key: "title", label: "Название урока", value: title, required: true },
  { key: "goal", label: "Цель урока «Могу…»", value: goal, multiline: true,
    hint: warn ? "Правка названия или цели вернёт урок в черновик." : "Например: «Могу поздороваться и ответить на приветствие»." },
];

/** Небольшая форма в окне: поля, проверка обязательных, ошибка API — внутри окна. */
function FormDialog({ spec, onClose, onDone }: { spec: FormSpec; onClose: () => void; onDone: (text?: string) => void }) {
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(spec.fields.map((f) => [f.key, f.value ?? ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = spec.fields.some((f) => f.required && !values[f.key].trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (missing) return;
    setBusy(true);
    setError(null);
    try {
      await spec.onSubmit(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
      onDone(spec.done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <div className={styles.backdrop} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <form className={`panel ${styles.dialog}`} role="dialog" aria-modal="true" aria-label={spec.title} onSubmit={submit}>
        <h2 className={styles.h2}>{spec.title}</h2>
        {spec.fields.map((f, i) => (
          <label key={f.key} className={styles.field}>
            <span>{f.label}{f.required ? "" : <span className="hint"> · необязательно</span>}</span>
            {f.multiline
              ? <textarea className="field" value={values[f.key]} maxLength={500} autoFocus={i === 0}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              : <input className="field" value={values[f.key]} maxLength={200} autoFocus={i === 0}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
            {f.hint && <span className="hint">{f.hint}</span>}
          </label>
        ))}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className={styles.dialogBtns}>
          <button type="submit" className="btn btn-primary" disabled={busy || missing}>{spec.submit}</button>
          <button type="button" className="btn" onClick={onClose}>Отмена</button>
        </div>
      </form>
    </div>
  );
}
