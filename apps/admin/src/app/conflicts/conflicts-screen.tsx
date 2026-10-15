"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { formatDate, formatNumber, lexemeStatusLabel, RESOLUTIONS, ruleLabel, RULES, sourceShort } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { ConflictDetail, Resolution } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./conflicts.module.css";

const PAGE_SIZE = 50;
/** Решения, которым нужно выбрать значение слова. */
const NEEDS_SENSE: Partial<Record<string, Resolution[]>> = {
  unattached: ["primary", "extra", "accepted", "archaic", "dialect"],
  duplicate: ["keep_a"],
};

export function ConflictsScreen() {
  return <Shell>{(session) => <Conflicts session={session} />}</Shell>;
}

function Conflicts({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const status = params.get("status") ?? "open";
  const rule = params.get("rule") ?? undefined;
  const lexeme = params.get("lexeme") ?? undefined;
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const selected = params.get("id");
  const listKey = `conflicts:${status}:${rule}:${lexeme}:${page}`;

  const summary = useApi("conflict-summary", api.conflictSummary);
  const list = useApi(listKey, () => api.conflictList({ status, rule, lexeme_id: lexeme, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
  const items = list.data?.items ?? [];
  const current = selected ?? items[0]?.id ?? null;

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (!("page" in patch)) next.delete("page");
    if (!("id" in patch)) next.delete("id");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }

  return (
    <main className={styles.main}>
      <div>
        <h1 className={styles.h1}>Расхождения</h1>
        <p className={styles.lead}>
          Система находит расхождения по четырём правилам и только показывает их — выбирает человек (раздел 6 ТЗ).
          Слово с открытым расхождением нельзя утвердить.
        </p>
      </div>

      <div className={styles.counters}>
        {RULES.map((r) => (
          <button key={r.code} type="button" className={`panel ${styles.counter}`} aria-pressed={rule === r.code}
            onClick={() => update({ rule: rule === r.code ? null : r.code })}>
            <span className={styles.counterN}>{summary.data ? formatNumber(summary.data[r.code].open) : "…"}</span>
            <b>{r.label}</b>
            <span className="hint">
              {r.hint}{summary.data?.[r.code].needs_check ? ` · ждут знатока: ${summary.data[r.code].needs_check}` : ""}
            </span>
          </button>
        ))}
      </div>

      <div className={styles.filters}>
        <select className="field" aria-label="Статус" value={status} onChange={(e) => update({ status: e.target.value })}>
          <option value="open">Открытые</option>
          <option value="resolved">Решённые</option>
          <option value="all">Все</option>
        </select>
        {lexeme && (
          <span className={styles.chip}>
            Только слово «{items[0]?.lemma ?? "…"}»{" "}
            <button type="button" className="btn btn-sm" onClick={() => update({ lexeme: null })}>✕</button>
          </span>
        )}
        {list.data && <span className="hint">Найдено: {formatNumber(list.data.total)}</span>}
      </div>

      {list.error && <p className="alert alert-error">{list.error.message}</p>}
      <div className={styles.grid}>
        <div className="panel">
          <ul className={styles.list}>
            {items.map((c) => (
              <li key={c.id}>
                <button type="button" aria-current={c.id === current ? "true" : undefined} onClick={() => update({ id: c.id, page: params.get("page") })}>
                  <span className={styles.w}>{c.lemma}</span>
                  <span>{c.description}</span>
                  <span className="hint">
                    {ruleLabel(c.rule)} · {c.status === "open"
                      ? (c.resolution === "needs_check" ? "ждёт знатока" : "открыто")
                      : `${RESOLUTIONS[c.resolution!]?.label ?? c.resolution}${c.resolved_by ? ` — ${c.resolved_by}` : ""}`}
                  </span>
                </button>
              </li>
            ))}
            {list.data && items.length === 0 && <li className={`hint ${styles.empty}`}>Расхождений нет.</li>}
            {!list.data && !list.error && <li className={`hint ${styles.empty}`}>Загрузка…</li>}
          </ul>
          {list.data && list.data.total > PAGE_SIZE && (
            <div className={styles.pager}>
              <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => update({ page: page - 1 ? String(page - 1) : null })}>←</button>
              <span className="hint">{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, list.data.total)}</span>
              <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= list.data.total}
                onClick={() => update({ page: String(page + 1) })}>→</button>
            </div>
          )}
        </div>
        {current ? (
          <Detail key={current} id={current} session={session} onDone={() => {
            // Решённое остаётся на экране с итогом; список слева обновляется (оно уходит из «Открытых»).
            if (!selected) update({ id: current, page: params.get("page") });
            list.reload();
            summary.reload();
          }} />
        ) : (
          <div className={`panel ${styles.detail}`}><p className="hint">Выберите расхождение слева.</p></div>
        )}
      </div>
    </main>
  );
}

function Detail({ id, session, onDone }: { id: string; session: Session; onDone: () => void }) {
  const conflict = useApi(`conflict:${id}`, () => api.conflict(id));
  const c = conflict.data;
  if (conflict.error) return <div className={`panel ${styles.detail}`}><p className="alert alert-error">{conflict.error.message}</p></div>;
  if (!c) return <div className={`panel ${styles.detail}`}><p className="loading">Загрузка…</p></div>;
  return <DetailBody key={`${c.id}:${c.status}:${c.resolution}`} c={c} session={session}
    onDone={() => { conflict.reload(); onDone(); }} />;
}

function DetailBody({ c, session, onDone }: { c: ConflictDetail; session: Session; onDone: () => void }) {
  // Без выбора по умолчанию: решает человек (правило 4), случайное «Решить» ничего не меняет.
  const [choice, setChoice] = useState<ConflictDetail["options"][number] | null>(null);
  const senseChoices = c.rule === "duplicate" ? c.senses.filter((s) => c.detail.senses?.includes(s.id)) : c.senses;
  const [sense, setSense] = useState<string>(senseChoices[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsSense = !!choice && (NEEDS_SENSE[c.rule ?? ""] ?? []).includes(choice);
  const order = new Map(c.senses.map((s, i) => [s.id, i + 1]));
  const focusSenses = new Set([c.detail.sense_id, ...(c.detail.senses ?? [])].filter(Boolean));

  async function submit() {
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      await api.conflictResolve(c.id, { resolution: choice, sense_id: needsSense ? sense : undefined, note: note.trim() || null });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить");
      setBusy(false);
    }
  }

  return (
    <div className={`panel ${styles.detail}`}>
      <div>
        <div className={styles.blockH}>{ruleLabel(c.rule)}</div>
        <h2 className={styles.h2}>
          <Link href={`/dictionary/${c.lexeme_id}`}>{c.lemma}</Link>: {c.description}
        </h2>
        <span className="hint">Слово: {lexemeStatusLabel(c.lexeme_status)} · найдено {formatDate(c.created_at)}</span>
      </div>

      <div className={styles.vs}>
        <div className="panel">
          <div className="hint">Слово сейчас</div>
          <ol className={styles.senses}>
            {c.senses.map((s) => (
              <li key={s.id} className={focusSenses.has(s.id) ? styles.focus : undefined}>
                {(s.labels_raw ?? []).length > 0 && <i className="muted">{(s.labels_raw ?? []).join(", ")} </i>}
                {s.translations.map((t, i) => (
                  <span key={t.id} className={t.id === c.detail.translation_id ? styles.mark : undefined}>
                    {i ? ", " : ""}{t.text}{t.usage_label ? <i className="muted"> {t.usage_label}</i> : null}
                  </span>
                ))}
              </li>
            ))}
          </ol>
        </div>
        <div className="panel">
          <div className="hint">
            {c.source_entry
              ? `${c.detail.src ? sourceShort(c.detail.src) : c.source_entry.source} · ${c.source_entry.location ?? ""}`
              : c.rule === "changed" ? "Источники" : c.rule === "duplicate" ? "Повтор" : "Источник"}
          </div>
          {c.source_entry ? (
            <p className={styles.entry}>
              <b>{c.source_entry.headword_raw}</b> — {c.source_entry.body_raw}{" "}
              <Link href={`/sources/entries/${c.source_entry.id}?lexeme=${c.lexeme_id}`}>Открыть в режиме «Источник»</Link>
            </p>
          ) : c.rule === "changed" ? (
            <p>«{c.detail.text}» нет ни в одном источнике, по которому слово создано в очереди — его написал или изменил редактор.</p>
          ) : c.rule === "duplicate" ? (
            <p>«{c.detail.text}» стоит в значениях {(c.detail.senses ?? []).map((s) => order.get(s)).join(" и ")}.</p>
          ) : <p className="hint">Исходной записи нет.</p>}
          {c.rule === "label" && <p>Помета источника: <b>{c.detail.label}</b></p>}
        </div>
      </div>

      {c.status === "resolved" && (
        <div className="alert alert-ok">
          Решено: «{RESOLUTIONS[c.resolution!]?.label ?? c.resolution}»
          {c.resolved_by ? ` — ${c.resolved_by}` : " — системой"}{c.resolved_at ? `, ${formatDate(c.resolved_at)}` : ""}.
          {c.resolution_note ? ` Комментарий: «${c.resolution_note}»` : ""}
        </div>
      )}
      {c.status === "open" && c.resolution === "needs_check" && (
        <div className="alert alert-warn">Ждёт знатока: «{c.resolution_note}»</div>
      )}

      {c.can_resolve ? (
        <>
          <fieldset className={styles.fieldset}>
            <legend className={styles.blockH}>Как поступить</legend>
            <div className={styles.choices}>
              {c.options.map((o) => (
                <label key={o} className={styles.choice}>
                  <input type="radio" name="resolution" value={o} checked={choice === o} onChange={() => setChoice(o)} />
                  <span>{RESOLUTIONS[o].label}<small>{RESOLUTIONS[o].hint}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
          {needsSense && (
            <label className={styles.note}>
              {c.rule === "duplicate" ? "Оставить в значении" : "Отнести к значению"}
              <select className="field" value={sense} onChange={(e) => setSense(e.target.value)}>
                {senseChoices.map((s) => (
                  <option key={s.id} value={s.id}>{order.get(s.id)}. {s.translations.map((t) => t.text).join(", ")}</option>
                ))}
              </select>
            </label>
          )}
          <label className={styles.note}>
            Комментарий <span className="hint">{choice === "needs_check" ? "обязателен: что проверить" : "попадёт в историю решения"}</span>
            <textarea className="field" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}
              placeholder="Почему так" />
          </label>
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <div className={styles.decideRow}>
            <button type="button" className="btn btn-primary" disabled={busy || !choice || (choice === "needs_check" && !note.trim())}
              onClick={submit}>Решить</button>
            <span className="hint">Решение не меняет исходники — только слово, с записью в историю.</span>
          </div>
        </>
      ) : c.status === "open" && (
        <p className="hint">{["owner", "editor", "reviewer"].includes(session.user.role)
          ? "Это расхождение заведено вручную." : "Решает редактор, проверяющий или владелец."}</p>
      )}

      {c.history.length > 0 && (
        <div>
          <div className={styles.blockH}>История</div>
          <ul className={styles.history}>
            {c.history.map((h) => (
              <li key={h.version}>
                <span className="hint">{formatDate(h.changed_at)} · {h.by ?? "система"}</span>{" "}
                {historyText(h.new_value)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function historyText(v: Record<string, unknown> | null) {
  if (!v) return "";
  if (v.status === "open" && !v.resolution) return "Найдено";
  const r = v.resolution as Resolution | undefined;
  const label = r ? RESOLUTIONS[r]?.label ?? r : "";
  return `${v.status === "resolved" ? "Решено" : "Отмечено"}: «${label}»${v.note ? ` — «${v.note}»` : ""}`;
}
