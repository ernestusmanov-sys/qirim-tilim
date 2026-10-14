/**
 * Dev-пара ключей RS256 для JWT (05-security.md). Пишется в <repo>/secrets/ (в .gitignore).
 * Только для локальной разработки: на staging/production ключи — из хранилища секретов.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dir = resolve(__dirname, "../../../secrets");
const priv = resolve(dir, "jwt-private.pem");
if (existsSync(priv) && !process.argv.includes("--force")) {
  console.log(`Ключи уже есть: ${dir} (перезаписать — --force)`);
  process.exit(0);
}
mkdirSync(dir, { recursive: true });
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
writeFileSync(priv, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
writeFileSync(resolve(dir, "jwt-public.pem"), publicKey.export({ type: "spki", format: "pem" }));
console.log(`Dev-ключи JWT записаны в ${dir}`);
