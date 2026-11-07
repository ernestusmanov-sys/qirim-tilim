/** Даты и подписи раздела «Пользователи». */

const DAY = 86_400_000;

export function shortDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «сегодня, 09:12», «вчера», «4 дня назад», дальше недели — дата. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const days = Math.floor((startOfToday.getTime() - d.getTime()) / DAY) + 1;
  if (d.getTime() >= startOfToday.getTime()) {
    return `сегодня, ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  }
  if (days <= 1) return "вчера";
  if (days <= 7) return `${days} ${plural(days, "день", "дня", "дней")} назад`;
  return shortDate(iso);
}

export const ACTION_LABELS: Record<string, string> = {
  "user.block": "Заблокирован",
  "user.unblock": "Разблокирован",
  "user.sign_out": "Выход на всех устройствах",
  "user.temp_password": "Временный пароль",
  "user.role": "Смена роли",
  "user.invite": "Приглашён",
  "user.delete": "Удалён",
};

/** Версия приложения старее последней известной — подсветить. */
export function isOlder(version: string | null, latest: string | null): boolean {
  if (!version || !latest) return false;
  const a = version.split(".").map(Number);
  const b = latest.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

/** Было не раньше чем days дней назад. */
export function isRecent(iso: string | null, days: number, now = Date.now()): boolean {
  return !!iso && now - new Date(iso).getTime() < days * DAY;
}

/** Последние n дней, `YYYY-MM-DD`, от старого к сегодняшнему (часовой пояс — ученика). */
export function lastDays(n: number, timeZone = "Europe/Simferopol", now = Date.now()): string[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return Array.from({ length: n }, (_, i) => fmt.format(new Date(now - (n - 1 - i) * DAY)));
}

/**
 * Почему сервер отклонил событие ученика (0037). Код — первая часть причины; после двоеточия — текст
 * ошибки базы, его показываем как есть.
 */
export const REJECTION_LABELS: Record<string, string> = {
  unknown_release: "Курс на телефоне не с этого сервера (такой версии релиза нет)",
  invalid: "Событие не прошло проверку",
  "22P02": "Неверный формат значения для базы",
  "23502": "Не заполнено обязательное поле",
  "23503": "Ссылка на несуществующую запись",
  "23514": "Значение не прошло проверку базы",
  error: "Ошибка сервера",
};

export const EVENT_KINDS: Record<string, string> = {
  answer: "ответ", progress: "прогресс урока", favorite: "избранное", study: "«учить»", setting: "настройка",
};

export function rejectionLabel(reason: string): string {
  const code = reason.split(":")[0];
  if (REJECTION_LABELS[code]) return REJECTION_LABELS[code];
  // Код ошибки базы (5 знаков) без подписи — как есть; иначе это текст проверки события (zod, по-английски).
  return /^[0-9A-Z]{5}$/.test(code) ? reason : `${REJECTION_LABELS.invalid} (${reason})`;
}
