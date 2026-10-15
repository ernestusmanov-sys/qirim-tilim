import type { Metadata } from "next";
import { Suspense } from "react";
import { LexemeScreen } from "./lexeme-screen";

export const metadata: Metadata = { title: "Слово" };

export default function LexemePage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <LexemeScreen />
    </Suspense>
  );
}
