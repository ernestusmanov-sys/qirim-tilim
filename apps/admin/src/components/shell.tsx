"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError, logout, refreshSession } from "@/lib/api";
import { roleLabel } from "@/lib/labels";
import { saveSession, useSession, type Session } from "@/lib/session";
import type { StaffRole } from "@/lib/types";
import styles from "./shell.module.css";

/** Разделы. Очереди и расхождений нет: словари владельца достоверны (решение владельца 2026-10-19). */
const NAV = [
  { href: "/dictionary", label: "Словарь", ready: true },
  { href: "/sources", label: "Источники", ready: true },
  { href: "/journal", label: "Журнал решений", ready: true },
  { href: "/curriculum", label: "Программа", ready: true },
  { href: "/course", label: "Курс", ready: true },
  { href: "/library", label: "Библиотека", ready: true },
  { href: "/media", label: "Медиа", ready: true },
  { href: "/publish", label: "Публикация", ready: true },
  // Учеников видят владелец, редактор, аналитик, поддержка (решение владельца 2026-11-05).
  { href: "/users", label: "Пользователи", ready: true, roles: ["owner", "editor", "analyst", "support"] as StaffRole[] },
];

/**
 * Каркас страницы сотрудника. Нет сессии (новая вкладка, истёк access-токен) — сначала тихо
 * обновляемся по refresh-cookie, и только если не вышло, отправляем на /login с возвратом сюда.
 */
export function Shell({ children }: { children: (session: Session) => ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();

  const tried = useRef(false);
  useEffect(() => {
    if (session) {
      tried.current = false;          // сессия снова есть — при следующем истечении можно обновиться заново
      return;
    }
    if (session === undefined) return;
    const toLogin = () => {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      router.replace(`/login?next=${next}`);
    };
    if (tried.current) {
      toLogin();
      return;
    }
    tried.current = true;
    refreshSession().then((ok) => {
      if (!ok) toLogin();
    });
  }, [session, router]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          Qırım Tilim <span>· Админка</span>
        </div>
        <nav className={styles.nav} aria-label="Разделы">
          {NAV.filter((n) => !n.roles || (session && n.roles.includes(session.user.role))).map((n) =>
            n.ready ? (
              <Link key={n.label} href={n.href} className={isActive(n.href, pathname) ? styles.active : undefined}>
                {n.label}
              </Link>
            ) : (
              <span key={n.label} className={styles.soon} title="Появится на следующих этапах">
                {n.label}
              </span>
            ),
          )}
        </nav>
        {session && (
          <div className={styles.user}>
            {session.user.name} · {roleLabel(session.user.role)}
            <button
              type="button"
              className={styles.logout}
              onClick={async () => {
                await logout();
                router.replace("/login");
              }}
            >
              Выйти
            </button>
          </div>
        )}
      </header>
      {!session ? <p className="loading">Загрузка…</p>
        : session.user.must_change_password ? <ChangePassword session={session} /> : children(session)}
    </div>
  );
}

/** «Очередь» — главная и карточки групп; остальные разделы — по префиксу адреса. */
function isActive(href: string, pathname: string) {
  return href === "/" ? pathname === "/" || pathname.startsWith("/groups") : pathname.startsWith(href);
}

/** Вход по временному паролю (0034): пока не задан свой, сервер ничего другого не пускает. */
function ChangePassword({ session }: { session: Session }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const current = String(f.get("current") ?? "");
    const next = String(f.get("next") ?? "");
    if (next !== String(f.get("again") ?? "")) return setError("Пароли не совпадают");
    if (next.length < 12) return setError("Пароль — не короче 12 знаков");
    setBusy(true);
    setError(null);
    try {
      await api.changeOwnPassword(current, next);
      saveSession({ ...session, user: { ...session.user, must_change_password: false } });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сменить пароль");
      setBusy(false);
    }
  }

  return (
    <main className={styles.pwMain}>
      <form className={`panel ${styles.pwCard}`} onSubmit={submit}>
        <h1 className={styles.pwTitle}>Задайте свой пароль</h1>
        <p className="hint">Вы вошли по временному паролю. Придумайте свой — не короче 12 знаков; временный перестанет действовать.</p>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        <label className={styles.pwLabel}>Временный пароль
          <input className="field" name="current" type="password" autoComplete="current-password" required autoFocus /></label>
        <label className={styles.pwLabel}>Новый пароль
          <input className="field" name="next" type="password" autoComplete="new-password" required minLength={12} /></label>
        <label className={styles.pwLabel}>Ещё раз
          <input className="field" name="again" type="password" autoComplete="new-password" required minLength={12} /></label>
        <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>{busy ? "Сохраняю…" : "Сохранить пароль"}</button>
      </form>
    </main>
  );
}
