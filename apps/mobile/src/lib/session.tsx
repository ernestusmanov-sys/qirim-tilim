import { useSQLiteContext } from "expo-sqlite";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiUrlProblem, DEFAULT_API_URL, hasSession, setBaseUrl, setSignedOutHandler, signIn, signOut } from "./api";
import { clearLearnerData, kvGet, kvSet } from "./db";
import { pushOutbox } from "./sync";
import { APP_VERSION } from "./version";

type Status = "loading" | "signedOut" | "signedIn";
/** mustChangePassword — вошёл по временному паролю из админки: до смены сервер пускает только к смене пароля. */
interface User { id: string; name: string; mustChangePassword?: boolean }
interface Session {
  status: Status;
  user: User | null;
  apiUrl: string;
  setApiUrl(url: string): Promise<void>;
  signIn(mode: "login" | "register", form: { email: string; password: string; display_name?: string }): Promise<void>;
  signOut(opts?: { push?: boolean }): Promise<void>;
  /** Временный пароль сменён — дальше обычная работа. */
  passwordChanged(): Promise<void>;
}

const Ctx = createContext<Session | null>(null);

/** Вход ученика. Без сети вход живёт, пока жив refresh-токен на устройстве (решение 12: ≥ 24 часа). */
export function SessionProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [apiUrl, setUrl] = useState(DEFAULT_API_URL);

  useEffect(() => {
    (async () => {
      // Сохранённый адрес мог стать недопустимым (http в сборке без QT_ALLOW_HTTP) — тогда адрес сборки.
      const saved = await kvGet<string>(db, "api_url");
      const url = saved && !apiUrlProblem(saved) ? saved : DEFAULT_API_URL;
      if (!apiUrlProblem(url)) setBaseUrl(url);
      setUrl(url);
      const u = await kvGet<User>(db, "user");
      if (u && (await hasSession())) {
        setUser(u);
        setStatus("signedIn");
      } else {
        // Вход пропал (отозван, истёк) — данные прежнего ученика на устройстве не оставляем.
        if (u) await clearLearnerData(db);
        setStatus("signedOut");
      }
    })();
  }, [db]);

  /** Выход: сначала отправить неотправленное (иначе занятия пропадут), затем стереть данные ученика и вход. */
  const out = useCallback(async (opts: { push?: boolean } = {}) => {
    if (opts.push !== false) await pushOutbox(db, APP_VERSION).catch(() => undefined);
    await clearLearnerData(db);
    await signOut();
    setUser(null);
    setStatus("signedOut");
  }, [db]);

  useEffect(() => {
    // Сервер отозвал вход (выход на другом устройстве, удаление аккаунта) — на экран входа.
    // Вход отозван сервером — отправить уже нельзя.
    setSignedOutHandler(() => { void out({ push: false }); });
  }, [out]);

  const value = useMemo<Session>(() => ({
    status, user, apiUrl,
    async setApiUrl(url) {
      const clean = url.trim().replace(/\/+$/, "");
      setBaseUrl(clean);           // недопустимый адрес — ошибка с объяснением
      setUrl(clean);
      await kvSet(db, "api_url", clean);
    },
    async signIn(mode, form) {
      const t = await signIn(mode, form);
      const u: User = { id: t.id, name: t.name, ...(t.must_change_password && { mustChangePassword: true }) };
      // Другой ученик на этом устройстве — очередь и состояние прежнего ему не принадлежат.
      const before = await kvGet<string>(db, "last_user_id");
      if (before && before !== u.id) await clearLearnerData(db);
      await kvSet(db, "last_user_id", u.id);
      await kvSet(db, "user", u);
      setUser(u);
      setStatus("signedIn");
    },
    signOut: out,
    async passwordChanged() {
      if (!user) return;
      const u = { id: user.id, name: user.name };
      await kvSet(db, "user", u);
      setUser(u);
    },
  }), [status, user, apiUrl, db, out]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession — только внутри SessionProvider");
  return s;
}
