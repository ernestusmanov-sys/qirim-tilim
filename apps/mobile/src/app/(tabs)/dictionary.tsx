import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { Body, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** Словарь ученика — шаг 5. */
export default function Dictionary() {
  const t = useTheme();
  const { dictionaryWords } = useData();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 12 }} edges={["top"]}>
      <Title>Словарь</Title>
      <Body muted>На телефоне {dictionaryWords} слов. Поиск появится в следующей версии приложения.</Body>
    </SafeAreaView>
  );
}
