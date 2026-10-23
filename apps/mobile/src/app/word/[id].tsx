import { router, useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { Text } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { kvGet } from "@/lib/db";
import { DictWord, shownTranslations, withStress } from "@/lib/dictionary";
import { Body, Button, Card, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/**
 * Карточка слова (раздел 23 ТЗ): значения, переводы, пометы, источник; избранное, «учить», степень
 * усвоения. Пометы — сырыми, как в словаре (список сокращений владелец утвердит позже); источник —
 * как в данных, без переписывания. Аудио — когда появится (решение 8).
 */
export default function WordScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const data = useData();
  const [word, setWord] = useState<DictWord | null | undefined>(undefined);

  useEffect(() => {
    (async () => {
      const r = await db.getFirstAsync<{ data: string }>("SELECT data FROM dictionary WHERE id = ?", id);
      const w = r ? (JSON.parse(r.data) as DictWord) : null;
      // компактный пакет: названия источников — в общем списке, у слова — их номера
      if (w?.src?.length) {
        const list = (await kvGet<string[]>(db, "dictionary_sources")) ?? [];
        w.sources = w.src.map((i) => list[i]).filter(Boolean);
      }
      setWord(w);
    })();
  }, [db, id]);

  if (word === undefined) return <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} />;
  if (!word) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 12 }}>
        <Title>Слова нет в словаре</Title>
        <Body muted>Возможно, его убрали на доработку. Обновите словарь синхронизацией.</Body>
        <Button title="Назад" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }

  const favorite = data.state?.favorites.has(word.id) ?? false;
  const item = (senseId: string) => data.state?.items.find((i) => i.sense_id === senseId);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <Text accessibilityRole="button" onPress={() => router.back()} style={{ color: t.primary, fontSize: 16 }}>← Назад</Text>
        <Text style={{ fontSize: 34, fontWeight: "800", color: t.text }}>
          {withStress(word.lemma, word.stress)}{word.homonym_index ? <Text style={{ fontSize: 16 }}> {word.homonym_index}</Text> : null}
        </Text>
        {(word.pos || word.grammar_note) && <Body muted>{[word.pos, word.grammar_note].filter(Boolean).join(" · ")}</Body>}
        <Button kind="plain" title={favorite ? "★ В избранном — убрать" : "☆ В избранное"}
          onPress={() => void data.record({ kind: "favorite", lexeme_id: word.id, action: favorite ? "remove" : "add" })} />

        {word.senses.map((s, i) => {
          const it = item(s.id);
          const level = it?.srs_state?.level ?? 0;
          const studying = it?.studying ?? false;
          const shown = shownTranslations(s);
          return (
            <Card key={s.id}>
              <Text style={{ fontSize: 17, color: t.text }}>
                {word.senses.length > 1 ? <Text style={{ fontWeight: "700" }}>{i + 1}. </Text> : null}
                {shown.length ? shown.map((x) => x.text).join(", ") : s.gloss}
              </Text>
              {!!s.labels?.length && <Body muted>{s.labels.join(", ")}</Body>}
              {!!s.government_ru && <Body muted>{s.government_ru}</Body>}
              {!!shown.length && !!s.gloss && <Body muted>{s.gloss}</Body>}
              {/* Без перевода учить нечего: упражнения проверяют перевод (отсылки «см.», «отриц. от»). */}
              {!shown.length ? null : studying || it ? (
                <View style={{ gap: 6 }}>
                  <View style={{ flexDirection: "row", gap: 3 }} accessibilityLabel={`Усвоено на ${level} из 5`}>
                    {[1, 2, 3, 4, 5].map((n) => <View key={n} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: n <= level ? t.primary : t.border }} />)}
                  </View>
                  <Body muted>{studying ? `Учу · усвоено ${level} из 5` : `Не в изучении · усвоено ${level} из 5`}</Body>
                </View>
              ) : null}
              {(!!shown.length || studying) && (
                <Button kind={studying ? "plain" : "primary"} title={studying ? "Убрать из изучения" : "Учить"}
                  onPress={() => void data.record({ kind: "study", sense_id: s.id, action: studying ? "remove" : "add" })} />
              )}
            </Card>
          );
        })}

        {!!word.variants.length && (
          <Card>
            <Text style={{ fontWeight: "700", color: t.text }}>Варианты</Text>
            {word.variants.map((v, i) => <Body key={i}>{v.text}{v.source ? <Text style={{ color: t.muted }}>  ({v.source})</Text> : null}</Body>)}
          </Card>
        )}
        {!!word.articles?.length && (
          <Card>
            <Text style={{ fontWeight: "700", color: t.text }}>{word.lang === "ru" ? "Русско-крымскотатарский словарь" : "Статья словаря"}</Text>
            {word.articles.map((a, i) => <Body key={i}>{a}</Body>)}
          </Card>
        )}
        {!!word.sources.length && <Text style={{ fontSize: 13, color: t.muted }}>Источник: {word.sources.join("; ")}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
