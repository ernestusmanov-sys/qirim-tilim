import { z } from "zod";

/**
 * События с устройства ученика (`04-offline-sync.md`, `/sync/push`). У каждого — client_event_id
 * (создаётся в момент действия, ключ идемпотентности) и клиентское время действия.
 */
const Base = { client_event_id: z.string().uuid(), occurred_at: z.string().datetime({ offset: true }) };
const Uuid = z.string().uuid();

export const OUTCOMES = ["primary", "accepted", "typo_tolerant", "wrong_form", "rejected", "empty", "partial", "submitted"] as const;

/** Ответ на упражнение. Оценку для SRS считает сервер из результата проверки, а не берёт с устройства. */
export const AnswerEvent = z.object({
  ...Base,
  kind: z.literal("answer"),
  source: z.enum(["lesson", "review"]),
  sense_id: Uuid.nullish(),
  exercise_id: z.string().max(100).nullish(),
  exercise_type: z.string().max(40).nullish(),
  lesson_id: Uuid.nullish(),
  release_version: z.number().int().positive().nullish(),
  outcome: z.enum(OUTCOMES),
  response_ms: z.number().int().min(0).max(86_400_000).nullish(),
  answer: z.string().max(4000).nullish(),
});

export const ProgressEvent = z.object({
  ...Base,
  kind: z.literal("progress"),
  lesson_id: Uuid,
  release_version: z.number().int().positive(),
  status: z.enum(["in_progress", "completed"]),
});

export const FavoriteEvent = z.object({ ...Base, kind: z.literal("favorite"), lexeme_id: Uuid, action: z.enum(["add", "remove"]) });
export const StudyEvent = z.object({ ...Base, kind: z.literal("study"), sense_id: Uuid, action: z.enum(["add", "remove"]) });

/** Значение каждой настройки проверяется своей схемой: в базу не попадает то, что не прочесть. */
export const SETTING_VALUES = {
  daily_goal_xp: z.number().int().min(1).max(500),
  goal: z.enum(["self", "family", "heritage", "work_study"]),
  start_level: z.enum(["A0", "A1"]),
  time_zone: z.string().min(1).max(64).refine((tz) => {
    try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
  }, "Неизвестный часовой пояс"),
  onboarded: z.boolean(),
  // Латиница — пока только кириллица (решение 6): поле есть, другое значение не примется.
  script_mode: z.literal("cyrillic_only"),
  interface_lang: z.literal("ru"),
} as const;
export type SettingField = keyof typeof SETTING_VALUES;

export const SettingEvent = z.object({
  ...Base,
  kind: z.literal("setting"),
  field: z.enum(Object.keys(SETTING_VALUES) as [SettingField, ...SettingField[]]),
  value: z.unknown(),
}).superRefine((e, ctx) => {
  const r = SETTING_VALUES[e.field].safeParse(e.value);
  if (!r.success) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Недопустимое значение «${e.field}»` });
});

export const SyncEvent = z.union([AnswerEvent, ProgressEvent, FavoriteEvent, StudyEvent, SettingEvent]);
export type SyncEvent = z.infer<typeof SyncEvent>;

/** Пачка: очередь на устройстве не ограничена (решение 13), приложение отправляет её частями. */
export const MAX_BATCH = 500;
export const PushBody = z.object({
  app_version: z.string().max(40).optional(),
  // Каждое событие проверяется отдельно: одно кривое не роняет пачку.
  events: z.array(z.unknown()).max(MAX_BATCH),
});
