import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { Body, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** Повторение по SRS — шаг 6. Пока — сколько слов ждёт повторения. */
export default function Review() {
  const t = useTheme();
  const { state } = useData();
  const now = Date.now();
  const due = state?.items.filter((i) => i.studying && i.next_review_at && Date.parse(i.next_review_at) <= now).length ?? 0;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 12 }} edges={["top"]}>
      <Title>Повторение</Title>
      <Body muted>{due ? `Ждут повторения: ${due}.` : "Слов на повторение пока нет — они появятся после уроков."} Повторение появится в следующей версии приложения.</Body>
    </SafeAreaView>
  );
}
