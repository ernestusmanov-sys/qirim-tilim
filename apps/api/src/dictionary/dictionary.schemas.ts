import { z } from "zod";

/** «Словарь» — этап 3, шаг 1 (docs/architecture/14-stage3-plan.md). */

export const LEXEME_STATUSES = ["imported", "needs_review", "verified", "approved"] as const;

export const DictListQuery = z.object({
  status: z.enum([...LEXEME_STATUSES, "all"]).default("imported"),
  kind: z.enum(["word", "compound", "idiom", "proverb", "saying", "speech_formula", "term"]).optional(),
  source: z.enum(["KR", "RK", "TS", "FS", "UR", "SC", "ET"]).optional(),
  letter: z.string().trim().max(3).optional(),
  q: z.string().trim().max(100).optional(),
  decided_by: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ReviewIn = z.discriminatedUnion("action", [
  z.object({ action: z.literal("verify"), note: z.string().trim().max(2000).nullish() }),
  // Вернуть — только с комментарием (решение владельца); sense_ids — вернуть только эти значения.
  z.object({ action: z.literal("return"), note: z.string().trim().min(1, "Напишите, что исправить").max(2000),
             sense_ids: z.array(z.string().uuid()).max(60).optional() }),
  z.object({ action: z.literal("approve"), note: z.string().trim().max(2000).nullish() }),
]);

export const BatchApproveIn = z.object({ lexeme_ids: z.array(z.string().uuid()).min(1).max(200) });

/**
 * Правка слова редактором (шаг 1б): желаемое состояние значений и вариантов целиком.
 * Существующие строки — по id; без id — новые. Перевод с id из другого значения — перенос.
 * merged_from — значения этого слова, влитые в это: их переводы надо перечислить здесь же,
 * свидетельства самого значения переходят сюда. Значение, которого нет ни в списке, ни в
 * merged_from, удаляется — только если у него нет свидетельств источников.
 */
const Text = z.string().trim().min(1).max(500);
export const EditTranslationIn = z.object({
  id: z.string().uuid().optional(),
  text: Text,
  kind: z.enum(["primary", "accepted", "extra"]).default("accepted"),
});
export const EditSenseIn = z.object({
  id: z.string().uuid().optional(),
  merged_from: z.array(z.string().uuid()).max(60).default([]),
  // Тот же предел, что в очереди (review.schemas.ts SenseIn.labels): длинная «помета» — это текст, не помета.
  labels: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  government_ru: z.string().trim().max(120).nullish(),
  translations: z.array(EditTranslationIn).min(1, "У значения должен быть перевод").max(50),
});
export const EditIn = z.object({
  senses: z.array(EditSenseIn).min(1, "У слова должно остаться значение").max(60),
  variants: z.array(z.object({
    id: z.string().uuid().optional(),
    text: Text,
    kind: z.enum(["alternative", "dialect", "colloquial", "vernacular", "archaic", "spelling"]).default("alternative"),
  })).max(50).default([]),
  note: z.string().trim().max(2000).nullish(),
});

export type DictListQueryInput = z.infer<typeof DictListQuery>;
export type ReviewInput = z.infer<typeof ReviewIn>;
export type EditInput = z.infer<typeof EditIn>;
