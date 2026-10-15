import type { Metadata } from "next";
import { Suspense } from "react";
import { ConflictsScreen } from "./conflicts-screen";

export const metadata: Metadata = { title: "Расхождения" };

export default function ConflictsPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <ConflictsScreen />
    </Suspense>
  );
}
