import { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, View } from "react-native";
import { DISPLAY, Text } from "./text";
import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { Body, Button, column } from "./kit";
import type { SessionStats } from "./session";
import { useTheme } from "./theme";

const WEEK = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];

/** Итог урока, проверки или тренировки (макет «5 · Итог урока»): XP, точность, время, серия по дням недели, цель дня. */
export function Summary({ heading, subtitle, stats, bonusXp = 0, note, added = 0, button = "ДАЛЬШЕ", onDone }: {
  heading: string; subtitle?: string; stats: SessionStats; bonusXp?: number; note?: string; added?: number; button?: string; onDone(): void;
}) {
  const t = useTheme();
  const xp = useData().state?.xp;
  const pop = useRef(new Animated.Value(0.6)).current;
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (reduce) pop.setValue(1);
      else Animated.spring(pop, { toValue: 1, friction: 4, useNativeDriver: true }).start();
    });
  }, [pop]);
  const accuracy = stats.total ? Math.round((stats.right / stats.total) * 100) : 100;
  const sec = Math.round(stats.ms / 1000);
  const goalMet = !!xp && xp.today >= xp.daily_goal;
  // Дни серии на этой неделе: серия идёт до сегодня, если цель уже выполнена, иначе — до вчера.
  const todayIdx = (new Date().getDay() + 6) % 7;
  const lastDay = goalMet ? todayIdx : todayIdx - 1;
  const filled = (d: number) => !!xp && d <= lastDay && lastDay - d < xp.streak;

  return (
    <SafeAreaView style={[{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14, justifyContent: "center" }, column]}>
      <Animated.Text style={{ fontSize: 28, fontFamily: DISPLAY, color: t.accent, textAlign: "center", transform: [{ scale: pop }] }}>{heading}</Animated.Text>
      {!!subtitle && <Text style={{ textAlign: "center", color: t.muted, fontSize: 15 }}>{subtitle}</Text>}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Stat label="XP" value={`+${stats.xp + bonusXp}`} color={t.accent} />
        <Stat label="ТОЧНО" value={`${accuracy}%`} color={t.ok} />
        <Stat label="ВРЕМЯ" value={`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`} color={t.primary} />
      </View>
      {xp && (
        <View style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <Text style={{ fontWeight: "700", fontSize: 16, color: t.text }}>Серия {xp.streak} {days(xp.streak)}</Text>
            <Text style={{ fontSize: 12, fontWeight: "600", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1, overflow: "hidden",
              color: goalMet ? t.ok : t.accentText, backgroundColor: goalMet ? t.okSoft : t.accentSoft }}>
              {goalMet ? "цель выполнена" : `${xp.today} из ${xp.daily_goal} XP`}
            </Text>
          </View>
          <View style={{ flexDirection: "row" }}>
            {WEEK.map((d, i) => (
              <View key={d} style={{ flex: 1, alignItems: "center", gap: 2 }}>
                <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: filled(i) ? t.accent : t.border }} />
                <Text style={{ fontSize: 11, color: t.muted }}>{d}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
      {added > 0 && (
        <View style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 14, padding: 14, flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={{ fontSize: 15, color: t.text }}>В «Мои слова» добавлено</Text>
          <Text style={{ fontSize: 16, fontWeight: "700", color: t.text }}>{added}</Text>
        </View>
      )}
      {!!note && <Body muted>{note}</Body>}
      <Button title={button} onPress={onDone} />
    </SafeAreaView>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, borderWidth: 2, borderColor: color, borderRadius: 12, overflow: "hidden" }}>
      <Text style={{ backgroundColor: color, color: t.card, textAlign: "center", fontSize: 11, fontWeight: "700", paddingVertical: 2, letterSpacing: 0.5 }}>{label}</Text>
      <Text style={{ textAlign: "center", fontSize: 18, fontWeight: "800", color: t.text, paddingVertical: 8, fontVariant: ["tabular-nums"] }}>{value}</Text>
    </View>
  );
}

export function days(n: number) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "день";
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "дня";
  return "дней";
}
