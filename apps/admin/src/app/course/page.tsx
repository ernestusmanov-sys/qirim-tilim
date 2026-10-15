import type { Metadata } from "next";
import { Suspense } from "react";
import { CourseScreen } from "./course-screen";

export const metadata: Metadata = { title: "Курс" };

export default function CoursePage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <CourseScreen />
    </Suspense>
  );
}
