import type { Metadata } from "next";
import { Suspense } from "react";
import { LibraryScreen } from "./library-screen";

export const metadata: Metadata = { title: "Библиотека" };

export default function LibraryPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <LibraryScreen />
    </Suspense>
  );
}
