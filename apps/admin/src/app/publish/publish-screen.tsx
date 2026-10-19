"use client";

import Link from "next/link";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { formatDate, LESSON_STATUSES } from "@/lib/labels";
import type { Session } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import styles from "./publish.module.css";

export function PublishScreen() {
  return <Shell>{(session) => <Publish session={session} />}</Shell>;
}

const VERDICT = {
  included: { label: "войдёт", cls: "add" },
  held: { label: "задержан", cls: "block" },
  skipped: { label: "не войдёт", cls: "skip" },
} as const;

function Publish({ session }: { session: Session }) {
  const preview = useApi("release-preview", api.releasePreview);
  const releases = useApi("releases", api.releases);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const owner = session.user.role === "owner";
  const p = preview.data;
  const nothingNew = p && p.previous && !p.diff.added.length && !p.diff.changed.length && !p.diff.removed.length && !p.diff.reordered;

  async function publish() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.releasePublish(note.trim() || null);
      setMsg({ kind: "ok", text: `Релиз ${r.version} опубликован — уроков: ${r.lessons}. Приложение ученика получит его при следующей синхронизации.` });
      setNote("");
      preview.reload();
      releases.reload();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось опубликовать" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.main}>
      <div>
        <h1 className={styles.h1}>Публикация курса</h1>
        <p className={styles.lead}>
          Релиз — неизменяемый снимок курса; приложение ученика читает только последний. Прогресс ученика привязан к версии релиза.
          Публикует только владелец.
        </p>
      </div>
      {!owner && <div className="alert alert-warn">Публикует только владелец. Вам виден предпросмотр следующего релиза.</div>}
      {msg && <div className={`alert alert-${msg.kind}`} role="status">{msg.text}</div>}
      {preview.error && <p className="alert alert-error">{preview.error.message}</p>}

      <div className={styles.grid}>
        <section className={styles.col}>
          <h2 className={styles.blockH}>Релиз {p?.next_version ?? "…"} — что войдёт</h2>
          <div className="panel">
            <ul className={styles.inc}>
              {(p?.lessons ?? []).map((l) => (
                <li key={l.id}>
                  <span className={`${styles.chg} ${styles[VERDICT[l.verdict].cls]}`}>{VERDICT[l.verdict].label}</span>
                  <span><Link href={`/course/lessons/${l.id}`}><b>{l.title}</b></Link> <span className="hint">· {l.path}</span></span>
                  <span className={`pill ${LESSON_STATUSES[l.status].pill}`}>{LESSON_STATUSES[l.status].label}</span>
                  {l.verdict === "held" && <span className={styles.why}>{l.reasons.join("; ")}</span>}
                  {l.verdict === "included" && l.omitted > 0 && <span className={styles.note}>Без {l.omitted} блок. — упражнения и медиа появятся позже</span>}
                </li>
              ))}
              {p && p.lessons.length === 0 && <li className="hint">В курсе пока нет уроков.</li>}
              {!p && !preview.error && <li className="hint">Загрузка…</li>}
            </ul>
          </div>
          <p className="hint">В релиз попадают только проверенные, не скрытые уроки, все слова которых утверждены и все блоки заполнены.</p>
        </section>

        <aside className={styles.col}>
          <div className={`panel ${styles.pad} ${styles.box}`}>
            <h2 className={styles.blockH}>Опубликовать</h2>
            {p && (
              <dl className={styles.kv}>
                <dt>Войдёт</dt><dd>{p.counts.included} ур.</dd>
                <dt>Задержано</dt><dd>{p.counts.held} ур.</dd>
                <dt>Прошлый релиз</dt><dd>{p.previous ? `${p.previous.version} · ${formatDate(p.previous.published_at)}` : "нет"}</dd>
                <dt>Новые</dt><dd>{p.diff.added.join(", ") || "—"}</dd>
                <dt>Изменены</dt><dd>{p.diff.changed.join(", ") || "—"}</dd>
                <dt>Уберутся</dt><dd>{p.diff.removed.join(", ") || "—"}</dd>
                {p.diff.reordered && <><dt>Порядок</dt><dd>изменился порядок или названия разделов и тем</dd></>}
              </dl>
            )}
            {owner && (
              <>
                <label className={styles.f}>Что нового (увидит ученик)
                  <textarea className="field" rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="Например: первые уроки уровня A0" />
                </label>
                <button type="button" className="btn btn-ok" disabled={busy || !p || p.counts.included === 0 || !!nothingNew} onClick={publish}>
                  Опубликовать релиз {p?.next_version ?? ""}
                </button>
                {nothingNew && <span className="hint">С прошлого релиза ничего не изменилось — публиковать нечего.</span>}
                {p && p.counts.included === 0 && <span className="hint">Нет ни одного готового урока.</span>}
              </>
            )}
            <span className="hint">Отменить релиз нельзя: ошибки исправляются правкой урока и новым релизом.</span>
          </div>

          <div className={`panel ${styles.pad} ${styles.box}`}>
            <h2 className={styles.blockH}>Релизы</h2>
            {(releases.data ?? []).length === 0 ? <p className="hint">Релизов пока нет.</p> : (
              <ul className={styles.releases}>
                {releases.data!.map((r) => (
                  <li key={r.id}>
                    <b>Релиз {r.version}</b> <span className="hint">· {formatDate(r.published_at)} · {r.published_by}</span>
                    <span className="hint">уроков: {r.summary.lessons ?? "—"}{r.summary.added?.length ? ` · новые: ${r.summary.added.join(", ")}` : ""}{r.summary.changed?.length ? ` · изменены: ${r.summary.changed.join(", ")}` : ""}{r.summary.removed?.length ? ` · убраны: ${r.summary.removed.join(", ")}` : ""}</span>
                    {r.note && <span>«{r.note}»</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
