"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { roleLabel } from "@/lib/labels";
import { clearSession, useSession, type Session } from "@/lib/session";
import styles from "./shell.module.css";

/** Разделы из макета. Пока работает только «Очередь» — остальные появятся на следующих этапах. */
const NAV = [
  { href: "/", label: "Очередь", ready: true },
  { href: "#", label: "Словарь", ready: false },
  { href: "#", label: "Источники", ready: false },
  { href: "#", label: "Расхождения", ready: false },
  { href: "#", label: "Журнал решений", ready: false },
];

/** Каркас страницы сотрудника: без входа отправляет на /login и возвращает обратно после него. */
export function Shell({ children }: { children: (session: Session) => ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (session === null) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      router.replace(`/login?next=${next}`);
    }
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
              <Link key={n.label} href={n.href} className={pathname === "/" || pathname.startsWith("/groups") ? styles.active : undefined}>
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
              onClick={() => {
                clearSession();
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
