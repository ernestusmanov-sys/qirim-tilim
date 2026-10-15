"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError, type DictFilters } from "@/lib/api";
import {
  formatDate, formatNumber, kindLabel, LETTERS, LEXEME_STATUSES, lexemeStatusLabel, REVIEW_ACTIONS, SOURCES, sourceShort,
} from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { DictItem } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./dictionary.module.css";

const PAGE_SIZE = 50;

/** Фильтры «Словаря» из адреса — карточка слова получает их же, чтобы вернуться к списку. */
export function dictFiltersFrom(params: URLSearchParams): DictFilters {
  return {
    status: params.get("status") ?? "imported",
    kind: params.get("kind") ?? undefined,
    source: params.get("source") ?? undefined,
    letter: params.get("letter") ?? undefined,
    q: params.get("q") ?? undefined,
  };
}

export function DictionaryScreen() {
  return <Shell>{(session) => <Dictionary session={session} />}</Shell>;
}

function Dictionary({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo(() => dictFiltersFrom(params), [params]);
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const key = params.toString();

  const summary = useApi("dict-summary", api.dictSummary);
  const list = useApi(`dict:${key}`, () => api.dictList({ ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));

  const owner = session.user.role === "owner";
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectionKey, setSelectionKey] = useState(key);
  if (selectionKey !== key) {
    setSelectionKey(key);
    setSelected(new Set());
  }
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "warn" | "error"; text: string; details?: string[] } | null>(null);

  function update(patch: Record<string, string | null>, keepPage = false) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (!keepPage) next.delete("page");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }

  const items = list.data?.items ?? [];
  // Пакетом владелец утверждает только проверенные слова без открытых расхождений (решение 1).
  const batchable = (l: DictItem) => owner && l.review_status === "verified" && l.open_conflicts === 0;
  const batchOnPage = items.filter(batchable);
  const allSelected = batchOnPage.length > 0 && batchOnPage.every((l) => selected.has(l.id));

  async function batchApprove() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.dictBatchApprove([...selected]);
      const names = new Map(items.map((l) => [l.id, l.lemma]));
      setMessage({
        kind: r.failed ? "warn" : "ok",
        text: `Утверждено: ${r.approved}${r.failed ? `, не утверждено: ${r.failed}` : ""}.`,
        details: r.results.filter((x) => !x.ok).map((x) => `${names.get(x.lexeme_id) ?? x.lexeme_id}: ${x.error}`),
      });
      // Утверждённые уходят из выбора; неутверждённые остаются выбранными — их видно в списке и в причинах.
      setSelected(new Set(r.results.filter((x) => !x.ok).map((x) => x.lexeme_id)));
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось утвердить" });
    } finally {
      setBusy(false);
      list.reload();
      summary.reload();
    }
  }

  return (
    <main className={styles.main}>
      <div className={styles.head}>
        <h1 className={styles.h1}>Словарь</h1>
        <p className={styles.lead}>
          Слова, созданные редактором в очереди. Проверяющий ставит «проверено» или возвращает на доработку, владелец
          утверждает. Ученик видит только утверждённые.
        </p>
      </div>

      <div className={styles.counters} role="group" aria-label="Статусы">
        {LEXEME_STATUSES.map((s) => (
          <button
            key={s.code}
            type="button"
            className={`panel ${styles.counter}`}
            aria-pressed={filters.status === s.code}
            onClick={() => update({ status: s.code === "imported" ? null : s.code })}
          >
            <span className={`pill st-${s.code}`}>{s.label}</span>
            <span className={styles.counterN}>{summary.data ? formatNumber(summary.data[s.code]) : "…"}</span>
            <span className="hint">{s.hint}</span>
          </button>
        ))}
      </div>

      <div className={styles.filters}>
        <SearchBox initial={filters.q ?? ""} onSearch={(q) => update({ q: q || null })} />
        <select className={`field ${styles.select}`} aria-label="Статус" value={filters.status}
          onChange={(e) => update({ status: e.target.value === "imported" ? null : e.target.value })}>
          {LEXEME_STATUSES.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
          <option value="all">Все статусы</option>
        </select>
        <select className={`field ${styles.select}`} aria-label="Вид" value={filters.kind ?? ""}
          onChange={(e) => update({ kind: e.target.value })}>
          <option value="">Все виды</option>
          <option value="word">слово</option>
          <option value="idiom">фразеологизм</option>
          <option value="term">термин</option>
        </select>
        <select className={`field ${styles.select}`} aria-label="Источник" value={filters.source ?? ""}
          onChange={(e) => update({ source: e.target.value })}>
          <option value="">Все источники</option>
          {SOURCES.map((s) => <option key={s.code} value={s.code}>{s.short} — {s.name}</option>)}
        </select>
        <select className={`field ${styles.select}`} aria-label="Буква" value={filters.letter ?? ""}
          onChange={(e) => update({ letter: e.target.value })}>
          <option value="">Все буквы</option>
          {LETTERS.map((l) => <option key={l} value={l}>{l.charAt(0).toUpperCase() + l.slice(1)}</option>)}
        </select>
      </div>

      {message && (
        <div className={`alert alert-${message.kind}`} role="status">
          {message.text}
          {message.details && message.details.length > 0 && (
            <ul className={styles.details}>{message.details.slice(0, 20).map((d) => <li key={d}>{d}</li>)}</ul>
          )}
        </div>
      )}

      {owner && selected.size > 0 && (
        <div className={styles.batch}>
          <b>Выбрано: {selected.size}</b>
          <button type="button" className="btn btn-ok" disabled={busy} onClick={batchApprove}>
            {busy ? "Утверждаю…" : "Утвердить выбранные"}
          </button>
          <span className={styles.batchHint}>
            Пакетом утверждаются только проверенные слова без открытых расхождений. Остальные — через карточку.
          </span>
        </div>
      )}

      {list.error && <p className="alert alert-error">{list.error.message}</p>}

      <div className={`panel ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.colCheck}>
                <input type="checkbox" aria-label="Выбрать все проверенные на странице" disabled={batchOnPage.length === 0}
                  checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(batchOnPage.map((l) => l.id)))} />
              </th>
              <th>Слово</th>
              <th>Статус</th>
              <th>Значения</th>
              <th>Источники</th>
              <th>Расхождения</th>
              <th>Решение в очереди</th>
              <th>Проверка</th>
              <th><span className="sr-only">Открыть</span></th>
            </tr>
          </thead>
          <tbody>
            {items.map((l, i) => {
              const href = `/dictionary/${l.id}?${withPos(params, page * PAGE_SIZE + i)}`;
              return (
                <tr key={l.id} className={selected.has(l.id) ? styles.rowSelected : undefined}>
                  <td>
                    <input type="checkbox" aria-label={`Выбрать ${l.lemma}`} disabled={!batchable(l)} checked={selected.has(l.id)}
                      title={batchable(l) ? undefined : "Пакетом — только проверенные без расхождений, владельцем"}
                      onChange={() => setSelected((s) => {
                        const n = new Set(s);
                        if (n.has(l.id)) n.delete(l.id);
                        else n.add(l.id);
                        return n;
                      })} />
                  </td>
                  <td className={styles.word}>
                    <Link href={href}>{l.lemma}{l.homonym_index ? <sup>{l.homonym_index}</sup> : null}</Link>
                    <small>{kindLabel(l.lexeme_kind)}</small>
                  </td>
                  <td>
                    <span className={`pill st-${l.review_status}`}>{lexemeStatusLabel(l.review_status)}</span>
                    {l.returned_senses > 0 && <div className="hint">вернули значений: {l.returned_senses}</div>}
                  </td>
                  <td className={styles.senses}>
                    {l.sense_count > 1 && <b>{l.sense_count} знач.: </b>}
                    {l.senses_preview ?? <span className="muted">—</span>}
                  </td>
                  <td className={`mono ${styles.sources}`}>{(l.sources ?? []).map(sourceShort).join(" ") || "—"}</td>
                  <td>{l.open_conflicts ? <span className={styles.conf}>{l.open_conflicts} открыто</span> : <span className="muted">—</span>}</td>
                  <td className="hint">
                    {l.decided ? <>{l.decided.by} · {l.decided.in_batch ? "пакет" : formatDate(l.decided.at)}</> : "—"}
                  </td>
                  <td className="hint">
                    {l.last_review ? <>{REVIEW_ACTIONS[l.last_review.action]}: {l.last_review.by} · {formatDate(l.last_review.at)}</> : "—"}
                  </td>
                  <td><Link href={href} className={styles.open}>Открыть</Link></td>
                </tr>
              );
            })}
            {!list.loading && items.length === 0 && !list.error && (
              <tr>
                <td colSpan={9} className={styles.empty}>
                  {filters.status === "imported" && !filters.q
                    ? "Нет слов, ждущих проверки. Слова появляются здесь после решений редактора в «Очереди»."
                    : "Ничего не найдено. Измените фильтры."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {list.loading && <p className="loading">Загрузка…</p>}
      </div>

      {list.data && list.data.total > PAGE_SIZE && (
        <nav className={styles.pager} aria-label="Страницы">
          <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => update({ page: page - 1 ? String(page - 1) : null }, true)}>
            ← Назад
          </button>
          <span>
            {formatNumber(page * PAGE_SIZE + 1)}–{formatNumber(Math.min(list.data.total, (page + 1) * PAGE_SIZE))} из {formatNumber(list.data.total)}
          </span>
          <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= list.data.total}
            onClick={() => update({ page: String(page + 1) }, true)}>
            Дальше →
          </button>
        </nav>
      )}
      {owner && <p className="hint">Флажок для пакета — только у проверенных слов без расхождений.</p>}
    </main>
  );
}

function withPos(params: URLSearchParams, pos: number) {
  const p = new URLSearchParams(params.toString());
  p.delete("page");
  p.set("pos", String(pos));
  return p.toString();
}

function SearchBox({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const [synced, setSynced] = useState(initial);
  if (synced !== initial) {
    setSynced(initial);
    setValue(initial);
  }
  useEffect(() => {
    if (value.trim() === initial) return;
    const t = window.setTimeout(() => onSearch(value.trim()), 350);
    return () => window.clearTimeout(t);
  }, [value, initial, onSearch]);
  return (
    <label className={styles.search}>
      <span className="sr-only">Найти слово или перевод</span>
      <input type="search" className="field" placeholder="Слово (с начала) или русский перевод…" value={value} maxLength={100}
        onChange={(e) => setValue(e.target.value)} />
    </label>
  );
}
