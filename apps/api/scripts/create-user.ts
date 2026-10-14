/**
 * Создать сотрудника: npm run user:create -- --email x@y --role editor --name "Имя"
 * Пароль — из переменной QIRIM_PASSWORD (не в аргументах, чтобы не оседал в истории команд).
 */
import { hash } from "@node-rs/argon2";
import { Client } from "pg";
import { ARGON2_OPTIONS, STAFF_ROLES } from "../src/auth/roles";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email");
  const role = arg("role") ?? "editor";
  const name = arg("name") ?? email;
  const password = process.env.QIRIM_PASSWORD;
  if (!email || !password) throw new Error("Нужны --email и переменная окружения QIRIM_PASSWORD");
  if (!(STAFF_ROLES as readonly string[]).includes(role)) throw new Error(`Роль: одна из ${STAFF_ROLES.join(", ")}`);
  if (password.length < 12) throw new Error("Пароль — не короче 12 символов");
  const client = new Client({ connectionString: process.env.DATABASE_URL ?? "postgres://qirim:qirim_dev_only@localhost:5432/qirim_tilim" });
  await client.connect();
  try {
    const res = await client.query(
      `INSERT INTO learn.users(email, password_hash, display_name, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role,
         display_name = EXCLUDED.display_name RETURNING id`,
      [email.toLowerCase(), await hash(password, ARGON2_OPTIONS), name, role],
    );
    console.log(`Сотрудник ${email} (${role}): ${res.rows[0].id}`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
