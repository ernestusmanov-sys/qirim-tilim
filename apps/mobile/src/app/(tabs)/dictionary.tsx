import { router } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useEffect, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { Text, TextInput } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { DictWord, normalizeSearch, rank, shownTranslations, withStress } from "@/lib/dictionary";
import { Body, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

interface Hit { id: string; word: DictWord }

/**
 * Словарь ученика (раздел 23 ТЗ): поиск без сети по крымскотатарскому и по-русски. Пустой запрос —
 * избранные слова.
 */
export default function Dictionary() {
  const t = useTheme();
  const db = useSQLiteContext();
  const data = useData();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const query = normalizeSearch(q);
      let rows: Array<{ id: string; lemma: string; search: string; data: string }>;
      if (query) {
        // instr, не LIKE: «%» и «_» в запросе — обычные символы.
        rows = await db.getAllAsync("SELECT id, lemma, search, data FROM dictionary WHERE instr(search, ?) > 0 LIMIT 300", query);
        rows.sort((a, b) => rank(query, a.lemma, a.search) - rank(query, b.lemma, b.search) || a.lemma.length - b.lemma.length || a.lemma.localeCompare(b.lemma, "ru"));
      } else {
        const fav = [...(data.state?.favorites ?? [])];
        rows = fav.length ? await db.getAllAsync(`SELECT id, lemma, search, data FROM dictionary WHERE id IN (${fav.map(() => "?").join(",")}) ORDER BY lemma`, ...fav) : [];
      }
      if (alive) setHits(rows.slice(0, 60).map((r) => ({ id: r.id, word: JSON.parse(r.data) as DictWord })));
    })();
    return () => { alive = false; };
  }, [q, db, data.state?.favorites]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
      <View style={{ padding: 20, paddingBottom: 8, gap: 10 }}>
        <Title>Словарь</Title>
        <TextInput value={q} onChangeText={setQ} placeholder="Слово по-крымскотатарски или по-русски" placeholderTextColor={t.muted}
          autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" accessibilityLabel="Поиск в словаре"
          style={{ minHeight: 48, borderWidth: 1, borderColor: t.border, borderRadius: 12, paddingHorizontal: 14, fontSize: 17, color: t.text, backgroundColor: t.card }} />
        {!q && <Body muted>{hits.length ? "Избранное" : data.dictionaryWords ? `${data.dictionaryWords} слов на телефоне. Избранные слова появятся здесь.` : "Словарь ещё не скачан — нужен интернет."}</Body>}
        {!!q && !hits.length && <Body muted>Ничего не нашлось.</Body>}
      </View>
      <FlatList data={hits} keyExtractor={(h) => h.id} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: 8 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/word/[id]", params: { id: item.id } })}
            style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 2 }}>
            <Text style={{ fontSize: 18, fontWeight: "700", color: t.text }}>
              {withStress(item.word.lemma, item.word.stress)}{item.word.homonym_index ? <Text style={{ fontSize: 13 }}> {item.word.homonym_index}</Text> : null}
            </Text>
            <Text numberOfLines={2} style={{ fontSize: 15, color: t.muted }}>
              {item.word.lang === "ru" ? `рус. · ${item.word.articles?.[0] ?? ""}`
                : item.word.senses.map((s) => shownTranslations(s).map((x) => x.text).join(", ") || s.gloss || "").filter(Boolean).join("; ")}
            </Text>
          </Pressable>
        )} />
    </SafeAreaView>
  );
}
