"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, login } from "@/lib/api";
import styles from "./login.module.css";

/** Возврат после входа — только на свою страницу: «//чужой.сайт» и полные адреса отбрасываем. */
function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await login(String(form.get("email") ?? "").trim(), String(form.get("password") ?? ""));
      router.replace(safeNext(params.get("next")));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось войти");
      setBusy(false);
    }
  }

  return (
    <form className={`panel ${styles.card}`} onSubmit={submit}>
      <h1 className={styles.title}>Вход для сотрудников</h1>
      <p className="hint">Qırım Tilim · админка. Ученики входят в приложении, не здесь.</p>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      <label className={styles.label}>
        Адрес почты
        <input className="field" name="email" type="email" autoComplete="username" required autoFocus />
      </label>
      <label className={styles.label}>
        Пароль
        <input className="field" name="password" type="password" autoComplete="current-password" required />
      </label>
      <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
        {busy ? "Вход…" : "Войти"}
      </button>
    </form>
  );
}
