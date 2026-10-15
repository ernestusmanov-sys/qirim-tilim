import type { Metadata } from "next";
import { Suspense } from "react";
import { LessonBuilderScreen } from "./lesson-builder";

export const metadata: Metadata = { title: "Урок" };

export default function LessonPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <LessonBuilderScreen />
    </Suspense>
  );
}
