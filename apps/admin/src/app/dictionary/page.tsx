import type { Metadata } from "next";
import { Suspense } from "react";
import { DictionaryScreen } from "./dictionary-screen";

export const metadata: Metadata = { title: "Словарь" };

export default function DictionaryPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <DictionaryScreen />
    </Suspense>
  );
}
