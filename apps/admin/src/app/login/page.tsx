import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";
import styles from "./login.module.css";

export const metadata: Metadata = { title: "Вход" };

export default function LoginPage() {
  return (
    <main className={styles.wrap}>
      <Suspense fallback={<p className="loading">Загрузка…</p>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
