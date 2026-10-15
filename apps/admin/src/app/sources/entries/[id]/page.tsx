import type { Metadata } from "next";
import { Suspense } from "react";
import { EntryScreen } from "./entry-screen";

export const metadata: Metadata = { title: "Исходная запись" };

export default function EntryPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <EntryScreen />
    </Suspense>
  );
}
