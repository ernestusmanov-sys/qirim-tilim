"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError, type QueueFilters } from "@/lib/api";
import {
  BATCH_TIERS, canDecide, formatNumber, issueLabel, kindLabel, LETTERS, SOURCES, sourceShort, STATUSES, TIERS, tierLetter,
} from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { GroupStatus, QueueItem, SummaryRow, Tier } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./queue.module.css";

export const PAGE_SIZE = 50;

/** Фильтры очереди из адреса страницы — их же получает карточка, чтобы листать «следующую». */
export function filtersFrom(params: URLSearchParams): QueueFilters {
  const tier = params.get("tier") ?? "A";
  return {
    tier: tier === "all" ? undefined : tier,
    status: params.get("status") ?? (tier === "E" ? "translation_only" : "pending"),
    clean: params.get("clean") ?? undefined,
    source: params.get("source") ?? undefined,
    letter: params.get("letter") ?? undefined,
    q: params.get("q") ?? undefined,
  };
}

export function QueueScreen() {
  return <Shell>{(session) => <Queue session={session} />}</Shell>;
}

function Queue({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo(() => filtersFrom(params), [params]);
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const tierParam = params.get("tier") ?? "A";

  const summary = useApi("summary", api.summary);
  const listKey = `${params.toString()}`;
  const list = useApi(`list:${listKey}`, () => api.groups({ ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error" | "warn"; text: string; details?: string[] } | null>(null);

  // Новая выборка — выделение сбрасываем, чтобы не подтвердить невидимые строки.
  const [selectionKey, setSelectionKey] = useState(listKey);
  if (selectionKey !== listKey) {
    setSelectionKey(listKey);
    setSelected(new Set());
  }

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

  const decider = canDecide(session.user.role);
  const items = list.data?.items ?? [];
  const eligible = (g: QueueItem) =>
    decider && (g.status === "pending" || g.status === "postponed") && g.issues.length === 0 && BATCH_TIERS.includes(g.tier);
  const eligibleOnPage = items.filter(eligible);
  const allSelected = eligibleOnPage.length > 0 && eligibleOnPage.every((g) => selected.has(g.id));

  async function batchConfirm() {
    const ids = [...selected];
    if (!window.confirm(`Подтвердить ${ids.length} групп(ы) как предложено? Слова получат статус «импортировано».`)) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.batchConfirm(ids);
      const byId = new Map(items.map((g) => [g.id, g.display]));
      setMessage({
        kind: r.failed ? "warn" : "ok",
        text: `Подтверждено: ${r.confirmed}${r.failed ? `, не подтверждено: ${r.failed}` : ""}.`,
        details: r.results.filter((x) => !x.ok).map((x) => `${byId.get(x.group_id) ?? x.group_id}: ${x.error}`),
      });
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось подтвердить" });
    } finally {
      setBusy(false);
      list.reload();
      summary.reload();
    }
  }

  async function batchPostpone() {
    const ids = [...selected];
    setBusy(true);
    setMessage(null);
    const failed: string[] = [];
    const byId = new Map(items.map((g) => [g.id, g.display]));
    for (const id of ids) {
      try {
        await api.decide(id, { action: "postpone" });
      } catch (e) {
        failed.push(`${byId.get(id) ?? id}: ${e instanceof Error ? e.message : "ошибка"}`);
      }
    }
    setMessage({
      kind: failed.length ? "warn" : "ok",
      text: `Отложено: ${ids.length - failed.length}${failed.length ? `, не отложено: ${failed.length}` : ""}.`,
      details: failed,
    });
    setBusy(false);
    list.reload();
    summary.reload();
  }

  return (
    <main className={styles.main}>
      <h1 className={styles.h1}>Очередь предложений</h1>
      <p className={styles.lead}>
        Одинаковые слова из семи источников собраны в группы, значения разложены правилами. Решение всегда за человеком:
        подтвердить, объединить с существующим словом или отклонить. Подтверждённое слово получает статус
        «импортировано», утверждает его проверяющий.
      </p>

      <SummaryCards rows={summary.data} tier={filters.tier as Tier | undefined} status={filters.status as GroupStatus} />

      <div className={styles.layout}>
        <aside className={`panel ${styles.filters}`}>
          <h2 className={styles.h2}>Статус</h2>
          <select
            className="field"
            value={filters.status}
            onChange={(e) => update({ status: e.target.value })}
            aria-label="Статус групп"
          >
            {STATUSES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </select>

          <h2 className={styles.h2}>Уровень</h2>
          <TierRadio
            value={tierParam}
            rows={summary.data}
            status={filters.status as GroupStatus}
            onChange={(t) =>
              update({
                tier: t === "A" ? null : t,
                status: t === "E" ? "translation_only" : filters.status === "translation_only" ? null : (params.get("status") ?? null),
              })
            }
          />

          <h2 className={styles.h2}>Источник</h2>
          <select
            className="field"
            value={filters.source ?? ""}
            onChange={(e) => update({ source: e.target.value })}
            aria-label="Источник"
          >
            <option value="">Все источники</option>
            {SOURCES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.short} — {s.name}
              </option>
            ))}
          </select>

          <h2 className={styles.h2}>Буква</h2>
          <div className={styles.letters}>
            {LETTERS.map((l) => (
              <button
                key={l}
                type="button"
                className={filters.letter === l ? styles.letterOn : styles.letter}
                aria-pressed={filters.letter === l}
                onClick={() => update({ letter: filters.letter === l ? null : l })}
              >
                {l.charAt(0).toUpperCase() + l.slice(1)}
              </button>
            ))}
          </div>

          <h2 className={styles.h2}>Замечания разбора</h2>
          {[
            { v: "", label: "Все группы" },
            { v: "true", label: "Только чистые (можно пакетом)" },
            { v: "false", label: "Только с замечаниями" },
          ].map((o) => (
            <label key={o.v} className={styles.check}>
              <input
                type="radio"
                name="clean"
                checked={(filters.clean ?? "") === o.v}
                onChange={() => update({ clean: o.v || null })}
              />
              {o.label}
            </label>
          ))}
        </aside>

        <section className={styles.content}>
          <SearchBox initial={filters.q ?? ""} onSearch={(q) => update({ q: q || null })} />

          {message && (
            <div className={`alert alert-${message.kind}`} role="status">
              {message.text}
              {message.details && message.details.length > 0 && (
                <ul className={styles.details}>
                  {message.details.slice(0, 20).map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {selected.size > 0 && (
            <div className={styles.batch}>
              <span className={styles.batchCount}>Выбрано: {selected.size}</span>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={batchConfirm}>
                {busy ? "Выполняется…" : "Подтвердить выбранные"}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={batchPostpone}>
                Отложить
              </button>
              <span className={styles.batchHint}>
                Пакетом подтверждаются только предложения уровней А, Б, Ф без замечаний. Остальные — через карточку.
              </span>
            </div>
          )}

          {list.error && <p className="alert alert-error">{list.error.message}</p>}

          <div className={`panel ${styles.tableWrap}`}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.colCheck}>
                    <input
                      type="checkbox"
                      aria-label="Выбрать все чистые на странице"
                      disabled={eligibleOnPage.length === 0}
                      checked={allSelected}
                      onChange={() =>
                        setSelected(allSelected ? new Set() : new Set(eligibleOnPage.map((g) => g.id)))
                      }
                    />
                  </th>
                  <th>Слово</th>
                  <th>Уровень</th>
                  <th>Предлагаемые значения</th>
                  <th>Источники</th>
                  <th>Подтверждено</th>
                  <th>Замечания</th>
                  <th>
                    <span className="sr-only">Открыть</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((g, i) => (
                  <Row
                    key={g.id}
                    g={g}
                    href={`/groups/${g.id}?${withPos(params, page * PAGE_SIZE + i)}`}
                    selectable={eligible(g)}
                    selected={selected.has(g.id)}
                    onToggle={() =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (n.has(g.id)) n.delete(g.id);
                        else n.add(g.id);
                        return n;
                      })
                    }
                  />
                ))}
                {!list.loading && items.length === 0 && !list.error && (
                  <tr>
                    <td colSpan={8} className={styles.empty}>
                      Ничего не найдено. Измените фильтры.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {list.loading && <p className="loading">Загрузка…</p>}
          </div>

          {list.data && list.data.total > 0 && (
            <Pager total={list.data.total} page={page} onPage={(p) => update({ page: p ? String(p) : null }, true)} />
          )}

          <p className="hint">
            Обозначения источников: КР — крымскотатарско-русский, РК — русско-крымскотатарский, ТС — терминологический,
            ФС — фразеологический (2015), УР — уроки, КР-П — пособие по культуре речи, ЭТ — этикет.
          </p>
        </section>
      </div>
    </main>
  );
}

function withPos(params: URLSearchParams, pos: number) {
  const p = new URLSearchParams(params.toString());
  p.delete("page");
  p.set("pos", String(pos));
  return p.toString();
}

function SummaryCards({ rows, tier, status }: { rows?: SummaryRow[]; tier?: Tier; status: GroupStatus }) {
  const sum = (pred: (r: SummaryRow) => boolean) => (rows ?? []).filter(pred).reduce((a, r) => a + r.total, 0);
  const n = (v: number) => (rows ? formatNumber(v) : "…");
  const current = sum((r) => r.status === status && (!tier || r.tier === tier));
  return (
    <section className={styles.cards}>
      <div className={`panel ${styles.card}`}>
        <div className={styles.cardLabel}>Групп в очереди</div>
        <div className={styles.cardValue}>{n(sum((r) => r.status === "pending"))}</div>
      </div>
      <div className={`panel ${styles.card}`}>
        <div className={styles.cardLabel}>Решено</div>
        <div className={styles.cardValue}>{n(sum((r) => r.status === "decided" || r.status === "rejected"))}</div>
      </div>
      <div className={`panel ${styles.card}`}>
        <div className={styles.cardLabel}>Отложено</div>
        <div className={styles.cardValue}>{n(sum((r) => r.status === "postponed"))}</div>
      </div>
      <div className={`panel ${styles.card}`}>
        <div className={styles.cardLabel}>Сейчас открыто</div>
        <div className={`${styles.cardValue} ${styles.cardAccent}`}>
          {tier ? `${tierLetter(tier)} · ` : "все · "}
          {n(current)}
        </div>
      </div>
    </section>
  );
}

function TierRadio({
  value, rows, status, onChange,
}: { value: string; rows?: SummaryRow[]; status: GroupStatus; onChange: (t: string) => void }) {
  const count = (t?: Tier) => {
    if (!rows) return "…";
    const st = t === "E" ? "translation_only" : status;
    const total = rows.filter((r) => (!t || r.tier === t) && r.status === st).reduce((a, r) => a + r.total, 0);
    const clean = rows.filter((r) => (!t || r.tier === t) && r.status === st).reduce((a, r) => a + r.clean, 0);
    return `${formatNumber(total)}${t && BATCH_TIERS.includes(t) && clean ? ` · чистых ${formatNumber(clean)}` : ""}`;
  };
  const opts = [...TIERS.map((t) => ({ code: t.code as string, title: `${t.letter} · ${t.label}`, count: count(t.code) })),
    { code: "all", title: "Все уровни", count: count() }];
  return (
    <div className={styles.tiers}>
      {opts.map((o) => (
        <label key={o.code} className={value === o.code ? styles.tierOn : styles.tier}>
          <input type="radio" name="tier" checked={value === o.code} onChange={() => onChange(o.code)} />
          <span>
            {o.title}
            <br />
            <span className="hint">{o.count}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function SearchBox({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const [synced, setSynced] = useState(initial);
  if (synced !== initial) {
    // Адрес поменялся извне (назад/вперёд) — подтягиваем поле.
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
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <span className="sr-only">Найти слово или перевод</span>
      <input
        type="search"
        placeholder="Найти слово (с начала) или русский перевод…"
        value={value}
        maxLength={100}
        onChange={(e) => setValue(e.target.value)}
      />
    </label>
  );
}

function Row({
  g, href, selectable, selected, onToggle,
}: { g: QueueItem; href: string; selectable: boolean; selected: boolean; onToggle: () => void }) {
  const senses = g.senses_preview ?? "";
  return (
    <tr className={selected ? styles.rowSelected : undefined}>
      <td>
        <input
          type="checkbox"
          checked={selected}
          disabled={!selectable}
          onChange={onToggle}
          aria-label={`Выбрать ${g.display}`}
          title={selectable ? undefined : "Только через карточку: есть замечания, уровень не пакетный или уже решено"}
        />
      </td>
      <td className={styles.word}>
        <Link href={href}>{g.display}</Link>
        <div className={styles.kind}>
          {kindLabel(g.lexeme_kind)}
          {g.homonyms > 1 ? ` · ${g.homonyms} омонима` : ""}
        </div>
      </td>
      <td>
        <span className={`badge tier-${g.tier}`}>{tierLetter(g.tier)}</span>
      </td>
      <td className={styles.senses}>
        {g.total_senses > 1 && <b>{g.total_senses} знач.: </b>}
        {senses || <span className="muted">— значения собирает редактор</span>}
      </td>
      <td className={`mono ${styles.sources}`}>{g.sources.map(sourceShort).join(" ")}</td>
      <td className={styles.nowrap}>{g.total_senses ? `${g.confirmed_senses} из ${g.total_senses}` : "—"}</td>
      <td className={g.issues.length ? styles.noteWarn : styles.note}>
        {g.issues.length ? g.issues.map(issueLabel).join("; ") : "—"}
      </td>
      <td>
        <Link href={href} className={styles.open}>
          Открыть
        </Link>
      </td>
    </tr>
  );
}

function Pager({ total, page, onPage }: { total: number; page: number; onPage: (p: number) => void }) {
  const last = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
  const from = page * PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * PAGE_SIZE);
  return (
    <nav className={styles.pager} aria-label="Страницы">
      <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
        ← Назад
      </button>
      <span>
        {formatNumber(from)}–{formatNumber(to)} из {formatNumber(total)}
      </span>
      <button type="button" className="btn btn-sm" disabled={page >= last} onClick={() => onPage(page + 1)}>
        Дальше →
      </button>
    </nav>
  );
}
