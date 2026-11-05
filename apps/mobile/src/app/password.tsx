import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api, ApiError, OfflineError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Body, Button, Card, Field, Notice, Title } from "@/ui/kit";
import { Text } from "@/ui/text";
import { useTheme } from "@/ui/theme";

/**
 * Смена временного пароля (выдан в админке, API 0034). Пока свой пароль не задан, сервер не пускает
 * ни к курсу, ни к синхронизации — поэтому экран сразу после входа.
 */
export default function Password() {
  const t = useTheme();
  const session = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (next.length < 8) return setError("Пароль — не короче 8 знаков");
    if (next !== again) return setError("Пароли не совпадают");
    setBusy(true);
    try {
      await api("/me/password", { method: "POST", body: { current_password: current, new_password: next } });
      await session.passwordChanged();
      router.replace("/");
    } catch (e) {
      setError(e instanceof OfflineError ? "Нет связи с сервером. Нужен интернет."
        : e instanceof ApiError || e instanceof Error ? e.message : "Что-то пошло не так");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <KeyboardAvoidingView behavior="height" style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 20 }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: 6, marginTop: 24 }}>
            <Text style={{ fontSize: 34, fontWeight: "800", color: t.primary }}>Qırım Tilim</Text>
            <Body muted>Вы вошли по временному паролю</Body>
          </View>
          <Card>
            <Title>Задайте свой пароль</Title>
            <Body muted>Временный пароль перестанет действовать. Занятия сохранятся.</Body>
            <Field label="Временный пароль" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" />
            <Field label="Новый пароль" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" />
            <Field label="Ещё раз" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" />
            {error && <Notice kind="error">{error}</Notice>}
            <Button title="Сохранить пароль" onPress={submit} busy={busy} />
            <Button kind="plain" title="Выйти" onPress={() => { void session.signOut({ push: false }).then(() => router.replace("/login")); }} />
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
