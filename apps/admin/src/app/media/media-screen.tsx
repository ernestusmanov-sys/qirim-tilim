"use client";

import Link from "next/link";
import { useState } from "react";
import { EMPTY_META, MediaMetaFields, MediaThumb } from "@/components/media";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { LESSON_STATUSES, LICENSES, MEDIA_KINDS, MEDIA_ORIGINS } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { LessonStatus, MediaItem, MediaMeta } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./media.module.css";

const WRITE = ["owner", "editor", "author"];

export function MediaScreen() {
  return <Shell>{(session) => <Media session={session} />}</Shell>;
}

function Media({ session }: { session: Session }) {
  const [kind, setKind] = useState<string>("");
  const list = useApi(`media:${kind}`, () => api.mediaList(kind || undefined));
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const canWrite = WRITE.includes(session.user.role);
  const items = list.data ?? [];

  return (
    <main className={styles.main}>
      <div>
        <h1 className={styles.h1}>Медиа</h1>
        <p className={styles.lead}>
          Картинки и видео из сети или сгенерированные (решение владельца). У каждого файла — происхождение и лицензия;
          без них файл в релиз не попадёт. Аудио пока нет.
        </p>
      </div>
      {flash && <div className={`alert alert-${flash.kind}`} role="status">{flash.text}</div>}

      <div className={styles.filters}>
        <select className="field" aria-label="Вид" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Все виды</option>
          {Object.entries(MEDIA_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {list.data && <span className="hint">Файлов: {items.length}</span>}
      </div>

      {list.error && <p className="alert alert-error">{list.error.message}</p>}
      <div className={styles.grid}>
        {items.map((m) => (
          <button key={m.id} type="button" className={`panel ${styles.card}`} aria-pressed={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
            <MediaThumb id={m.id} kind={m.kind} externalUrl={m.external_url} caption={m.caption_ru} />
            <span className={styles.cardBody}>
              <b>{m.caption_ru || <span className="muted">Без подписи</span>}</b>
              <span className={styles.tags}>
                <span className="badge">{MEDIA_KINDS[m.kind]}</span>
                <span className="badge">{MEDIA_ORIGINS[m.origin]}</span>
                {m.license && m.origin === "web" && <span className="badge">{LICENSES[m.license]}</span>}
                {m.problems.length ? <span className="pill st-needs_review">не в релиз</span> : <span className="pill st-approved">можно в релиз</span>}
              </span>
              <span className="hint">{m.problems.length ? m.problems.join("; ") : `Используется в блоках: ${typeof m.used_in === "number" ? m.used_in : 0}`}</span>
            </span>
          </button>
        ))}
        {list.data && items.length === 0 && <p className="hint">Файлов пока нет — добавьте первый ниже.</p>}
      </div>

      {open && <Edit key={open} id={open} canWrite={canWrite} onSaved={(t) => { setFlash({ kind: "ok", text: t }); list.reload(); }} />}
      {canWrite && <Add onAdded={(t, warn) => { setFlash({ kind: warn ? "warn" : "ok", text: t }); list.reload(); }} />}
    </main>
  );
}

function Edit({ id, canWrite, onSaved }: { id: string; canWrite: boolean; onSaved: (text: string) => void }) {
  const item = useApi(`media-item:${id}`, () => api.mediaGet(id));
  const m = item.data;
  if (!m) return <div className={`panel ${styles.pad}`}><p className="loading">Загрузка…</p></div>;
  return <EditForm m={m} canWrite={canWrite} onSaved={(t) => { item.reload(); onSaved(t); }} />;
}

function EditForm({ m, canWrite, onSaved }: { m: MediaItem & { used_in: Array<{ id: string; title: string; status: string }> }; canWrite: boolean; onSaved: (t: string) => void }) {
  const [meta, setMeta] = useState<MediaMeta>({ origin: m.origin, caption_ru: m.caption_ru, author: m.author, source_page: m.source_page,
    license: m.license, generator: m.generator, generated_on: m.generated_on });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.mediaPatch(m.id, meta);
      onSaved(r.changed ? `Сведения сохранены${r.lessons_back_to_draft ? `; уроков снова на проверку: ${r.lessons_back_to_draft}` : ""}.` : "Изменений нет.");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`panel ${styles.pad} ${styles.box}`}>
      <h2 className={styles.h2}>{m.caption_ru || "Без подписи"}</h2>
      <span className="hint">
        {MEDIA_KINDS[m.kind]} · {m.external_url ? <a href={m.external_url} target="_blank" rel="noreferrer">{m.external_url}</a> : `${m.original_name ?? "файл"}, ${Math.round(Number(m.size_bytes ?? 0) / 1024)} КБ`}
        {m.first_published_at ? " · уже в релизе — виден ученику" : ""}
      </span>
      {m.used_in.length > 0 && (
        <span>В уроках: {m.used_in.map((l, i) => <span key={l.id}>{i ? ", " : ""}<Link href={`/course/lessons/${l.id}`}>{l.title}</Link> <span className="hint">({LESSON_STATUSES[l.status as LessonStatus]?.label})</span></span>)}</span>
      )}
      {canWrite ? (
        <>
          <MediaMetaFields meta={meta} onChange={setMeta} />
          {m.used_in.length > 0 && <span className="hint">Сведения — часть урока: проверенные уроки с этим файлом после правки проверят заново.</span>}
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div><button type="button" className="btn btn-primary" disabled={busy} onClick={save}>Сохранить сведения</button></div>
        </>
      ) : <span className="hint">Сведения правят автор, редактор и владелец.</span>}
    </section>
  );
}

function Add({ onAdded }: { onAdded: (text: string, warn: boolean) => void }) {
  const [mode, setMode] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [meta, setMeta] = useState<MediaMeta>(EMPTY_META);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputKey, setInputKey] = useState(0);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const r = mode === "file" ? await api.mediaUpload(file!, meta) : await api.mediaLink(url.trim(), meta);
      onAdded(r.problems.length ? `Загружено. Для релиза не хватает: ${r.problems.join("; ")}.` : "Загружено — файл можно использовать в уроках.", r.problems.length > 0);
      setFile(null);
      setUrl("");
      setMeta(EMPTY_META);
      setInputKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось загрузить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`panel ${styles.pad} ${styles.box}`}>
      <h2 className={styles.h2}>Добавить</h2>
      <div className={styles.seg} role="group" aria-label="Что добавить">
        <button type="button" aria-pressed={mode === "file"} onClick={() => setMode("file")}>Файл</button>
        <button type="button" aria-pressed={mode === "link"} onClick={() => setMode("link")}>Ссылка на видео</button>
      </div>
      {mode === "file" ? (
        <label className={styles.f}>Файл <span className="hint">JPEG, PNG, WebP, GIF до 10 МБ; MP4, WebM до 50 МБ</span>
          <input key={inputKey} className="field" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      ) : (
        <label className={styles.f}>Ссылка на видео (https://…)
          <input className="field" value={url} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} />
        </label>
      )}
      <MediaMetaFields meta={meta} onChange={setMeta} />
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div><button type="button" className="btn btn-primary" disabled={busy || (mode === "file" ? !file : !url.trim())} onClick={go}>Загрузить</button></div>
    </section>
  );
}
