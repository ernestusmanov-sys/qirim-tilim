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
