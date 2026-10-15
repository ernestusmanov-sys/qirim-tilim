import type { GroupStatus, LexemeKind, LexemeStatus, SourceCode, StaffRole, Tier } from "./types";

/** Уровни очереди (13-stage2-plan.md). В API — латиница, на экране — буквы из плана. */
export const TIERS: Array<{ code: Tier; letter: string; label: string }> = [
  { code: "A", letter: "А", label: "заглавное слово КР, подтверждено другими" },
  { code: "B", letter: "Б", label: "заглавное слово КР, только в нём" },
  { code: "F", letter: "Ф", label: "фразеологизмы" },
  { code: "C", letter: "В", label: "нет в КР, есть в 2+ источниках" },
  { code: "D", letter: "Г", label: "слово только в одном источнике" },
  { code: "E", letter: "Д", label: "описательный перевод в одном источнике" },
];

export const tierLetter = (t: Tier) => TIERS.find((x) => x.code === t)?.letter ?? t;

/** Пакетом подтверждаются только чистые группы этих уровней (решение владельца 2026-10-14). */
export const BATCH_TIERS: Tier[] = ["A", "B", "F"];

export const SOURCES: Array<{ code: SourceCode; short: string; name: string }> = [
  { code: "KR", short: "КР", name: "Крымскотатарско-русский" },
  { code: "RK", short: "РК", name: "Русско-крымскотатарский" },
  { code: "TS", short: "ТС", name: "Терминологический" },
  { code: "FS", short: "ФС", name: "Фразеологический (2015)" },
  { code: "UR", short: "УР", name: "Уроки" },
  { code: "SC", short: "КР-П", name: "Культура речи" },
  { code: "ET", short: "ЭТ", name: "Этикет" },
];

export const sourceShort = (c: SourceCode) => SOURCES.find((s) => s.code === c)?.short ?? c;

export const STATUSES: Array<{ code: GroupStatus; label: string }> = [
  { code: "pending", label: "Ждут решения" },
  { code: "postponed", label: "Отложенные" },
  { code: "decided", label: "Решённые" },
  { code: "rejected", label: "Отклонённые" },
  { code: "translation_only", label: "Только переводы (Д)" },
];

export const statusLabel = (s: GroupStatus) => STATUSES.find((x) => x.code === s)?.label ?? s;

/** Замечания генератора предложений (13-stage2-plan.md, «Замечания»). */
const ISSUES: Record<string, string> = {
  no_skeleton: "Нет статьи в КР — значения собирает редактор",
  source_needs_review: "Запись источника помечена «проверить»",
  unmapped_attestations: "Есть неразложенные свидетельства",
  no_senses: "Статья КР — только отсылка «см.»",
  homonyms: "Омонимы — решение по каждому",
  duplicate_sense: "Возможный повтор значений",
  several_phraseology_entries: "Несколько записей фразеологизма",
  label_ukrainian: "Украинский текст в пометах — убрать перед решением",
  long_label: "Помета длиннее 60 символов (толкование в пометах)",
  translation_ukrainian: "Украинские буквы в переводе — проверить",
};

export const issueLabel = (code: string) => ISSUES[code] ?? code;

const KINDS: Record<LexemeKind, string> = {
  word: "слово",
  compound: "составное слово",
  idiom: "фразеологизм",
  proverb: "пословица",
  saying: "поговорка",
  speech_formula: "речевая формула",
  term: "термин",
};

export const kindLabel = (k: LexemeKind) => KINDS[k] ?? k;

const ROLES: Record<StaffRole, string> = {
  owner: "владелец",
  editor: "редактор",
  reviewer: "проверяющий",
  author: "автор",
  analyst: "аналитик",
  support: "поддержка",
};

export const roleLabel = (r: StaffRole) => ROLES[r] ?? r;

/** Кто может принимать решения (REVIEW_DECIDE в apps/api/src/auth/roles.ts). Сервер проверяет сам. */
export const canDecide = (r: StaffRole | undefined) => r === "owner" || r === "editor" || r === "reviewer";

/** Буквы фильтра: двухбуквенные звуки отдельно (API различает «к» и «къ»). */
export const LETTERS = "а б в г гъ д дж е ё ж з и й к къ л м н нъ о п р с т у ф х ц ч ш щ ы э ю я".split(" ");

export const formatNumber = (n: number) => n.toLocaleString("ru-RU");

/** Статусы слова (раздел 7 ТЗ) — как в макете этапа 3. */
export const LEXEME_STATUSES: Array<{ code: Exclude<LexemeStatus, "draft">; label: string; hint: string }> = [
  { code: "imported", label: "Импортировано", hint: "ждут проверяющего" },
  { code: "needs_review", label: "Требует проверки", hint: "вернули редактору" },
  { code: "verified", label: "Проверено", hint: "ждут владельца" },
  { code: "approved", label: "Утверждено", hint: "видны ученику" },
];

export const lexemeStatusLabel = (s: LexemeStatus) =>
  LEXEME_STATUSES.find((x) => x.code === s)?.label ?? (s === "draft" ? "Черновик" : s);

export const REVIEW_ACTIONS: Record<string, string> = { verify: "Проверено", return: "Возвращено", approve: "Утверждено", edit: "Правка" };

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
