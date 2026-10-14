import { z } from "zod";

/** Входные данные очереди и решений (13-stage2-plan.md, шаг 2). */

const Text = z.string().trim().min(1).max(500);
const Uuid = z.string().uuid();

export const ListQuery = z.object({
  tier: z.enum(["A", "B", "F", "C", "D", "E"]).optional(),
  status: z.enum(["pending", "postponed", "decided", "rejected", "translation_only"]).default("pending"),
  clean: z.enum(["true", "false"]).optional(),       // только чистые / только с замечаниями
  source: z.enum(["KR", "RK", "TS", "FS", "UR", "SC", "ET"]).optional(),
  letter: z.string().trim().max(3).optional(),       // «а», «гъ», «дж»…
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const SenseIn = z.object({
  ru: z.array(Text).min(1).max(50),
  labels: z.array(z.string().trim().max(60)).max(20).default([]),
  government_ru: z.string().trim().max(120).nullish(),
  gloss_ru: z.string().trim().max(500).nullish(),
  attestations: z.array(Uuid).max(200).default([]),  // кандидаты-свидетельства из этой группы
});

export const VariantIn = z.object({
  text: Text,
  kind: z.enum(["alternative", "dialect", "colloquial", "vernacular", "archaic", "spelling"]).default("alternative"),
});

export const LexemeIn = z.object({
  lemma: Text,
  lexeme_kind: z.enum(["word", "compound", "idiom", "proverb", "saying", "speech_formula", "term"]),
  homonym_index: z.number().int().min(1).max(20).nullish(),
  grammar_note: z.string().trim().max(120).nullish(),
  stress_positions: z.array(z.number().int().min(0)).max(20).nullish(),
  variants: z.array(VariantIn).max(50).default([]),
  senses: z.array(SenseIn).min(1).max(60),
  source_entry: Uuid.nullish(),                      // заглавная статья, из которой взят каркас
});

const Note = z.string().trim().max(2000).nullish();

export const DecisionIn = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), lexemes: z.array(LexemeIn).min(1).max(20), note: Note }),
  z.object({ action: z.literal("merge"), target_lexeme_id: Uuid, senses: z.array(SenseIn).min(1).max(60),
             variants: z.array(VariantIn).max(50).default([]), note: Note }),
  z.object({ action: z.literal("postpone"), note: Note }),
  z.object({ action: z.literal("reject"), note: Note }),
]);

export const BatchIn = z.object({ group_ids: z.array(Uuid).min(1).max(200) });

export type SenseInput = z.infer<typeof SenseIn>;
export type VariantInput = z.infer<typeof VariantIn>;
export type LexemeInput = z.infer<typeof LexemeIn>;
export type DecisionInput = z.infer<typeof DecisionIn>;
export type ListQueryInput = z.infer<typeof ListQuery>;
