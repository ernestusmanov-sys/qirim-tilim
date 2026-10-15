import type { Metadata } from "next";
import { Suspense } from "react";
import { PublishScreen } from "./publish-screen";

export const metadata: Metadata = { title: "Публикация" };

export default function PublishPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <PublishScreen />
    </Suspense>
  );
}
