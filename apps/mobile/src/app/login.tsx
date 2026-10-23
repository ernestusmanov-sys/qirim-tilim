import { router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, View } from "react-native";
import { Text } from "@/ui/text";
import { SafeAreaView } from "react-native-safe-area-context";
import { ALLOW_HTTP, ApiError, OfflineError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Body, Button, Card, Field, Notice, Title } from "@/ui/kit";
import { useTheme } from "@/ui/theme";

/** Вход и регистрация ученика (раздел 50 ТЗ). Вход нужен один раз с сетью — дальше приложение работает и без неё. */
export default function Login() {
  const t = useTheme();
  const session = useSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [url, setUrl] = useState(session.apiUrl);

  async function submit() {
    setError(null);
    if (!email.includes("@")) return setError("Введите адрес почты");
    if (mode === "register" && password.length < 8) return setError("Пароль — не короче 8 знаков");
    setBusy(true);
    try {
      if (url !== session.apiUrl) await session.setApiUrl(url);
      await session.signIn(mode, { email: email.trim(), password, ...(mode === "register" && name.trim() && { display_name: name.trim() }) });
      router.replace("/");
    } catch (e) {
      setError(e instanceof OfflineError ? "Нет связи с сервером. Для первого входа нужен интернет."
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
            <Body muted>Крымскотатарский язык с нуля</Body>
          </View>
          <Card>
            <Title>{mode === "login" ? "Вход" : "Регистрация"}</Title>
            {mode === "register" && <Field label="Как к вам обращаться" value={name} onChangeText={setName} autoComplete="name" />}
            <Field label="Почта" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
            <Field label="Пароль" value={password} onChangeText={setPassword} secureTextEntry
              autoComplete={mode === "login" ? "password" : "new-password"} />
            {error && <Notice kind="error">{error}</Notice>}
            <Button title={mode === "login" ? "Войти" : "Создать аккаунт"} onPress={submit} busy={busy} />
            <Button kind="plain" title={mode === "login" ? "Нет аккаунта? Регистрация" : "Уже есть аккаунт? Вход"}
              onPress={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }} />
          </Card>
          <Button kind="plain" title={advanced ? "Скрыть" : "Адрес сервера"} onPress={() => setAdvanced(!advanced)} />
          {advanced && (
            <Card>
              <Field label="Адрес API" value={url} onChangeText={setUrl} autoCapitalize="none" keyboardType="url" />
              <Notice>{ALLOW_HTTP ? "Тестовая сборка: эмулятор видит компьютер как http://10.0.2.2:3000." : "Только https://"}</Notice>
            </Card>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
