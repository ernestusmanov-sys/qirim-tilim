import { z } from "zod";

/** Ступени программы (решение владельца 2026-10-18): размер — сколько слов всего к концу ступени. */
export const TIERS = [
  { tier: 1, total: 100, cefr: "A0" },
  { tier: 2, total: 300, cefr: "A1, начало" },
  { tier: 3, total: 600, cefr: "A1" },
  { tier: 4, total: 1000, cefr: "A2, начало" },
  { tier: 5, total: 2000, cefr: "A2–B1" },
  { tier: 6, total: 5000, cefr: "B1–B2" },
] as const;

const Tier = z.coerce.number().int().min(1).max(6);
const Lemma = z.string().trim().toLowerCase().min(1, "Нужно слово").max(200);
const Topic = z.string().trim().max(200).nullish().transform((v) => v || null);

export const WordsQuery = z.object({
  tier: Tier.optional(),
  status: z.enum(["proposed", "approved", "removed", "all"]).default("all"),
  dict: z.enum(["none", "imported", "verified", "approved", "any"]).default("any"),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const CandidatesQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const AddIn = z.object({ lemma: Lemma, tier: Tier, topic: Topic });

export const PatchIn = z.object({
  tier: Tier.optional(),
  topic: Topic.optional(),
  sense_id: z.string().uuid().nullable().optional(),
  status: z.enum(["proposed", "removed"]).optional(),
  note: z.string().trim().max(2000).nullish(),
}).refine((v) => Object.keys(v).length > 0, "Нечего менять");

export const ApproveIn = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) });
