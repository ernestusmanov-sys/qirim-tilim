import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DbService } from "../db/db.service";

/**
 * Что приложение ученика скачивает себе (раздел 37 ТЗ: уроки, упражнения, словарь — без сети):
 * последний релиз курса; словарный пакет — DictionaryPackages (собирается заранее).
 */
@Injectable()
export class LearnContentService {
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

}
