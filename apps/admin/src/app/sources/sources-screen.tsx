"use client";

import { Fragment, useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { EDITION_ROLES, formatDate, formatNumber, RIGHTS, SOURCE_ROLES } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { RightsStatus, SourceItem, SourceLegalInput } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./sources.module.css";

export function SourcesScreen() {
  return <Shell>{(session) => <Sources session={session} />}</Shell>;
}

function Sources({ session }: { session: Session }) {
  const sources = useApi("sources", api.sources);
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const owner = session.user.role === "owner";
  const items = sources.data?.items ?? [];

  return (
    <main className={styles.main}>
      <div>
        <h1 className={styles.h1}>Источники</h1>
        <p className={styles.lead}>
          Юридическая история контента (раздел 44 ТЗ): что, чьё, какой редакции и на каких правах.
          Записи источников только читаются; пустые сведения заполняет владелец.
        </p>
      </div>
      {flash && <div className="alert alert-ok" role="status">{flash}</div>}
      {sources.error && <p className="alert alert-error">{sources.error.message}</p>}
      <div className={`panel ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Источник</th>
              <th>Автор</th>
              <th>Роль</th>
              <th className={styles.num}>Записей</th>
              <th>Год</th>
              <th>Издатель</th>
              <th>Права</th>
              {owner && <th><span className="sr-only">Заполнить</span></th>}
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <Fragment key={s.id}>
                <tr>
                  <td>
                    <b>{s.title}</b>
                    <div className="hint">{filesLine(s)}</div>
                  </td>
                  <td>{s.author ?? <span className="muted">не указан</span>}</td>
                  <td>{SOURCE_ROLES[s.source_role]}</td>
                  <td className={styles.num}>{formatNumber(s.entries)}</td>
                  <td>{s.year ?? <span className="muted">—</span>}</td>
                  <td>{s.publisher ?? <span className="muted">не указан</span>}</td>
                  <td>
                    <span className={s.rights_status === "unknown" ? styles.unknown : undefined}>{RIGHTS[s.rights_status]}</span>
                    {s.license_note && <div className="hint">{s.license_note}</div>}
                    {s.legal_updated_at && <div className="hint">{s.legal_updated_by} · {formatDate(s.legal_updated_at)}</div>}
                  </td>
                  {owner && (
                    <td>
                      <button type="button" className="btn btn-sm" aria-expanded={open === s.id}
                        onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? "Закрыть" : "Заполнить"}</button>
                    </td>
                  )}
                </tr>
                {owner && open === s.id && (
                  <tr className={styles.formRow}>
                    <td colSpan={8}>
                      <LegalForm s={s} onSaved={(n) => {
                        setOpen(null);
                        setFlash(n ? `«${s.title}»: сохранено, полей изменено — ${n}.` : `«${s.title}»: изменений нет.`);
                        sources.reload();
                      }} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {sources.data && items.length === 0 && <tr><td colSpan={8} className="hint">Источников нет.</td></tr>}
          </tbody>
        </table>
      </div>
      {!sources.data && !sources.error && <p className="loading">Загрузка…</p>}
    </main>
  );
}

function filesLine(s: SourceItem) {
  if (!s.files.length) return s.source_role === "external" ? "только ссылки в статьях — не копируется" : "файлов нет";
  const shown = s.files.slice(0, 3).map((f) =>
    `${f.name}${f.edition_date ? `, ${f.edition_date.slice(0, 10)}` : ""}${f.edition_role ? ` (${EDITION_ROLES[f.edition_role] ?? f.edition_role})` : ""}`);
  return `${shown.join("; ")}${s.files.length > 3 ? `; ещё ${s.files.length - 3}` : ""}`;
}

function LegalForm({ s, onSaved }: { s: SourceItem; onSaved: (changed: number) => void }) {
  const [f, setF] = useState({
    author: s.author ?? "", year: s.year ? String(s.year) : "", publisher: s.publisher ?? "", rights_status: s.rights_status,
    license_note: s.license_note ?? "", redistribution: s.redistribution_allowed === null ? "" : s.redistribution_allowed ? "yes" : "no",
    notes: s.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const yearBad = f.year.trim() !== "" && !/^\d{4}$/.test(f.year.trim());

  async function save() {
    setBusy(true);
    setError(null);
    const body: SourceLegalInput = {
      author: f.author.trim() || null, year: f.year.trim() ? Number(f.year) : null, publisher: f.publisher.trim() || null,
      rights_status: f.rights_status, license_note: f.license_note.trim() || null,
      redistribution_allowed: f.redistribution === "" ? null : f.redistribution === "yes", notes: f.notes.trim() || null,
    };
    try {
      onSaved((await api.sourceLegal(s.id, body)).changed);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <div className={styles.form}>
      <label>Автор<input className="field" value={f.author} maxLength={300} onChange={set("author")} /></label>
      <label>Год<input className="field" value={f.year} inputMode="numeric" maxLength={4} onChange={set("year")} placeholder="2012" /></label>
      <label>Издатель<input className="field" value={f.publisher} maxLength={300} onChange={set("publisher")} /></label>
      <label>Права
        <select className="field" value={f.rights_status} onChange={(e) => setF({ ...f, rights_status: e.target.value as RightsStatus })}>
          {Object.entries(RIGHTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label>Распространять
        <select className="field" value={f.redistribution} onChange={set("redistribution")}>
          <option value="">не указано</option>
          <option value="yes">можно</option>
          <option value="no">нельзя</option>
        </select>
      </label>
      <label className={styles.wide}>Основание прав, лицензия
        <textarea className="field" value={f.license_note} maxLength={2000} onChange={set("license_note")}
          placeholder="Например: договор с наследниками от …, или решение владельца 5" />
      </label>
      <label className={styles.wide}>Примечание<textarea className="field" value={f.notes} maxLength={2000} onChange={set("notes")} /></label>
      {yearBad && <p className={`alert alert-warn ${styles.wide}`}>Год — четыре цифры.</p>}
      {error && <p className={`alert alert-error ${styles.wide}`} role="alert">{error}</p>}
      <div className={styles.wide}>
        <button type="button" className="btn btn-primary" disabled={busy || yearBad} onClick={save}>Сохранить</button>
        <span className="hint"> Каждая правка записывается в историю.</span>
      </div>
    </div>
  );
}
