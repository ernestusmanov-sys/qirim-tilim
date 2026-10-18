import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const gzipAsync = promisify(gzip);
import { DbService } from "../db/db.service";

/**
 * Словарный пакет живёт в памяти столько — после утверждения слово появится у учеников не позже.
 * Сборка на полном объёме (стенд, 32,7 тыс. слов) — около 35 с на бесплатном тарифе, поэтому не чаще.
 */
const DICTIONARY_CACHE_MS = 15 * 60_000;

export interface DictionaryPackage { version: string; generated_at: string; words: unknown[] }
/** Пакет, готовый к отправке: JSON и его gzip (несколько мегабайт → в разы меньше на мобильной сети). */
export interface DictionaryBody { version: string; json: Buffer; gzip: Buffer }

/**
 * Что приложение ученика скачивает себе (раздел 37 ТЗ: уроки, упражнения, словарь — без сети):
 * последний релиз курса и словарный пакет. Ученик видит только «утверждено» (решение 6 этапа 3).
 */
@Injectable()
export class LearnContentService {
  private dictionary: { at: number; pkg: DictionaryPackage; body: DictionaryBody } | null = null;
  /** Идущая сборка: параллельные запросы ждут её, а не запускают каждый свою. */
  private building: Promise<void> | null = null;

  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Номер последнего релиза — по нему приложение решает, скачивать ли обновление. */
  async course() {
    const [r] = await this.db.query<{ id: string; version: number; published_at: string; title: string }>(
      `SELECT r.id, r.version, r.published_at, c.title FROM content.releases r JOIN content.courses c ON c.id = r.course_id
       ORDER BY r.version DESC LIMIT 1`);
    return { latest: r ? { release_id: r.id, version: r.version, published_at: r.published_at, course: r.title } : null };
  }

  /** Снимок релиза целиком. Старые версии тоже отдаются: урок, начатый на них, доходится (решение 10). */
  async release(version: number) {
    const [r] = await this.db.query(
      "SELECT id AS release_id, version, published_at, snapshot FROM content.releases WHERE version = $1", [version]);
    if (!r) throw new NotFoundException("Релиза с таким номером нет");
    return r;
  }

  /**
   * Словарный пакет: утверждённые слова с утверждёнными значениями, переводами и вариантами,
   * пометы — как в словаре (сырыми, пока нет списка сокращений), источники — названиями. Версия —
   * хеш содержимого: приложение присылает свою в If-None-Match и получает 304, если ничего не менялось.
   */
  async dictionaryPackage(): Promise<DictionaryPackage> {
    if (!this.dictionary || Date.now() - this.dictionary.at >= DICTIONARY_CACHE_MS) {
      this.building ??= this.buildDictionary().finally(() => { this.building = null; });
      await this.building;
    }
    return this.dictionary!.pkg;
  }

  private async buildDictionary(): Promise<void> {
    const words = await this.db.query(
      `SELECT l.id, l.lemma_cyrillic AS lemma, l.homonym_index, l.lexeme_kind AS kind, l.part_of_speech AS pos,
              l.stress_positions AS stress, l.grammar_note,
              (SELECT jsonb_agg(jsonb_build_object('id', se.id, 'order', se.sense_order, 'labels', se.labels_raw,
                        'government_ru', se.government_ru,
                        'translations', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', t.text, 'kind', t.kind,
                                            'usage_label', t.usage_label) ORDER BY t.kind DESC, t.text), '[]')
                                         FROM lang.translations t WHERE t.sense_id = se.id AND t.review_status = 'approved'
                                           AND t.language = 'ru'))
                        ORDER BY se.sense_order)
               FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved') AS senses,
              coalesce((SELECT jsonb_agg(jsonb_build_object('text', v.text, 'kind', v.variant_kind,
                          'source', (SELECT s.title FROM src.sources s WHERE s.id = v.attribution_source_id)) ORDER BY v.text)
                FROM lang.lexeme_variants v WHERE v.lexeme_id = l.id AND v.review_status = 'approved'), '[]') AS variants,
              coalesce((SELECT jsonb_agg(DISTINCT s.title) FROM (
                  SELECT a.source_id FROM lang.attestations a WHERE a.lexeme_id = l.id
                  UNION SELECT a.source_id FROM lang.attestations a JOIN lang.senses se ON se.id = a.sense_id WHERE se.lexeme_id = l.id
                ) x JOIN src.sources s ON s.id = x.source_id), '[]') AS sources
       FROM lang.lexemes l
       WHERE l.language = 'kt' AND l.review_status = 'approved'
         AND EXISTS (SELECT 1 FROM lang.senses se WHERE se.lexeme_id = l.id AND se.review_status = 'approved')
       ORDER BY l.lemma_cyrillic, l.homonym_index NULLS FIRST, l.id`);
    const version = createHash("sha256").update(JSON.stringify(words)).digest("hex").slice(0, 16);
    const pkg = { version, generated_at: new Date().toISOString(), words };
    const json = Buffer.from(JSON.stringify(pkg));
    // Сжатие — в пуле потоков zlib: десятки мегабайт не блокируют остальные запросы.
    this.dictionary = { at: Date.now(), pkg, body: { version, json, gzip: await gzipAsync(json, { level: 6 }) } };
  }

  /** Тот же пакет — готовыми байтами (сжатие считается один раз на версию, а не на каждый запрос). */
  async dictionaryBody(): Promise<DictionaryBody> {
    await this.dictionaryPackage();
    return this.dictionary!.body;
  }

  /** Тестам — сбросить кеш словаря. */
  resetCache() {
    this.dictionary = null;
  }
}
