/**
 * Раннер миграций для CI и apps/api (07-repo-infra.md: пронумерованный SQL, не ORM).
 * Совместим с apps/import-worker/qirim_import/migrate.py: та же таблица public.schema_migrations
 * и тот же sha256 без учёта концов строк — оба раннера могут работать с одной базой.
 *
 *   npm run migrate:up          применить db/migrations по порядку
 *   npm run migrate:status      показать состояние
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "pg";

const MIGRATIONS = resolve(__dirname, "../../../db/migrations");
const NAME = /^(\d{4})_[\w-]+\.sql$/;
const DEFAULT_URL = "postgres://qirim:qirim_dev_only@localhost:5432/qirim_tilim";

export function checksum(sql: Buffer): string {
  return createHash("sha256").update(sql.toString("binary").replace(/\r\n/g, "\n"), "binary").digest("hex");
}

export async function migrate(url = process.env.DATABASE_URL ?? DEFAULT_URL, statusOnly = false, log = console.log) {
  const files = readdirSync(MIGRATIONS).filter((f) => NAME.test(f)).sort();
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version text PRIMARY KEY, name text NOT NULL, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = new Map<string, string>(
      (await client.query("SELECT version, sha256 FROM public.schema_migrations")).rows.map((r) => [r.version, r.sha256]),
    );
    for (const file of files) {
      const version = NAME.exec(file)![1];
      const raw = readFileSync(join(MIGRATIONS, file));
      const digest = checksum(raw);
      if (applied.has(version)) {
        if (applied.get(version) !== digest) throw new Error(`${file} изменён после применения — нужна новая миграция`);
        log(`  применена  ${file}`);
        continue;
      }
      if (statusOnly) {
        log(`  ожидает    ${file}`);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(raw.toString("utf8"));
        await client.query("INSERT INTO public.schema_migrations(version, name, sha256) VALUES ($1, $2, $3)", [version, file, digest]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      }
      log(`  ПРИМЕНЕНА  ${file}`);
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  migrate(undefined, process.argv.includes("--status")).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
