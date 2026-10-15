import { z } from "zod";
import { BLOCK_TYPES } from "./blocks";

/** Конструктор урока и справочник грамматики — этап 4, шаг 2. */

export const AddBlockIn = z.object({
  block_type: z.enum(BLOCK_TYPES as [string, ...string[]]),
  props: z.unknown().optional(),                 // нет — пустая заготовка, автор заполнит
  position: z.number().int().min(0).max(1000).optional(),
});
export const PatchBlockIn = z.object({ props: z.unknown() });
export const MoveBlockIn = z.object({ position: z.number().int().min(0).max(1000) });

export const GrammarIn = z.object({
  title: z.string().trim().min(1, "Нужен заголовок").max(200),
  explanation_md: z.string().trim().max(20_000).default(""),
  examples: z.array(z.object({ kt: z.string().trim().min(1).max(2000), ru: z.string().trim().max(4000).default("") })).max(40).default([]),
});

export const NoteIn = z.object({ note: z.string().trim().max(2000).nullish().transform((v) => v || null) });
export const ReturnIn = z.object({ note: z.string().trim().min(1, "Напишите, что исправить").max(2000) });

export type GrammarInput = z.infer<typeof GrammarIn>;
