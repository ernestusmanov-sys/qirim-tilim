"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Shell } from "@/components/shell";
import { api } from "@/lib/api";
import { formatDate, formatNumber, JOURNAL_ACTIONS, PERIODS, RESOLUTIONS, roleLabel } from "@/lib/labels";
import type { JournalItem, Resolution, StaffRole } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./journal.module.css";

const PAGE_SIZE = 50;

export function JournalScreen() {
  return <Shell>{() => <Journal />}</Shell>;
}

function Journal() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const actor = params.get("actor") ?? undefined;
  const action = params.get("action") ?? undefined;
  const lexeme = params.get("lexeme") ?? undefined;
  const period = params.get("period") ?? "week";
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const actors = useApi("journal-actors", api.journalActors);
  const list = useApi(`journal:${params.toString()}`,
    () => api.journal({ actor, action, lexeme, period, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
  const items = list.data?.items ?? [];

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (!("page" in patch)) next.delete("page");
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }

  return (
    <main className={styles.main}>
      <div>
        <h1 className={styles.h1}>Журнал решений</h1>
        <p className={styles.lead}>
          Все решения в одной ленте: очередь, проверка, утверждение, правки, расхождения, сведения об источниках.
          Только чтение — отменить решение нельзя, ошибки исправляются правкой слова.
        </p>
      </div>

      <div className={styles.filters}>
        <select className="field" aria-label="Кто" value={actor ?? ""} onChange={(e) => update({ actor: e.target.value })}>
          <option value="">Все сотрудники</option>
          {(actors.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name} · {roleLabel(a.role as StaffRole)}</option>)}
        </select>
        <select className="field" aria-label="Действие" value={action ?? ""} onChange={(e) => update({ action: e.target.value })}>
          <option value="">Все действия</option>
          {Object.entries(JOURNAL_ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="field" aria-label="Период" value={period} onChange={(e) => update({ period: e.target.value })}>
          {PERIODS.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
        </select>
        {lexeme && (
          <span className={styles.chip}>
            Только слово «{items.find((i) => i.lexeme_id === lexeme)?.lemma ?? "…"}»{" "}
            <button type="button" className="btn btn-sm" aria-label="Снять фильтр по слову" onClick={() => update({ lexeme: null })}>✕</button>
          </span>
        )}
        {list.data && <span className="hint">Найдено: {formatNumber(list.data.total)}</span>}
      </div>

      {list.error && <p className="alert alert-error">{list.error.message}</p>}
      <div className={`panel ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead>
            <tr><th>Когда</th><th>Кто</th><th>Действие</th><th>Слово</th><th>Комментарий</th></tr>
          </thead>
          <tbody>
            {items.map((i, n) => (
              <tr key={`${i.at}:${n}`}>
                <td className={styles.when}>{formatDate(i.at)}</td>
                <td>{i.actor ?? <span className="muted">система</span>}</td>
                <td><span className={`${styles.act} ${styles[i.action] ?? ""}`}>{actionText(i)}</span></td>
                <td><Target i={i} onLexeme={(id) => update({ lexeme: id })} /></td>
                <td className={styles.note}>{noteText(i)}</td>
              </tr>
            ))}
            {list.data && items.length === 0 && <tr><td colSpan={5} className="hint">За этот период решений нет.</td></tr>}
          </tbody>
        </table>
      </div>
      {!list.data && !list.error && <p className="loading">Загрузка…</p>}
      {list.data && list.data.total > PAGE_SIZE && (
        <div className={styles.pager}>
          <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => update({ page: page - 1 ? String(page - 1) : null })}>← Назад</button>
          <span className="hint">{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, list.data.total)} из {formatNumber(list.data.total)}</span>
          <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= list.data.total}
            onClick={() => update({ page: String(page + 1) })}>Дальше →</button>
        </div>
      )}
    </main>
  );
}

function actionText(i: JournalItem) {
  const base = JOURNAL_ACTIONS[i.action];
  if (i.action === "created" && i.extra.in_batch) return `${base} пакетом`;
  if (i.action === "approved" && i.extra.in_batch) return `${base} пакетом`;
  if (i.action === "returned" && i.extra.senses) return `${base} · значений: ${i.extra.senses}`;
  if (i.action === "conflict" && i.extra.resolution) {
    const r = RESOLUTIONS[i.extra.resolution as Resolution]?.label ?? i.extra.resolution;
    return i.extra.resolution === "needs_check" ? `${base}: ждёт знатока` : `${base} решено: «${r}»`;
  }
  return base;
}

function noteText(i: JournalItem) {
  if (i.action === "conflict") return <>{i.subject}{i.note ? <span className="hint"> — «{i.note}»</span> : null}</>;
  if (i.action === "source") return Object.keys(i.extra.fields ?? {}).join(", ") || "—";
  return i.note ?? <span className="muted">—</span>;
}

function Target({ i, onLexeme }: { i: JournalItem; onLexeme: (id: string) => void }) {
  if (i.kind === "source") return <Link href="/sources">{i.target}</Link>;
  if (i.kind === "lesson" && i.extra.lesson_id) return <Link href={`/course/lessons/${i.extra.lesson_id}`}>{i.target}</Link>;
  if (i.kind === "release") return <Link href="/publish">{i.target}</Link>;
  if (!i.lexeme_id) return <>{i.target ?? "—"}</>;
  return (
    <span className={styles.target}>
      <Link href={`/dictionary/${i.lexeme_id}`}>{i.target}</Link>
      <button type="button" className={styles.filterBtn} title="Только это слово" aria-label={`Только «${i.target}»`}
        onClick={() => onLexeme(i.lexeme_id!)}>⌕</button>
    </span>
  );
}
