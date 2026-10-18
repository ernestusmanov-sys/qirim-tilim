"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { logout, refreshSession } from "@/lib/api";
import { roleLabel } from "@/lib/labels";
import { useSession, type Session } from "@/lib/session";
import styles from "./shell.module.css";

/** Разделы из макета этапа 3. */
const NAV = [
  { href: "/", label: "Очередь", ready: true },
  { href: "/dictionary", label: "Словарь", ready: true },
  { href: "/sources", label: "Источники", ready: true },
  { href: "/conflicts", label: "Расхождения", ready: true },
  { href: "/journal", label: "Журнал решений", ready: true },
  { href: "/curriculum", label: "Программа", ready: true },
  { href: "/course", label: "Курс", ready: true },
  { href: "/library", label: "Библиотека", ready: true },
  { href: "/media", label: "Медиа", ready: true },
  { href: "/publish", label: "Публикация", ready: true },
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
          {NAV.map((n) =>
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
      {session ? children(session) : <p className="loading">Загрузка…</p>}
    </div>
  );
}

/** «Очередь» — главная и карточки групп; остальные разделы — по префиксу адреса. */
function isActive(href: string, pathname: string) {
  return href === "/" ? pathname === "/" || pathname.startsWith("/groups") : pathname.startsWith(href);
}
