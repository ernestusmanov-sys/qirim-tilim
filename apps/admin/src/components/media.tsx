"use client";

import { useEffect, useState } from "react";
import { mediaObjectUrl } from "@/lib/api";
import { LICENSES, MEDIA_ORIGINS } from "@/lib/labels";
import type { MediaKind, MediaMeta } from "@/lib/types";
import styles from "./media.module.css";

/** Миниатюра медиа: картинка — файлом с токеном (blob: URL), видео-ссылка и аудио — значком. */
export function MediaThumb({ id, kind, externalUrl, caption }: { id: string; kind: MediaKind; externalUrl?: string | null; caption: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (kind !== "image") return;
    let alive = true;
    let made: string | null = null;
    mediaObjectUrl(id).then((u) => { made = u; if (alive) setUrl(u); }, () => alive && setFailed(true));
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [id, kind]);
  if (kind === "image") {
    if (failed) return <div className={styles.thumbEmpty}>Файл недоступен</div>;
    // blob: URL из файла с токеном — next/image его не оптимизирует, обычный <img> здесь и нужен.
    // eslint-disable-next-line @next/next/no-img-element
    return url ? <img className={styles.thumb} src={url} alt={caption || "Изображение без подписи"} /> : <div className={styles.thumbEmpty}>…</div>;
  }
  return (
    <div className={styles.thumbIcon} aria-hidden="true">
      {kind === "video" ? "▶" : "♪"}
      {externalUrl && <span className={styles.link}>ссылка</span>}
    </div>
  );
}

export const EMPTY_META: MediaMeta = { origin: "web", caption_ru: "", author: null, source_page: null, license: null, generator: null, generated_on: null };

/** Сведения о происхождении (раздел 44 ТЗ): поля зависят от того, откуда файл. */
export function MediaMetaFields({ meta, onChange }: { meta: MediaMeta; onChange: (m: MediaMeta) => void }) {
  const set = (k: keyof MediaMeta) => (e: { target: { value: string } }) => onChange({ ...meta, [k]: e.target.value || null });
  return (
    <div className={styles.meta}>
      <label className={styles.f}>Происхождение
        <select className="field" value={meta.origin} onChange={(e) => onChange({ ...meta, origin: e.target.value as MediaMeta["origin"] })}>
          {Object.entries(MEDIA_ORIGINS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label className={`${styles.f} ${styles.wide}`}>Подпись — что изображено, по-русски
        <input className="field" value={meta.caption_ru} maxLength={500} onChange={(e) => onChange({ ...meta, caption_ru: e.target.value })} />
      </label>
      {meta.origin === "web" && (
        <>
          <label className={styles.f}>Лицензия
            <select className="field" value={meta.license ?? ""} onChange={(e) => onChange({ ...meta, license: (e.target.value || null) as MediaMeta["license"] })}>
              <option value="">не выбрана</option>
              {Object.entries(LICENSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className={styles.f}>Автор <span className="hint">для CC0 — необязательно</span><input className="field" value={meta.author ?? ""} onChange={set("author")} /></label>
          <label className={`${styles.f} ${styles.wide}`}>Страница источника<input className="field" value={meta.source_page ?? ""} placeholder="https://…" onChange={set("source_page")} /></label>
        </>
      )}
      {meta.origin === "generated" && (
        <>
          <label className={styles.f}>Чем сгенерировано<input className="field" value={meta.generator ?? ""} onChange={set("generator")} /></label>
          <label className={styles.f}>Когда<input className="field" type="date" value={meta.generated_on ?? ""} onChange={set("generated_on")} /></label>
        </>
      )}
      {meta.origin === "own" && (
        <label className={styles.f}>Автор<input className="field" value={meta.author ?? ""} onChange={set("author")} /></label>
      )}
      <p className={`hint ${styles.wide}`}>Из сети — только со свободной лицензией (CC0, CC BY, CC BY-SA), автором и страницей источника. Крымскотатарский текст на картинках не ставится — его нельзя проверить.</p>
    </div>
  );
}
