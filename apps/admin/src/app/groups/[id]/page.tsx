import type { Metadata } from "next";
import { Suspense } from "react";
import { CardScreen } from "./card-screen";

export const metadata: Metadata = { title: "Карточка решения" };

export default function CardPage() {
  return (
    <Suspense fallback={<p className="loading">Загрузка…</p>}>
      <CardScreen />
    </Suspense>
  );
}
