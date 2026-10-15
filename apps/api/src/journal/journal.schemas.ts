import { z } from "zod";

/** «Журнал решений» — этап 3, шаг 4. */
export const JOURNAL_ACTIONS = [
  "created", "merged", "postponed", "rejected", "verified", "returned", "approved", "edited", "conflict", "source",
  "lesson_submitted", "lesson_reviewed", "lesson_returned", "release_published",
] as const;

export const JournalQuery = z.object({
  actor: z.string().uuid().optional(),
  action: z.enum(JOURNAL_ACTIONS).optional(),
  lexeme: z.string().uuid().optional(),
  period: z.enum(["today", "week", "month", "all"]).default("week"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type JournalQueryInput = z.infer<typeof JournalQuery>;
