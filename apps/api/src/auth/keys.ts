import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Ключи RS256 (05-security.md): содержимое из JWT_PRIVATE_KEY / JWT_PUBLIC_KEY (хостинг) или пути из
 * JWT_PRIVATE_KEY_PATH / JWT_PUBLIC_KEY_PATH, по умолчанию —
 * dev-пара из `npm run dev:keys` в <repo>/secrets. В тестах без ключей — временная пара в памяти.
 */
export function loadKeys(): { privateKey: string; publicKey: string } {
  // На хостинге (Render) ключи — в переменных окружения: файлов секретов в репозитории нет.
  if (process.env.JWT_PRIVATE_KEY && process.env.JWT_PUBLIC_KEY) {
    // Переменную можно задать одной строкой с «\n» вместо переводов строк.
    const pem = (v: string) => v.replace(/\\n/g, "\n");
    return { privateKey: pem(process.env.JWT_PRIVATE_KEY), publicKey: pem(process.env.JWT_PUBLIC_KEY) };
  }
  const repo = resolve(__dirname, "../../../..");
  const privPath = process.env.JWT_PRIVATE_KEY_PATH ?? resolve(repo, "secrets/jwt-private.pem");
  const pubPath = process.env.JWT_PUBLIC_KEY_PATH ?? resolve(repo, "secrets/jwt-public.pem");
  if (existsSync(privPath) && existsSync(pubPath)) {
    return { privateKey: readFileSync(privPath, "utf8"), publicKey: readFileSync(pubPath, "utf8") };
  }
  if (process.env.NODE_ENV === "test") {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    return {
      privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    };
  }
  throw new Error(`Нет ключей JWT (${privPath}). Для разработки: npm run dev:keys`);
}
