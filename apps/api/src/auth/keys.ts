import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Ключи RS256 (05-security.md): пути из JWT_PRIVATE_KEY_PATH / JWT_PUBLIC_KEY_PATH, по умолчанию —
 * dev-пара из `npm run dev:keys` в <repo>/secrets. В тестах без ключей — временная пара в памяти.
 */
export function loadKeys(): { privateKey: string; publicKey: string } {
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
