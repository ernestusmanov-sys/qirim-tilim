import { Image, Linking, View } from "react-native";
import { Text } from "./text";
import { getBaseUrl } from "@/lib/api";
import type { Block } from "@/lib/course";
import { Body, Card } from "./kit";
import { useTheme } from "./theme";

/**
 * Блоки урока из снимка релиза (этап 4: конструктор урока). Языковые данные — как в релизе: слова и
 * переводы — только утверждённые, источник текста — подписью (раздел 44 ТЗ).
 */
export function BlockView({ block }: { block: Block }) {
  const t = useTheme();
  const kt = { fontSize: 20, fontWeight: "700" as const, color: t.text };
  const ru = { fontSize: 15, color: t.muted };
  const source = typeof block.source === "string" ? <Text style={{ fontSize: 12, color: t.muted }}>Источник: {block.source}</Text> : null;

  switch (block.type) {
    case "text":
      return <View style={{ gap: 8 }}><Body>{String(block.ru)}</Body>{source}</View>;
    case "rule": {
      const g = block.grammar as { title: string; explanation_md: string | null; examples: unknown } | null;
      return (
        <Card>
          <Text style={{ fontSize: 13, color: t.accent, fontWeight: "700", letterSpacing: 0.5 }}>ПРАВИЛО</Text>
          {g && <Text style={{ fontSize: 18, fontWeight: "700", color: t.text }}>{g.title}</Text>}
          {!!g?.explanation_md && <Body>{plain(g.explanation_md)}</Body>}
          {!!block.note && <Body muted>{String(block.note)}</Body>}
          {Array.isArray(g?.examples) && (g.examples as Array<{ kt?: string; ru?: string }>).map((e, i) => (
            <View key={i}><Text style={kt}>{e.kt}</Text>{!!e.ru && <Text style={ru}>{e.ru}</Text>}</View>
          ))}
        </Card>
      );
    }
    case "word_card": {
      const w = block.word as { lemma: string; homonym_index: number | null; senses: Array<{ id: string; labels: string[] | null; translations: Array<{ text: string; kind: string }> }> };
      return (
        <Card>
          <Text style={{ fontSize: 13, color: t.accent, fontWeight: "700", letterSpacing: 0.5 }}>НОВОЕ СЛОВО</Text>
          <Text style={{ fontSize: 32, fontWeight: "800", color: t.text }}>{w.lemma}{w.homonym_index ? <Text style={{ fontSize: 16 }}> {w.homonym_index}</Text> : null}</Text>
          {w.senses.map((s, i) => (
            <Body key={s.id}>
              {w.senses.length > 1 ? `${i + 1}. ` : ""}
              {s.translations.filter((x) => x.kind !== "rejected" && x.kind !== "extra").map((x) => x.text).join(", ")}
              {s.labels?.length ? <Text style={ru}>  {s.labels.join(", ")}</Text> : null}
            </Body>
          ))}
        </Card>
      );
    }
    case "example":
      return (
        <View style={{ gap: 10 }}>
          {(block.items as Array<{ kt: string; ru: string }>).map((e, i) => (
            <View key={i}><Text style={kt}>{e.kt}</Text>{!!e.ru && <Text style={ru}>{e.ru}</Text>}</View>
          ))}
          {source}
        </View>
      );
    case "dialogue":
      return (
        <View style={{ gap: 10 }}>
          {(block.turns as Array<{ speaker: string; kt: string; ru: string }>).map((x, i) => (
            <View key={i} style={{ gap: 2 }}>
              {!!x.speaker && <Text style={{ fontSize: 13, color: t.primary, fontWeight: "700" }}>{x.speaker}</Text>}
              <Text style={{ ...kt, fontSize: 18 }}>{x.kt}</Text>
              {!!x.ru && <Text style={ru}>{x.ru}</Text>}
            </View>
          ))}
          {source}
        </View>
      );
    case "reading":
      return (
        <View style={{ gap: 10 }}>
          {!!block.title && <Text style={{ fontSize: 18, fontWeight: "700", color: t.text }}>{String(block.title)}</Text>}
          <Text style={{ fontSize: 18, lineHeight: 27, color: t.text }}>{String(block.kt)}</Text>
          {!!block.ru && <Text style={ru}>{String(block.ru)}</Text>}
          {source}
        </View>
      );
    case "table": {
      const cols = block.columns as string[];
      return (
        <Card>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {cols.map((c, i) => <Text key={i} style={{ flex: 1, fontWeight: "700", color: t.text }}>{c}</Text>)}
          </View>
          {(block.rows as string[][]).map((r, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8, borderTopWidth: 1, borderTopColor: t.border, paddingTop: 6 }}>
              {r.map((c, j) => <Text key={j} style={{ flex: 1, color: t.text }}>{c}</Text>)}
            </View>
          ))}
          {source}
        </Card>
      );
    }
    case "image":
    case "video":
    case "audio": {
      const m = block.media as { url: string; external: boolean; caption: string; kind: string; attribution: { author?: string; license?: string; generator?: string; origin?: string } };
      const url = m.external ? m.url : `${getBaseUrl()}${m.url}`;
      const credit = m.attribution.origin === "generated" ? `Сгенерировано${m.attribution.generator ? ` (${m.attribution.generator})` : ""}`
        : [m.attribution.author, m.attribution.license].filter(Boolean).join(", ");
      return (
        <View style={{ gap: 6 }}>
          {block.type === "image"
            ? <Image source={{ uri: url }} style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: 12 }} resizeMode="cover" accessibilityLabel={m.caption} />
            : <Text style={{ color: t.primary, fontSize: 16 }} onPress={() => void Linking.openURL(url)}>{block.type === "video" ? "Открыть видео" : "Открыть аудио"}</Text>}
          {!!m.caption && <Body>{m.caption}</Body>}
          {!!credit && <Text style={{ fontSize: 12, color: t.muted }}>{credit}</Text>}
        </View>
      );
    }
    default:
      return null;
  }
}

/** Markdown объяснения правила — простым текстом (разметка заголовков и выделения убирается). */
function plain(md: string) {
  return md.replace(/^#+\s*/gm, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\*(.+?)\*/g, "$1").replace(/`(.+?)`/g, "$1");
}
