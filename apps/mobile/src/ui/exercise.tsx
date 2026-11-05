import { grade, Grade, Presented, Response } from "@qirim/answer-check";
import { ReactNode, useMemo, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "./text";
import { getBaseUrl } from "@/lib/api";
import type { SnapshotExercise } from "@/lib/course";
import { Body, Button } from "./kit";
import { useTheme } from "./theme";

/** Задания с вариантами ответа: проверяются по нажатию на вариант. */
const INSTANT = new Set(["choose_translation", "choose_word", "choose_form", "reading_question"]);

/**
 * Упражнение из снимка релиза: задание, ответ ученика, проверка на телефоне без сети тем же кодом,
 * что в предпросмотре автора (`packages/answer-check`). Результат — не «да/нет», а что именно
 * (разделы 19–20 ТЗ): верно, другой допустимый вариант, опечатка, не та форма, неверно.
 */
export function ExerciseView({ exercise, onGraded, hideResult, above, promptNode }: {
  exercise: SnapshotExercise;
  /** instant — задание с вариантами: проверено сразу по нажатию, без кнопки «Проверить» (владелец 2026-11-05). */
  onGraded(result: Grade, response: Response, responseMs: number, answerText: string | null, instant: boolean): void;
  /** Результат показывает сам экран урока — плашкой снизу, кнопка «Проверить» — внизу экрана (`ui/session.tsx`). */
  hideResult?: boolean;
  /** Над заголовком задания — плашка «Новое слово». */
  above?: ReactNode;
  /** Вместо подсказки задания — карточка нового слова с переводом (макет «2 · Новое слово в задании»). */
  promptNode?: ReactNode;
}) {
  const t = useTheme();
  const started = useRef(Date.now());
  const [response, setResponse] = useState<Response>({});
  const [result, setResult] = useState<Grade | null>(null);
  const presented = useMemo<Presented>(() => ({ ...exercise, type: exercise.type as Presented["type"], problems: [], trains: exercise.trains ?? [] }), [exercise]);
  const task = exercise.task as Record<string, unknown>;
  const locked = !!result;
  const instant = INSTANT.has(exercise.type);

  function check(r: Response = response) {
    const g = grade(presented, r);
    if (g.outcome === "empty") { setResult(null); return; }
    setResult(g);
    const text = r.answer ?? r.choice ?? (r.answers ? r.answers.join(" | ") : null);
    onGraded(g, r, Date.now() - started.current, text, instant);
  }

  // Вариант ответа — проверка сразу по нажатию: зелёный — верно, красный — нет (и верный — зелёным).
  const options = (items: string[]) => (
    <View style={{ gap: 8 }}>
      {items.map((o) => (
        <Choice key={o} label={o} selected={response.choice === o} disabled={locked}
          state={!result ? undefined : o === result.expected ? "right" : o === response.choice ? "wrong" : undefined}
          onPress={() => { const r = { choice: o }; setResponse(r); check(r); }} />
      ))}
    </View>
  );
  const input = (placeholder: string) => (
    <TextInput value={response.answer ?? ""} editable={!locked} onChangeText={(answer) => setResponse({ ...response, answer })}
      placeholder={placeholder} placeholderTextColor={t.muted} autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => check()}
      style={[s.input, { color: t.text, borderColor: t.primary, backgroundColor: t.card }]} />
  );
  const prompt = (p: unknown) => {
    if (promptNode) return promptNode;
    const x = (p ?? {}) as { kt?: string; ru?: string; media_id?: string };
    if (x.media_id) return <Image source={{ uri: `${getBaseUrl()}/media/${x.media_id}` }} style={s.image} resizeMode="contain" />;
    return (
      <View style={[s.card, { backgroundColor: t.card, borderColor: t.border }]}>
        <Text style={[x.kt ? s.kt : s.ru, { color: t.text }]}>{x.kt ?? x.ru ?? ""}</Text>
      </View>
    );
  };

  let body: ReactNode;
  let hint = "";
  switch (exercise.type) {
    case "choose_translation":
    case "choose_word":
      hint = exercise.type === "choose_word" ? "Выберите слово" : task.direction === "kt_to_ru" ? "Выберите перевод" : "Выберите слово";
      body = <>{prompt(task.prompt)}{options(task.options as string[])}</>;
      break;
    case "choose_form":
      hint = String(task.prompt_ru ?? "Выберите форму");
      body = <><Text style={[s.ru, { color: t.text }]}>{String(task.sentence)}</Text>{options(task.options as string[])}</>;
      break;
    case "reading_question":
      hint = "Прочитайте и ответьте";
      body = <><Body>{String(task.text)}</Body><Text style={[s.ru, { color: t.text }]}>{String(task.question)}</Text>{options(task.options as string[])}</>;
      break;
    case "type_answer":
      hint = task.direction === "kt_to_ru" ? "Напишите перевод" : "Напишите по-крымскотатарски";
      body = <>{prompt(task.prompt)}{input("Ответ")}</>;
      break;
    case "transform":
      hint = String(task.prompt_ru ?? "Измените форму");
      body = <><Text style={[s.kt, { color: t.text }]}>{String(task.source_form)}</Text>{input("Ответ")}</>;
      break;
    case "translate":
      hint = task.direction === "kt_to_ru" ? "Переведите на русский" : "Переведите на крымскотатарский";
      body = <><Text style={[s.ru, { color: t.text }]}>{String(task.source)}</Text>{input("Перевод")}</>;
      break;
    case "free_response":
      hint = "Ответ проверит преподаватель";
      body = <><Body>{String(task.prompt)}</Body>
        <TextInput value={response.answer ?? ""} editable={!locked} multiline onChangeText={(answer) => setResponse({ answer })}
          style={[s.input, { minHeight: 120, textAlignVertical: "top", color: t.text, borderColor: t.primary, backgroundColor: t.card }]} /></>;
      break;
    case "assemble":
      hint = task.unit === "word" ? "Соберите перевод" : "Соберите слово";
      body = <Assemble units={task.units as string[]} words={task.unit === "word"} prompt={prompt(task.prompt)} disabled={locked}
        onChange={(answer) => setResponse({ answer })} />;
      break;
    case "match":
      hint = "Соедините пары";
      body = <Match left={task.left as string[]} right={task.right as string[]} disabled={locked}
        onChange={(pairs) => setResponse({ pairs })} />;
      break;
    case "find_error":
      hint = "Нажмите на слово с ошибкой";
      body = <FindError tokens={task.tokens as string[]} disabled={locked} value={response}
        onChange={(r) => setResponse(r)} />;
      break;
    case "fill_blanks":
      hint = String(task.prompt_ru ?? "Вставьте слова");
      body = <FillBlanks text={String(task.text)} blank={String(task.blank)} count={Number(task.count)} disabled={locked}
        onChange={(answers) => setResponse({ answers })} />;
      break;
    default:
      body = <Body muted>Это упражнение пока не поддерживается — обновите приложение.</Body>;
  }

  return (
    <View style={{ gap: 14, flexGrow: 1 }}>
      {above}
      <Text style={[s.heading, { color: t.text }]}>{exercise.title || hint}</Text>
      {body}
      {hideResult && <View style={{ flex: 1, minHeight: 12 }} />}
      {result ? (!hideResult && <ResultBanner result={result} />)
        : !instant && <Button title={hideResult ? "ПРОВЕРИТЬ" : "Проверить"} onPress={() => check()} />}
    </View>
  );
}

function Choice({ label, selected, state, disabled, onPress }: {
  label: string; selected: boolean; state?: "right" | "wrong"; disabled: boolean; onPress(): void;
}) {
  const t = useTheme();
  const border = state === "right" ? t.ok : state === "wrong" ? t.danger : selected ? t.primary : t.border;
  const bg = state === "right" ? t.okSoft : state === "wrong" ? t.dangerSoft : selected ? t.primarySoft : t.card;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} disabled={disabled}
      style={[s.option, { borderColor: border, backgroundColor: bg, borderWidth: 1.5, borderBottomWidth: 3, flexDirection: "row", justifyContent: "space-between" }]}>
      <Text style={{ fontSize: 17, color: t.text, fontWeight: selected ? "600" : "400" }}>{label}</Text>
      {selected && !state && <Text style={{ fontSize: 17, color: t.primary }}>✓</Text>}
    </Pressable>
  );
}

/** «Собери слово» — плитки букв; «Собери фразу» (`words`) — плитки слов, собранные через пробел, любую можно убрать нажатием. */
function Assemble({ units, words, prompt, disabled, onChange }: { units: string[]; words?: boolean; prompt: ReactNode; disabled: boolean; onChange(a: string): void }) {
  const t = useTheme();
  const [picked, setPicked] = useState<number[]>([]);
  const sep = words ? " " : "";
  const set = (p: number[]) => { setPicked(p); onChange(p.map((i) => units[i]).join(sep)); };
  return (
    <View style={{ gap: 12 }}>
      {prompt}
      {words ? (
        <View style={[s.wrap, { minHeight: 96, borderTopWidth: 1, borderBottomWidth: 1, borderColor: t.border, paddingVertical: 10, alignContent: "flex-start" }]}>
          {picked.map((i) => (
            <Pressable key={i} disabled={disabled} onPress={() => set(picked.filter((x) => x !== i))}
              style={[s.tile, { borderColor: t.border, backgroundColor: t.card, borderBottomWidth: 3 }]}>
              <Text style={{ fontSize: 18, fontWeight: "600", color: t.text }}>{units[i]}</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <Pressable onPress={() => !disabled && set(picked.slice(0, -1))}
          style={[s.input, { borderColor: t.primary, backgroundColor: t.card, justifyContent: "center" }]}>
          <Text style={[s.kt, { color: t.text }]}>{picked.map((i) => units[i]).join("") || " "}</Text>
        </Pressable>
      )}
      <View style={s.wrap}>
        {units.map((u, i) => (
          <Pressable key={i} disabled={disabled || picked.includes(i)} onPress={() => set([...picked, i])}
            style={[s.tile, { borderColor: t.border, backgroundColor: picked.includes(i) ? t.border : t.card, borderBottomWidth: 3 }]}>
            <Text style={{ fontSize: 18, fontWeight: "600", color: picked.includes(i) ? "transparent" : t.text }}>{u}</Text>
          </Pressable>
        ))}
      </View>
      <Body muted>{words ? "Нажмите на слово наверху, чтобы убрать его." : "Нажмите на поле, чтобы убрать последнюю букву."}</Body>
    </View>
  );
}

function Match({ left, right, disabled, onChange }: { left: string[]; right: string[]; disabled: boolean; onChange(p: Array<[string, string]>): void }) {
  const t = useTheme();
  const [pairs, setPairs] = useState<Array<[string, string]>>([]);
  const [active, setActive] = useState<string | null>(null);
  const pairOf = (l: string) => pairs.find((p) => p[0] === l)?.[1];
  const usedRight = new Set(pairs.map((p) => p[1]));
  const pick = (r: string) => {
    if (!active) return;
    const next = [...pairs.filter((p) => p[0] !== active && p[1] !== r), [active, r] as [string, string]];
    setPairs(next);
    setActive(null);
    onChange(next);
  };
  return (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <View style={{ flex: 1, gap: 8 }}>
        {left.map((l) => (
          <Pressable key={l} disabled={disabled} onPress={() => setActive(l)}
            style={[s.option, { borderColor: active === l ? t.primary : t.border, backgroundColor: t.card, borderWidth: active === l ? 2 : 1 }]}>
            <Text style={{ fontSize: 16, color: t.text, fontWeight: "600" }}>{l}</Text>
            {pairOf(l) && <Text style={{ fontSize: 13, color: t.muted }}>→ {pairOf(l)}</Text>}
          </Pressable>
        ))}
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        {right.map((r) => (
          <Pressable key={r} disabled={disabled || !active} onPress={() => pick(r)}
            style={[s.option, { borderColor: t.border, backgroundColor: t.card, opacity: usedRight.has(r) ? 0.45 : 1 }]}>
            <Text style={{ fontSize: 16, color: t.text }}>{r}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function FindError({ tokens, disabled, value, onChange }: { tokens: string[]; disabled: boolean; value: Response; onChange(r: Response): void }) {
  const t = useTheme();
  return (
    <View style={{ gap: 12 }}>
      <View style={s.wrap}>
        {tokens.map((w, i) => (
          <Pressable key={i} disabled={disabled} onPress={() => onChange({ ...value, index: i })}
            style={[s.tile, { borderColor: value.index === i ? t.primary : t.border, borderWidth: value.index === i ? 2 : 1, backgroundColor: t.card }]}>
            <Text style={{ fontSize: 17, color: t.text }}>{w}</Text>
          </Pressable>
        ))}
      </View>
      {value.index !== undefined && (
        <TextInput value={value.answer ?? ""} editable={!disabled} onChangeText={(answer) => onChange({ ...value, answer })}
          placeholder="Как правильно (можно не писать)" placeholderTextColor={t.muted} autoCapitalize="none"
          style={[s.input, { color: t.text, borderColor: t.border, backgroundColor: t.card }]} />
      )}
    </View>
  );
}

function FillBlanks({ text, blank, count, disabled, onChange }: { text: string; blank: string; count: number; disabled: boolean; onChange(a: string[]): void }) {
  const t = useTheme();
  const [answers, setAnswers] = useState<string[]>(Array(count).fill(""));
  const parts = text.split(blank);
  return (
    <View style={{ gap: 10 }}>
      {parts.map((p, i) => (
        <View key={i} style={{ gap: 6 }}>
          {!!p.trim() && <Text style={[s.ru, { color: t.text }]}>{p.trim()}</Text>}
          {i < count && (
            <TextInput value={answers[i]} editable={!disabled} autoCapitalize="none" autoCorrect={false}
              onChangeText={(v) => { const next = [...answers]; next[i] = v; setAnswers(next); onChange(next); }}
              placeholder={`Пропуск ${i + 1}`} placeholderTextColor={t.muted}
              style={[s.input, { color: t.text, borderColor: t.primary, backgroundColor: t.card }]} />
          )}
        </View>
      ))}
    </View>
  );
}

/** Что ученик видит после проверки. Опечатка засчитывается наполовину (решение 11) — так и написано. */
export function ResultBanner({ result }: { result: Grade }) {
  const t = useTheme();
  const map: Record<string, { title: string; tone: "ok" | "warn" | "bad" }> = {
    primary: { title: "Верно", tone: "ok" },
    accepted: { title: "Верно — это тоже правильный вариант", tone: "ok" },
    typo_tolerant: { title: "Почти: опечатка", tone: "warn" },
    partial: { title: "Частично верно", tone: "warn" },
    wrong_form: { title: "Не та форма", tone: "bad" },
    rejected: { title: "Неверно", tone: "bad" },
    submitted: { title: "Ответ сохранён для преподавателя", tone: "ok" },
  };
  const m = map[result.outcome] ?? { title: "Неверно", tone: "bad" as const };
  const color = m.tone === "ok" ? t.ok : m.tone === "warn" ? t.accent : t.danger;
  const showExpected = result.expected && result.outcome !== "primary";
  return (
    <View style={[s.result, { borderColor: color }]}>
      <Text style={{ fontSize: 17, fontWeight: "700", color }}>{m.title}</Text>
      {showExpected && <Text style={{ fontSize: 16, color: t.text }}>Правильно: <Text style={{ fontWeight: "700" }}>{result.expected}</Text></Text>}
      {!!result.hint && <Text style={{ fontSize: 15, color: t.muted }}>{result.hint}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  heading: { fontSize: 20, fontWeight: "700", lineHeight: 26 },
  card: { borderWidth: 1, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14 },
  kt: { fontSize: 28, fontWeight: "700" },
  ru: { fontSize: 20, fontWeight: "600" },
  input: { minHeight: 52, borderWidth: 2, borderRadius: 12, paddingHorizontal: 14, fontSize: 18 },
  option: { borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: { borderWidth: 1, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14 },
  image: { width: "100%", height: 180, borderRadius: 12 },
  result: { borderWidth: 2, borderRadius: 12, padding: 12, gap: 4 },
});
