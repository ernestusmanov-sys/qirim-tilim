/** Ответы apps/api (этап 2, `docs/architecture/02-api-contract.yaml`, схемы Review*). */

export type Tier = "A" | "B" | "F" | "C" | "D" | "E";
export type GroupStatus = "pending" | "postponed" | "decided" | "rejected" | "translation_only";
export type SourceCode = "KR" | "RK" | "TS" | "FS" | "UR" | "SC" | "ET";
export type StaffRole = "owner" | "editor" | "reviewer" | "author" | "analyst" | "support";
export type LexemeKind = "word" | "compound" | "idiom" | "proverb" | "saying" | "speech_formula" | "term";
export type VariantKind = "alternative" | "dialect" | "colloquial" | "vernacular" | "archaic" | "spelling";

export interface StaffUser {
  id: string;
  name: string;
  role: StaffRole;
  /** Вход по временному паролю из админки (0034) — сначала задать свой. */
  must_change_password?: boolean;
}

export interface LoginResponse {
  access_token: string;
  expires_in: number;
  user: StaffUser;
}

export interface SummaryRow {
  tier: Tier;
  status: GroupStatus;
  total: number;
  clean: number;
}

export interface QueueItem {
  id: string;
  group_key: string;
  display: string;
  tier: Tier;
  lexeme_kind: LexemeKind;
  sources: SourceCode[];
  source_count: number;
  homonyms: number;
  total_senses: number;
  confirmed_senses: number;
  issues: string[];
  status: GroupStatus;
  senses_preview: string | null;
}

export interface QueuePage {
  total: number;
  items: QueueItem[];
}

/** Свидетельство: запись другого источника, привязанная правилом к значению (или не привязанная). */
export interface Attestation {
  candidate: string;
  entry: string;
  ru: string;
  src: SourceCode;
  kind: string;
  sense: number | null;
  usage: string | null;
  labels: string[];
  location: string;
}

export interface ProposedSense {
  order: number;
  number: number | null;
  ru: string[];
  labels: string[];
  government_ru?: string | null;
  attestations: Attestation[];
}

export interface ProposedLexeme {
  entry: string | null;
  lemma: string;
  homonym: string | null;
  location: string;
  grammar_note?: string | null;
  stress_positions?: number[] | null;
  variants: Array<{ text: string; usage: string | null }>;
  duplicate_translations?: string[];
  senses: ProposedSense[];
}

export interface Proposal {
  lexemes: ProposedLexeme[];
  unmapped: Attestation[];
  phrases: string[];
  candidates: string[];
}

export interface SourceEntry {
  id: string;
  source: string;
  content_type: string;
  edition_date: string | null;
  covers: string | null;
  location: string;
  section: string | null;
  headword_raw: string;
  body_raw: string;
  parse_status: string;
  parse_issues: string[];
}

export interface Decision {
  id: string;
  action: "create" | "merge" | "postpone" | "reject";
  in_batch: boolean;
  decided_at: string;
  note: string | null;
  lexeme_ids: string[] | null;
  decided_by: string;
}

export interface GroupCard extends Omit<QueueItem, "senses_preview"> {
  candidate_count: number;
  proposal: Proposal;
  generator_version: string;
  generated_at: string;
  entries: SourceEntry[];
  phrases: Array<{ id: string; display: string; tier: Tier; status: GroupStatus }>;
  decisions: Decision[];
}

export interface LexemeHit {
  id: string;
  lemma: string;
  lexeme_kind: LexemeKind;
  homonym_index: number | null;
  review_status: string;
  translations: string | null;
}

/** Тело решения (`DecisionIn` в apps/api/src/review/review.schemas.ts). */
export interface SenseInput {
  ru: string[];
  labels: string[];
  government_ru?: string | null;
  gloss_ru?: string | null;
  attestations: string[];
}

export interface LexemeInput {
  lemma: string;
  lexeme_kind: LexemeKind;
  homonym_index?: number | null;
  grammar_note?: string | null;
  stress_positions?: number[] | null;
  variants: Array<{ text: string; kind: VariantKind }>;
  senses: SenseInput[];
  source_entry?: string | null;
}

export type DecisionInput =
  | { action: "create"; lexemes: LexemeInput[]; note?: string | null }
  | { action: "merge"; target_lexeme_id: string; senses: SenseInput[]; variants: Array<{ text: string; kind: VariantKind }>; note?: string | null }
  | { action: "postpone"; note?: string | null }
  | { action: "reject"; note?: string | null };

export interface DecisionResult {
  decision_id: string;
  status: GroupStatus;
  lexeme_ids: string[];
}

export interface BatchResult {
  confirmed: number;
  failed: number;
  results: Array<{ group_id: string; ok: boolean; lexeme_ids?: string[]; error?: string }>;
}

// ---------------------------------------------------------------- «Словарь» (этап 3, шаг 1)

export type LexemeStatus = "draft" | "imported" | "needs_review" | "verified" | "approved";

export interface DictSummary {
  draft: number;
  imported: number;
  needs_review: number;
  verified: number;
  approved: number;
}

export interface Decided {
  by: string;
  by_id: string;
  at: string;
  in_batch: boolean;
  group_id: string;
}

export interface DictItem {
  id: string;
  lemma: string;
  lexeme_kind: LexemeKind;
  homonym_index: number | null;
  review_status: LexemeStatus;
  sense_count: number;
  returned_senses: number;
  senses_preview: string | null;
  sources: SourceCode[] | null;
  open_conflicts: number;
  decided: Decided | null;
  last_review: { action: ReviewAction; by: string; at: string } | null;
}

export interface DictPage {
  total: number;
  items: DictItem[];
}

export type ReviewAction = "verify" | "return" | "approve" | "edit";

export interface DictSense {
  id: string;
  sense_order: number;
  gloss_ru: string | null;
  government_ru: string | null;
  labels_raw: string[] | null;
  review_status: LexemeStatus;
  translations: Array<{ id: string; text: string; kind: string; review_status: LexemeStatus }>;
}

export interface DictAttestation {
  id: string;
  lexeme_id: string | null;
  sense_id: string | null;
  translation_id: string | null;
  src: SourceCode | null;
  source: string;
  entry_id: string | null;
  headword_raw: string | null;
  location: string | null;
  parse_status: string | null;
}

export interface DictRevision {
  entity_table: string;
  entity_id: string;
  version: number;
  actor_type: string;
  changed_at: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  by: string | null;
}

export interface DictLexeme {
  id: string;
  lemma: string;
  lexeme_kind: LexemeKind;
  homonym_index: number | null;
  grammar_note: string | null;
  review_status: LexemeStatus;
  open_conflicts: number;
  decided: Decided | null;
  variants: Array<{ id: string; text: string; variant_kind: VariantKind; review_status: LexemeStatus }>;
  senses: DictSense[];
  attestations: DictAttestation[];
  reviews: Array<{ id: string; action: ReviewAction; sense_ids: string[] | null; note: string | null; in_batch: boolean; created_at: string; by: string }>;
  revisions: DictRevision[];
  can: { verify: boolean; return: boolean; approve: boolean; edit: boolean; own_decision: boolean; own_edit: boolean; own_verify: boolean };
}

export type ReviewInput =
  | { action: "verify"; note?: string | null }
  | { action: "return"; note: string; sense_ids?: string[] }
  | { action: "approve"; note?: string | null };

export type TranslationKind = "primary" | "accepted" | "extra";

/** Правка слова (шаг 1б) — apps/api/src/dictionary/dictionary.schemas.ts, EditIn. */
export interface EditInput {
  senses: Array<{
    id?: string;
    merged_from: string[];
    labels: string[];
    government_ru: string | null;
    translations: Array<{ id?: string; text: string; kind: TranslationKind }>;
  }>;
  variants: Array<{ id?: string; text: string; kind: VariantKind }>;
  note: string | null;
}

// ---------------------------------------------------------------- «Расхождения» (этап 3, шаг 3)

export type ConflictRule = "unattached" | "duplicate" | "changed" | "label";
export type Resolution =
  | "primary" | "extra" | "accepted" | "archaic" | "dialect" | "needs_check"
  | "rejected" | "keep_a" | "keep_both" | "add_label" | "keep_label" | "gone";

export type ConflictSummary = Record<ConflictRule | "manual", { open: number; needs_check: number }>;

export interface ConflictItem {
  id: string;
  lexeme_id: string;
  lemma: string;
  lexeme_status: LexemeStatus;
  rule: ConflictRule | null;
  status: "open" | "resolved";
  resolution: Resolution | null;
  description: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface ConflictPage {
  total: number;
  items: ConflictItem[];
}

export interface ConflictDetail extends ConflictItem {
  resolution_note: string | null;
  detail: {
    ru?: string; src?: SourceCode | null; location?: string | null; entry?: string;
    text?: string; senses?: string[]; translation_id?: string; sense_id?: string; label?: string;
  };
  senses: Array<{ id: string; sense_order: number; labels_raw: string[] | null;
    translations: Array<{ id: string; text: string; kind: string; usage_label: string | null }> }>;
  history: Array<{ version: number; changed_at: string; old_value: Record<string, unknown> | null;
    new_value: Record<string, unknown> | null; by: string | null }>;
  source_entry: { id: string; headword_raw: string; body_raw: string; location: string | null; source: string } | null;
  options: Exclude<Resolution, "gone">[];
  can_resolve: boolean;
}

export interface ResolveInput {
  resolution: Exclude<Resolution, "gone">;
  sense_id?: string;
  note?: string | null;
}

// ---------------------------------------------------------------- «Источники» (этап 3, шаг 2)

export type SourceRole = "primary" | "secondary" | "external";
export type RightsStatus = "granted" | "public_domain" | "not_needed" | "unknown";

export interface SourceItem {
  id: string;
  title: string;
  kind: string;
  /** Слов из этого источника со статусом «импортировано» — владелец может утвердить импорт целиком (0029). */
  imported_lexemes: number;
  author: string | null;
  year: number | null;
  publisher: string | null;
  content_type: string | null;
  direction: string | null;
  source_role: SourceRole;
  rights_status: RightsStatus;
  license_note: string | null;
  redistribution_allowed: boolean;
  notes: string | null;
  created_at: string;
  legal_updated_at: string | null;
  legal_updated_by: string | null;
  entries: number;
  attestations: number;
  files: Array<{ id: string; name: string; edition_date: string | null; edition_role: string | null; covers: string | null; format: string | null; uploaded_at: string }>;
}

export interface SourceLegalInput {
  author: string | null;
  year: number | null;
  publisher: string | null;
  rights_status: RightsStatus;
  license_note: string | null;
  redistribution_allowed: boolean;
  notes: string | null;
}

export interface SourceEntryView {
  id: string;
  ordinal: number;
  headword_raw: string;
  body_raw: string;
  headword_spans: Array<{ kind: string; text: string }> | null;
  body_spans: Array<{ kind: string; text: string }> | null;
  location: string | null;
  page: number | null;
  section: string | null;
  entry_kind: string | null;
  parse_status: string;
  parse_notes: string[] | null;
  parse_issues: unknown;
  duplicate_of_id: string | null;
  file: string;
  edition_date: string | null;
  edition_role: string | null;
  covers: string | null;
  archive_path: string | null;
  source_id: string;
  source: string;
  author: string | null;
  content_type: string | null;
  direction: string | null;
  source_role: SourceRole;
  neighbours: Array<{ id: string; ordinal: number; headword_raw: string; body_preview: string; location: string | null; parse_status: string }>;
  lexemes: Array<{ id: string; lemma: string; review_status: LexemeStatus; level: "lexeme" | "sense" | "translation"; sense_order: number | null }>;
}

// ---------------------------------------------------------------- «Журнал решений» (этап 3, шаг 4)

export type JournalAction =
  | "created" | "merged" | "postponed" | "rejected" | "verified" | "returned" | "approved" | "edited" | "conflict" | "source"
  | "lesson_submitted" | "lesson_reviewed" | "lesson_returned" | "release_published";

export interface JournalItem {
  at: string;
  kind: "queue" | "review" | "conflict" | "source" | "lesson" | "release";
  action: JournalAction;
  lexeme_id: string | null;
  target: string | null;
  lemma: string | null;
  subject: string | null;
  note: string | null;
  extra: { in_batch?: boolean; lexemes?: number; senses?: number; resolution?: string; rule?: string;
    conflict_id?: string; source_id?: string; fields?: Record<string, unknown>; group_id?: string; lesson_id?: string; version?: number };
  actor: string | null;
  actor_role: StaffRole | null;
}

export interface JournalPage {
  total: number;
  items: JournalItem[];
}

// ---------------------------------------------------------------- «Курс» (этап 4, шаг 1)

export type LessonStatus = "draft" | "in_review" | "reviewed";

export interface CourseLesson {
  id: string;
  title: string;
  goal: string | null;
  order: number;
  status: LessonStatus;
  is_hidden: boolean;
  copied_from: string | null;
  updated_at: string;
  blocks: number;
  created_by: string | null;
  updated_by: string | null;
}
export interface CourseTopic { id: string; title: string; goal: string | null; order: number; lessons: CourseLesson[] }
export interface CourseSection { id: string; title: string; order: number; topics: CourseTopic[] }
export interface CourseLevel { id: string; code: string; title: string | null; order: number; sections: CourseSection[] }
export interface CourseTree { id: string; title: string; description: string | null; levels: CourseLevel[] }

// ---------------------------------------------------------------- «Конструктор урока» (этап 4, шаг 2)

export type BlockType =
  | "text" | "rule" | "word_card" | "example" | "table" | "dialogue" | "reading"
  | "image" | "audio" | "video" | "exercise" | "test" | "review";

export interface SourceRef { kind: "library" | "source_entry"; ref: string; label: string }

export interface LessonBlock {
  id: string;
  block_type: BlockType;
  order: number;
  schema_version: number;
  props: Record<string, unknown>;
  updated_at: string;
  problems: string[];
  has_kt: boolean;
  exercise_id?: string | null;
}

export interface LessonWord {
  id: string;
  lemma: string;
  homonym_index: number | null;
  review_status: LexemeStatus;
  lexeme_kind: string;
  senses: Array<{ id: string; sense_order: number; labels: string[] | null; translations: string[] }>;
  skeleton_location: string | null;
}

export interface LessonDetail {
  id: string;
  title: string;
  goal: string | null;
  status: LessonStatus;
  is_hidden: boolean;
  updated_at: string;
  topic_id: string;
  topic: string;
  section: string;
  level: string;
  created_by: string | null;
  updated_by: string | null;
  blocks: LessonBlock[];
  words: LessonWord[];
  grammar: Array<{ id: string; title: string }>;
  media: Array<{ id: string; kind: MediaKind; origin: MediaOrigin; external_url: string | null; caption_ru: string; problems: string[] }>;
  checks: Array<{ kind: "incomplete" | "unapproved_word" | "broken" | "empty" | "media" | "exercise"; text: string; block_id?: string }>;
  exercises: Exercise[];
  reviews: Array<{ id: string; action: "submit" | "approve" | "return"; note: string | null; created_at: string; by: string }>;
  can?: { submit: boolean; approve: boolean; return: boolean; own_edit: boolean };
}

// ---------------------------------------------------------------- упражнения (этап 5)

export type ExerciseType =
  | "choose_translation" | "choose_word" | "match" | "type_answer" | "assemble" | "find_error"
  | "choose_form" | "transform" | "fill_blanks" | "reading_question" | "translate" | "free_response";
export type AnswerKind = "primary" | "accepted" | "extra" | "rejected";
export interface ExerciseAnswer { kind: AnswerKind; value: string; hint?: string | null }
export interface Exercise {
  id: string;
  lesson_id: string;
  exercise_type: ExerciseType;
  title: string;
  config: Record<string, unknown>;
  updated_at: string;
  problems: string[];
  ready: boolean;
  presented: { id: string; type: ExerciseType; title: string; task: Record<string, unknown>; key: Record<string, unknown>; problems: string[] };
}
export type ExerciseOutcome = "primary" | "accepted" | "typo_tolerant" | "wrong_form" | "rejected" | "empty" | "partial" | "submitted";
export interface ExerciseGrade { outcome: ExerciseOutcome; correct: boolean; expected?: string; hint?: string | null; details?: unknown }
export interface ExerciseResponse { answer?: string; choice?: string; index?: number; pairs?: Array<[string, string]>; answers?: string[] }

export interface GrammarTopic {
  id: string;
  title: string;
  explanation_md: string | null;
  examples: Array<{ kt: string; ru: string }>;
  order: number | null;
  updated_at: string;
  updated_by: string | null;
  used_in: number;
}

// ---------------------------------------------------------------- «Библиотека» (этап 4, шаг 3)

export type LibraryMaterial = "lessons" | "speech_errors" | "speech_appendix" | "etiquette" | "textbooks" | "reading";
export type InsertAs = "example" | "table" | "dialogue" | "reading" | "find_error";

export interface LibraryItem {
  id: string;
  material: LibraryMaterial;
  type: string;
  title: string | null;
  lesson: number | null;
  section: string | null;
  location: string | null;
  source: string;
  file: string;
  edition_date: string | null;
  parse_status: string;
  text: string[];
  pairs: Array<{ kt: string; ru: string }>;
  label: string;
  wrong?: string[];
  right?: string[];
}
export interface LibraryListItem extends LibraryItem { used_in: number }
export interface LibraryDetail extends LibraryItem {
  used_in: Array<{ id: string; title: string; status: LessonStatus }>;
  formats: InsertAs[];
}
export type LibrarySummary = Record<LibraryMaterial, { label: string; total: number; types: Record<string, number> }>;

// ---------------------------------------------------------------- «Публикация» (этап 4, шаг 4)

export interface ReleasePreview {
  course_id: string;
  lessons: Array<{ id: string; title: string; path: string; status: LessonStatus; verdict: "included" | "held" | "skipped"; reasons: string[]; omitted: number }>;
  counts: { included: number; held: number; skipped: number };
  /** reordered — состав уроков тот же, но изменился порядок или названия разделов и тем. */
  diff: { added: string[]; changed: string[]; removed: string[]; reordered?: true };
  next_version: number;
  previous: { version: number; published_at: string } | null;
}

export interface ReleaseItem {
  id: string;
  version: number;
  note: string | null;
  summary: { lessons?: number; held?: number; added?: string[]; changed?: string[]; removed?: string[] };
  published_at: string;
  published_by: string | null;
}

// ---------------------------------------------------------------- «Медиа» (этап 4, шаг 5)

export type MediaKind = "image" | "video" | "audio";
export type MediaOrigin = "web" | "generated" | "own";
export type MediaLicense = "cc0" | "cc_by" | "cc_by_sa" | "none";

export interface MediaMeta {
  origin: MediaOrigin;
  caption_ru: string;
  author: string | null;
  source_page: string | null;
  license: MediaLicense | null;
  generator: string | null;
  generated_on: string | null;
}

export interface MediaItem extends MediaMeta {
  id: string;
  kind: MediaKind;
  storage_key: string | null;
  external_url: string | null;
  mime: string | null;
  size_bytes: string | null;
  original_name: string | null;
  first_published_at: string | null;
  created_at: string;
  problems: string[];
  used_in?: number | Array<{ id: string; title: string; status: string }>;
  created_by_name?: string | null;
}

// ---------------------------------------------------------------- «Пользователи» (этап 7, шаг 1)

export type LearnerFilter = "all" | "active7" | "active30" | "inactive30" | "disabled";

export interface AccountBase {
  id: string;
  /** null — аналитику почту не показываем (решение владельца 4). */
  email: string | null;
  display_name: string;
  created_at: string;
  disabled_at: string | null;
  disabled_reason: string | null;
  must_change_password: boolean;
}

export interface LearnerRow extends AccountBase {
  last_sync_at: string | null;
  app_version: string | null;
  lessons_done: number;
  xp: number;
  /** Событий, отклонённых сервером за 7 дней (0037). */
  rejected_7d: number;
}

export interface LearnerPage { total: number; lessons_total: number; items: LearnerRow[] }

export interface UserAction { occurred_at: string; action: string; detail: Record<string, unknown>; actor: string | null }

export interface LearnerDetail {
  user: AccountBase;
  settings: { daily_goal_xp: number; time_zone: string; start_level: string | null; goal: string | null } | null;
  devices: Array<{ device_id: string; registered_at: string; last_sync_at: string | null; app_version: string | null; signed_in: boolean }>;
  xp: { total: number; level: number; streak: number; longest_streak: number; by_day: Record<string, number> };
  lessons_done: number;
  lessons_total: number;
  recent_lessons: Array<{ lesson_id: string; title: string; status: "in_progress" | "completed"; started_at: string | null; completed_at: string | null }>;
  answers: { total: number; right: number };
  studying: number;
  mistakes: Array<{ sense_id: string; lemma: string | null; gloss_ru: string | null; wrong: number; answers: number }>;
  rejected: {
    total: number;
    last_7d: number;
    reasons: Array<{ reason: string; kind: string | null; n: number; last_at: string }>;
    recent: Array<{ id: string; received_at: string; device_id: string; app_version: string | null; kind: string | null; reason: string; event: unknown }>;
  };
  actions: UserAction[];
}

export interface StaffRow extends Omit<AccountBase, "email"> { email: string; role: StaffRole; last_login_at: string | null }
