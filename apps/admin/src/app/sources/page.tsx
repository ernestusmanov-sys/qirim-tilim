import type { Metadata } from "next";
import { Suspense } from "react";
import { SourcesScreen } from "./sources-screen";

export const metadata: Metadata = { title: "Источники" };

export default function SourcesPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <SourcesScreen />
    </Suspense>
  );
}
