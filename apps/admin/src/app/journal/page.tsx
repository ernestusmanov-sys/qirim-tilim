import type { Metadata } from "next";
import { Suspense } from "react";
import { JournalScreen } from "./journal-screen";

export const metadata: Metadata = { title: "Журнал решений" };

export default function JournalPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <JournalScreen />
    </Suspense>
  );
}
