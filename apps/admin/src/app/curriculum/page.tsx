import type { Metadata } from "next";
import { Suspense } from "react";
import { CurriculumScreen } from "./curriculum-screen";

export const metadata: Metadata = { title: "Программа" };

export default function CurriculumPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <CurriculumScreen />
    </Suspense>
  );
}
