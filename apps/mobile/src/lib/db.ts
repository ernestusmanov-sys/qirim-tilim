import type { SQLiteDatabase } from "expo-sqlite";

/**
 * База на устройстве (раздел 37 ТЗ: уроки, упражнения, словарь, прогресс — без сети). Что здесь:
 * снимки релизов, словарный пакет, очередь событий для /sync/push и последнее состояние с /sync/pull.
 * Своего «состояния» приложение не придумывает: SRS, прогресс и XP пересчитываются из событий теми
 * же функциями, что на сервере (packages/srs), а после синхронизации заменяются серверными.
 */
export const DB_NAME = "qirim.db";

const MIGRATIONS: string[] = [
  `CREATE TABLE kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   CREATE TABLE releases (version INTEGER PRIMARY KEY NOT NULL, release_id TEXT NOT NULL, published_at TEXT NOT NULL,
                          snapshot TEXT NOT NULL);
   CREATE TABLE dictionary (id TEXT PRIMARY KEY NOT NULL, lemma TEXT NOT NULL, search TEXT NOT NULL, data TEXT NOT NULL);
   CREATE INDEX idx_dictionary_lemma ON dictionary(lemma);
   CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, client_event_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
                        body TEXT NOT NULL, created_at TEXT NOT NULL);`,
  // Новый словарь пишется сюда порциями и подменяет старый одной короткой транзакцией (sync.ts).
  `CREATE TABLE dictionary_new (id TEXT PRIMARY KEY NOT NULL, lemma TEXT NOT NULL, search TEXT NOT NULL, data TEXT NOT NULL);`,
];

/** Миграции по PRAGMA user_version — в onInit у SQLiteProvider, до первого экрана. */
export async function migrate(db: SQLiteDatabase) {
  await db.execAsync("PRAGMA journal_mode = WAL");
  // Запись ждёт, пока другая освободит базу, а не падает сразу с «database is locked».
  await db.execAsync("PRAGMA busy_timeout = 15000");
  const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  let v = row?.user_version ?? 0;
  while (v < MIGRATIONS.length) {
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync(MIGRATIONS[v]);
      await tx.execAsync(`PRAGMA user_version = ${v + 1}`);
    });
    v += 1;
  }
}

export async function kvGet<T>(db: SQLiteDatabase, key: string): Promise<T | null> {
  const r = await db.getFirstAsync<{ value: string }>("SELECT value FROM kv WHERE key = ?", key);
  return r ? (JSON.parse(r.value) as T) : null;
}

export async function kvSet(db: SQLiteDatabase, key: string, value: unknown) {
  await db.runAsync("INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key, JSON.stringify(value));
}

/** Выход из аккаунта: данные ученика стираются, контент курса и словарь остаются (они общие). */
export async function clearLearnerData(db: SQLiteDatabase) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync("DELETE FROM outbox");
    await tx.runAsync("DELETE FROM kv WHERE key IN ('pull_state', 'user', 'last_sync', 'lesson_parts')");
  });
}
