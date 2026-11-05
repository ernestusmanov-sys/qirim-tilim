import type { Metadata } from "next";
import { Suspense } from "react";
import { LearnerScreen } from "./learner-screen";

export const metadata: Metadata = { title: "Ученик" };

export default function LearnerPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <LearnerScreen />
    </Suspense>
  );
}
