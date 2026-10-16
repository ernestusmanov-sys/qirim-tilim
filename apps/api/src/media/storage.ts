import { Injectable } from "@nestjs/common";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/**
 * Хранилище байтов медиа. Решение владельца 14: код не привязан к хостингу — у хранилища один
 * интерфейс, в разработке это локальная папка (MEDIA_DIR, по умолчанию var/media в корне репозитория,
 * в .gitignore), в бою — S3-совместимое хранилище за тем же интерфейсом (драйвер добавится вместе
 * с выбором провайдера; MEDIA_DRIVER=s3).
 */
export interface MediaStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
}

/** Ключ — только то, что сгенерировал сервер (uuid.ext): путь наружу из папки не выходит. */
const KEY = /^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/;

@Injectable()
export class LocalMediaStorage implements MediaStorage {
  private readonly root = resolve(process.env.MEDIA_DIR ?? join(__dirname, "..", "..", "..", "..", "var", "media"));

  private path(key: string) {
    if (!KEY.test(key)) throw new Error(`Недопустимый ключ хранилища: ${key}`);
    return join(this.root, key.slice(0, 2), key);
  }

  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { flag: "wx" });          // не перезаписывать: ключ уникален
  }

  async get(key: string) {
    return readFile(this.path(key));
  }
}

/**
 * Тип файла — по первым байтам, не по расширению и не по заголовку браузера (их подделать легко).
 * SVG и прочее, что браузер может исполнить, не принимается вовсе.
 */
export function sniff(buf: Buffer): { kind: "image" | "video" | "audio"; mime: string; ext: string } | null {
  const at = (s: string, off = 0) => buf.subarray(off, off + s.length).toString("latin1") === s;
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: "image", mime: "image/jpeg", ext: "jpg" };
  if (at("\x89PNG\r\n\x1a\n")) return { kind: "image", mime: "image/png", ext: "png" };
  if (at("GIF87a") || at("GIF89a")) return { kind: "image", mime: "image/gif", ext: "gif" };
  if (at("RIFF") && at("WEBP", 8)) return { kind: "image", mime: "image/webp", ext: "webp" };
  if (at("ftyp", 4)) {
    const brand = buf.subarray(8, 12).toString("latin1");
    if (brand.startsWith("M4A")) return { kind: "audio", mime: "audio/mp4", ext: "m4a" };
    return { kind: "video", mime: "video/mp4", ext: "mp4" };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { kind: "video", mime: "video/webm", ext: "webm" };
  if (at("OggS")) return { kind: "audio", mime: "audio/ogg", ext: "ogg" };
  if (at("ID3") || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { kind: "audio", mime: "audio/mpeg", ext: "mp3" };
  return null;
}

/** Пределы размера по виду файла (байты). */
export const MAX_BYTES = { image: 10 * 1024 * 1024, video: 50 * 1024 * 1024, audio: 20 * 1024 * 1024 } as const;
