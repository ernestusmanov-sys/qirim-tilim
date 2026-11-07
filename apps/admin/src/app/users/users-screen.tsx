"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Shell } from "@/components/shell";
import { api } from "@/lib/api";
import { formatNumber, roleLabel } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { LearnerFilter, StaffRole, StaffRow } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { ConfirmDialog, FormDialog, PasswordDialog } from "./dialogs";
import { ago, isOlder, isRecent, shortDate } from "./format";
import styles from "./users.module.css";

const PAGE_SIZE = 50;
const FILTERS: Array<{ code: LearnerFilter; label: string }> = [
  { code: "all", label: "Все" },
  { code: "active7", label: "Активны за 7 дней" },
  { code: "active30", label: "Активны за 30 дней" },
  { code: "inactive30", label: "Не заходили 30+ дней" },
  { code: "disabled", label: "Заблокированы" },
];
const ROLES: StaffRole[] = ["editor", "reviewer", "author", "analyst", "support", "owner"];

export function UsersScreen() {
  return <Shell>{(s) => <Users session={s} />}</Shell>;
}

function Users({ session }: { session: Session }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const isOwner = session.user.role === "owner";
  const tab = isOwner && params.get("tab") === "staff" ? "staff" : "learners";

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
      <h1 className={styles.h1}>Пользователи</h1>
      <div className={styles.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === "learners"} className={`${styles.tab} ${tab === "learners" ? styles.tabOn : ""}`}
          onClick={() => update({ tab: null, q: null, filter: null })}>Ученики</button>
        {isOwner && (
          <button type="button" role="tab" aria-selected={tab === "staff"} className={`${styles.tab} ${tab === "staff" ? styles.tabOn : ""}`}
            onClick={() => update({ tab: "staff", q: null, filter: null })}>Сотрудники</button>
        )}
      </div>
      {tab === "learners" ? <Learners params={params} update={update} /> : <Staff me={session.user.id} />}
    </main>
  );
}

function Learners({ params, update }: { params: URLSearchParams; update(p: Record<string, string | null>): void }) {
  const q = params.get("q") ?? "";
  const filter = (params.get("filter") ?? "all") as LearnerFilter;
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  // Поиск — после паузы в наборе, не на каждую букву.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const onSearch = (text: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => update({ q: text.trim() || null }), 350);
  };
  const list = useApi(`learners:${q}:${filter}:${page}`,
    () => api.learners({ q: q || undefined, filter, offset: page * PAGE_SIZE, limit: PAGE_SIZE }));
  const items = list.data?.items ?? [];
  const latest = items.reduce<string | null>((m, r) => (r.app_version && (!m || isOlder(m, r.app_version)) ? r.app_version : m), null);

  return (
    <>
      <div className={styles.bar}>
        <input className="field" placeholder="Почта или имя" aria-label="Поиск" defaultValue={q} onChange={(e) => onSearch(e.target.value)} />
        <select className="field" aria-label="Кто" value={filter} onChange={(e) => update({ filter: e.target.value === "all" ? null : e.target.value })}>
          {FILTERS.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}
        </select>
        <span className={styles.spacer} />
        {list.data && <span className="hint">Учеников: {formatNumber(list.data.total)}</span>}
      </div>
      {list.error && <p className="alert alert-error">{list.error.message}</p>}
      <div className={`panel ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead>
            <tr><th>Ученик</th><th>Регистрация</th><th>Последний синк</th><th>Приложение</th><th className={styles.num}>XP</th>
              <th className={styles.num}>Уроков</th><th>Статус</th></tr>
          </thead>
          <tbody>
            {items.map((u) => (
              <tr key={u.id}>
                <td><Link href={`/users/${u.id}`}><b>{u.display_name}</b></Link>{u.email && <span className={styles.sub}>{u.email}</span>}</td>
                <td>{shortDate(u.created_at)}</td>
                <td>{ago(u.last_sync_at)}</td>
                <td>{u.app_version ?? "—"} {isOlder(u.app_version, latest) && <span className={`${styles.chip} ${styles.warn}`}>старая</span>}
                  {u.rejected_7d > 0 && <span className={`${styles.chip} ${styles.bad}`} title="Событий, отклонённых сервером за 7 дней">отклонено {formatNumber(u.rejected_7d)}</span>}</td>
                <td className={styles.num}>{formatNumber(u.xp)}</td>
                <td className={styles.num}>{u.lessons_done} / {list.data?.lessons_total ?? "—"}</td>
                <td><LearnerStatus disabled={!!u.disabled_at} lastSync={u.last_sync_at} /></td>
              </tr>
            ))}
            {list.data && items.length === 0 && (
              <tr><td colSpan={7} className="hint">{q || filter !== "all" ? "Никого не нашлось." : "Учеников пока нет — они появятся после регистрации в приложении."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {!list.data && !list.error && <p className="loading">Загрузка…</p>}
      {list.data && list.data.total > PAGE_SIZE && (
        <div className={styles.bar}>
          <button type="button" className="btn btn-sm" disabled={page === 0} onClick={() => update({ page: page - 1 ? String(page - 1) : null })}>← Назад</button>
          <span className="hint">{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, list.data.total)} из {formatNumber(list.data.total)}</span>
          <button type="button" className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= list.data.total}
            onClick={() => update({ page: String(page + 1) })}>Дальше →</button>
        </div>
      )}
    </>
  );
}

export function LearnerStatus({ disabled, lastSync }: { disabled: boolean; lastSync: string | null }) {
  if (disabled) return <span className={`${styles.chip} ${styles.bad}`}>заблокирован</span>;
  return isRecent(lastSync, 7) ? <span className={`${styles.chip} ${styles.ok}`}>активен</span> : <span className={styles.chip}>не заходит</span>;
}

type StaffDialog =
  | { kind: "invite" }
  | { kind: "block" | "unblock" | "password"; user: StaffRow }
  | { kind: "shown"; who: string; password: string };

function Staff({ me }: { me: string }) {
  const list = useApi("staff", api.staff);
  const [dialog, setDialog] = useState<StaffDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = list.data?.items ?? [];

  async function changeRole(u: StaffRow, role: StaffRole) {
    setError(null);
    try {
      await api.setStaffRole(u.id, role);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className={styles.bar}>
        <span className="hint">Сотрудниками управляет только владелец. Последнего владельца понизить или заблокировать нельзя.</span>
        <span className={styles.spacer} />
        <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: "invite" })}>+ Пригласить сотрудника</button>
      </div>
      {(error || list.error) && <p className="alert alert-error">{error ?? list.error?.message}</p>}
      <div className={`panel ${styles.tableWrap}`}>
        <table className={styles.table}>
          <thead><tr><th>Сотрудник</th><th>Роль</th><th>Создан</th><th>Последний вход</th><th>Статус</th><th /></tr></thead>
          <tbody>
            {items.map((u) => {
              const self = u.id === me;
              return (
                <tr key={u.id}>
                  <td><b>{u.display_name}</b><span className={styles.sub}>{u.email}</span></td>
                  <td>
                    {self ? <span className={`${styles.chip} ${styles.role}`}>{roleLabel(u.role)}</span> : (
                      <select className="field" aria-label={`Роль: ${u.email}`} value={u.role} onChange={(e) => changeRole(u, e.target.value as StaffRole)}>
                        {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                      </select>
                    )}
                  </td>
                  <td>{shortDate(u.created_at)}</td>
                  <td>{ago(u.last_login_at)}</td>
                  <td>
                    {u.disabled_at ? <span className={`${styles.chip} ${styles.bad}`}>заблокирован</span>
                      : u.must_change_password ? <span className={`${styles.chip} ${styles.warn}`}>временный пароль</span>
                        : <span className={`${styles.chip} ${styles.ok}`}>активен</span>}
                  </td>
                  <td>
                    {self ? <span className="hint">это вы</span> : (
                      <div className={styles.rowBtns}>
                        <button type="button" className="btn btn-sm" onClick={() => setDialog({ kind: "password", user: u })}>Временный пароль</button>
                        {u.disabled_at
                          ? <button type="button" className="btn btn-sm" onClick={() => setDialog({ kind: "unblock", user: u })}>Разблокировать</button>
                          : <button type="button" className="btn btn-sm btn-danger" onClick={() => setDialog({ kind: "block", user: u })}>Заблокировать</button>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!list.data && !list.error && <p className="loading">Загрузка…</p>}

      {dialog?.kind === "invite" && (
        <FormDialog title="Пригласить сотрудника" submit="Создать" onClose={() => setDialog(null)}
          fields={[
            { key: "email", label: "Почта", type: "email" },
            { key: "display_name", label: "Имя" },
            { key: "role", label: "Роль", options: ROLES.map((r) => ({ value: r, label: roleLabel(r) })) },
          ]}
          onSubmit={async (v) => {
            const r = await api.inviteStaff({ email: v.email, display_name: v.display_name, role: v.role as StaffRole });
            list.reload();
            setDialog({ kind: "shown", who: v.email, password: r.password });
          }} />
      )}
      {dialog?.kind === "block" && (
        <ConfirmDialog title={`Заблокировать ${dialog.user.email}?`} danger submit="Заблокировать"
          text="Все входы сразу перестанут действовать, войти снова будет нельзя. Данные и решения сотрудника остаются."
          field={{ label: "Причина (необязательно)" }} onClose={() => setDialog(null)}
          onConfirm={async (reason) => { await api.blockUser(dialog.user.id, reason); list.reload(); setDialog(null); }} />
      )}
      {dialog?.kind === "unblock" && (
        <ConfirmDialog title={`Разблокировать ${dialog.user.email}?`} submit="Разблокировать"
          text="Сотрудник снова сможет войти со своим паролем." onClose={() => setDialog(null)}
          onConfirm={async () => { await api.unblockUser(dialog.user.id); list.reload(); setDialog(null); }} />
      )}
      {dialog?.kind === "password" && (
        <ConfirmDialog title={`Временный пароль для ${dialog.user.email}?`} submit="Выдать пароль"
          text="Прежний пароль перестанет действовать, все входы будут закрыты. При входе сотрудник задаст свой пароль."
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const r = await api.temporaryPassword(dialog.user.id);
            list.reload();
            setDialog({ kind: "shown", who: dialog.user.email, password: r.password });
          }} />
      )}
      {dialog?.kind === "shown" && <PasswordDialog who={dialog.who} password={dialog.password} onClose={() => setDialog(null)} />}
    </>
  );
}
