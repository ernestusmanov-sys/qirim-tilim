import type { Metadata } from "next";
import { Suspense } from "react";
import { MediaScreen } from "./media-screen";

export const metadata: Metadata = { title: "Медиа" };

export default function MediaPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <MediaScreen />
    </Suspense>
  );
}
