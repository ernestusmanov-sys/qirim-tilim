import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Pool, PoolClient, QueryResultRow } from "pg";

/**
 * API работает от роли qirim_api — не владельца схем (миграция 0008, infra/db/roles.sql): она не
 * может выключить триггер-барьер или поменять роли сотрудников. Подключение — API_DATABASE_URL.
 * DATABASE_URL (владелец) API сознательно не читает: иначе при забытой переменной сервис молча
 * работал бы с правами владельца.
 */
export const DEFAULT_API_DATABASE_URL = "postgres://qirim_api:qirim_api_dev_only@localhost:5432/qirim_tilim";

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool = new Pool({ connectionString: process.env.API_DATABASE_URL ?? DEFAULT_API_DATABASE_URL, max: 10 });

  async query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query<T>(sql, params)).rows;
  }

  /**
   * Транзакция от имени человека. app.actor_type / app.actor_id видит триггер-барьер для AI
   * (набросок в 0001_init.sql): решения в lang.* может принять только человек.
   */
  async tx<T>(actorId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.actor_type', 'human', true), set_config('app.actor_id', $1, true)", [actorId]);
      return fn(client);
    });
  }

  /** Транзакция без автора — для данных ученика (learn.*), куда барьер для AI не смотрит. */
  async transaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
