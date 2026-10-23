import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { flatten, lessonStatuses } from "@/lib/course";
import { useData } from "@/lib/data";
import { buildPath, currentNode, PartNode, PathTopic, TopicNode } from "@/lib/path";
import { Body, Button, Notice, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** Сдвиг кружков пути влево-вправо — «змейка», как тропинка. */
const WAVE = [0, 38, 56, 38, 0, -38, -56, -38];

/**
 * «Учёба»: путь из мини-уроков по темам (`21-learning-redesign.md`, решения владельца 2026-10-23).
 * Уроки по порядку (решение 2026-10-17); в конце темы — «Проверка темы» или «Повторение темы»;
 * таблица слов — кнопкой «Слова темы».
 */
export default function Course() {
  const t = useTheme();
  const data = useData();
  const { snapshot, state } = data;
  const path = useMemo(() => {
    if (!snapshot) return [];
    const st = lessonStatuses(flatten(snapshot), state?.progress ?? new Map(), state?.settings.start_level ?? null);
    return buildPath(snapshot, st, data.partsDone);
  }, [snapshot, state, data.partsDone]);
  const cur = currentNode(path);

  if (!snapshot) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}
          refreshControl={<RefreshControl refreshing={data.syncing} onRefresh={data.sync} colors={[t.primary]} />}>
          <Title>Учёба</Title>
          <Body muted>{data.syncing ? "Скачиваем курс…" : "Курс ещё не скачан. Для первой загрузки нужен интернет."}</Body>
          {data.syncError && <Notice kind="error">{data.syncError}</Notice>}
          <Button title="Скачать" onPress={data.sync} busy={data.syncing} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const openPart = (n: PartNode) => router.push({ pathname: "/lesson/[id]", params: { id: n.lessonId, part: String(n.part) } });
  const xp = state?.xp;
  // Темы показываем от начала до текущей и ещё две вперёд — длинный путь не грузит телефон.
  const curTopic = cur ? path.findIndex((p) => p.nodes.includes(cur)) : path.length - 1;
  const shown = path.slice(0, Math.max(curTopic, 0) + 3);
  let lastSection = "";

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 10, gap: 12 }}>
        <View style={{ flexDirection: "row", gap: 14 }}>
          <Text style={{ color: t.accent, fontWeight: "800", fontSize: 15 }}>Серия {xp?.streak ?? 0}</Text>
          <Text style={{ color: t.primary, fontWeight: "800", fontSize: 15, fontVariant: ["tabular-nums"] }}>{xp?.total ?? 0} XP</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: t.muted, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{xp?.today ?? 0} / {xp?.daily_goal ?? 20}</Text>
          <View style={{ width: 56, height: 8, borderRadius: 4, backgroundColor: t.border, overflow: "hidden" }}>
            <View style={{ width: `${Math.min(100, ((xp?.today ?? 0) / Math.max(xp?.daily_goal ?? 20, 1)) * 100)}%`, height: "100%", backgroundColor: t.accent }} />
          </View>
        </View>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 18 }}
        refreshControl={<RefreshControl refreshing={data.syncing} onRefresh={data.sync} colors={[t.primary]} />}>
        {cur && <Button title={`Начать: ${cur.lessonTitle}${cur.total > 1 ? ` · ${cur.part + 1} из ${cur.total}` : ""}`} onPress={() => openPart(cur)} />}
        {shown.map((tp) => {
          const header = tp.section !== lastSection ? `${tp.level} · ${tp.section}` : null;
          lastSection = tp.section;
          return <TopicPath key={tp.key} topic={tp} header={header} onPart={openPart} />;
        })}
        {shown.length < path.length && <Body muted>Дальше — ещё {path.length - shown.length} тем. Они откроются по ходу.</Body>}
        {data.syncError && <Notice>{data.syncError}</Notice>}
      </ScrollView>
    </SafeAreaView>
  );
}

function TopicPath({ topic, header, onPart }: { topic: PathTopic; header: string | null; onPart(n: PartNode): void }) {
  const t = useTheme();
  const parts = topic.nodes.filter((n): n is PartNode => n.kind === "part");
  const done = parts.filter((n) => n.state === "done").length;
  return (
    <View style={{ gap: 14 }}>
      {header && <Text style={{ fontSize: 13, letterSpacing: 1, color: t.accent, fontWeight: "700", marginTop: 6 }}>{header.toUpperCase()}</Text>}
      <View style={{ backgroundColor: t.primary, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.onPrimary, fontSize: 17, fontWeight: "700" }}>{topic.title}</Text>
          <Text style={{ color: t.onPrimary, opacity: 0.85, fontSize: 13 }}>{topic.goal || `${done} из ${parts.length}`}</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/words/[key]", params: { key: topic.key } })}
          style={{ borderWidth: 1, borderColor: t.onPrimary, borderRadius: 8, paddingVertical: 5, paddingHorizontal: 8 }}>
          <Text style={{ color: t.onPrimary, fontSize: 12, fontWeight: "600" }}>Слова темы</Text>
        </Pressable>
      </View>
      <View style={{ alignItems: "center", gap: 14 }}>
        {topic.nodes.map((n, i) => n.kind === "part"
          ? <PartCircle key={`${n.lessonId}:${n.part}`} node={n} shift={WAVE[i % WAVE.length]} onPress={() => onPart(n)} />
          : <TopicCircle key="topic" node={n} shift={WAVE[i % WAVE.length]} topicKey={topic.key} />)}
      </View>
    </View>
  );
}

function PartCircle({ node, shift, onPress }: { node: PartNode; shift: number; onPress(): void }) {
  const t = useTheme();
  const cur = node.state === "current";
  const bg = node.state === "done" ? t.ok : cur || node.state === "open" ? t.primary : t.border;
  const size = cur ? 72 : 60;
  const label = `${node.lessonTitle}${node.total > 1 ? `, часть ${node.part + 1} из ${node.total}` : ""}`;
  return (
    <View style={{ transform: [{ translateX: shift }], alignItems: "center", gap: 4 }}>
      {cur && <Text style={{ color: t.primary, fontWeight: "800", fontSize: 13 }}>НАЧАТЬ</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: node.state === "locked" }}
        disabled={node.state === "locked"} onPress={onPress}
        style={({ pressed }) => ({ width: size, height: size * 0.9, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center",
          borderBottomWidth: pressed ? 2 : 6, borderBottomColor: "rgba(0,0,0,0.22)", borderWidth: cur ? 4 : 0, borderColor: cur ? t.card : undefined })}>
        <Text style={{ fontSize: cur ? 22 : 18, fontWeight: "800", color: node.state === "locked" ? t.muted : t.card }}>
          {node.state === "done" ? "✓" : node.total > 1 ? `${node.part + 1}` : "★"}
        </Text>
      </Pressable>
      <Text numberOfLines={1} style={{ maxWidth: 150, fontSize: 12, color: node.state === "locked" ? t.muted : t.text }}>{node.lessonTitle}</Text>
    </View>
  );
}

function TopicCircle({ node, shift, topicKey }: { node: TopicNode; shift: number; topicKey: string }) {
  const t = useTheme();
  const locked = node.mode === "locked";
  return (
    <View style={{ transform: [{ translateX: shift }], alignItems: "center", gap: 4 }}>
      <Pressable accessibilityRole="button" disabled={locked}
        accessibilityLabel={node.mode === "review" ? "Повторение темы" : "Проверка темы"}
        onPress={() => router.push({ pathname: "/topic/[key]", params: { key: topicKey, mode: node.mode } })}
        style={({ pressed }) => ({ width: 60, height: 54, borderRadius: 16, backgroundColor: locked ? t.border : t.accent, alignItems: "center", justifyContent: "center",
          borderBottomWidth: pressed ? 2 : 6, borderBottomColor: "rgba(0,0,0,0.22)" })}>
        <Text style={{ fontSize: 20, fontWeight: "800", color: locked ? t.muted : t.card }}>{node.mode === "review" ? "↻" : "»"}</Text>
      </Pressable>
      <Text style={{ fontSize: 12, color: locked ? t.muted : t.text }}>{node.mode === "review" ? "Повторение темы" : "Проверка темы"}</Text>
    </View>
  );
}
