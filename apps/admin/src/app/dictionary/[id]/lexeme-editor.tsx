"use client";

import { useReducer, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { VARIANT_LABELS } from "@/lib/draft";
import { editDirty, editInput, editProblems, editReducer, initialEdit } from "@/lib/edit-draft";
import type { DictLexeme, TranslationKind, VariantKind } from "@/lib/types";
import styles from "./lexeme.module.css";

const KIND_LABELS: Record<TranslationKind, string> = { primary: "основной", accepted: "допустимый", extra: "дополнительный" };

/**
 * Правка слова редактором (этап 3, шаг 1б): переводы, пометы, управление, порядок значений,
 * объединение, варианты. Сохранение — одним запросом; слово снова уходит проверяющему.
 */
export function LexemeEditor({ lx, onCancel, onSaved }: { lx: DictLexeme; onCancel: () => void; onSaved: (text: string) => void }) {
  const [d, dispatch] = useReducer(editReducer, lx, initialEdit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mergeFrom, setMergeFrom] = useState<number | null>(null);
  const problems = editProblems(d);
  const dirty = editDirty(d, lx);
  const toReviewer = lx.review_status !== "imported";

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.dictEdit(lx.id, editInput(d));
      onSaved(r.changed ? `Сохранено, изменений: ${r.changed}. Слово снова ждёт проверяющего.` : "Изменений нет.");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <section className={styles.content}>
      <h2 className={styles.blockH}>Правка · значений {d.senses.length}</h2>
      {toReviewer && (
        <div className="alert alert-warn">
          После сохранения слово вернётся в «Импортировано» — его заново проверит проверяющий
          {lx.review_status === "approved" ? ", а ученик перестанет его видеть до нового утверждения" : ""}.
        </div>
      )}
      <div className="panel">
        {d.senses.map((s, i) => (
          <div key={s.key} className={`${styles.sense} ${styles.editSense}`}>
            <span className={styles.senseN}>{i + 1}</span>
            <div className={styles.senseBody}>
              <div className={styles.editRow}>
                <label className={styles.editLabel}>
                  Пометы <span className="hint">через запятую</span>
                  <input className="field" value={s.labels} maxLength={400} placeholder="диал., перен."
                    onChange={(e) => dispatch({ type: "sense.labels", index: i, value: e.target.value })} />
                </label>
                <label className={styles.editLabel}>
                  Управление
                  <input className="field" value={s.government} maxLength={120} placeholder="кого-что"
                    onChange={(e) => dispatch({ type: "sense.government", index: i, value: e.target.value })} />
                </label>
              </div>
              <ul className={styles.trList}>
                {s.translations.map((t, j) => (
                  <li key={t.key}>
                    <input className="field" aria-label={`Значение ${i + 1}, перевод ${j + 1}`} value={t.text} maxLength={500}
                      onChange={(e) => dispatch({ type: "tr.text", sense: i, index: j, value: e.target.value })} />
                    <select className="field" aria-label="Вид перевода" value={t.kind}
                      onChange={(e) => dispatch({ type: "tr.kind", sense: i, index: j, value: e.target.value as TranslationKind })}>
                      {Object.entries(KIND_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                    <button type="button" className="btn btn-sm" title="Убрать перевод" aria-label="Убрать перевод"
                      onClick={() => dispatch({ type: "tr.remove", sense: i, index: j })}>✕</button>
                  </li>
                ))}
              </ul>
              <div className={styles.editTools}>
                <button type="button" className="btn btn-sm" onClick={() => dispatch({ type: "tr.add", sense: i })}>+ перевод</button>
                <button type="button" className="btn btn-sm" disabled={i === 0} onClick={() => dispatch({ type: "sense.move", index: i, dir: -1 })}>↑ выше</button>
                <button type="button" className="btn btn-sm" disabled={i === d.senses.length - 1}
                  onClick={() => dispatch({ type: "sense.move", index: i, dir: 1 })}>↓ ниже</button>
                {d.senses.length > 1 && (mergeFrom === i ? (
                  <span className={styles.mergePick}>
                    Влить в значение:{" "}
                    {d.senses.map((_, k) => k !== i && (
                      <button key={k} type="button" className="btn btn-sm"
                        onClick={() => { dispatch({ type: "sense.merge", from: i, into: k }); setMergeFrom(null); }}>{k + 1}</button>
                    ))}
                    <button type="button" className="btn btn-sm" onClick={() => setMergeFrom(null)}>отмена</button>
                  </span>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => setMergeFrom(i)}>Объединить…</button>
                ))}
                {d.senses.length > 1 && (
                  <button type="button" className="btn btn-sm btn-danger" disabled={s.attested}
                    title={s.attested ? "У значения есть свидетельства источников — его можно только объединить" : undefined}
                    onClick={() => dispatch({ type: "sense.remove", index: i })}>Удалить</button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      <button type="button" className={`btn btn-sm ${styles.addBtn}`} onClick={() => dispatch({ type: "sense.add" })}>+ значение</button>

      <h2 className={styles.blockH}>Варианты · {d.variants.length}</h2>
      <div className="panel">
        <ul className={`${styles.trList} ${styles.varList}`}>
          {d.variants.map((v, i) => (
            <li key={v.key}>
              <input className="field" aria-label={`Вариант ${i + 1}`} value={v.text} maxLength={500}
                onChange={(e) => dispatch({ type: "var.text", index: i, value: e.target.value })} />
              <select className="field" aria-label="Вид варианта" value={v.kind}
                onChange={(e) => dispatch({ type: "var.kind", index: i, value: e.target.value as VariantKind })}>
                {Object.entries(VARIANT_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
              <button type="button" className="btn btn-sm" title="Убрать вариант" aria-label="Убрать вариант"
                onClick={() => dispatch({ type: "var.remove", index: i })}>✕</button>
            </li>
          ))}
          {d.variants.length === 0 && <li className="hint">Вариантов нет.</li>}
        </ul>
      </div>
      <button type="button" className={`btn btn-sm ${styles.addBtn}`} onClick={() => dispatch({ type: "var.add" })}>+ вариант</button>

      <label className={styles.note}>
        Комментарий к правке <span className="hint">увидит проверяющий</span>
        <textarea className="field" value={d.note} maxLength={2000} onChange={(e) => dispatch({ type: "note", value: e.target.value })}
          placeholder="Что исправлено: например, «значения 2 и 7 объединены — повтор „жерло“»" />
      </label>
      {problems.length > 0 && (
        <div className="alert alert-warn"><ul className={styles.problems}>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>
      )}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className={styles.buttons}>
        <button type="button" className="btn btn-primary" disabled={busy || !dirty || problems.length > 0} onClick={save}>
          Сохранить правку
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>Отмена</button>
      </div>
    </section>
  );
}
