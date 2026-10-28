import { shuffle } from "@qirim/answer-check";
import { router } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Text } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { findLesson } from "@/lib/course";
import { useData } from "@/lib/data";
import type { DictWord } from "@/lib/dictionary";
import { phraseTilesExercise, taughtPhrases, phraseTokens, snapshotWords, Step } from "@/lib/engine";
import { pickTrainer, ReviewItem, Segment, segmentOf, Trainer, trainerExercise } from "@/lib/review";
import { Body, Button, column, Title } from "@/ui/kit";
import { SessionPlayer, SessionStats } from "@/ui/session";
import { Summary } from "@/ui/summary";
import { useTheme } from "@/ui/theme";

const TRAINERS: Array<{ id: Exclude<Trainer, "mixed">; title: string; icon: string; sub: string }> = [
  { id: "kt_ru", title: "Слово — перевод", icon: "А→Я", sub: "выбрать перевод" },
  { id: "ru_kt", title: "Перевод — слово", icon: "Я→А", sub: "выбрать слово" },
  { id: "letters", title: "Собери слово", icon: "а·гъ", sub: "по буквам" },
  { id: "phrases", title: "Собери фразу", icon: "≡", sub: "из пройденных уроков" },
];
const SEGMENTS: Array<{ id: Segment; title: string }> = [{ id: "new", title: "Новые" }, { id: "learning", title: "Учу" }, { id: "learned", title: "Выучено" }];

/** Слова пакета по id значений — пачками, чтобы запрос не разрастался. */
async function wordsForSenses(db: ReturnType<typeof useSQLiteContext>, ids: string[]): Promise<DictWord[]> {
  const out: DictWord[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    const part = ids.slice(i, i + 40);
    const rows = await db.getAllAsync<{ data: string }>(
      `SELECT data FROM dictionary WHERE ${part.map(() => "instr(data, ?) > 0").join(" OR ")}`, ...part.map((id) => `"id":"${id}"`));
    out.push(...rows.map((r) => JSON.parse(r.data) as DictWord));
  }
  return out;
}

/**
 * «Мои слова» (как в LinguaLeo, решение владельца 2026-10-23): слова из пройденных уроков и добавленные
 * кнопкой «Учить» — новые, учу, выучено; тренажёры на тех же интервалах SM-2. «Смешанная» — прежнее
 * повторение по сроку.
 */
export default function MyWords() {
  const t = useTheme();
  const db = useSQLiteContext();
  const data = useData();
  const items = useMemo(() => (data.state?.items ?? []).filter((i) => i.studying), [data.state?.items]);
  const [segment, setSegment] = useState<Segment>("learning");
  const [list, setList] = useState<Array<{ item: ReviewItem; lemma: string; ru: string }>>([]);
  const [session, setSession] = useState<{ steps: Step[]; trainer: Trainer } | null>(null);
  const [result, setResult] = useState<SessionStats | null>(null);
  const [busy, setBusy] = useState<Trainer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const counts = useMemo(() => {
    const c: Record<Segment, number> = { new: 0, learning: 0, learned: 0 };
    for (const i of items) c[segmentOf(i)]++;
    return c;
  }, [items]);
  const due = useMemo(() => pickTrainer(items, "mixed").length, [items]);
  const completedPhrases = useMemo(() => {
    const snap = data.snapshot;
    if (!snap || !data.state) return [];
    return [...data.state.progress].filter(([, s]) => s === "completed")
      .flatMap(([id]) => { const l = findLesson(snap, id); return l ? taughtPhrases(snap, l) : []; });
  }, [data.snapshot, data.state]);

  // Слова уроков известны из курса; словарь (долгий поиск) — только для добавленных кнопкой «Учить».
  const known = useMemo(() => new Map((data.snapshot ? snapshotWords(data.snapshot) : []).map((w) => [w.sense_id, w])), [data.snapshot]);
  // Список выбранной группы: до 100 слов, самые слабые сверху. Пересчёт — только когда меняется сам список.
  const chosen = useMemo(() => items.filter((i) => segmentOf(i) === segment)
    .sort((a, b) => (a.srs_state?.level ?? 0) - (b.srs_state?.level ?? 0)).slice(0, 100), [items, segment]);
  const chosenKey = chosen.map((i) => `${i.sense_id}:${i.srs_state?.level ?? 0}`).join(",");
  useEffect(() => {
    let alive = true;
    const missing = chosen.filter((i) => !known.has(i.sense_id)).map((i) => i.sense_id);
    void (missing.length ? wordsForSenses(db, missing) : Promise.resolve([])).then((words) => {
      if (!alive) return;
      setList(chosen.map((item: ReviewItem) => {
        const k = known.get(item.sense_id);
        if (k) return { item, lemma: k.lemma, ru: k.ru };
        const w = words.find((x) => x.senses.some((s) => s.id === item.sense_id));
        const s = w?.senses.find((x) => x.id === item.sense_id);
        return w ? { item, lemma: w.lemma, ru: s?.translations.find((x) => x.kind === "primary")?.text ?? "" } : null;
      }).filter((x): x is { item: ReviewItem; lemma: string; ru: string } => !!x));
    });
    return () => { alive = false; };
  }, [db, chosenKey, known]);

  async function start(trainer: Trainer) {
    setBusy(trainer);
    setNotice(null);
    try {
      const day = new Date().toISOString().slice(0, 10);
      let steps: Step[] = [];
      if (trainer === "phrases") {
        const extra = completedPhrases.flatMap((p) => phraseTokens(p.kt));
        steps = shuffle(completedPhrases, `${day}:${Date.now()}`).slice(0, 8)
          .map((p, i) => phraseTilesExercise(`phr:${day}:${i}:${p.kt.slice(0, 40)}`, p, extra))
          .filter((e) => !!e).map((exercise) => ({ kind: "exercise" as const, exercise: exercise! }));
      } else {
        const queue = pickTrainer(items, trainer);
        const words = await wordsForSenses(db, queue.map((i) => i.sense_id));
        // Неверные варианты — 40 слов подряд со случайного места: «ORDER BY random()» перебирает весь словарь.
        const offset = Math.floor(Math.random() * Math.max(data.dictionaryWords - 40, 0));
        const pool = [...words, ...(await db.getAllAsync<{ data: string }>("SELECT data FROM dictionary LIMIT 40 OFFSET ?", offset))
          .map((r) => JSON.parse(r.data) as DictWord)];
        steps = queue.map((item) => {
          const w = words.find((x) => x.senses.some((s) => s.id === item.sense_id));
          return w ? trainerExercise(trainer, item, w, pool, day) : null;
        }).filter((e) => !!e).map((exercise) => ({ kind: "exercise" as const, exercise: exercise! }));
      }
      if (!steps.length) {
        setNotice(trainer === "phrases" ? "Фразы появятся после первых пройденных уроков." : "Сейчас тренировать нечего: слов пока нет или для них не получилось собрать задания.");
        return;
      }
      setResult(null);
      setSession({ steps, trainer });
    } finally {
      setBusy(null);
    }
  }

  if (session && result) {
    return <Summary heading="Тренировка закончена" stats={result} button="ГОТОВО" onDone={() => { setSession(null); setResult(null); void data.sync(); }} />;
  }
  if (session) {
    return <SessionPlayer steps={session.steps} requeue source="review" onClose={() => setSession(null)} onFinish={setResult} />;
  }

  const shownList = showAll ? list : list.slice(0, 6);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={["top"]}>
      <ScrollView contentContainerStyle={[{ padding: 20, gap: 14 }, column]}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Title>Мои слова</Title>
          <Text style={{ color: t.primary, backgroundColor: t.primarySoft, fontWeight: "700", fontSize: 13, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, overflow: "hidden" }}>{items.length}</Text>
        </View>

        <View style={{ flexDirection: "row", borderWidth: 1, borderColor: t.border, borderRadius: 10, overflow: "hidden", backgroundColor: t.card }}>
          {SEGMENTS.map((sg) => (
            <Pressable key={sg.id} accessibilityRole="tab" accessibilityState={{ selected: segment === sg.id }} onPress={() => { setSegment(sg.id); setShowAll(false); }}
              style={{ flex: 1, paddingVertical: 7, alignItems: "center", backgroundColor: segment === sg.id ? t.primary : t.card }}>
              <Text style={{ fontSize: 14, color: segment === sg.id ? t.onPrimary : t.text, fontWeight: segment === sg.id ? "700" : "400" }}>{sg.title} {counts[sg.id]}</Text>
            </Pressable>
          ))}
        </View>
        {list.length ? (
          <View style={{ backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14 }}>
            {shownList.map((x, i) => (
              <View key={x.item.sense_id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
                <Text style={{ flex: 1, color: t.text, fontSize: 15 }}><Text style={{ fontWeight: "700", fontSize: 16 }}>{x.lemma}</Text> — {x.ru}</Text>
                <View style={{ flexDirection: "row", gap: 2 }} accessibilityLabel={`уровень ${x.item.srs_state?.level ?? 0} из 5`}>
                  {[1, 2, 3, 4, 5].map((n) => <View key={n} style={{ width: 7, height: 14, borderRadius: 2, backgroundColor: (x.item.srs_state?.level ?? 0) >= n ? t.primary : t.border }} />)}
                </View>
              </View>
            ))}
            {list.length > shownList.length && (
              <Text accessibilityRole="button" onPress={() => setShowAll(true)}
                style={{ color: t.primary, fontWeight: "600", paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.border }}>Показать все: {list.length}</Text>
            )}
          </View>
        ) : <Body muted>{items.length ? "В этой группе пока пусто." : "Слова из пройденных уроков попадут сюда сами. Другие можно добавить из словаря кнопкой «Учить»."}</Body>}
        <Button kind="plain" title="+ Добавить из словаря" onPress={() => router.push("/dictionary")} />

        <Text style={{ fontSize: 20, fontWeight: "700", color: t.text, marginTop: 8 }}>Тренировки</Text>
        <Pressable accessibilityRole="button" onPress={() => void start("mixed")} disabled={!due || !!busy}
          style={({ pressed }) => ({ backgroundColor: due ? t.primary : t.border, borderRadius: 14, padding: 14, gap: 2, opacity: pressed ? 0.8 : 1 })}>
          <Text style={{ color: due ? t.onPrimary : t.muted, fontSize: 16, fontWeight: "700" }}>{busy === "mixed" ? "Собираем…" : "Смешанная"}</Text>
          <Text style={{ color: due ? t.onPrimary : t.muted, opacity: 0.85, fontSize: 13 }}>{due ? `все слова, у которых подошёл срок · ${due}` : "сейчас срок ни у одного слова не подошёл"}</Text>
        </Pressable>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {TRAINERS.map((tr) => (
            <Pressable key={tr.id} accessibilityRole="button" disabled={!!busy} onPress={() => void start(tr.id)}
              style={({ pressed }) => ({ width: "47%", flexGrow: 1, backgroundColor: t.card, borderColor: t.border, borderWidth: 1, borderBottomWidth: 3, borderRadius: 14, padding: 12, gap: 6, opacity: pressed ? 0.7 : 1 })}>
              <View style={{ width: 30, height: 30, borderRadius: 8, backgroundColor: t.accentSoft, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: t.accentText, fontWeight: "700", fontSize: 12 }}>{tr.icon}</Text>
              </View>
              <Text style={{ color: t.text, fontWeight: "700", fontSize: 14 }}>{busy === tr.id ? "Собираем…" : tr.title}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>{tr.sub}</Text>
            </Pressable>
          ))}
        </View>
        {notice && <Body muted>{notice}</Body>}
        <Body muted>Аудирования пока нет: в курсе ещё нет аудио.</Body>
      </ScrollView>
    </SafeAreaView>
  );
}
