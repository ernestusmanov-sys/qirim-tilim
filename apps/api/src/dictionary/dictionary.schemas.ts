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

export type DictListQueryInput = z.infer<typeof DictListQuery>;
export type ReviewInput = z.infer<typeof ReviewIn>;
