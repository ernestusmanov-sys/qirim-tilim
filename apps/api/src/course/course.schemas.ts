import { z } from "zod";

/** «Курс» — этап 4, шаг 1 (docs/architecture/15-stage4-plan.md). */

const Title = z.string().trim().min(1, "Нужно название").max(200);
const Goal = z.string().trim().max(500).nullish().transform((v) => v || null);
const Uuid = z.string().uuid();
/** Место среди соседей, с нуля; больше числа соседей — в конец. */
const Position = z.number().int().min(0).max(10_000);

export const SectionIn = z.object({ level_id: Uuid, title: Title });
export const TopicIn = z.object({ section_id: Uuid, title: Title, goal: Goal });
export const LessonIn = z.object({ topic_id: Uuid, title: Title, goal: Goal });

export const RenameIn = z.object({ title: Title });
export const TopicPatch = z.object({ title: Title.optional(), goal: Goal.optional() })
  .refine((v) => Object.keys(v).length > 0, "Нечего менять");
export const LessonPatch = z.object({ title: Title.optional(), goal: Goal.optional(), is_hidden: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, "Нечего менять");

export const MoveSectionIn = z.object({ position: Position });
export const MoveTopicIn = z.object({ section_id: Uuid, position: Position });
export const MoveLessonIn = z.object({ topic_id: Uuid, position: Position });

export type TopicPatchInput = z.infer<typeof TopicPatch>;
export type LessonPatchInput = z.infer<typeof LessonPatch>;
