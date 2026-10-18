"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError, type CurriculumFilters, type PlanWord } from "@/lib/api";
import { formatNumber, lexemeStatusLabel } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { LexemeStatus } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./curriculum.module.css";

const PAGE_SIZE = 100;
const PLAN_STATUSES = [
  { code: "all", label: "Все, кроме убранных" },
  { code: "proposed", label: "Предложено" },
  { code: "approved", label: "Утверждено" },
  { code: "removed", label: "Убрано" },
];
const DICT_STATUSES = [
  { code: "any", label: "Любой статус в словаре" },
  { code: "none", label: "Нет в словаре — в очередь" },
  { code: "imported", label: "Импортировано / требует проверки" },
  { code: "verified", label: "Проверено" },
  { code: "approved", label: "Утверждено" },
];

function filtersFrom(params: URLSearchParams): CurriculumFilters {
  return {
    tier: params.get("tier") ?? "1",
    status: params.get("status") ?? "all",
    dict: params.get("dict") ?? "any",
    q: params.get("q") ?? undefined,
  };
}

export function CurriculumScreen() {
  return <Shell>{(session) => <Curriculum session={session} />}</Shell>;
}

/**
 * «Программа» — слова по ступеням 100 / 300 / 600 / 1000 / 2000 / 5000 (решения владельца 2026-10-18).
 * Частотность — по всей базе источников владельца. Предлагают и правят автор, редактор, владелец; утверждает
 * владелец. Слово, которого нет в словаре или оно не утверждено, — подсказка, что разбирать в очереди первым.
 */
function Curriculum({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo(() => filtersFrom(params), [params]);
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const key = params.toString();
  const owner = session.user.role === "owner";
  const canEdit = ["owner", "editor", "author"].includes(session.user.role);

  const summary = useApi("cur-summary", api.curriculumSummary);
  const list = useApi(`cur:${key}`, () => api.curriculumWords({
    ...filters, status: filters.status === "all" ? undefined : filters.status, limit: PAGE_SIZE, offset: page * PAGE_SIZE,
  }));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selKey, setSelKey] = useState(key);
  if (selKey !== key) { setSelKey(key); setSelected(new Set()); }
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "warn" | "error"; text: string } | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  function update(patch: Record<string, string | null>, keepPage = false) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === "") next.delete(k); else next.set(k, v); }
    if (!keepPage) next.delete("page");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }
  const refresh = () => { list.reload(); summary.reload(); };

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      if (ok) setMessage({ kind: "ok", text: ok });
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof ApiError ? e.message : "Не получилось" });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const items = (list.data?.items ?? []).filter((w) => filters.status !== "all" || w.status !== "removed");
  const approvable = items.filter((w) => w.status === "proposed");
  const allSelected = approvable.length > 0 && approvable.every((w) => selected.has(w.id));
  const tier = Number(filters.tier);
  const t = summary.data?.tiers.find((x) => x.tier === tier);

  return (
    <main className={styles.main}>
      <div className={styles.head}>
        <h1 className={styles.h1}>Программа</h1>
        <p className={styles.lead}>
          Слова курса по ступеням: 100 → 300 → 600 → 1000 → 2000 → 5000. Порядок — по частотности во всей базе
          источников владельца. Первый выпуск — ступени 1–3. Список ступени утверждает владелец. Слово «нет в словаре»
          ещё ждёт решения в очереди редактора — его стоит разобрать первым.
        </p>
      </div>

      <div className={styles.tiers} role="tablist" aria-label="Ступени">
        {(summary.data?.tiers ?? []).map((x) => {
          const inDict = x.dictionary.approved;
          return (
            <button key={x.tier} type="button" role="tab" aria-selected={x.tier === tier} className={`panel ${styles.tier}`}
              onClick={() => update({ tier: String(x.tier) })}>
              <span className={styles.tierName}>Ступень {x.tier}{x.tier <= 3 && <span className={styles.release}>выпуск 1</span>}</span>
              <span className="hint">{x.cefr} · до {formatNumber(x.tier === 1 ? 100 : [100, 300, 600, 1000, 2000, 5000][x.tier - 1])} слов</span>
              <span className={styles.tierN}>{formatNumber(x.total)}<small> / {formatNumber(x.target)}</small></span>
              <Bar label="утверждено в плане" value={x.approved} total={x.target} kind="plan" />
              <Bar label="утверждено в словаре" value={inDict} total={x.target} kind="dict" />
            </button>
          );
        })}
      </div>

      {t && (
        <p className="hint">
          Ступень {t.tier}: в словаре — утверждено {formatNumber(t.dictionary.approved)}, проверено {formatNumber(t.dictionary.verified)},
          импортировано {formatNumber(t.dictionary.imported)}, нет в словаре {formatNumber(t.dictionary.none)}.
          {summary.data?.frequency_computed_at && <> Частотность посчитана {new Date(summary.data.frequency_computed_at).toLocaleDateString("ru-RU")}.</>}
        </p>
      )}

      <div className={styles.filters}>
        <SearchBox initial={filters.q ?? ""} onSearch={(q) => update({ q: q || null })} />
        <select className={`field ${styles.select}`} aria-label="Статус в плане" value={filters.status}
          onChange={(e) => update({ status: e.target.value === "all" ? null : e.target.value })}>
          {PLAN_STATUSES.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
        </select>
        <select className={`field ${styles.select}`} aria-label="Статус в словаре" value={filters.dict}
          onChange={(e) => update({ dict: e.target.value === "any" ? null : e.target.value })}>
          {DICT_STATUSES.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
        </select>
        {canEdit && <button type="button" className="btn btn-sm" onClick={() => setShowAdd(!showAdd)}>{showAdd ? "Скрыть добавление" : "Добавить слово"}</button>}
        {canEdit && tier <= 3 && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy}
            title="Черновики уроков из утверждённых слов ступени: карточки и упражнения. Дальше автор правит, проверяющий проверяет."
            onClick={() => act(async () => {
              const r = await api.curriculumLessonDrafts(tier);
              setMessage({ kind: r.lessons ? "ok" : "warn", text: r.lessons
                ? `Собрано заготовок: ${r.lessons} (слов: ${r.words}) — в «Курсе», раздел «Ступень ${tier}».${r.waiting ? ` Ещё ${r.waiting} утверждённых слов ждут утверждения в словаре.` : ""}`
                : `Новых заготовок нет: все утверждённые слова уже в уроках.${r.waiting ? ` ${r.waiting} утверждённых в плане слов ещё не утверждены в словаре.` : ""}` });
            }, "")}>
            Собрать заготовки уроков
          </button>
        )}
      </div>

      {showAdd && canEdit && <AddPanel tier={tier} onAdded={(lemma) => { setMessage({ kind: "ok", text: `«${lemma}» — в ступени ${tier}` }); refresh(); }} />}

      {message && <div className={`alert alert-${message.kind}`} role="status">{message.text}</div>}

      {owner && selected.size > 0 && (
        <div className={styles.batch}>
          <b>Выбрано: {selected.size}</b>
          <button type="button" className="btn btn-ok" disabled={busy}
            onClick={() => act(async () => { const r = await api.curriculumApprove([...selected]); setSelected(new Set()); return r; }, "Утверждено.")}>
            {busy ? "Утверждаю…" : "Утвердить выбранные"}
          </button>
          <span className="hint">Правка утверждённого слова (ступень, значение) вернёт его в «предложено».</span>
        </div>
      )}

      {list.error && <p className="alert alert-error">{list.error.message}</p>}

      <div className={`panel ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead>
            <tr>
              {owner && (
                <th className={styles.colCheck}>
                  <input type="checkbox" aria-label="Выбрать все предложенные на странице" disabled={approvable.length === 0} checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(approvable.map((w) => w.id)))} />
                </th>
              )}
              <th className={styles.num}>Ранг</th>
              <th>Слово</th>
              <th>В словаре</th>
              <th>Значение для курса</th>
              <th>Тема</th>
              <th className={styles.num}>Источников</th>
              <th>План</th>
              {canEdit && <th><span className="sr-only">Действия</span></th>}
            </tr>
          </thead>
          <tbody>
            {items.map((w) => (
              <Row key={w.id} w={w} owner={owner} canEdit={canEdit} busy={busy} selected={selected.has(w.id)}
                onSelect={() => setSelected((s) => { const n = new Set(s); if (n.has(w.id)) n.delete(w.id); else n.add(w.id); return n; })}
                onPatch={(body, ok) => act(() => api.curriculumPatch(w.id, body), ok)} />
            ))}
            {!list.loading && items.length === 0 && !list.error && (
              <tr><td colSpan={9} className={styles.empty}>Ничего не найдено. Измените фильтры.</td></tr>
            )}
          </tbody>
        </table>
        {list.loading && <p className="loading">Загрузка…</p>}
      </div>

      {list.data && list.data.total > PAGE_SIZE && (
        <nav className={styles.pager} aria-label="Страницы">
          <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => update({ page: page - 1 ? String(page - 1) : null }, true)}>← Назад</button>
          <span>{formatNumber(page * PAGE_SIZE + 1)}–{formatNumber(Math.min(list.data.total, (page + 1) * PAGE_SIZE))} из {formatNumber(list.data.total)}</span>
          <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= list.data.total} onClick={() => update({ page: String(page + 1) }, true)}>Дальше →</button>
        </nav>
      )}
    </main>
  );
}

function Bar({ label, value, total, kind }: { label: string; value: number; total: number; kind: "plan" | "dict" }) {
  const pct = total ? Math.min(100, (value / total) * 100) : 0;
  return (
    <span className={styles.barRow} title={`${label}: ${value} из ${total}`}>
      <span className={styles.barLabel}>{label}</span>
      <span className={styles.track}><span className={kind === "plan" ? styles.fillPlan : styles.fillDict} style={{ width: `${pct}%` }} /></span>
      <span className={styles.barN}>{formatNumber(value)}</span>
    </span>
  );
}

function Row({ w, owner, canEdit, busy, selected, onSelect, onPatch }: {
  w: PlanWord; owner: boolean; canEdit: boolean; busy: boolean; selected: boolean; onSelect: () => void;
  onPatch: (body: Parameters<typeof api.curriculumPatch>[1], ok: string) => void;
}) {
  const [topic, setTopic] = useState(w.topic ?? "");
  const [synced, setSynced] = useState(w.topic ?? "");
  if (synced !== (w.topic ?? "")) { setSynced(w.topic ?? ""); setTopic(w.topic ?? ""); }
  return (
    <tr className={`${selected ? styles.rowSelected : ""} ${w.status === "removed" ? styles.rowRemoved : ""}`}>
      {owner && (
        <td><input type="checkbox" aria-label={`Выбрать ${w.lemma}`} disabled={w.status !== "proposed"} checked={selected} onChange={onSelect} /></td>
      )}
      <td className={styles.num}>{w.rank ? formatNumber(w.rank) : "—"}</td>
      <td className={styles.word}>
        {w.lexeme_id ? <Link href={`/dictionary/${w.lexeme_id}`}>{w.lemma}{w.homonym_index ? <sup>{w.homonym_index}</sup> : null}</Link> : <b>{w.lemma}</b>}
        {w.forms && w.forms.length > 1 && <small className="mono">{w.forms.slice(0, 3).join(", ")}</small>}
      </td>
      <td>
        {w.lexeme_status
          ? <span className={`pill st-${w.lexeme_status}`}>{lexemeStatusLabel(w.lexeme_status as LexemeStatus)}</span>
          : <Link href={`/?q=${encodeURIComponent(w.lemma)}`} className={styles.queue}>нет — в очередь</Link>}
      </td>
      <td className={styles.sense}>
        {w.senses.length === 0 ? <span className="muted">—</span>
          : canEdit && w.senses.length > 1 ? (
            <select className="field" aria-label={`Значение «${w.lemma}»`} value={w.sense_id ?? ""} disabled={busy}
              onChange={(e) => onPatch({ sense_id: e.target.value || null }, `«${w.lemma}»: значение выбрано`)}>
              <option value="">— не выбрано —</option>
              {w.senses.map((s) => <option key={s.id} value={s.id}>{s.order}. {s.ru ?? "без перевода"}</option>)}
            </select>
          ) : <span>{(w.senses.find((s) => s.id === w.sense_id) ?? w.senses[0]).ru ?? "без перевода"}</span>}
      </td>
      <td>
        {canEdit ? (
          <input className={`field ${styles.topic}`} aria-label={`Тема «${w.lemma}»`} value={topic} maxLength={200} placeholder="тема"
            onChange={(e) => setTopic(e.target.value)}
            onBlur={() => { if (topic.trim() !== (w.topic ?? "")) onPatch({ topic: topic.trim() || null }, `«${w.lemma}»: тема сохранена`); }} />
        ) : (w.topic ?? <span className="muted">—</span>)}
      </td>
      <td className={styles.num}>{w.sources ?? "—"}</td>
      <td>
        <span className={`pill ${w.status === "approved" ? "st-approved" : w.status === "removed" ? "st-needs_review" : "st-imported"}`}>
          {w.status === "approved" ? "утверждено" : w.status === "removed" ? "убрано" : "предложено"}
        </span>
        {w.decided_by && w.status === "approved" && <div className="hint">{w.decided_by}</div>}
      </td>
      {canEdit && (
        <td className={styles.actions}>
          <select className="field" aria-label={`Ступень «${w.lemma}»`} value={w.tier} disabled={busy}
            onChange={(e) => onPatch({ tier: Number(e.target.value) }, `«${w.lemma}» → ступень ${e.target.value}`)}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>ступень {n}</option>)}
          </select>
          {w.status === "removed"
            ? <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onPatch({ status: "proposed" }, `«${w.lemma}» возвращено`)}>Вернуть</button>
            : (w.status !== "approved" || owner) && (
              <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => onPatch({ status: "removed" }, `«${w.lemma}» убрано`)}>Убрать</button>
            )}
        </td>
      )}
    </tr>
  );
}

/** Добавить слово в ступень: частые слова, которых ещё нет в плане, или любое слово вручную. */
function AddPanel({ tier, onAdded }: { tier: number; onAdded: (lemma: string) => void }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const t = window.setTimeout(() => setQuery(q.trim()), 300); return () => window.clearTimeout(t); }, [q]);
  const cands = useApi(`cur-cand:${query}`, () => api.curriculumCandidates({ q: query || undefined, limit: 30 }));
  const [error, setError] = useState<string | null>(null);
  async function add(lemma: string) {
    setError(null);
    try {
      await api.curriculumAdd({ lemma, tier });
      onAdded(lemma);
      cands.reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не получилось");
    }
  }
  return (
    <div className={`panel ${styles.add}`}>
      <div className={styles.addHead}>
        <b>Добавить в ступень {tier}</b>
        <input type="search" className="field" placeholder="Начало слова…" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
        {q.trim() && <button type="button" className="btn btn-sm" onClick={() => add(q.trim())}>Добавить «{q.trim()}» как есть</button>}
      </div>
      {error && <p className="alert alert-error">{error}</p>}
      <div className={styles.cands}>
        {(cands.data ?? []).map((c) => (
          <button key={c.lemma} type="button" className={styles.cand} onClick={() => add(c.lemma)} title={`ранг ${c.rank}, источников ${c.sources}`}>
            <b>{c.lemma}</b> <span className="hint">#{formatNumber(c.rank)}</span>
            {!c.lexeme_status && <span className="hint"> · нет в словаре</span>}
          </button>
        ))}
        {cands.data && cands.data.length === 0 && <span className="hint">Нет частых слов вне плана с таким началом.</span>}
      </div>
    </div>
  );
}

function SearchBox({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  const [synced, setSynced] = useState(initial);
  if (synced !== initial) { setSynced(initial); setValue(initial); }
  useEffect(() => {
    if (value.trim() === initial) return;
    const t = window.setTimeout(() => onSearch(value.trim()), 350);
    return () => window.clearTimeout(t);
  }, [value, initial, onSearch]);
  return (
    <label className={styles.search}>
      <span className="sr-only">Найти слово</span>
      <input type="search" className="field" placeholder="Слово (с начала)…" value={value} maxLength={100} onChange={(e) => setValue(e.target.value)} />
    </label>
  );
}
