import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { api } from "./api";
import { kvGet, kvSet } from "./db";
import { DictWord, SEARCH_FORMAT, searchText } from "./dictionary";

/**
 * Очередь событий и синхронизация (`docs/architecture/04-offline-sync.md`). Каждое действие ученика —
 * событие с client_event_id и временем действия; оно сразу ложится в очередь на устройстве и уходит
 * на сервер, когда есть сеть. Очередь не ограничена (решение 13) и отправляется пачками.
 */

export type EventKind = "answer" | "progress" | "favorite" | "study" | "setting";
export type NewEvent = { kind: EventKind } & Record<string, unknown>;

/** Пачка меньше серверного предела (500), чтобы большой ответ не упирался в медленную сеть. */
export const BATCH = 200;

export async function enqueue(db: SQLiteDatabase, event: NewEvent, now = new Date()) {
  const id = Crypto.randomUUID();
  const body = { ...event, client_event_id: id, occurred_at: now.toISOString() };
  await db.runAsync("INSERT INTO outbox(client_event_id, kind, body, created_at) VALUES (?, ?, ?, ?)",
    id, event.kind, JSON.stringify(body), body.occurred_at);
  return body;
}

export async function pendingCount(db: SQLiteDatabase) {
  return (await db.getFirstAsync<{ n: number }>("SELECT count(*) AS n FROM outbox"))?.n ?? 0;
}

interface PushResult { statuses: Array<{ client_event_id: string | null; status: "accepted" | "duplicate" | "rejected"; reason?: string }> }
export interface Release { release_id: string; version: number; published_at: string; snapshot: unknown }
/** sources — названия источников компактного пакета; слово ссылается на них номерами (DictWord.src). */
export interface DictionaryPackage { version: string; sources?: string[]; words: DictWord[] }

export interface SyncReport { pushed: number; rejected: number; release: number | null; dictionaryWords: number | null; at: string }

/** Отправить очередь. Принятое и дубли удаляются; отклонённое тоже — сервер его не примет никогда. */
export async function pushOutbox(db: SQLiteDatabase, appVersion: string) {
  let pushed = 0;
  let rejected = 0;
  for (;;) {
    const rows = await db.getAllAsync<{ seq: number; client_event_id: string; body: string }>(
      "SELECT seq, client_event_id, body FROM outbox ORDER BY seq LIMIT ?", BATCH);
    if (!rows.length) break;
    const { data } = await api<PushResult>("/sync/push", { method: "POST",
      body: { app_version: appVersion, events: rows.map((r) => JSON.parse(r.body)) } });
    const done = new Set((data?.statuses ?? []).filter((s) => s.client_event_id).map((s) => s.client_event_id as string));
    rejected += (data?.statuses ?? []).filter((s) => s.status === "rejected").length;
    // Событие без статуса (так не бывает, но если) остаётся в очереди до следующей попытки.
    const ids = rows.filter((r) => done.has(r.client_event_id)).map((r) => r.seq);
    if (!ids.length) break;
    await db.runAsync(`DELETE FROM outbox WHERE seq IN (${ids.map(() => "?").join(",")})`, ...ids);
    pushed += ids.length;
    if (rows.length < BATCH) break;
  }
  return { pushed, rejected };
}

/** Последний релиз курса: скачать, если у устройства его нет. Старые версии храним — урок, начатый на них, доходится (решение 10). */
export async function syncRelease(db: SQLiteDatabase): Promise<number | null> {
  const { data } = await api<{ latest: { version: number } | null }>("/learn/course");
  const latest = data?.latest?.version ?? null;
  if (latest === null) return null;
  const have = await db.getFirstAsync("SELECT 1 FROM releases WHERE version = ?", latest);
  if (!have) {
    const { data: r } = await api<Release>(`/learn/releases/${latest}`);
    if (r) {
      await db.runAsync("INSERT OR REPLACE INTO releases(version, release_id, published_at, snapshot) VALUES (?, ?, ?, ?)",
        r.version, r.release_id, r.published_at, JSON.stringify(r.snapshot));
    }
  }
  return latest;
}

/** Слов в одной порции записи словаря (одна транзакция) и в одном INSERT (4 параметра на слово). */
const DICT_CHUNK = 2000;
const ROWS_PER_INSERT = 100;

/** Словарный пакет: версия совпала — сервер ответит 304, ничего не качаем. */
export async function syncDictionary(db: SQLiteDatabase): Promise<number | null> {
  // Поменялся формат поисковой строки — скачать словарь заново, даже если версия та же.
  const format = await kvGet<number>(db, "search_format");
  const current = format === SEARCH_FORMAT ? await kvGet<string>(db, "dictionary_version") : null;
  // Пакет — несколько мегабайт: на мобильной сети ему нужно больше обычных 30 секунд.
  const { data } = await api<DictionaryPackage>("/learn/dictionary",
    { headers: current ? { "If-None-Match": `"${current}"` } : {}, timeoutMs: 180_000 });
  if (!data) return null;
  // Порциями во временную таблицу, затем одна короткая подмена: долгая запись не держит базу —
  // иначе действия ученика в это время падали бы с «database is locked» (урок «висел»).
  // Строки — многострочными INSERT по ROWS_PER_INSERT: по одной строке 70 тысяч слов писались минутами,
  // и закрытое на середине приложение начинало всё заново при каждом запуске.
  await db.runAsync("DELETE FROM dictionary_new");
  for (let i = 0; i < data.words.length; i += DICT_CHUNK) {
    const part = data.words.slice(i, i + DICT_CHUNK);
    await db.withExclusiveTransactionAsync(async (tx) => {
      for (let j = 0; j < part.length; j += ROWS_PER_INSERT) {
        const rows = part.slice(j, j + ROWS_PER_INSERT);
        await tx.runAsync(`INSERT INTO dictionary_new(id, lemma, search, data) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}`,
          rows.flatMap((w) => [w.id, w.lemma, searchText(w), JSON.stringify(w)]));
      }
    });
  }
  // Подмена — переименованием, без копирования 70 тысяч строк.
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.execAsync(`DROP TABLE dictionary;
      ALTER TABLE dictionary_new RENAME TO dictionary;
      CREATE INDEX idx_dictionary_lemma ON dictionary(lemma);
      CREATE TABLE dictionary_new (id TEXT PRIMARY KEY NOT NULL, lemma TEXT NOT NULL, search TEXT NOT NULL, data TEXT NOT NULL);`);
    await tx.runAsync("INSERT INTO kv(key, value) VALUES ('dictionary_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      JSON.stringify(data.version));
    await tx.runAsync("INSERT INTO kv(key, value) VALUES ('dictionary_sources', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      JSON.stringify(data.sources ?? []));
    await tx.runAsync("INSERT INTO kv(key, value) VALUES ('search_format', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      JSON.stringify(SEARCH_FORMAT));
  });
  return data.words.length;
}

/** Всё сразу: очередь → состояние → курс → словарь. Порядок важен: pull после push видит свои же события. */
export async function syncAll(db: SQLiteDatabase, appVersion: string, onStep?: () => Promise<void>): Promise<SyncReport> {
  const { pushed, rejected } = await pushOutbox(db, appVersion);
  const { data: state } = await api<unknown>("/sync/pull");
  if (state) await kvSet(db, "pull_state", state);
  const release = await syncRelease(db);
  // Курс уже на телефоне — показать его, не дожидаясь словаря (он качается дольше).
  await onStep?.();
  const dictionaryWords = await syncDictionary(db);
  const report = { pushed, rejected, release, dictionaryWords, at: new Date().toISOString() };
  await kvSet(db, "last_sync", report);
  return report;
}
