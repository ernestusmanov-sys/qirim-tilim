import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { hash } from "@node-rs/argon2";
import { GradeOutcome, summarizeXp, XpSummary } from "@qirim/srs";
import { randomInt } from "node:crypto";
import { PoolClient } from "pg";
import type { Actor } from "../auth/auth.guard";
import { ARGON2_OPTIONS, LEARNER_ROLE, StaffRole, USERS_MANAGE_LEARNERS } from "../auth/roles";
import { DbService } from "../db/db.service";
import { z } from "zod";
import { LearnerFilter } from "./users.schemas";

/** Без похожих знаков (0/O, 1/l/I): временный пароль диктуют и переписывают руками. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** 12 случайных знаков (≈ 69 бит) группами по 4: `vK7m-2qPx-Rt9e`. */
export function temporaryPassword(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((g) => g.join("")).join("-");
}

interface UserRow {
  id: string; email: string; display_name: string; role: string; created_at: Date;
  disabled_at: Date | null; disabled_reason: string | null; must_change_password: boolean;
}

const FILTERS: Record<z.infer<typeof LearnerFilter>, string> = {
  all: "true",
  active7: "d.last_sync_at > now() - interval '7 days'",
  active30: "d.last_sync_at > now() - interval '30 days'",
  inactive30: "(d.last_sync_at IS NULL OR d.last_sync_at <= now() - interval '30 days')",
  disabled: "u.disabled_at IS NOT NULL",
};

/**
 * Раздел «Пользователи» (этап 7, шаг 1; 22-stage7-users-plan.md). Кто что может — решения владельца
 * 2026-11-05; база дублирует главное (0034): сотрудника меняет только владелец, последний владелец
 * остаётся. Каждое действие — запись в ops.admin_audit.
 */
@Injectable()
export class UsersService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Аналитик видит учеников без почты (решение 4). */
  private hideEmail(actor: Actor) {
    return actor.role === "analyst";
  }

  async learners(actor: Actor, q: { q?: string; filter: z.infer<typeof LearnerFilter>; offset: number; limit: number }) {
    const search = q.q ? `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    // Аналитик ищет только по имени — иначе поиском по почте он узнал бы почту.
    const where = `u.role = 'learner' AND ${FILTERS[q.filter]}
      AND ($1::text IS NULL OR u.display_name ILIKE $1 ${this.hideEmail(actor) ? "" : "OR u.email ILIKE $1"})`;
    const from = `FROM learn.users u
      LEFT JOIN LATERAL (
        SELECT max(last_sync_at) AS last_sync_at,
               (array_agg(app_version ORDER BY last_sync_at DESC NULLS LAST))[1] AS app_version
        FROM learn.devices WHERE user_id = u.id) d ON true`;
    const rows = await this.db.query<UserRow & { last_sync_at: Date | null; app_version: string | null; lessons_done: number; rejected_7d: number }>(
      `SELECT u.id, u.email, u.display_name, u.role, u.created_at, u.disabled_at, u.disabled_reason, u.must_change_password,
              d.last_sync_at, d.app_version,
              (SELECT count(*)::int FROM learn.user_progress p WHERE p.user_id = u.id AND p.status = 'completed') AS lessons_done,
              (SELECT count(*)::int FROM learn.sync_rejections r
                WHERE r.user_id = u.id AND r.received_at > now() - interval '7 days') AS rejected_7d
       ${from} WHERE ${where} ORDER BY u.created_at DESC OFFSET $2 LIMIT $3`, [search, q.offset, q.limit]);
    const [{ total }] = await this.db.query<{ total: number }>(`SELECT count(*)::int AS total ${from} WHERE ${where}`, [search]);
    const xp = await this.xpFor(rows.map((r) => r.id));
    return {
      total,
      lessons_total: await this.lessonsTotal(),
      items: rows.map((r) => ({
        ...this.publicUser(actor, r),
        last_sync_at: r.last_sync_at, app_version: r.app_version, lessons_done: r.lessons_done, xp: xp.get(r.id)?.total ?? 0,
        rejected_7d: r.rejected_7d,
      })),
    };
  }

  async learner(actor: Actor, id: string) {
    const u = await this.find(id);
    if (u.role !== LEARNER_ROLE) throw new NotFoundException("Ученик не найден");
    const [settings] = await this.db.query<{ daily_goal_xp: number; time_zone: string; start_level: string | null; goal: string | null }>(
      "SELECT daily_goal_xp, time_zone, start_level, goal FROM learn.user_settings WHERE user_id = $1", [id]);
    const devices = await this.db.query(
      `SELECT d.device_id, d.registered_at, d.last_sync_at, d.app_version,
              EXISTS (SELECT 1 FROM learn.refresh_tokens t WHERE t.user_id = d.user_id AND t.device_id = d.device_id
                        AND t.revoked_at IS NULL AND t.expires_at > now()) AS signed_in
       FROM learn.devices d WHERE d.user_id = $1 ORDER BY d.last_sync_at DESC NULLS LAST, d.registered_at DESC`, [id]);
    const xp = (await this.xpFor([id], settings)).get(id)!;
    const lessons = await this.db.query(
      `SELECT p.lesson_id, coalesce(l.title, 'урок удалён') AS title, p.status, p.started_at, p.completed_at
       FROM learn.user_progress p LEFT JOIN content.lessons l ON l.id = p.lesson_id
       WHERE p.user_id = $1 ORDER BY coalesce(p.completed_at, p.started_at) DESC NULLS LAST LIMIT 10`, [id]);
    const [answers] = await this.db.query<{ total: number; right: number }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE outcome IN ('primary', 'accepted', 'typo_tolerant'))::int AS right
       FROM learn.review_events WHERE user_id = $1 AND outcome NOT IN ('submitted', 'empty')`, [id]);
    // Частые ошибки — значения слов, где неверных ответов больше всего (хотя бы два).
    const mistakes = await this.db.query(
      `SELECT e.sense_id, x.lemma_cyrillic AS lemma, s.gloss_ru, count(*) FILTER (WHERE e.outcome IN ('rejected', 'wrong_form'))::int AS wrong,
              count(*)::int AS answers
       FROM learn.review_events e
       LEFT JOIN lang.senses s ON s.id = e.sense_id LEFT JOIN lang.lexemes x ON x.id = s.lexeme_id
       WHERE e.user_id = $1 AND e.sense_id IS NOT NULL
       GROUP BY e.sense_id, x.lemma_cyrillic, s.gloss_ru
       HAVING count(*) FILTER (WHERE e.outcome IN ('rejected', 'wrong_form')) >= 2
       ORDER BY wrong DESC, answers DESC LIMIT 10`, [id]);
    const [{ studying }] = await this.db.query<{ studying: number }>(
      "SELECT count(*)::int AS studying FROM learn.user_items WHERE user_id = $1 AND studying", [id]);
    // Отклонённые сервером события (0037): телефон их удалил, здесь они — чтобы ошибку было видно.
    const [rejectedCount] = await this.db.query<{ total: number; last_7d: number }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE received_at > now() - interval '7 days')::int AS last_7d
       FROM learn.sync_rejections WHERE user_id = $1`, [id]);
    const rejectedReasons = await this.db.query(
      `SELECT split_part(reason, ':', 1) AS reason, kind, count(*)::int AS n, max(received_at) AS last_at
       FROM learn.sync_rejections WHERE user_id = $1 GROUP BY 1, 2 ORDER BY last_at DESC LIMIT 20`, [id]);
    const rejectedRecent = await this.db.query(
      `SELECT id, received_at, device_id, app_version, kind, reason, event
       FROM learn.sync_rejections WHERE user_id = $1 ORDER BY received_at DESC LIMIT 20`, [id]);
    return {
      user: this.publicUser(actor, u),
      settings: settings ?? null,
      devices,
      xp: { total: xp.total, level: xp.level.level, streak: xp.streak, longest_streak: xp.longest_streak, by_day: xp.by_day },
      lessons_done: (await this.db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM learn.user_progress WHERE user_id = $1 AND status = 'completed'", [id]))[0].n,
      lessons_total: await this.lessonsTotal(),
      recent_lessons: lessons,
      answers,
      studying,
      mistakes,
      rejected: { ...rejectedCount, reasons: rejectedReasons, recent: rejectedRecent },
      actions: await this.actions(id),
    };
  }

  async staff() {
    const rows = await this.db.query<UserRow & { last_login_at: Date | null }>(
      `SELECT u.id, u.email, u.display_name, u.role, u.created_at, u.disabled_at, u.disabled_reason, u.must_change_password,
              (SELECT max(issued_at) FROM learn.refresh_tokens t WHERE t.user_id = u.id AND t.audience = 'staff') AS last_login_at
       FROM learn.users u WHERE u.role <> 'learner' ORDER BY u.role = 'owner' DESC, u.created_at`);
    return { items: rows };
  }

  async staffMember(id: string) {
    const u = await this.find(id);
    if (u.role === LEARNER_ROLE) throw new NotFoundException("Сотрудник не найден");
    const [{ last_login_at }] = await this.db.query<{ last_login_at: Date | null }>(
      "SELECT max(issued_at) AS last_login_at FROM learn.refresh_tokens WHERE user_id = $1", [id]);
    return { user: { ...u, last_login_at }, actions: await this.actions(id) };
  }

  // ------------------------------------------------------------------ действия

  async block(actor: Actor, id: string, reason: string | undefined) {
    await this.act(actor, id, "user.block", async (c, u) => {
      if (u.disabled_at) throw new ConflictException("Аккаунт уже заблокирован");
      await c.query("UPDATE learn.users SET disabled_at = now(), disabled_by = $2, disabled_reason = $3 WHERE id = $1",
        [id, actor.id, reason || null]);
      await this.revokeAll(c, id, "account_disabled");
      return { reason: reason || null };
    });
  }

  async unblock(actor: Actor, id: string) {
    await this.act(actor, id, "user.unblock", async (c, u) => {
      if (!u.disabled_at) throw new ConflictException("Аккаунт не заблокирован");
      await c.query("UPDATE learn.users SET disabled_at = NULL, disabled_by = NULL, disabled_reason = NULL WHERE id = $1", [id]);
      return { was_reason: u.disabled_reason };
    });
  }

  async signOutEverywhere(actor: Actor, id: string) {
    await this.act(actor, id, "user.sign_out", async (c) => ({ revoked: await this.revokeAll(c, id, "admin") }));
  }

  /** Временный пароль: показывается один раз; все входы отзываются, при входе — сменить (решение 2). */
  async temporaryPassword(actor: Actor, id: string) {
    const password = temporaryPassword();
    const hashed = await hash(password, ARGON2_OPTIONS);
    await this.act(actor, id, "user.temp_password", async (c) => {
      await c.query("UPDATE learn.users SET password_hash = $2, must_change_password = true WHERE id = $1", [id, hashed]);
      await this.revokeAll(c, id, "admin");
      return {};
    });
    return { password };
  }

  async setRole(actor: Actor, id: string, role: StaffRole) {
    await this.act(actor, id, "user.role", async (c, u) => {
      if (u.role === LEARNER_ROLE) throw new BadRequestException("Ученик и сотрудник — разные аккаунты");
      if (u.role === role) return null;
      await c.query("UPDATE learn.users SET role = $2 WHERE id = $1", [id, role]);
      return { from: u.role, to: role };
    });
  }

  async invite(actor: Actor, body: { email: string; display_name: string; role: StaffRole }) {
    const password = temporaryPassword();
    const hashed = await hash(password, ARGON2_OPTIONS);
    const id = await this.db.tx(actor.id, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO learn.users(email, password_hash, display_name, role, must_change_password)
         VALUES ($1, $2, $3, $4, true) ON CONFLICT (email) DO NOTHING RETURNING id`,
        [body.email.toLowerCase(), hashed, body.display_name, body.role]);
      if (!rows[0]) throw new ConflictException("Этот адрес уже есть — найдите человека в списке");
      await this.audit(c, actor, "user.invite", rows[0].id, { email: body.email.toLowerCase(), role: body.role });
      return rows[0].id;
    });
    return { id, password };
  }

  /** Удаление ученика — только владелец, с вводом почты (решение 3); всё его — каскадом (0023). */
  async deleteLearner(actor: Actor, id: string, confirmEmail: string) {
    await this.db.tx(actor.id, async (c) => {
      const u = await this.lock(c, id);
      if (u.role !== LEARNER_ROLE) throw new BadRequestException("Удалить можно только ученика — сотрудника блокируют");
      if (confirmEmail.toLowerCase() !== u.email.toLowerCase()) throw new BadRequestException("Почта не совпадает");
      await c.query("DELETE FROM learn.users WHERE id = $1", [id]);
      await this.audit(c, actor, "user.delete", id, { email: u.email, display_name: u.display_name });
    });
  }

  // ------------------------------------------------------------------ служебное

  /**
   * Одно действие над аккаунтом: права по роли цели, строка под блокировкой, запись в журнал. Над
   * сотрудником — только владелец; над учеником — владелец и поддержка (решение 1). Себе — нельзя
   * (кроме смены пароля, она в auth/staff/password).
   */
  private async act(actor: Actor, id: string, action: string,
    fn: (c: PoolClient, u: UserRow) => Promise<Record<string, unknown> | null>) {
    await this.db.tx(actor.id, async (c) => {
      const u = await this.lock(c, id);
      if (u.id === actor.id) throw new ForbiddenException("Со своим аккаунтом это действие не делают");
      if (u.role !== LEARNER_ROLE && actor.role !== "owner") throw new ForbiddenException("Сотрудниками управляет только владелец");
      if (u.role === LEARNER_ROLE && !USERS_MANAGE_LEARNERS.includes(actor.role)) {
        throw new ForbiddenException("Недостаточно прав для этого действия");
      }
      const detail = await fn(c, u);
      if (detail) await this.audit(c, actor, action, id, detail);
    });
  }

  private async lock(c: PoolClient, id: string): Promise<UserRow> {
    const { rows } = await c.query<UserRow>(
      `SELECT id, email, display_name, role, created_at, disabled_at, disabled_reason, must_change_password
       FROM learn.users WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new NotFoundException("Пользователь не найден");
    return rows[0];
  }

  private async find(id: string): Promise<UserRow> {
    const [u] = await this.db.query<UserRow>(
      `SELECT id, email, display_name, role, created_at, disabled_at, disabled_reason, must_change_password
       FROM learn.users WHERE id = $1`, [id]);
    if (!u) throw new NotFoundException("Пользователь не найден");
    return u;
  }

  private async revokeAll(c: PoolClient, id: string, reason: "admin" | "account_disabled") {
    const { rowCount } = await c.query(
      "UPDATE learn.refresh_tokens SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL", [id, reason]);
    return rowCount ?? 0;
  }

  private async audit(c: PoolClient, actor: Actor, action: string, id: string, detail: Record<string, unknown>) {
    await c.query(
      "INSERT INTO ops.admin_audit(actor_id, action, target_table, target_id, detail) VALUES ($1, $2, 'learn.users', $3, $4)",
      [actor.id, action, id, detail]);
  }

  private async actions(id: string) {
    return this.db.query(
      `SELECT a.occurred_at, a.action, a.detail, coalesce(u.display_name, u.email) AS actor
       FROM ops.admin_audit a LEFT JOIN learn.users u ON u.id = a.actor_id
       WHERE a.target_table = 'learn.users' AND a.target_id = $1 ORDER BY a.occurred_at DESC LIMIT 50`, [id]);
  }

  private publicUser(actor: Actor, u: UserRow) {
    return {
      id: u.id, email: this.hideEmail(actor) ? null : u.email, display_name: u.display_name, created_at: u.created_at,
      disabled_at: u.disabled_at, disabled_reason: u.disabled_reason, must_change_password: u.must_change_password,
    };
  }

  private async lessonsTotal() {
    return (await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM content.lessons WHERE NOT is_hidden"))[0].n;
  }

  /** XP — тем же кодом, что в приложении и в /sync/pull (packages/srs): цифры совпадают с телефоном. */
  private async xpFor(ids: string[], known?: { daily_goal_xp: number; time_zone: string }): Promise<Map<string, XpSummary>> {
    const out = new Map<string, XpSummary>();
    if (!ids.length) return out;
    const settings = known && ids.length === 1 ? [{ user_id: ids[0], ...known }]
      : await this.db.query<{ user_id: string; daily_goal_xp: number; time_zone: string }>(
        "SELECT user_id, daily_goal_xp, time_zone FROM learn.user_settings WHERE user_id = ANY($1)", [ids]);
    const answers = await this.db.query<{ user_id: string; occurred_at: Date; outcome: GradeOutcome }>(
      "SELECT user_id, occurred_at, outcome FROM learn.review_events WHERE user_id = ANY($1)", [ids]);
    const completions = await this.db.query<{ user_id: string; occurred_at: Date }>(
      "SELECT user_id, completed_at AS occurred_at FROM learn.user_progress WHERE user_id = ANY($1) AND status = 'completed'", [ids]);
    for (const id of ids) {
      const s = settings.find((x) => x.user_id === id) ?? { daily_goal_xp: 20, time_zone: "Europe/Simferopol" };
      out.set(id, summarizeXp({
        answers: answers.filter((a) => a.user_id === id).map((a) => ({ occurred_at: a.occurred_at.toISOString(), outcome: a.outcome })),
        completions: completions.filter((c) => c.user_id === id).map((c) => ({ occurred_at: c.occurred_at.toISOString() })),
        dailyGoal: s.daily_goal_xp, timeZone: s.time_zone,
      }));
    }
    return out;
  }
}
