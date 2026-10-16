import { BadRequestException, Inject, Injectable, NotFoundException, PayloadTooLargeException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { Actor } from "../auth/auth.guard";
import { DbService } from "../db/db.service";
import { MediaMetaInput } from "./media.schemas";
import { LocalMediaStorage, MAX_BYTES, sniff } from "./storage";

export interface MediaRow {
  id: string; kind: "image" | "video" | "audio"; origin: "web" | "generated" | "own"; storage_key: string | null;
  external_url: string | null; mime: string | null; size_bytes: string | null; original_name: string | null;
  caption_ru: string; author: string | null; source_page: string | null; license: string | null; generator: string | null;
  generated_on: string | null; first_published_at: string | null; created_at: string; updated_at: string;
}

const FREE = ["cc0", "cc_by", "cc_by_sa"];
const META = ["origin", "caption_ru", "author", "source_page", "license", "generator", "generated_on"] as const;

/**
 * Что мешает файлу попасть в релиз (раздел 44 ТЗ; решение владельца 8): у файла из сети — свободная
 * лицензия, страница источника и автор (для CC0 автор необязателен); у сгенерированного — чем
 * сгенерирован; у своего — автор. Подпись нужна всегда: её читают те, кто не видит картинку.
 */
export function mediaProblems(m: Pick<MediaRow, "origin" | "license" | "author" | "source_page" | "generator" | "caption_ru">): string[] {
  const out: string[] = [];
  if (!m.caption_ru?.trim()) out.push("нет подписи");
  if (m.origin === "web") {
    if (!m.license || !FREE.includes(m.license)) out.push("нет свободной лицензии (CC0, CC BY, CC BY-SA)");
    if (!m.source_page?.trim()) out.push("не указана страница источника");
    if (m.license !== "cc0" && !m.author?.trim()) out.push("не указан автор");
  } else if (m.origin === "generated") {
    if (!m.generator?.trim()) out.push("не указано, чем сгенерировано");
  } else if (!m.author?.trim()) {
    out.push("не указан автор");
  }
  return out;
}

const COLS = `m.id, m.kind, m.origin, m.storage_key, m.external_url, m.mime, m.size_bytes, m.original_name, m.caption_ru, m.author,
  m.source_page, m.license, m.generator, m.generated_on::text AS generated_on, m.first_published_at, m.created_at, m.updated_at`;

@Injectable()
export class MediaService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(LocalMediaStorage) private readonly storage: LocalMediaStorage,
  ) {}

  async list(kind?: string) {
    const rows = await this.db.query<MediaRow & { used_in: number; created_by_name: string | null }>(
      `SELECT ${COLS}, u.display_name AS created_by_name,
              (SELECT count(*)::int FROM content.lesson_blocks b WHERE b.props->>'media_id' = m.id::text) AS used_in
       FROM content.media m LEFT JOIN learn.users u ON u.id = m.created_by
       ${kind ? "WHERE m.kind = $1" : ""} ORDER BY m.created_at DESC LIMIT 500`, kind ? [kind] : []);
    return rows.map((m) => ({ ...m, problems: mediaProblems(m) }));
  }

  async get(id: string) {
    const [m] = await this.db.query<MediaRow>(`SELECT ${COLS} FROM content.media m WHERE m.id = $1`, [id]);
    if (!m) throw new NotFoundException("Файл не найден");
    const used = await this.db.query(
      `SELECT DISTINCT ls.id, ls.title, ls.status FROM content.lesson_blocks b JOIN content.lessons ls ON ls.id = b.lesson_id
       WHERE b.props->>'media_id' = $1 ORDER BY ls.title`, [id]);
    return { ...m, problems: mediaProblems(m), used_in: used };
  }

  /** Загрузка файла: тип — по содержимому, предел — по виду; сведения о происхождении — сразу. */
  async upload(file: { buffer: Buffer; originalname: string; size: number } | undefined, meta: MediaMetaInput, actor: Actor) {
    if (!file?.buffer?.length) throw new BadRequestException("Нет файла");
    const t = sniff(file.buffer);
    if (!t) throw new BadRequestException("Такой файл не принимается: нужны JPEG, PNG, WebP, GIF, MP4, WebM, MP3, OGG или M4A");
    if (file.size > MAX_BYTES[t.kind]) throw new PayloadTooLargeException(`Файл больше ${MAX_BYTES[t.kind] / 1024 / 1024} МБ`);
    const id = randomUUID();
    const key = `${id}.${t.ext}`;
    await this.storage.put(key, file.buffer);
    const sha = createHash("sha256").update(file.buffer).digest("hex");
    return this.insert({ id, kind: t.kind, storage_key: key, external_url: null, mime: t.mime, size_bytes: file.size, sha256: sha,
      original_name: file.originalname.slice(0, 300) }, meta, actor);
  }

  /** Видео ссылкой — без копии у нас (только https). */
  async link(url: string, meta: MediaMetaInput, actor: Actor) {
    return this.insert({ id: randomUUID(), kind: "video", storage_key: null, external_url: url, mime: null, size_bytes: null,
      sha256: null, original_name: null }, meta, actor);
  }

  async patch(id: string, meta: MediaMetaInput, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [old] } = await c.query(`SELECT ${META.join(", ")}, generated_on::text AS generated_on FROM content.media WHERE id = $1 FOR UPDATE`, [id]);
      if (!old) throw new NotFoundException("Файл не найден");
      const changed = META.filter((k) => JSON.stringify(old[k] ?? null) !== JSON.stringify(meta[k] ?? null));
      if (!changed.length) return { changed: 0 };
      await c.query(
        `UPDATE content.media SET ${changed.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_by = $${changed.length + 2},
                updated_at = now() WHERE id = $1`, [id, ...changed.map((k) => meta[k] ?? null), actor.id]);
      await this.revision(c, id, Object.fromEntries(changed.map((k) => [k, old[k] ?? null])), Object.fromEntries(changed.map((k) => [k, meta[k] ?? null])), actor);
      // Подпись и сведения — часть урока: проверенные уроки с этим файлом проверяют заново.
      const { rows } = await c.query<{ id: string; old: string }>(
        `UPDATE content.lessons x SET status = 'draft', updated_at = now() FROM content.lessons o
         WHERE o.id = x.id AND x.status <> 'draft' AND x.id IN (SELECT lesson_id FROM content.lesson_blocks WHERE props->>'media_id' = $1)
         RETURNING x.id, o.status AS old`, [id]);
      for (const r of rows) {
        await c.query(
          `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
           SELECT 'content.lessons', $1, coalesce(max(version), 0) + 1, 'human', $2, $3, $4 FROM ops.revisions
           WHERE entity_table = 'content.lessons' AND entity_id = $1`,
          [r.id, actor.id, JSON.stringify({ status: r.old }), JSON.stringify({ status: "draft" })]);
      }
      return { changed: changed.length, lessons_back_to_draft: rows.length };
    });
  }

  /**
   * Байты файла: админке — всегда; ученику (public) — только вошедшие в релиз и только пока сведения о
   * нём полны (ревью безопасности eb1639c: раньше однажды опубликованный файл раздавался навсегда, даже
   * если потом выяснилось, что лицензии нет, — снять его можно было только удалением из базы).
   */
  async file(id: string, onlyPublished: boolean) {
    const [m] = await this.db.query<MediaRow>(`SELECT ${COLS} FROM content.media m WHERE m.id = $1`, [id]);
    if (!m || !m.storage_key) throw new NotFoundException("Файл не найден");
    if (onlyPublished && (!m.first_published_at || mediaProblems(m).length)) throw new NotFoundException("Файл не найден");
    return { data: await this.storage.get(m.storage_key), mime: m.mime ?? "application/octet-stream" };
  }

  private async insert(f: { id: string; kind: string; storage_key: string | null; external_url: string | null; mime: string | null;
    size_bytes: number | null; sha256: string | null; original_name: string | null }, meta: MediaMetaInput, actor: Actor) {
    return this.db.tx(actor.id, async (c) => {
      const { rows: [m] } = await c.query(
        `INSERT INTO content.media(id, kind, origin, storage_key, external_url, mime, size_bytes, sha256, original_name, caption_ru,
           author, source_page, license, generator, generated_on, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16) RETURNING *`,
        [f.id, f.kind, meta.origin, f.storage_key, f.external_url, f.mime, f.size_bytes, f.sha256, f.original_name, meta.caption_ru,
         meta.author, meta.source_page, meta.license, meta.generator, meta.generated_on, actor.id]);
      await this.revision(c, m.id, null, m, actor);
      return { id: m.id as string, kind: m.kind as string, problems: mediaProblems(m) };
    });
  }

  private async revision(c: import("pg").PoolClient, id: string, oldValue: unknown, newValue: unknown, actor: Actor) {
    await c.query(
      `INSERT INTO ops.revisions(entity_table, entity_id, version, actor_type, actor_id, old_value, new_value)
       SELECT 'content.media', $1, coalesce(max(version), 0) + 1, 'human', $2, $3, $4 FROM ops.revisions
       WHERE entity_table = 'content.media' AND entity_id = $1`,
      [id, actor.id, oldValue == null ? null : JSON.stringify(oldValue), JSON.stringify(newValue)]);
  }
}
