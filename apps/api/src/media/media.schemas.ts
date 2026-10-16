import { z } from "zod";

/** Медиа — этап 4, шаг 5. Сведения о происхождении файла (раздел 44 ТЗ). */
const Opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const MediaMetaIn = z.object({
  origin: z.enum(["web", "generated", "own"]),
  caption_ru: z.string().trim().max(500).default(""),
  author: Opt(300),
  source_page: z.string().trim().max(1000).nullish().transform((v) => v || null)
    .refine((v) => v === null || /^https?:\/\/\S+$/.test(v), "Страница источника — ссылка http(s)://…"),
  license: z.enum(["cc0", "cc_by", "cc_by_sa", "none"]).nullish().transform((v) => v ?? null),
  generator: Opt(300),
  generated_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата — ГГГГ-ММ-ДД").nullish().transform((v) => v || null),
});

export const MediaLinkIn = MediaMetaIn.extend({
  external_url: z.string().trim().max(1000).regex(/^https:\/\/\S+$/, "Ссылка на видео — только https://…"),
});

export type MediaMetaInput = z.infer<typeof MediaMetaIn>;
