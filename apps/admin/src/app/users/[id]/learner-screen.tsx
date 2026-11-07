"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { api } from "@/lib/api";
import { formatDate, formatNumber } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { LearnerDetail } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { ConfirmDialog, PasswordDialog } from "../dialogs";
import { ACTION_LABELS, ago, EVENT_KINDS, lastDays, plural, rejectionLabel, shortDate } from "../format";
import { LearnerStatus } from "../users-screen";
import styles from "../users.module.css";

export function LearnerScreen() {
  return <Shell>{(s) => <Learner session={s} />}</Shell>;
}

type Dialog = "block" | "unblock" | "signout" | "password" | "delete" | { password: string };

/** Права в интерфейсе — как на сервере (решения владельца 2026-11-05); сервер проверяет сам. */
const canManage = (s: Session) => s.user.role === "owner" || s.user.role === "support";

function Learner({ session }: { session: Session }) {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const card = useApi(`learner:${id}`, () => api.learner(id));
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const d = card.data;

  if (card.error) return <main className={styles.main}><p className="alert alert-error">{card.error.message}</p></main>;
  if (!d) return <p className="loading">Загрузка…</p>;
  const u = d.user;
  const who = u.email ?? u.display_name;
  const done = async () => { setDialog(null); card.reload(); };
  const right = d.answers.total ? Math.round((100 * d.answers.right) / d.answers.total) : null;

  return (
    <main className={styles.main}>
      <div className={styles.crumbs}><Link href="/users">Пользователи</Link> › Ученики</div>
      <h1 className={styles.h1}>{u.display_name} <LearnerStatus disabled={!!u.disabled_at} lastSync={d.devices[0]?.last_sync_at ?? null} /></h1>
      {u.disabled_at && (
        <p className="alert alert-warn">Заблокирован {formatDate(u.disabled_at)}{u.disabled_reason ? ` — «${u.disabled_reason}»` : ""}.</p>
      )}
      {u.must_change_password && <p className="alert alert-warn">Выдан временный пароль — ученик ещё не задал свой.</p>}
      {d.rejected.last_7d > 0 && (
        <p className="alert alert-error">
          Сервер отклонил {formatNumber(d.rejected.last_7d)} {plural(d.rejected.last_7d, "событие", "события", "событий")} с телефона за 7 дней — занятия ученика могли не сохраниться.{" "}
          <a href="#rejected">Подробнее</a>
        </p>
      )}

      <div className={styles.stats}>
        <Stat value={formatNumber(d.xp.total)} label={`XP · уровень ${d.xp.level}`} />
        <Stat value={String(d.xp.streak)} label={`дней подряд (рекорд ${d.xp.longest_streak})`} />
        <Stat value={`${d.lessons_done} / ${d.lessons_total}`} label="уроков пройдено" />
        <Stat value={formatNumber(d.studying)} label="слов в повторении" />
        <Stat value={right === null ? "—" : `${right}%`} label={`верных ответов из ${formatNumber(d.answers.total)}`} />
      </div>

      <div className={styles.grid}>
        <section className={`panel ${styles.card}`}>
          <h2 className={styles.h2}>Сведения</h2>
          <dl className={styles.dl}>
            {u.email && <><dt>Почта</dt><dd>{u.email}</dd></>}
            <dt>Регистрация</dt><dd>{shortDate(u.created_at)}</dd>
            <dt>Часовой пояс</dt><dd>{d.settings?.time_zone ?? "—"}</dd>
            <dt>Цель в день</dt><dd>{d.settings ? `${d.settings.daily_goal_xp} XP` : "—"}</dd>
            {d.settings?.start_level && <><dt>Начал с уровня</dt><dd>{d.settings.start_level}</dd></>}
          </dl>
          <h2 className={styles.h2}>Устройства и входы</h2>
          <table className={styles.table}>
            <thead><tr><th>Устройство</th><th>Версия</th><th>Последний синк</th><th>Вход</th></tr></thead>
            <tbody>
              {d.devices.map((x) => (
                <tr key={x.device_id}>
                  <td className="mono" title={x.device_id}>{x.device_id.length > 14 ? `${x.device_id.slice(0, 6)}…${x.device_id.slice(-4)}` : x.device_id}</td>
                  <td>{x.app_version ?? "—"}</td>
                  <td>{ago(x.last_sync_at)}</td>
                  <td>{x.signed_in ? <span className={`${styles.chip} ${styles.ok}`}>действует</span> : <span className={styles.chip}>вышел</span>}</td>
                </tr>
              ))}
              {d.devices.length === 0 && <tr><td colSpan={4} className="hint">Устройств нет.</td></tr>}
            </tbody>
          </table>
          {canManage(session) && (
            <div className={styles.actions}>
              <button type="button" className="btn" onClick={() => setDialog("signout")}>Выйти на всех устройствах</button>
              <button type="button" className="btn" onClick={() => setDialog("password")}>Временный пароль</button>
              {u.disabled_at
                ? <button type="button" className="btn" onClick={() => setDialog("unblock")}>Разблокировать</button>
                : <button type="button" className="btn btn-danger" onClick={() => setDialog("block")}>Заблокировать</button>}
              <span className={styles.spacer} />
              {session.user.role === "owner" && <button type="button" className="btn btn-danger" onClick={() => setDialog("delete")}>Удалить…</button>}
            </div>
          )}
        </section>

        <section className={`panel ${styles.card}`}>
          <h2 className={styles.h2}>Занятия за 30 дней</h2>
          <Days d={d} />
          <h2 className={styles.h2}>Где остановился</h2>
          <table className={styles.table}>
            <thead><tr><th>Урок</th><th>Состояние</th></tr></thead>
            <tbody>
              {d.recent_lessons.map((l) => (
                <tr key={l.lesson_id}>
                  <td>{l.title}</td>
                  <td>{l.status === "completed"
                    ? <span className={`${styles.chip} ${styles.ok}`}>пройден {shortDate(l.completed_at)}</span>
                    : <span className={`${styles.chip} ${styles.warn}`}>начат {shortDate(l.started_at)}</span>}</td>
                </tr>
              ))}
              {d.recent_lessons.length === 0 && <tr><td colSpan={2} className="hint">Уроков ещё не начинал.</td></tr>}
            </tbody>
          </table>
          <h2 className={styles.h2}>Частые ошибки</h2>
          <table className={styles.table}>
            <thead><tr><th>Слово</th><th className={styles.num}>Ошибок</th><th className={styles.num}>Ответов</th></tr></thead>
            <tbody>
              {d.mistakes.map((m) => (
                <tr key={m.sense_id}>
                  <td>{m.lemma ?? "слово удалено"}{m.gloss_ru && <span className="hint"> — {m.gloss_ru}</span>}</td>
                  <td className={styles.num}>{m.wrong}</td>
                  <td className={styles.num}>{m.answers}</td>
                </tr>
              ))}
              {d.mistakes.length === 0 && <tr><td colSpan={3} className="hint">Повторяющихся ошибок нет.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>

      <Rejected d={d} />

      <section className={`panel ${styles.card}`}>
        <h2 className={styles.h2}>Действия над аккаунтом</h2>
        <table className={styles.table}>
          <thead><tr><th>Когда</th><th>Кто</th><th>Что</th></tr></thead>
          <tbody>
            {d.actions.map((a, i) => (
              <tr key={`${a.occurred_at}:${i}`}>
                <td>{formatDate(a.occurred_at)}</td>
                <td>{a.actor ?? "—"}</td>
                <td>{ACTION_LABELS[a.action] ?? a.action}{typeof a.detail?.reason === "string" && a.detail.reason ? ` — «${a.detail.reason}»` : ""}</td>
              </tr>
            ))}
            {d.actions.length === 0 && <tr><td colSpan={3} className="hint">Действий не было.</td></tr>}
          </tbody>
        </table>
      </section>

      {dialog === "block" && (
        <ConfirmDialog title={`Заблокировать ${who}?`} danger submit="Заблокировать" field={{ label: "Причина (необязательно)" }}
          text="Приложение сразу выйдет на всех устройствах ученика, войти снова будет нельзя. Занятия сохраняются."
          onClose={() => setDialog(null)} onConfirm={async (reason) => { await api.blockUser(id, reason); await done(); }} />
      )}
      {dialog === "unblock" && (
        <ConfirmDialog title={`Разблокировать ${who}?`} submit="Разблокировать" text="Ученик снова сможет войти со своим паролем."
          onClose={() => setDialog(null)} onConfirm={async () => { await api.unblockUser(id); await done(); }} />
      )}
      {dialog === "signout" && (
        <ConfirmDialog title="Выйти на всех устройствах?" submit="Выйти везде"
          text="Все входы ученика закроются. Неотправленные занятия останутся на телефоне и уйдут после нового входа."
          onClose={() => setDialog(null)} onConfirm={async () => { await api.signOutUser(id); await done(); }} />
      )}
      {dialog === "password" && (
        <ConfirmDialog title={`Временный пароль для ${who}?`} submit="Выдать пароль"
          text="Прежний пароль перестанет действовать, все входы закроются. При входе ученик задаст свой пароль."
          onClose={() => setDialog(null)}
          onConfirm={async () => { const r = await api.temporaryPassword(id); card.reload(); setDialog({ password: r.password }); }} />
      )}
      {typeof dialog === "object" && dialog && <PasswordDialog who={who} password={dialog.password} onClose={() => setDialog(null)} />}
      {dialog === "delete" && u.email && (
        <ConfirmDialog title={`Удалить ${u.display_name}?`} danger submit="Удалить навсегда" mustMatch={u.email}
          text="Удалятся аккаунт и все занятия: прогресс, XP, слова в повторении. Отменить нельзя. Обычно хватает блокировки."
          field={{ label: "Для подтверждения введите почту ученика", placeholder: u.email }}
          onClose={() => setDialog(null)}
          onConfirm={async (email) => { await api.deleteLearner(id, email); router.replace("/users"); }} />
      )}
    </main>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return <div className={styles.stat}><b>{value}</b><span>{label}</span></div>;
}

function Days({ d }: { d: LearnerDetail }) {
  const days = lastDays(30, d.settings?.time_zone);
  const values = days.map((k) => d.xp.by_day[k] ?? 0);
  const max = Math.max(1, ...values);
  return (
    <>
      <div className={styles.days} aria-label={`XP по дням: ${values.filter(Boolean).length} дней с занятиями`}>
        {days.map((k, i) => (
          <i key={k} title={`${k}: ${values[i]} XP`} className={`${styles.day} ${values[i] ? "" : styles.dayZero}`}
            style={{ height: values[i] ? `${Math.max(6, (100 * values[i]) / max)}%` : undefined }} />
        ))}
      </div>
      <div className={styles.dayAxis}><span>{shortDate(`${days[0]}T12:00:00Z`)}</span><span>сегодня</span></div>
    </>
  );
}

/**
 * Отклонённые сервером события (0037). Телефон их удалил — повторять бесполезно, — поэтому без этого раздела
 * ошибка не видна никому: так месяц терялись ответы (0036) и прогресс телефона с релизом стенда.
 */
function Rejected({ d }: { d: LearnerDetail }) {
  const r = d.rejected;
  return (
    <section id="rejected" className={`panel ${styles.card}`}>
      <h2 className={styles.h2}>Отклонено сервером{r.total > 0 && ` · ${formatNumber(r.total)}`}</h2>
      {r.total === 0 ? <p className="hint">Сервер принял все события с телефона.</p> : (
        <>
          <table className={styles.table}>
            <thead><tr><th>Причина</th><th>Что</th><th className={styles.num}>Сколько</th><th>Последний раз</th></tr></thead>
            <tbody>
              {r.reasons.map((x) => (
                <tr key={`${x.reason}:${x.kind}`}>
                  <td title={x.reason}>{rejectionLabel(x.reason)}</td>
                  <td>{x.kind ? EVENT_KINDS[x.kind] ?? x.kind : "—"}</td>
                  <td className={styles.num}>{formatNumber(x.n)}</td>
                  <td>{ago(x.last_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2 className={styles.h2}>Последние</h2>
          <table className={styles.table}>
            <thead><tr><th>Когда</th><th>Версия</th><th>Что</th><th>Ошибка и событие</th></tr></thead>
            <tbody>
              {r.recent.map((x) => (
                <tr key={x.id}>
                  <td>{formatDate(x.received_at)}</td>
                  <td>{x.app_version ?? "—"}</td>
                  <td>{x.kind ? EVENT_KINDS[x.kind] ?? x.kind : "—"}</td>
                  <td>
                    <details>
                      <summary>{x.reason}</summary>
                      <pre className="mono" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 12, margin: "6px 0 0" }}>
                        {JSON.stringify(x.event, null, 2)}
                      </pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
