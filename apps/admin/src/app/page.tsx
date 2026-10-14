import type { Metadata } from "next";
import { Suspense } from "react";
import { QueueScreen } from "./queue-screen";

export const metadata: Metadata = { title: "Очередь предложений" };

export default function QueuePage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <QueueScreen />
    </Suspense>
  );
}
