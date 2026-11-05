import type { Metadata } from "next";
import { Suspense } from "react";
import { UsersScreen } from "./users-screen";

export const metadata: Metadata = { title: "Пользователи" };

export default function UsersPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <UsersScreen />
    </Suspense>
  );
}
