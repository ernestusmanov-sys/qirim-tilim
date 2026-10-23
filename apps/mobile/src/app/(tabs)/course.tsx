import { router } from "expo-router";
import { ComponentRef, useMemo, useRef } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Text } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { flatten, lessonStatuses } from "@/lib/course";
import { useData } from "@/lib/data";
import { buildPath, currentNode, PartNode, PathTopic, TopicNode } from "@/lib/path";
import { Body, Button, column, Notice, Title } from "@/ui/kit";
import { GoalRing } from "@/ui/ring";
import { useTheme } from "@/ui/theme";

/** Сдвиг кружков пути влево-вправо — «змейка», как на макете. */
const WAVE = [0, 46, 22, -22, -46, -22, 22, 46];

/**
 * «Учёба»: путь из мини-уроков по темам (`21-learning-redesign.md`, макет «1 · Путь», решения владельца 2026-10-23).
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
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrolledTo = useRef<string | null>(null);

  if (!snapshot) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <ScrollView contentContainerStyle={[{ padding: 20, gap: 14 }, column]}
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

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
      <View style={[{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 10, gap: 12 }, column]}>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Text style={{ color: t.accent, fontWeight: "800", fontSize: 15 }}>Серия {xp?.streak ?? 0}</Text>
          <Text style={{ color: t.primary, fontWeight: "800", fontSize: 15, fontVariant: ["tabular-nums"] }}>{xp?.total ?? 0} XP</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} accessibilityLabel={`Цель дня: ${xp?.today ?? 0} из ${xp?.daily_goal ?? 20} XP`}>
          <Text style={{ color: t.muted, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{xp?.today ?? 0} / {xp?.daily_goal ?? 20}</Text>
          <GoalRing value={(xp?.today ?? 0) / Math.max(xp?.daily_goal ?? 20, 1)} />
        </View>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={[{ paddingHorizontal: 20, paddingBottom: 32, gap: 22 }, column]}
        refreshControl={<RefreshControl refreshing={data.syncing} onRefresh={data.sync} colors={[t.primary]} />}>
        {shown.map((tp, i) => (
          <View key={tp.key} onLayout={(e) => {
            // Прокрутить к теме с текущим уроком — один раз на урок, чтобы «Начать» было на экране.
            if (i !== curTopic || !cur || scrolledTo.current === `${cur.lessonId}:${cur.part}`) return;
            scrolledTo.current = `${cur.lessonId}:${cur.part}`;
            scroll.current?.scrollTo({ y: Math.max(e.nativeEvent.layout.y - 12, 0), animated: false });
          }}>
            <TopicPath topic={tp} onPart={openPart} />
          </View>
        ))}
        {shown.length < path.length && <Body muted>Дальше — ещё {path.length - shown.length} тем. Они откроются по ходу.</Body>}
        {data.syncError && <Notice>{data.syncError}</Notice>}
      </ScrollView>
    </SafeAreaView>
  );
}

function TopicPath({ topic, onPart }: { topic: PathTopic; onPart(n: PartNode): void }) {
  const t = useTheme();
  const n = Number(topic.key.split("-")[2]) + 1;
  return (
    <View style={{ gap: 16 }}>
      <View style={{ backgroundColor: t.primary, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.onPrimary, opacity: 0.85, fontSize: 12 }}>{topic.section} · тема {n}</Text>
          <Text style={{ color: t.onPrimary, fontSize: 17, fontWeight: "700" }}>{topic.title}</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/words/[key]", params: { key: topic.key } })}
          style={{ borderWidth: 1, borderColor: t.onPrimary, borderRadius: 8, paddingVertical: 5, paddingHorizontal: 8 }}>
          <Text style={{ color: t.onPrimary, fontSize: 12, fontWeight: "600" }}>Слова темы</Text>
        </Pressable>
      </View>
      <View style={{ alignItems: "center", gap: 14 }}>
        {topic.nodes.map((node, i) => node.kind === "part"
          ? <PartCircle key={`${node.lessonId}:${node.part}`} node={node} n={i + 1} shift={WAVE[i % WAVE.length]} onPress={() => onPart(node)} />
          : <TopicCircle key="topic" node={node} shift={WAVE[i % WAVE.length]} topicKey={topic.key} />)}
      </View>
    </View>
  );
}

/** Кружок мини-урока: пройден ✓ (зелёный), текущий (крупный, «Начать»), закрыт (серый). */
function PartCircle({ node, n, shift, onPress }: { node: PartNode; n: number; shift: number; onPress(): void }) {
  const t = useTheme();
  const cur = node.state === "current";
  const locked = node.state === "locked";
  const bg = node.state === "done" ? t.ok : locked ? t.lock : t.primary;
  const w = cur ? 64 : 52;
  const h = cur ? 58 : 48;
  const label = `${node.lessonTitle}${node.total > 1 ? `, часть ${node.part + 1} из ${node.total}` : ""}`;
  const circle = (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: locked }}
      disabled={locked} onPress={onPress}
      style={({ pressed }) => ({ width: w, height: h, borderRadius: w / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center",
        borderBottomWidth: pressed ? 2 : 5, borderBottomColor: "rgba(0,0,0,0.25)", marginTop: pressed ? 3 : 0 })}>
      <Text style={{ fontSize: 18, fontWeight: "800", color: locked ? t.muted : cur ? t.onPrimary : t.card }}>
        {node.state === "done" ? "✓" : n}
      </Text>
    </Pressable>
  );
  return (
    <View style={{ transform: [{ translateX: shift }], alignItems: "center", gap: 8 }}>
      {cur && (
        <View style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 10 }}>
          <Text style={{ color: t.primary, fontWeight: "700", fontSize: 13 }}>Начать</Text>
        </View>
      )}
      {cur ? <View style={{ borderWidth: 4, borderColor: t.primarySoft, borderRadius: 44, padding: 4 }}>{circle}</View> : circle}
    </View>
  );
}

/** Квадрат в конце темы: «Проверка темы» (»), «Повторение темы» (↻) или закрыт. */
function TopicCircle({ node, shift, topicKey }: { node: TopicNode; shift: number; topicKey: string }) {
  const t = useTheme();
  const locked = node.mode === "locked";
  const title = node.mode === "review" ? "Повторение темы" : "Проверка темы";
  return (
    <View style={{ transform: [{ translateX: shift }], alignItems: "center", gap: 4 }}>
      <Pressable accessibilityRole="button" disabled={locked} accessibilityLabel={title}
        onPress={() => router.push({ pathname: "/topic/[key]", params: { key: topicKey, mode: node.mode } })}
        style={({ pressed }) => ({ width: 52, height: 48, borderRadius: 14, backgroundColor: locked ? t.lock : t.accent, alignItems: "center", justifyContent: "center",
          borderBottomWidth: pressed ? 2 : 5, borderBottomColor: "rgba(0,0,0,0.25)", marginTop: pressed ? 3 : 0 })}>
        <Text style={{ fontSize: 20, fontWeight: "800", color: locked ? t.muted : t.card }}>{node.mode === "review" ? "↻" : "»"}</Text>
      </Pressable>
      {!locked && <Text style={{ fontSize: 12, color: t.muted }}>{title}</Text>}
    </View>
  );
}
