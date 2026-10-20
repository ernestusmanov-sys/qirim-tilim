import { redirect } from "next/navigation";

/** Очереди предложений нет (решение владельца 2026-10-19): главная — словарь. */
export default function Home() {
  redirect("/dictionary");
}
