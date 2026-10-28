import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { SEARCH_FORMAT, SearchableWord, searchText } from "@qirim/answer-check";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { DbService } from "../db/db.service";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/**
 * Слов в одной части сборки пакета (JSON части готовит база). У Postgres на Render 256 МБ памяти: по 4000 слов
 * сборка двух баз сразу (основа и стенд — один экземпляр) обрывала соединения (2026-10-28).
 */
const CHUNK = 1000;
/** Как часто проверять, менялся ли словарь. */
const TICK_MS = 60_000;
/** Сколько словарь должен «помолчать», прежде чем пересобирать: пакетное утверждение — одна сборка. */
const QUIET_MS = 30_000;
/** Но не дольше этого: при непрерывной правке пакет всё равно обновится. */
const MAX_WAIT_MS = 5 * 60_000;
/**
 * После неудачной сборки — пауза. Без неё стенд повторял сборку каждые 3 минуты, каждая оборванная запись
 * пакета оставляла в базе десятки мегабайт, и диск общего Postgres (1 ГБ) переполнился (2026-10-28).
 */
const RETRY_MS = 60 * 60_000;

export interface DictionaryBody { version: string; gzip: Buffer }
export interface DictionarySqlite { version: string; gzip: Buffer }

type Sense = { id: string; order?: number; labels: string[] | null; government_ru: string | null; gloss: string | null;
  translations: Array<{ text: string; kind: string; usage_label: string | null }> };
type RawWord = { id: string; lang: string; lemma: string; homonym_index: number | null; kind: string; pos: string | null;
  stress: number[] | null; grammar_note: string | null; senses: Sense[]; articles: string[];
  variants: Array<{ text: string; kind: string; source: string | null }>; sources: string[] };

/**
 * Компактное слово пакета (владелец 2026-10-23: «уменьши пакет» — было 49 МБ на 70 тыс. слов): пустые поля не
 * пишутся, названия источников — номерами в общем списке `sources` пакета (поле `src`), а `sources` у слова — пустой
 * массив. Поля senses, variants, sources есть всегда: приложения до 0.3.5 обращаются к ним без проверки.
 */
function compact(w: RawWord, sources: Map<string, number>) {
  const out: Record<string, unknown> = { id: w.id, lemma: w.lemma, kind: w.kind };
  if (w.lang !== "kt") out.lang = w.lang;
  if (w.homonym_index != null) out.homonym_index = w.homonym_index;
  if (w.pos) out.pos = w.pos;
  if (w.stress?.length) out.stress = w.stress;
  if (w.grammar_note) out.grammar_note = w.grammar_note;
  out.senses = w.senses.map((s) => {
    const o: Record<string, unknown> = { id: s.id };
    if (s.labels?.length) o.labels = s.labels;
    if (s.government_ru) o.government_ru = s.government_ru;
    if (s.gloss) o.gloss = s.gloss;
    o.translations = s.translations.map((t) => (t.usage_label ? t : { text: t.text, kind: t.kind }));
    return o;
  });
  if (w.articles.length) out.articles = w.articles;
  out.variants = w.variants.map((v) => (v.source ? v : { text: v.text, kind: v.kind }));
  out.sources = [];
  if (w.sources.length) out.src = w.sources.map((t) => {
    if (!sources.has(t)) sources.set(t, sources.size);
    return sources.get(t)!;
  });
  return out;
}

/**
 * Словарный пакет для приложения без сети (раздел 37 ТЗ) — собирается заранее (миграция 0025). Правка
 * словаря двигает счётчик `lang.dictionary_change_seq`; раз в минуту здесь сверяется счётчик с тем, из
 * которого собран последний пакет, и, когда словарь затих, пакет пересобирается в фоне и кладётся в
 * `content.dictionary_packages` готовым gzip. Ученик всегда получает уже собранный пакет — и после
 * перезапуска сервиса тоже (он в базе, не только в памяти).
 */
@Injectable()
export class DictionaryPackages implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private building: Promise<void> | null = null;
  private memory: DictionaryBody | null = null;
  private memorySqlite: DictionarySqlite | null = null;
  /** Последнее увиденное значение счётчика и когда оно поменялось — для «затишья». */
  private seen = { seq: -1, at: 0, pendingSince: 0 };
  /** Когда последняя сборка упала (0 — не падала). */
  private failedAt = 0;

  constructor(@Inject(DbService) private readonly db: DbService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;          // в тестах сборку вызывают явно
    this.timer = setInterval(() => void this.tick().catch((e) => console.error("Словарный пакет:", e)), TICK_MS);
    this.timer.unref();
    void this.tick().catch((e) => console.error("Словарный пакет:", e));
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async changeSeq(): Promise<number> {
    const [s] = await this.db.query<{ last_value: string; is_called: boolean }>("SELECT last_value, is_called FROM lang.dictionary_change_seq");
    return s.is_called ? Number(s.last_value) : 0;
  }

  private async latest() {
    const [p] = await this.db.query<{ version: string; built_from: string; has_sqlite: boolean }>(
      "SELECT version, built_from, sqlite_gzip IS NOT NULL AS has_sqlite FROM content.dictionary_packages ORDER BY built_at DESC LIMIT 1");
    return p ? { version: p.version, built_from: Number(p.built_from), has_sqlite: p.has_sqlite } : null;
  }

  /**
   * Проверить и при необходимости пересобрать. now — для тестов. force — собрать, не дожидаясь
   * затишья (тесты, первый пакет в пустой базе).
   */
  async tick(opts: { force?: boolean; now?: number } = {}): Promise<"fresh" | "waiting" | "built"> {
    const now = opts.now ?? Date.now();
    if (!opts.force && this.failedAt && now - this.failedAt < RETRY_MS) return "waiting";
    const seq = await this.changeSeq();
    const last = await this.latest();
    // Пакет собран до 0033 (без базы SQLite) — пересобрать сразу, не дожидаясь правок словаря.
    if (last && seq <= last.built_from && last.has_sqlite) return "fresh";
    if (last && !last.has_sqlite) {
      await this.build();
      return "built";
    }
    if (seq !== this.seen.seq) {
      this.seen = { seq, at: now, pendingSince: this.seen.pendingSince || now };
    }
    const quiet = now - this.seen.at >= QUIET_MS;
    const tooLong = now - this.seen.pendingSince >= MAX_WAIT_MS;
    if (last && !opts.force && !quiet && !tooLong) return "waiting";
    await this.build();
    this.seen.pendingSince = 0;
    return "built";
  }

  /** Одна сборка за раз: параллельные вызовы ждут её. */
  build(): Promise<void> {
    this.building ??= this.doBuild()
      .then(() => { this.failedAt = 0; }, (e) => { this.failedAt = Date.now(); throw e; })
      .finally(() => { this.building = null; });
    return this.building;
  }

  private async doBuild() {
    const started = Date.now();
    // Счётчик — до чтения словаря: правки во время сборки сдвинут его дальше, и следующая проверка пересоберёт.
    const from = await this.changeSeq();
    // Порядок слов — один запрос по id; сами слова — частями, JSON готовит база (текстом): 33 тыс. слов со
    // статьями КРУ объектами в памяти и двойной JSON.stringify не помещались в 512 МБ стенда (2026-10-19,
    // API падал и перезапускался каждую минуту).
    // Слова КТ→РУ и статьи РУ→КТ (lang.lexemes с language = 'ru', заглавие — русское слово; решение владельца
    // 2026-10-19: в приложении весь словарь Lügat). Сначала крымскотатарские.
    const ids = (await this.db.query<{ id: string }>(
      `SELECT l.id FROM lang.lexemes l
       WHERE l.review_status = 'approved'
         AND (EXISTS (SELECT 1 FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved')
              OR EXISTS (SELECT 1 FROM lang.attestations a JOIN src.sources s ON s.id = a.source_id
                         WHERE a.lexeme_id = l.id AND a.source_entry_id IS NOT NULL AND s.redistribution_allowed))
       ORDER BY l.language, l.lemma_cyrillic, l.homonym_index NULLS FIRST, l.id`)).map((r) => r.id);
    const parts: string[] = [];
    const sources = new Map<string, number>();
    // Те же столбцы, что в базе телефона (apps/mobile/src/lib/db.ts): телефон переносит строки одним INSERT … SELECT.
    // Без первичного ключа: телефон строит свой, а индекс в файле — лишние 2 МБ при скачивании (9,6 МБ вместо 11,9).
    const file = join(tmpdir(), `qirim-dictionary-${randomUUID()}.db`);
    const lite = new DatabaseSync(file);
    lite.exec(`PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
      CREATE TABLE dictionary (id TEXT NOT NULL, lemma TEXT NOT NULL, search TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`);
    const row = lite.prepare("INSERT INTO dictionary(id, lemma, search, data) VALUES (?, ?, ?, ?)");
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const [{ j }] = await this.db.query<{ j: string }>(
          `SELECT coalesce(json_agg(json_build_object('id', l.id, 'lang', l.language, 'lemma', l.lemma_cyrillic, 'homonym_index', l.homonym_index,
                'kind', l.lexeme_kind, 'pos', l.part_of_speech, 'stress', l.stress_positions, 'grammar_note', l.grammar_note,
                'senses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', se.id, 'order', se.sense_order, 'labels', se.labels_raw,
                          'government_ru', se.government_ru, 'gloss', se.gloss_ru,
                          'translations', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', t.text, 'kind', t.kind,
                                              'usage_label', t.usage_label) ORDER BY t.kind DESC, t.text), '[]')
                                           FROM lang.translations t WHERE t.sense_id = se.id AND t.review_status = 'approved'
                                             AND t.language = 'ru'))
                          ORDER BY se.sense_order)
                 FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved'), '[]'),
                -- Статья словаря дословно (КРУ из dictionary.db, решение владельца 2026-10-18) — только из источников,
                -- которые разрешено распространять (src.sources.redistribution_allowed, решение 5).
                'articles', coalesce((SELECT jsonb_agg(e.body_raw ORDER BY e.ordinal)
                  FROM lang.attestations a JOIN src.source_entries e ON e.id = a.source_entry_id
                  JOIN src.sources s ON s.id = a.source_id
                  WHERE a.lexeme_id = l.id AND s.redistribution_allowed AND e.body_raw IS NOT NULL), '[]'),
                'variants', coalesce((SELECT jsonb_agg(jsonb_build_object('text', v.text, 'kind', v.variant_kind,
                            'source', (SELECT s.title FROM src.sources s WHERE s.id = v.attribution_source_id)) ORDER BY v.text)
                  FROM lang.lexeme_variants v WHERE v.lexeme_id = l.id AND v.review_status = 'approved'), '[]'),
                'sources', coalesce((SELECT jsonb_agg(DISTINCT s.title) FROM (
                    SELECT a.source_id FROM lang.attestations a WHERE a.lexeme_id = l.id
                    UNION SELECT a.source_id FROM lang.attestations a JOIN lang.senses se ON se.id = a.sense_id WHERE se.lexeme_id = l.id
                  ) x JOIN src.sources s ON s.id = x.source_id), '[]'))
                ORDER BY l.language, l.lemma_cyrillic, l.homonym_index NULLS FIRST, l.id), '[]')::text AS j
           FROM lang.lexemes l WHERE l.id = ANY($1::uuid[])
             -- условие публикации ещё раз: слово могли снять с утверждения между запросами
             AND l.review_status = 'approved'
             AND (EXISTS (SELECT 1 FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved')
                  OR EXISTS (SELECT 1 FROM lang.attestations a JOIN src.sources s ON s.id = a.source_id
                             WHERE a.lexeme_id = l.id AND a.source_entry_id IS NOT NULL AND s.redistribution_allowed))`, [ids.slice(i, i + CHUNK)]);
        const words = (JSON.parse(j) as RawWord[]).map((w) => compact(w, sources));
        if (words.length) parts.push(JSON.stringify(words).slice(1, -1));   // без [ ]: части склеиваются в один массив
        lite.exec("BEGIN");
        for (const w of words) {
          row.run(w.id as string, w.lemma as string, searchText(w as unknown as SearchableWord), JSON.stringify(w));
        }
        lite.exec("COMMIT");
      }
      const words = `[${parts.join(",")}]`;
      const sourceList = JSON.stringify([...sources.keys()]);
      const version = createHash("sha256").update(sourceList).update(words).digest("hex").slice(0, 16);
      const json = Buffer.from(`{"version":${JSON.stringify(version)},"generated_at":${JSON.stringify(new Date().toISOString())},"sources":${sourceList},"words":${words}}`);
      const meta = lite.prepare("INSERT INTO meta(key, value) VALUES (?, ?)");
      meta.run("version", JSON.stringify(version));
      meta.run("sources", sourceList);
      meta.run("search_format", JSON.stringify(SEARCH_FORMAT));
      lite.close();
      // Сжатие — в пуле потоков zlib: десятки мегабайт не блокируют остальные запросы.
      const packed = await gzipAsync(json, { level: 6 });
      const sqlite = await gzipAsync(await readFile(file), { level: 9 });
      await this.db.transaction(async (c) => {
        await c.query(
          `INSERT INTO content.dictionary_packages(version, built_from, build_ms, words, json_bytes, gzip, sqlite_gzip)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (version) DO UPDATE SET built_from = EXCLUDED.built_from, built_at = now(), sqlite_gzip = EXCLUDED.sqlite_gzip`,
          [version, from, Date.now() - started, ids.length, json.length, packed, sqlite]);
        await c.query(
          `DELETE FROM content.dictionary_packages WHERE version NOT IN (
             SELECT version FROM content.dictionary_packages ORDER BY built_at DESC LIMIT 2)`);
      });
      this.memory = { version, gzip: packed };
      this.memorySqlite = { version, gzip: sqlite };
      console.log(`Словарный пакет ${version}: ${ids.length} слов, ${(packed.length / 1e6).toFixed(1)} МБ gzip, `
        + `SQLite ${(sqlite.length / 1e6).toFixed(1)} МБ gzip, ${Date.now() - started} мс`);
    } finally {
      if (lite.isOpen) lite.close();
      await rm(file, { force: true });
    }
  }

  /**
   * Готовый пакет. Пустая база (пакета ещё нет ни одного) — единственный случай, когда ждём сборку.
   * Пакет из памяти — пока он совпадает с последним в базе (сборку мог сделать и другой экземпляр).
   */
  async current(): Promise<DictionaryBody> {
    const last = await this.latest();
    if (!last) {
      await this.build();
      return this.memory!;
    }
    if (this.memory?.version !== last.version) {
      const [p] = await this.db.query<{ version: string; gzip: Buffer }>(
        "SELECT version, gzip FROM content.dictionary_packages WHERE version = $1", [last.version]);
      this.memory = { version: p.version, gzip: p.gzip };
    }
    return this.memory!;
  }

  /**
   * Готовая база SQLite последнего пакета (gzip). null — пакет собран до 0033 и ещё не пересобран:
   * приложение тогда берёт JSON.
   */
  async sqlite(): Promise<DictionarySqlite | null> {
    const last = await this.latest();
    if (!last) {
      await this.build();
      return this.memorySqlite;
    }
    if (!last.has_sqlite) return null;
    if (this.memorySqlite?.version !== last.version) {
      const [p] = await this.db.query<{ version: string; sqlite_gzip: Buffer }>(
        "SELECT version, sqlite_gzip FROM content.dictionary_packages WHERE version = $1", [last.version]);
      this.memorySqlite = { version: p.version, gzip: p.sqlite_gzip };
    }
    return this.memorySqlite;
  }

  /** Для клиентов без gzip (их почти нет) — распаковать на лету. */
  async json(body: DictionaryBody): Promise<Buffer> {
    return gunzipAsync(body.gzip);
  }
}
