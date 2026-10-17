"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { formatNumber, INSERT_AS, LESSON_STATUSES, LIBRARY_TYPES, MATERIAL_SHORT } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { InsertAs, LibraryDetail, LibraryMaterial } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./library.module.css";

const WRITE = ["owner", "editor", "author"];
const PAGE = 30;

export function LibraryScreen() {
  return <Shell>{(session) => <Library session={session} />}</Shell>;
}

function Library({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const material = (params.get("material") ?? undefined) as LibraryMaterial | undefined;
  const type = params.get("type") ?? undefined;
  const q = params.get("q") ?? "";
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const lessonId = params.get("lesson");
  const [query, setQuery] = useState(q);

  const summary = useApi("library-summary", api.librarySummary);
  const list = useApi(`library:${material}:${type}:${q}:${page}`,
    () => api.libraryList({ material, type, q: q || undefined, limit: PAGE, offset: page * PAGE }));
  const items = list.data?.items ?? [];
  const selected = params.get("id") ?? items[0]?.id ?? null;
  const lesson = useApi(lessonId ? `lesson:${lessonId}` : null, () => api.lesson(lessonId!));

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (!("page" in patch)) next.delete("page");
    if (!("id" in patch)) next.delete("id");
    if ("material" in patch) next.delete("type");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }
  const types = material && summary.data ? Object.keys(summary.data[material].types) : [];

  return (
    <main className={styles.main}>
      <div>
        <h1 className={styles.h1}>Библиотека материалов</h1>
        <p className={styles.lead}>
          Материалы владельца — только для чтения, с источником и местом. Это не пособие: уроки составляются самостоятельно,
          отсюда берут тексты, диалоги и примеры (решение владельца).
        </p>
      </div>
      {lessonId && (
        <div className="alert alert-info">
          Вставка в урок <b>{lesson.data?.title ?? "…"}</b>.{" "}
          <Link href={`/course/lessons/${lessonId}`}>Вернуться к уроку</Link>
        </div>
      )}

      <div className={styles.stats}>
        {(["lessons", "speech_errors", "speech_appendix", "etiquette", "textbooks", "reading"] as LibraryMaterial[]).map((m) => (
          <button key={m} type="button" className={`panel ${styles.stat}`} aria-pressed={material === m}
            onClick={() => update({ material: material === m ? null : m })}>
            <span className="hint">{summary.data?.[m].label ?? "…"}</span>
            <span className={styles.n}>{summary.data ? formatNumber(summary.data[m].total) : "…"}</span>
          </button>
        ))}
      </div>

      <form className={styles.filters} onSubmit={(e) => { e.preventDefault(); update({ q: query.trim() }); }}>
        <input className={`field ${styles.grow}`} aria-label="Поиск по тексту" placeholder="Поиск по тексту: мераба, хош кельдинъ, селям…"
          value={query} onChange={(e) => setQuery(e.target.value)} />
        {types.length > 0 && (
          <select className="field" aria-label="Тип" value={type ?? ""} onChange={(e) => update({ type: e.target.value })}>
            <option value="">Все типы</option>
            {types.map((t) => <option key={t} value={t}>{LIBRARY_TYPES[t] ?? t} · {summary.data![material!].types[t]}</option>)}
          </select>
        )}
        <button type="submit" className="btn">Найти</button>
        {list.data && <span className="hint">Найдено: {formatNumber(list.data.total)}</span>}
      </form>

      {list.error && <p className="alert alert-error">{list.error.message}</p>}
      <div className={styles.grid}>
        <div className="panel">
          <ul className={styles.list}>
            {items.map((x) => (
              <li key={x.id}>
                <button type="button" aria-current={x.id === selected ? "true" : undefined} onClick={() => update({ id: x.id, page: params.get("page") })}>
                  <span className={styles.tags}>
                    <span className="src-code">{MATERIAL_SHORT[x.material]}</span>
                    <span className="badge">{LIBRARY_TYPES[x.type] ?? x.type}</span>
                    {x.used_in > 0 && <span className="badge">в уроках: {x.used_in}</span>}
                  </span>
                  <b>{x.lesson ? `Урок ${x.lesson} · ` : ""}{x.title ?? x.section ?? "—"}</b>
                  <span className={styles.ex}>{x.pairs[0]?.kt ? `${x.pairs[0].kt} — ${x.pairs[0].ru}` : x.text[0]}</span>
                </button>
              </li>
            ))}
            {list.data && items.length === 0 && <li className={`hint ${styles.empty}`}>Ничего не найдено.</li>}
            {!list.data && !list.error && <li className={`hint ${styles.empty}`}>Загрузка…</li>}
          </ul>
          {list.data && list.data.total > PAGE && (
            <div className={styles.pager}>
              <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => update({ page: page - 1 ? String(page - 1) : null })}>←</button>
              <span className="hint">{page * PAGE + 1}–{Math.min((page + 1) * PAGE, list.data.total)}</span>
              <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE >= list.data.total} onClick={() => update({ page: String(page + 1) })}>→</button>
            </div>
          )}
        </div>
        {selected ? <Detail key={selected} id={selected} canWrite={WRITE.includes(session.user.role)} lessonId={lessonId} onInserted={() => list.reload()} />
          : <div className={`panel ${styles.detail}`}><p className="hint">Выберите материал слева.</p></div>}
      </div>
    </main>
  );
}

function Detail({ id, canWrite, lessonId, onInserted }: { id: string; canWrite: boolean; lessonId: string | null; onInserted: () => void }) {
  const item = useApi(`library-item:${id}`, () => api.libraryItem(id));
  const x = item.data;
  if (item.error) return <div className={`panel ${styles.detail}`}><p className="alert alert-error">{item.error.message}</p></div>;
  if (!x) return <div className={`panel ${styles.detail}`}><p className="loading">Загрузка…</p></div>;
  return (
    <div className={`panel ${styles.detail}`}>
      <div>
        <div className={styles.blockH}>{LIBRARY_TYPES[x.type] ?? x.type}</div>
        <h2 className={styles.h2}>{x.lesson ? `Урок ${x.lesson} · ` : ""}{x.title ?? x.section ?? "—"}</h2>
      </div>
      {x.wrong?.length ? (
        <div className={styles.vs}>
          <div><span className="hint">Неверно</span><p className={styles.wrong}>{x.wrong.join("; ")}</p></div>
          <div><span className="hint">Правильно</span><p className={styles.right}>{x.right?.join("; ") || "—"}</p></div>
        </div>
      ) : null}
      {x.pairs.length > 0 ? (
        <ul className={styles.pairs}>
          {x.pairs.map((p, i) => <li key={i}><span className={styles.kt}>{p.kt || "—"}</span><span>{p.ru}</span></li>)}
        </ul>
      ) : (
        <div className={styles.text}>{x.text.map((t, i) => <p key={i}>{t}</p>)}</div>
      )}
      {x.pairs.length > 0 && x.material === "etiquette" && <p className="hint">Формулы «Этикета» — кандидаты: текст книги распознан со скана, в крымскотатарском бывают ошибки распознавания. Сверяйте с текстом раздела.</p>}
      <div className={styles.attrib}>
        <span className="src-code">{MATERIAL_SHORT[x.material]}</span>
        <span>{x.label}</span>
        <Link href={`/sources/entries/${x.id}`}>Открыть в режиме «Источник»</Link>
      </div>
      {x.used_in.length > 0 && (
        <div className="alert alert-info">
          Уже в уроках:{" "}
          {x.used_in.map((l, i) => <span key={l.id}>{i ? ", " : ""}<Link href={`/course/lessons/${l.id}`}>{l.title}</Link> <span className="hint">({LESSON_STATUSES[l.status].label})</span></span>)}
        </div>
      )}
      {canWrite && <Insert x={x} lessonId={lessonId} onInserted={() => { item.reload(); onInserted(); }} />}
    </div>
  );
}

function Insert({ x, lessonId, onInserted }: { x: LibraryDetail; lessonId: string | null; onInserted: () => void }) {
  const course = useApi(lessonId ? null : "course", api.course);
  const lessons = (course.data?.levels ?? []).flatMap((l) => l.sections.flatMap((s) => s.topics.flatMap((t) =>
    t.lessons.map((ls) => ({ id: ls.id, label: `${l.code} › ${t.title} › ${ls.title}` })))));
  const [target, setTarget] = useState(lessonId ?? "");
  const [as, setAs] = useState<InsertAs | undefined>(x.formats[0]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string; lesson?: string } | null>(null);
  if (!x.formats.length || !as) return <p className="hint">Этот материал в урок не вставить — в нём нет текста.</p>;

  async function go(format: InsertAs) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.libraryInsert(x.id, { lesson_id: target, as: format });
      setMsg({ kind: "ok", lesson: target, text: `Вставлено ${INSERT_AS[format]}${r.truncated ? ` (не поместилось строк: ${r.truncated} — добавьте вторым блоком)` : ""}. ${format === "find_error" ? " Упражнение — черновик: проверьте слово с ошибкой и объяснение." : " Текст скопирован в блок, ссылка на запись сохранена."}` });
      onInserted();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось вставить" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.insert}>
      {!lessonId && (
        <label className={styles.f}>В урок
          <select className="field" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Выберите урок</option>
            {lessons.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>
      )}
      <fieldset className={styles.formats}>
        <legend className="hint">Вставить</legend>
        {x.formats.map((f) => (
          <label key={f} className={styles.choice}><input type="radio" name="as" checked={as === f} onChange={() => setAs(f)} /> {INSERT_AS[f]}</label>
        ))}
      </fieldset>
      <div className={styles.btns}>
        <button type="button" className="btn btn-primary" disabled={busy || !target} onClick={() => go(as)}>Вставить в урок</button>
        <span className="hint">В блок копируется текст и ссылка на исходник; дальше блок проверяется, как любой другой. Сам материал не меняется.</span>
      </div>
      {msg && <div className={`alert alert-${msg.kind}`} role="status">{msg.text}{msg.lesson && <> <Link href={`/course/lessons/${msg.lesson}`}>Открыть урок</Link></>}</div>}
    </div>
  );
}
