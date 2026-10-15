import { z } from "zod";

/** «Расхождения» — этап 3, шаг 3 (docs/architecture/14-stage3-plan.md). */

export const CONFLICT_RULES = ["unattached", "duplicate", "changed", "label"] as const;
export type ConflictRule = (typeof CONFLICT_RULES)[number];

/**
 * Варианты решения по правилу. Варианты ТЗ (раздел 6) — там, где они ложатся на данные; для повтора
 * перевода и разных помет — свои (вариант ТЗ «основной/устаревший…» к ним не применим).
 */
export const RULE_OPTIONS: Record<ConflictRule, readonly string[]> = {
  unattached: ["primary", "extra", "accepted", "archaic", "dialect", "rejected", "needs_check"],
  changed: ["primary", "extra", "accepted", "archaic", "dialect", "needs_check"],
  duplicate: ["keep_a", "keep_both", "needs_check"],
  label: ["add_label", "keep_label", "needs_check"],
};

export const ConflictListQuery = z.object({
  status: z.enum(["open", "resolved", "all"]).default("open"),
  rule: z.enum(CONFLICT_RULES).optional(),
  lexeme_id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ResolveIn = z.object({
  resolution: z.enum(["primary", "extra", "accepted", "archaic", "dialect", "needs_check",
    "rejected", "keep_a", "keep_both", "add_label", "keep_label"]),
  // Куда добавить перевод (unattached) или в каком значении оставить повтор (duplicate, keep_a).
  sense_id: z.string().uuid().optional(),
  note: z.string().trim().max(2000).nullish(),
});

export type ConflictListQueryInput = z.infer<typeof ConflictListQuery>;
export type ResolveInput = z.infer<typeof ResolveIn>;
