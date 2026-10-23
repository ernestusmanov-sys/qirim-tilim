import NetInfo from "@react-native-community/netinfo";
import { localDay } from "@qirim/srs";
import { useSQLiteContext } from "expo-sqlite";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, OfflineError } from "./api";
import { deriveState, LearnerState, PendingEvent, PullState, Snapshot } from "./course";
import { kvGet, kvSet } from "./db";
import { enqueue, NewEvent, syncAll } from "./sync";
import { APP_VERSION, checkUpdate, UpdateInfo } from "./version";

interface Data {
  /** Последний скачанный релиз курса; null — курс ещё не скачан. */
  snapshot: Snapshot | null;
  state: LearnerState | null;
  pending: number;
  syncing: boolean;
  syncError: string | null;
  lastSync: string | null;
  update: UpdateInfo | null;
  dictionaryWords: number;
  /** Сколько частей урока пройдено (мини-уроки, `21-learning-redesign.md`) — хранится только на телефоне. */
  partsDone: Record<string, number>;
  markPart(lessonId: string, done: number): Promise<void>;
  /** Снимок нужной версии (урок доходится на релизе, где начат — решение 10). */
  release(version: number): Promise<Snapshot | null>;
  /** Записать действие ученика (одно или несколько): в очередь и сразу в состояние экранов. */
  record(event: NewEvent | NewEvent[]): Promise<void>;
  sync(): Promise<void>;
}

const Ctx = createContext<Data | null>(null);

/**
 * Данные приложения для всех экранов. Источник — база на устройстве: последний релиз, словарь, очередь
 * событий и состояние с сервера. Синхронизация — при запуске, по возвращении сети и по запросу.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [state, setState] = useState<LearnerState | null>(null);
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [dictionaryWords, setWords] = useState(0);
  const [partsDone, setPartsDone] = useState<Record<string, number>>({});
  const busy = useRef(false);
  /** Разобранные релизы по версии: снимок курса — больше мегабайта, разбирать его на каждый ответ нельзя. */
  const releases = useRef(new Map<number, Snapshot>());

  const parsed = useCallback(async (version: number) => {
    const cached = releases.current.get(version);
    if (cached) return cached;
    const r = await db.getFirstAsync<{ snapshot: string }>("SELECT snapshot FROM releases WHERE version = ?", version);
    if (!r) return null;
    const snap = JSON.parse(r.snapshot) as Snapshot;
    releases.current.set(version, snap);
    return snap;
  }, [db]);

  /** Состояние ученика — после каждого действия: очередь событий и то, что пришло с сервера. Курс не трогает. */
  const reloadState = useCallback(async () => {
    const pulled = await kvGet<PullState>(db, "pull_state");
    const rows = await db.getAllAsync<{ body: string }>("SELECT body FROM outbox ORDER BY seq");
    const events = rows.map((x) => JSON.parse(x.body) as PendingEvent);
    const tz = (events.filter((e) => e.kind === "setting" && e.field === "time_zone").pop()?.value as string | undefined)
      ?? pulled?.settings.time_zone ?? "Europe/Simferopol";
    setState(deriveState(pulled, events, (iso) => localDay(iso, tz)));
    setPending(rows.length);
  }, [db]);

  /** Всё сразу — при запуске и после синхронизации. Снимок меняется, только если пришёл новый релиз. */
  const reload = useCallback(async () => {
    const v = await db.getFirstAsync<{ version: number }>("SELECT version FROM releases ORDER BY version DESC LIMIT 1");
    const snap = v ? await parsed(v.version) : null;
    setSnapshot((cur) => (cur && snap && cur.version === snap.version ? cur : snap));
    await reloadState();
    setLastSync((await kvGet<{ at: string }>(db, "last_sync"))?.at ?? null);
    setWords((await db.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM dictionary"))?.n ?? 0);
    setPartsDone((await kvGet<Record<string, number>>(db, "lesson_parts")) ?? {});
  }, [db, parsed, reloadState]);

  const sync = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    setSyncError(null);
    try {
      const u = await checkUpdate().catch(() => null);
      setUpdate(u);
      if (u?.required) {
        setSyncError("Эта версия приложения устарела — обновите его, чтобы синхронизировать занятия. Пока занятия сохраняются на телефоне.");
        return;
      }
      await syncAll(db, APP_VERSION, reload);
    } catch (e) {
      setSyncError(e instanceof OfflineError ? "Нет сети — занятия сохраняются на телефоне и уйдут при подключении."
        : e instanceof ApiError ? e.message : "Не удалось синхронизировать");
    } finally {
      await reload();
      setSyncing(false);
      busy.current = false;
    }
  }, [db, reload]);

  useEffect(() => {
    void reload().then(sync);
    let was = true;
    return NetInfo.addEventListener((s) => {
      const online = !!s.isConnected && s.isInternetReachable !== false;
      if (online && !was) void sync();
      was = online;
    });
  }, [reload, sync]);

  const value = useMemo<Data>(() => ({
    snapshot, state, pending, syncing, syncError, lastSync, update, dictionaryWords, partsDone, sync,
    async markPart(lessonId, done) {
      const cur = (await kvGet<Record<string, number>>(db, "lesson_parts")) ?? {};
      if ((cur[lessonId] ?? 0) >= done) return;
      const next = { ...cur, [lessonId]: done };
      await kvSet(db, "lesson_parts", next);
      setPartsDone(next);
    },
    release: parsed,
    async record(event) {
      for (const e of Array.isArray(event) ? event : [event]) await enqueue(db, e);
      await reloadState();
    },
  }), [snapshot, state, pending, syncing, syncError, lastSync, update, dictionaryWords, partsDone, sync, db, parsed, reloadState]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): Data {
  const d = useContext(Ctx);
  if (!d) throw new Error("useData — только внутри DataProvider");
  return d;
}
