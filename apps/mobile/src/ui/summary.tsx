import { useEffect, useRef } from "react";
import { AccessibilityInfo, Animated, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useData } from "@/lib/data";
import { Body, Button } from "./kit";
import type { SessionStats } from "./session";
import { useTheme } from "./theme";

/** Итог урока, проверки или тренировки: XP, точность, время, серия и цель дня (`21-learning-redesign.md`). */
export function Summary({ heading, subtitle, stats, bonusXp = 0, note, button = "Дальше", onDone }: {
  heading: string; subtitle?: string; stats: SessionStats; bonusXp?: number; note?: string; button?: string; onDone(): void;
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

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 16, justifyContent: "center" }}>
      <Animated.Text style={{ fontSize: 28, fontWeight: "800", color: t.accent, textAlign: "center", transform: [{ scale: pop }] }}>{heading}</Animated.Text>
      {!!subtitle && <Text style={{ textAlign: "center", color: t.muted, fontSize: 15 }}>{subtitle}</Text>}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Stat label="XP" value={`+${stats.xp + bonusXp}`} color={t.accent} />
        <Stat label="ТОЧНО" value={`${accuracy}%`} color={t.ok} />
        <Stat label="ВРЕМЯ" value={`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`} color={t.primary} />
      </View>
      {xp && (
        <View style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ fontWeight: "700", fontSize: 16, color: t.text }}>Серия {xp.streak} {days(xp.streak)}</Text>
            <Text style={{ color: goalMet ? t.ok : t.muted, fontWeight: "600" }}>{goalMet ? "цель дня выполнена" : `сегодня ${xp.today} из ${xp.daily_goal} XP`}</Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: t.border, overflow: "hidden" }}>
            <View style={{ width: `${Math.min(100, (xp.today / Math.max(xp.daily_goal, 1)) * 100)}%`, height: "100%", backgroundColor: t.accent }} />
          </View>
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
