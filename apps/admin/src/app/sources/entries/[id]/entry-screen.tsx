"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { api } from "@/lib/api";
import { EDITION_ROLES, lexemeStatusLabel, PARSE_STATUSES, SOURCE_ROLES } from "@/lib/labels";
import { hasUkrainianPart, segments, type Segment } from "@/lib/spans";
import { useApi } from "@/lib/use-api";
import styles from "../../sources.module.css";

export function EntryScreen() {
  return <Shell>{() => <Entry />}</Shell>;
}

function Entry() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const fromLexeme = params.get("lexeme");
  const entry = useApi(`entry:${id}`, () => api.sourceEntry(id));
  const e = entry.data && entry.data.id === id ? entry.data : undefined;

  if (entry.error) return <main className={styles.main}><p className="alert alert-error">{entry.error.message}</p></main>;
  if (!e) return <p className="loading">Загрузка записи…</p>;
  const from = fromLexeme ? e.lexemes.find((l) => l.id === fromLexeme) : undefined;
  // Украинская часть есть только у крт.-рус.-укр. словаря (решение владельца 2026-10-13: в словарь не переносится).
  const multilingual = e.direction === "multilingual";
  const head = segments(e.headword_spans ?? [{ kind: "B", text: e.headword_raw }], false);
  const body = segments(e.body_spans ?? [{ kind: "", text: e.body_raw }], multilingual);

  return (
    <main className={styles.main}>
      <div className={styles.crumbs}>
        {from ? <><Link href={`/dictionary/${from.id}`}>{from.lemma}</Link> › </> : null}
        <Link href="/sources">Источники</Link> › исходная запись
      </div>
      <div>
        <h1 className={styles.h1}>Исходная запись</h1>
        <p className={styles.lead}>
          Запись как в оригинале: жирное — крымскотатарский текст, курсив — пометы. Исходники только читаются,
          правка — в карточке слова.
        </p>
      </div>

      <div className={styles.layout}>
        <div className={styles.col}>
          <div className={`panel ${styles.entry}`}>
            <div className={styles.entryHead}>
              {e.source}{e.edition_date ? ` · редакция ${e.edition_date.slice(0, 10)}` : ""}{e.covers ? `, ${e.covers}` : ""}
              {e.location ? ` · ${e.location}` : ""}
            </div>
            <p className={styles.entryText}><Rich segs={head} /> <Rich segs={body} /></p>
          </div>
          {hasUkrainianPart(body) && (
            <p className="hint">Серым — украинская часть статьи: в словарь не переносится (решение владельца 2026-10-13), остаётся только здесь, в исходнике.</p>
          )}

          <h2 className={styles.blockH}>Соседние записи · ±5</h2>
          <div className="panel">
            <ul className={styles.neighbours}>
              {e.neighbours.map((n) => (
                <li key={n.id} className={n.id === e.id ? styles.current : undefined}>
                  <span className="hint">{n.location ?? `№ ${n.ordinal}`}</span>
                  <span>
                    {n.id === e.id ? <b>{n.headword_raw}</b> : (
                      <Link href={`/sources/entries/${n.id}${fromLexeme ? `?lexeme=${fromLexeme}` : ""}`}><b>{n.headword_raw}</b></Link>
                    )}
                    {n.id === e.id ? <span className="hint"> — эта запись</span> : <> — {n.body_preview}{n.body_preview.length >= 160 ? "…" : ""}</>}
                    {n.parse_status !== "auto_parsed" && <span className="hint"> · разбор: {PARSE_STATUSES[n.parse_status] ?? n.parse_status}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <aside className={styles.col}>
          <div className="panel">
            <h2 className={`${styles.blockH} ${styles.panelH}`}>Запись</h2>
            <dl className={styles.meta}>
              <dt>Источник</dt><dd>{e.source} <span className="hint">({SOURCE_ROLES[e.source_role]})</span></dd>
              <dt>Автор</dt><dd>{e.author ?? <span className="muted">не указан</span>}</dd>
              <dt>Редакция</dt>
              <dd>{e.edition_date ? e.edition_date.slice(0, 10) : "—"}{e.covers ? `, ${e.covers}` : ""}
                {e.edition_role ? ` · ${EDITION_ROLES[e.edition_role] ?? e.edition_role}` : ""}</dd>
              <dt>Файл</dt><dd>{e.file}{e.archive_path && <div className="hint">{e.archive_path}</div>}</dd>
              <dt>Место</dt><dd>{e.location ?? "—"}{e.page ? `, с. ${e.page}` : ""}{e.section ? ` · ${e.section}` : ""}</dd>
              <dt>Разбор</dt>
              <dd>
                {PARSE_STATUSES[e.parse_status] ?? e.parse_status}
                {(e.parse_notes ?? []).length > 0 && <div className="hint">{(e.parse_notes ?? []).join(", ")}</div>}
              </dd>
            </dl>
          </div>
          <div className="panel">
            <h2 className={`${styles.blockH} ${styles.panelH}`}>Слова, которые на неё ссылаются · {e.lexemes.length}</h2>
            <ul className={styles.refs}>
              {e.lexemes.map((l) => (
                <li key={`${l.id}:${l.level}:${l.sense_order}`}>
                  <Link href={`/dictionary/${l.id}`}><b>{l.lemma}</b></Link>{" "}
                  <span className="hint">
                    — {l.level === "lexeme" ? "статья-каркас" : `значение ${l.sense_order}${l.level === "translation" ? ", перевод" : ""}`}
                    {" · "}{lexemeStatusLabel(l.review_status)}
                  </span>
                </li>
              ))}
              {e.lexemes.length === 0 && <li className="hint">Пока ни одно слово словаря на неё не ссылается.</li>}
            </ul>
          </div>
        </aside>
      </div>
    </main>
  );
}

function Rich({ segs }: { segs: Segment[] }) {
  return (
    <>
      {segs.map((s, i) => {
        let node: ReactNode = s.text;
        if (s.italic) node = <i>{node}</i>;
        if (s.bold) node = <b>{node}</b>;
        if (s.sup) node = <sup>{node}</sup>;
        return <span key={i} className={s.ukrainian ? styles.ukr : undefined}>{node}</span>;
      })}
    </>
  );
}
