import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { DbService } from "../db/db.service";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** Как часто проверять, менялся ли словарь. */
const TICK_MS = 60_000;
/** Сколько словарь должен «помолчать», прежде чем пересобирать: пакетное утверждение — одна сборка. */
const QUIET_MS = 30_000;
/** Но не дольше этого: при непрерывной правке пакет всё равно обновится. */
const MAX_WAIT_MS = 5 * 60_000;

export interface DictionaryBody { version: string; gzip: Buffer }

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
  /** Последнее увиденное значение счётчика и когда оно поменялось — для «затишья». */
  private seen = { seq: -1, at: 0, pendingSince: 0 };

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
    const [p] = await this.db.query<{ version: string; built_from: string }>(
      "SELECT version, built_from FROM content.dictionary_packages ORDER BY built_at DESC LIMIT 1");
    return p ? { version: p.version, built_from: Number(p.built_from) } : null;
  }

  /**
   * Проверить и при необходимости пересобрать. now — для тестов. force — собрать, не дожидаясь
   * затишья (тесты, первый пакет в пустой базе).
   */
  async tick(opts: { force?: boolean; now?: number } = {}): Promise<"fresh" | "waiting" | "built"> {
    const now = opts.now ?? Date.now();
    const seq = await this.changeSeq();
    const last = await this.latest();
    if (last && seq <= last.built_from) return "fresh";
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
    this.building ??= this.doBuild().finally(() => { this.building = null; });
    return this.building;
  }

  private async doBuild() {
    const started = Date.now();
    // Счётчик — до чтения словаря: правки во время сборки сдвинут его дальше, и следующая проверка пересоберёт.
    const from = await this.changeSeq();
    const words = await this.db.query(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.homonym_index, l.lexeme_kind AS kind, l.part_of_speech AS pos,
              l.stress_positions AS stress, l.grammar_note,
              coalesce((SELECT jsonb_agg(jsonb_build_object('id', se.id, 'order', se.sense_order, 'labels', se.labels_raw,
                        'government_ru', se.government_ru, 'gloss', se.gloss_ru,
                        'translations', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', t.text, 'kind', t.kind,
                                            'usage_label', t.usage_label) ORDER BY t.kind DESC, t.text), '[]')
                                         FROM lang.translations t WHERE t.sense_id = se.id AND t.review_status = 'approved'
                                           AND t.language = 'ru'))
                        ORDER BY se.sense_order)
               FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved'), '[]') AS senses,
              -- Статья словаря дословно (КРУ из dictionary.db, решение владельца 2026-10-18) — только из источников,
              -- которые разрешено распространять (src.sources.redistribution_allowed, решение 5).
              coalesce((SELECT jsonb_agg(e.body_raw ORDER BY e.ordinal)
                FROM lang.attestations a JOIN src.source_entries e ON e.id = a.source_entry_id
                JOIN src.sources s ON s.id = a.source_id
                WHERE a.lexeme_id = l.id AND s.redistribution_allowed AND e.body_raw IS NOT NULL), '[]') AS articles,
              coalesce((SELECT jsonb_agg(jsonb_build_object('text', v.text, 'kind', v.variant_kind,
                          'source', (SELECT s.title FROM src.sources s WHERE s.id = v.attribution_source_id)) ORDER BY v.text)
                FROM lang.lexeme_variants v WHERE v.lexeme_id = l.id AND v.review_status = 'approved'), '[]') AS variants,
              coalesce((SELECT jsonb_agg(DISTINCT s.title) FROM (
                  SELECT a.source_id FROM lang.attestations a WHERE a.lexeme_id = l.id
                  UNION SELECT a.source_id FROM lang.attestations a JOIN lang.senses se ON se.id = a.sense_id WHERE se.lexeme_id = l.id
                ) x JOIN src.sources s ON s.id = x.source_id), '[]') AS sources
       FROM lang.lexemes l
       WHERE l.language = 'kt' AND l.review_status = 'approved'
         AND (EXISTS (SELECT 1 FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved')
              OR EXISTS (SELECT 1 FROM lang.attestations a JOIN src.sources s ON s.id = a.source_id
                         WHERE a.lexeme_id = l.id AND a.source_entry_id IS NOT NULL AND s.redistribution_allowed))
       ORDER BY l.lemma_cyrillic, l.homonym_index NULLS FIRST, l.id`);
    const version = createHash("sha256").update(JSON.stringify(words)).digest("hex").slice(0, 16);
    const json = Buffer.from(JSON.stringify({ version, generated_at: new Date().toISOString(), words }));
    // Сжатие — в пуле потоков zlib: десятки мегабайт не блокируют остальные запросы.
    const packed = await gzipAsync(json, { level: 6 });
    await this.db.transaction(async (c) => {
      await c.query(
        `INSERT INTO content.dictionary_packages(version, built_from, build_ms, words, json_bytes, gzip)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (version) DO UPDATE SET built_from = EXCLUDED.built_from, built_at = now()`,
        [version, from, Date.now() - started, words.length, json.length, packed]);
      await c.query(
        `DELETE FROM content.dictionary_packages WHERE version NOT IN (
           SELECT version FROM content.dictionary_packages ORDER BY built_at DESC LIMIT 2)`);
    });
    this.memory = { version, gzip: packed };
    console.log(`Словарный пакет ${version}: ${words.length} слов, ${(packed.length / 1e6).toFixed(1)} МБ gzip, ${Date.now() - started} мс`);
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

  /** Для клиентов без gzip (их почти нет) — распаковать на лету. */
  async json(body: DictionaryBody): Promise<Buffer> {
    return gunzipAsync(body.gzip);
  }
}
