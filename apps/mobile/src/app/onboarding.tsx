import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { flatten } from "@/lib/course";
import { useData } from "@/lib/data";
import { Body, Button, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** Цели — решение владельца 2026-10-17 (список из плана этапа 6). */
const GOALS = [
  { id: "self", label: "Для себя" },
  { id: "heritage", label: "Вернуть язык семьи" },
  { id: "family", label: "Для детей и семьи" },
  { id: "work_study", label: "Для работы и учёбы" },
];
const LEVELS = [
  { id: "A0", label: "Начинаю с нуля", note: "Начнём с первых слов" },
  { id: "A1", label: "Немного знаю", note: "Начнём с уровня A1; уроки A0 тоже будут открыты" },
];
const DAILY = [
  { xp: 10, label: "10 XP — полурока в день" },
  { xp: 20, label: "20 XP — примерно урок в день" },
  { xp: 30, label: "30 XP — урок и повторение" },
];

/**
 * Первый запуск (раздел 35 ТЗ): цель → уровень → ежедневная цель → первый мини-урок. Выбор интерфейса
 * не показываем — он один, русский. Теста уровня пока нет: «немного знаю» — начать с A1.
 */
export default function Onboarding() {
  const t = useTheme();
  const data = useData();
  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState<string | null>(null);
  const [level, setLevel] = useState<string | null>(null);
  const [daily, setDaily] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Simferopol";
      for (const [field, value] of [["goal", goal], ["start_level", level], ["daily_goal_xp", daily], ["time_zone", tz], ["onboarded", true]] as const) {
        await data.record({ kind: "setting", field, value });
      }
      void data.sync();
      const first = data.snapshot ? flatten(data.snapshot).find((l) => level !== "A1" || l.level === "A1") : null;
      // Курс ещё качается — на вкладку «Курс»: урок откроется оттуда, когда курс скачается.
      router.replace(first ? { pathname: "/lesson/[id]", params: { id: first.id } } : "/course");
    } catch (e) {
      setError(`Не удалось сохранить: ${e instanceof Error ? e.message : String(e)}. Попробуйте ещё раз.`);
    } finally {
      setBusy(false);
    }
  }

  const option = (key: string, label: string, selected: boolean, onPress: () => void, note?: string) => (
    <Pressable key={key} accessibilityRole="radio" accessibilityState={{ selected }} onPress={onPress}
      style={{ borderWidth: selected ? 2 : 1, borderColor: selected ? t.primary : t.border, backgroundColor: t.card, borderRadius: 14, padding: 14, gap: 2 }}>
      <Text style={{ fontSize: 17, color: t.text, fontWeight: selected ? "700" : "400" }}>{label}</Text>
      {note && <Text style={{ fontSize: 13, color: t.muted }}>{note}</Text>}
    </Pressable>
  );

  const steps = [
    { title: "Зачем вам язык?", ready: !!goal, body: GOALS.map((g) => option(g.id, g.label, goal === g.id, () => setGoal(g.id))) },
    { title: "Вы уже знаете язык?", ready: !!level, body: LEVELS.map((l) => option(l.id, l.label, level === l.id, () => setLevel(l.id), l.note)) },
    { title: "Сколько заниматься в день?", ready: true, body: DAILY.map((d) => option(String(d.xp), d.label, daily === d.xp, () => setDaily(d.xp))) },
  ];
  const cur = steps[step];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14, flexGrow: 1 }}>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: t.border, overflow: "hidden" }}>
          <View style={{ width: `${((step + 1) / (steps.length + 1)) * 100}%`, height: "100%", backgroundColor: t.primary }} />
        </View>
        <Body muted>Шаг {step + 1} из {steps.length}</Body>
        <Title>{cur.title}</Title>
        {cur.body}
        <View style={{ flex: 1 }} />
        {error && <Body muted>{error}</Body>}
        <Button title={step < steps.length - 1 ? "Дальше" : "К первому уроку"} disabled={!cur.ready} busy={busy}
          onPress={() => (step < steps.length - 1 ? setStep(step + 1) : void finish())} />
        {step > 0 && <Button kind="plain" title="Назад" onPress={() => setStep(step - 1)} />}
      </ScrollView>
    </SafeAreaView>
  );
}
