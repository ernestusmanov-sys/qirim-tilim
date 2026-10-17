import type { Grade } from "@qirim/answer-check";
import { GradeOutcome, xpForAnswer } from "@qirim/srs";
import { useSQLiteContext } from "expo-sqlite";
import { useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { answerEvents } from "@/lib/answers";
import type { SnapshotExercise } from "@/lib/course";
import { useData } from "@/lib/data";
import type { DictWord } from "@/lib/dictionary";
import { buildExercise, pickSession } from "@/lib/review";
import { ExerciseView } from "@/ui/exercise";
import { Body, Button, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/**
 * Повторение по SRS (раздел 21 ТЗ): слова, у которых подошёл срок, и несколько новых. Задания — из
 * словаря на телефоне; ответы — события для SRS и XP, как в уроке, с пометкой «повторение».
 */
export default function Review() {
  const t = useTheme();
  const db = useSQLiteContext();
  const data = useData();
  const [session, setSession] = useState<SnapshotExercise[] | null>(null);
  const [step, setStep] = useState(0);
  const [answered, setAnswered] = useState(false);
  const [stats, setStats] = useState({ right: 0, xp: 0 });
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);

  const queue = useMemo(() => pickSession(data.state?.items ?? []), [data.state?.items]);

  async function start() {
    setLoading(true);
    try {
      const ids = queue.map((i) => i.sense_id);
      // Слова очереди: значение лежит внутри слова — ищем по id значения в данных пакета.
      const rows = await db.getAllAsync<{ data: string }>(
        `SELECT data FROM dictionary WHERE ${ids.map(() => "instr(data, ?) > 0").join(" OR ")}`, ...ids.map((id) => `"id":"${id}"`));
      const words = rows.map((r) => JSON.parse(r.data) as DictWord);
      const pool = [...words, ...(await db.getAllAsync<{ data: string }>("SELECT data FROM dictionary ORDER BY random() LIMIT 40"))
        .map((r) => JSON.parse(r.data) as DictWord)];
      const day = new Date().toISOString().slice(0, 10);
      const built = queue.map((item) => {
        const w = words.find((x) => x.senses.some((s) => s.id === item.sense_id));
        return w ? buildExercise(item, w, pool, day) : null;
      }).filter((x): x is SnapshotExercise => !!x);
      setEmpty(!built.length);
      setSession(built.length ? built : null);
      setStep(0);
      setAnswered(false);
      setStats({ right: 0, xp: 0 });
    } finally {
      setLoading(false);
    }
  }

  async function onGraded(ex: SnapshotExercise, g: Grade, ms: number, text: string | null) {
    setAnswered(true);
    const events = answerEvents({ exercise: ex, outcome: g.outcome as GradeOutcome, responseMs: ms, answer: text, source: "review" });
    setStats((s) => ({ right: s.right + (g.correct ? 1 : 0), xp: s.xp + events.reduce((a, e) => a + xpForAnswer(e.outcome as GradeOutcome), 0) }));
    for (const e of events) await data.record(e);
  }

  // Сессия закончена.
  if (session && step >= session.length) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14, justifyContent: "center" }} edges={["top"]}>
        <Text style={{ fontSize: 13, letterSpacing: 1, color: t.accent, fontWeight: "700" }}>ПОВТОРЕНИЕ ЗАКОНЧЕНО</Text>
        <Title>Верно {stats.right} из {session.length}</Title>
        <Body>+{stats.xp} XP</Body>
        {data.state && <Body muted>Сегодня {data.state.xp.today} из {data.state.xp.daily_goal} XP</Body>}
        <Button title="Готово" onPress={() => { setSession(null); void data.sync(); }} />
      </SafeAreaView>
    );
  }

  if (session) {
    const ex = session[step];
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
        <View style={{ paddingHorizontal: 20, paddingTop: 8, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text accessibilityRole="button" onPress={() => setSession(null)} style={{ fontSize: 22, color: t.muted }}>✕</Text>
          <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: t.border, overflow: "hidden" }}>
            <View style={{ width: `${(step / session.length) * 100}%`, height: "100%", backgroundColor: t.primary }} />
          </View>
          <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }}>{step + 1} / {session.length}</Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 16, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <ExerciseView key={ex.id} exercise={ex} onGraded={(g, _r, ms, text) => void onGraded(ex, g, ms, text)} />
          <View style={{ flex: 1 }} />
          {answered && <Button title="Дальше" onPress={() => { setStep(step + 1); setAnswered(false); }} />}
        </ScrollView>
      </SafeAreaView>
    );
  }

  const due = queue.filter((i) => i.srs_state.reviews > 0).length;
  const fresh = queue.length - due;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: 20, gap: 14 }} edges={["top"]}>
      <Title>Повторение</Title>
      {queue.length ? (
        <>
          <Body>{due ? `Подошёл срок: ${due}.` : ""}{fresh ? ` Новых: ${fresh}.` : ""}</Body>
          <Body muted>Около {Math.max(1, Math.round(queue.length / 3))} мин.</Body>
          <Button title="Начать" onPress={() => void start()} busy={loading} />
          {empty && <Body muted>Для этих слов не получилось собрать задания — у них пока нет основного перевода в словаре.</Body>}
        </>
      ) : (
        <Body muted>Сейчас повторять нечего. Слова из пройденных уроков и добавленные кнопкой «Учить» появятся здесь, когда подойдёт срок.</Body>
      )}
    </SafeAreaView>
  );
}
