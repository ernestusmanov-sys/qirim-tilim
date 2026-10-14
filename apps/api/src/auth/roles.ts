/** Роли сотрудников и права (05-security.md, матрица прав; решение владельца — вопрос 8). */
export const STAFF_ROLES = ["owner", "editor", "reviewer", "author", "analyst", "support"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Читать очередь и карточки: все, кто видит режим «Источник» (support — нет). */
export const REVIEW_READ: StaffRole[] = ["owner", "editor", "reviewer", "author", "analyst"];
// Решать по кандидатам (строка «lexeme-candidates … resolve» в матрице): reviewer, editor, owner.
export const REVIEW_DECIDE: StaffRole[] = ["owner", "editor", "reviewer"];

/** Argon2id, параметры OWASP 2023 (19 MiB, t=2, p=1). algorithm 2 = Argon2id. */
export const ARGON2_OPTIONS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
