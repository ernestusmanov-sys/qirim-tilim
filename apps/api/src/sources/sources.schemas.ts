import { z } from "zod";

/** «Источники» — этап 3, шаг 2 (docs/architecture/14-stage3-plan.md; ТЗ, разделы 33, 44). */

const Opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

/** Юридические сведения об источнике — заполняет владелец. Сами записи источников не правятся (правило 5). */
export const SourceLegalIn = z.object({
  author: Opt(300),
  year: z.number().int().min(1000).max(2100).nullish().transform((v) => v ?? null),
  publisher: Opt(300),
  rights_status: z.enum(["granted", "public_domain", "not_needed", "unknown"]),
  license_note: Opt(2000),
  // В базе NOT NULL DEFAULT false: «не указано» = «нельзя», пока владелец не разрешил.
  redistribution_allowed: z.boolean().default(false),
  notes: Opt(2000),
});

export type SourceLegalInput = z.infer<typeof SourceLegalIn>;

/**
 * Утвердить импорт источника целиком (0029) — только владелец, частями: админка повторяет запрос,
 * пока remaining > 0. confirm — защита от случайного запроса: заглавие источника, как в списке.
 */
export const ApproveImportIn = z.object({
  confirm_title: z.string().trim().min(1).max(500),
  limit: z.number().int().min(1).max(5000).default(2000),
});
export type ApproveImportInput = z.infer<typeof ApproveImportIn>;
