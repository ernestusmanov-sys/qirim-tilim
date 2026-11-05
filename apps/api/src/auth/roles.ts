/** Роли сотрудников и права (05-security.md, матрица прав; решение владельца — вопрос 8). */
export const STAFF_ROLES = ["owner", "editor", "reviewer", "author", "analyst", "support"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
/** Ученик (решение 7: аккаунты ученика и сотрудника разделены — у них разные входы и токены). */
export const LEARNER_ROLE = "learner";

/** Читать очередь и карточки: все, кто видит режим «Источник» (support — нет). */
export const REVIEW_READ: StaffRole[] = ["owner", "editor", "reviewer", "author", "analyst"];
// Решать по кандидатам (строка «lexeme-candidates … resolve» в матрице): reviewer, editor, owner.
export const REVIEW_DECIDE: StaffRole[] = ["owner", "editor", "reviewer"];
/** Этап 3 (решения владельца 2026-10-15): «проверено» — проверяющий (и владелец), «утверждено» — только владелец. */
export const DICT_VERIFY: StaffRole[] = ["owner", "reviewer"];
export const DICT_APPROVE: StaffRole[] = ["owner"];
/** Шаг 1б: править слово — редактор (и владелец); после правки слово снова ждёт проверяющего. */
export const DICT_EDIT: StaffRole[] = ["owner", "editor"];
/** Этап 4: курс и уроки — пишут автор (черновики), редактор, владелец (решение владельца 3). */
export const CONTENT_WRITE: StaffRole[] = ["owner", "editor", "author"];

/** Этап 7 «Пользователи» (решения владельца 2026-11-05): видеть учеников; аналитик — без почты. */
export const USERS_READ: StaffRole[] = ["owner", "editor", "analyst", "support"];
/** Блокировать ученика, выдать временный пароль, выйти на всех устройствах. */
export const USERS_MANAGE_LEARNERS: StaffRole[] = ["owner", "support"];
/** Сотрудники (список, роль, блокировка, приглашение) и удаление ученика — только владелец. */
export const USERS_OWNER: StaffRole[] = ["owner"];

/** Argon2id, параметры OWASP 2023 (19 MiB, t=2, p=1). algorithm 2 = Argon2id. */
export const ARGON2_OPTIONS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
