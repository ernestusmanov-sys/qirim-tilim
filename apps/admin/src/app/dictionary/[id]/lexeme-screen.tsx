"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { api, ApiError } from "@/lib/api";
import { VARIANT_LABELS } from "@/lib/draft";
import { formatDate, kindLabel, lexemeStatusLabel, REVIEW_ACTIONS, sourceShort } from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { DictAttestation, DictLexeme, DictRevision } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { LexemeEditor } from "./lexeme-editor";
import styles from "./lexeme.module.css";

export function LexemeScreen() {
  return <Shell>{(session) => <Lexeme session={session} />}</Shell>;
}

type Flash = { kind: "ok" | "error"; text: string } | null;

function Lexeme({ session }: { session: Session }) {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const lexeme = useApi(`lexeme:${id}`, () => api.dictLexeme(id));
  const [flash, setFlash] = useState<{ id: string; flash: Flash } | null>(null);
  const lx = lexeme.data && lexeme.data.id === id ? lexeme.data : undefined;

  const back = new URLSearchParams(params.toString());
  back.delete("pos");
  const backHref = back.toString() ? `/dictionary?${back}` : "/dictionary";

  if (lexeme.error) {
    return (
      <main className={styles.main}>
        <div className={styles.crumbs}><Link href={backHref}>Словарь</Link></div>
        <p className="alert alert-error">{lexeme.error.message}</p>
      </main>
    );
  }
  if (!lx) return <p className="loading">Загрузка слова…</p>;
  return (
    <LexemeBody
      key={`${lx.id}:${lx.review_status}:${lx.reviews.length}`}
      lx={lx}
      session={session}
      backHref={backHref}
      reload={lexeme.reload}
      flash={flash?.id === lx.id ? flash.flash : null}
      setFlash={(f) => setFlash({ id: lx.id, flash: f })}
    />
  );
}

function LexemeBody({
  lx, session, backHref, reload, flash, setFlash,
}: { lx: DictLexeme; session: Session; backHref: string; reload: () => void; flash: Flash; setFlash: (f: Flash) => void }) {
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const verifier = session.user.role === "reviewer" || session.user.role === "owner";
  const owner = session.user.role === "owner";
  const lastOf = (action: string) => [...lx.reviews].reverse().find((r) => r.action === action);
  const lastReturn = lx.review_status === "needs_review" ? lastOf("return") : undefined;
  const verified = lastOf("verify");
  const approved = lastOf("approve");
  const senseNo = new Map(lx.senses.map((s, i) => [s.id, i + 1]));
  const lexemeLevel = lx.attestations.filter((a) => a.lexeme_id);
  const bySense = (senseId: string, translationIds: string[]) =>
    lx.attestations.filter((a) => a.sense_id === senseId || (a.translation_id && translationIds.includes(a.translation_id)));

  async function act(body: Parameters<typeof api.dictReview>[1], done: string) {
    setBusy(true);
    setFlash(null);
    try {
      await api.dictReview(lx.id, body);
      setFlash({ kind: "ok", text: done });
      reload();
    } catch (e) {
      setFlash({ kind: "error", text: e instanceof ApiError ? e.message : "Не удалось сохранить" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.main}>
      <div className={styles.crumbs}><Link href={backHref}>Словарь</Link> › {lx.lemma}</div>

      <section className={`panel ${styles.head}`}>
        <div className={styles.headMain}>
          <div className={styles.badges}>
            <span className={`pill st-${lx.review_status}`}>{lexemeStatusLabel(lx.review_status)}</span>
            <span className="badge">{kindLabel(lx.lexeme_kind)}</span>
          </div>
          <h1 className={styles.title}>{lx.lemma}{lx.homonym_index ? <sup>{lx.homonym_index}</sup> : null}</h1>
          {lx.variants.length > 0 && (
            <div className={styles.sub}>
              Варианты:{" "}
              {lx.variants.map((v, i) => (
                <span key={v.id}>{i ? ", " : ""}<b>{v.text}</b> <span className="hint">{VARIANT_LABELS[v.variant_kind]}</span></span>
              ))}
            </div>
          )}
          {lx.grammar_note && <div className={styles.sub}>Форма с аффиксом: ({lx.grammar_note})</div>}
        </div>
        <ol className={styles.stepper} aria-label="Путь слова">
          <li className={styles.done}>
            <span className={styles.stepLbl}>Импортировано</span>
            <span>{lx.decided ? `${lx.decided.by} · ${formatDate(lx.decided.at)}` : "—"}</span>
            <span className="hint">{lx.decided ? (lx.decided.in_batch ? "из очереди, пакетом" : "из очереди, карточка") : ""}</span>
          </li>
          <li className={lx.review_status === "imported" || lx.review_status === "needs_review" ? styles.now : verified ? styles.done : undefined}>
            <span className={styles.stepLbl}>{lastReturn ? "Возвращено" : "Проверено"}</span>
            <span>{lastReturn ? `${lastReturn.by} · ${formatDate(lastReturn.created_at)}` : verified && lx.review_status !== "imported" ? `${verified.by} · ${formatDate(verified.created_at)}` : "—"}</span>
            <span className="hint">проверяющий</span>
          </li>
          <li className={lx.review_status === "verified" ? styles.now : lx.review_status === "approved" ? styles.done : undefined}>
            <span className={styles.stepLbl}>Утверждено</span>
            <span>{approved && lx.review_status === "approved" ? `${approved.by} · ${formatDate(approved.created_at)}` : "—"}</span>
            <span className="hint">владелец</span>
          </li>
        </ol>
      </section>

      {lx.open_conflicts > 0 && (
        <div className="alert alert-warn">
          <b>Открытых расхождений: {lx.open_conflicts}.</b> Пока они открыты, слово можно проверить, но нельзя утвердить.{" "}
          <Link href={`/conflicts?lexeme=${lx.id}`}>Открыть в «Расхождениях»</Link>
        </div>
      )}
      {lastReturn && (
        <div className="alert alert-warn">
          <b>Возвращено на доработку</b> — {lastReturn.by}, {formatDate(lastReturn.created_at)}
          {lastReturn.sense_ids?.length ? `, значения ${lastReturn.sense_ids.map((s) => senseNo.get(s)).join(", ")}` : ""}:{" "}
          «{lastReturn.note}»
        </div>
      )}
      {flash && <div className={`alert alert-${flash.kind}`} role="status">{flash.text}</div>}

      <div className={styles.layout}>
        {editing ? (
          <LexemeEditor lx={lx} onCancel={() => setEditing(false)}
            onSaved={(text) => { setEditing(false); setFlash({ kind: "ok", text }); reload(); }} />
        ) : (
        <section className={styles.content}>
          <h2 className={styles.blockH}>Значения · {lx.senses.length}</h2>
          <div className="panel">
            {lx.senses.map((s, i) => {
              const atts = bySense(s.id, s.translations.map((t) => t.id));
              const isFlagged = flagged.has(s.id);
              return (
                <div key={s.id} className={`${styles.sense} ${isFlagged || s.review_status === "needs_review" ? styles.flagged : ""}`}>
                  <span className={styles.senseN}>{i + 1}</span>
                  <div className={styles.senseBody}>
                    <div className={styles.ru}>
                      {(s.labels_raw ?? []).length > 0 && <i className="muted">{(s.labels_raw ?? []).join(", ")} </i>}
                      {s.translations.map((t) => t.text).join(", ") || <span className="muted">нет перевода</span>}
                      {s.government_ru && <span className="hint"> ({s.government_ru})</span>}
                      {s.review_status === "needs_review" && <span className="pill st-needs_review">вернули</span>}
                    </div>
                    <div className={styles.atts}>
                      {atts.length ? atts.map((a) => <AttChip key={a.id} a={a} lexemeId={lx.id} />) : <span className="hint">Других подтверждений нет</span>}
                    </div>
                  </div>
                  {lx.can.return && (
                    <label className={styles.flagbox}>
                      <input type="checkbox" checked={isFlagged} onChange={(e) => setFlagged((f) => {
                        const n = new Set(f);
                        if (e.target.checked) n.add(s.id);
                        else n.delete(s.id);
                        return n;
                      })} />
                      вернуть
                    </label>
                  )}
                </div>
              );
            })}
          </div>
          {lx.can.return && <p className="hint">Отметьте «вернуть», если неверно только это значение: на доработку уйдёт оно, а не всё слово.</p>}
        </section>
        )}

        <aside className={styles.side}>
          {lx.can.edit && !editing && (
            <div className={`panel ${styles.decide}`}>
              <h2 className={styles.blockH}>Правка</h2>
              <span className="hint">{editHint(lx)}</span>
              <div className={styles.buttons}>
                <button type="button" className={`btn ${lx.review_status === "needs_review" ? "btn-primary" : ""}`}
                  onClick={() => { setFlash(null); setEditing(true); }}>Править слово</button>
              </div>
            </div>
          )}
          <div className={`panel ${styles.decide}`}>
            {verifier ? (
              <>
                <h2 className={styles.blockH}>{owner ? "Решение" : "Решение проверяющего"}</h2>
                {lx.can.own_decision && lx.review_status === "imported" && (
                  <div className="alert alert-warn">По этому слову решение принимали вы — проверить должен другой проверяющий (правило четырёх глаз).</div>
                )}
                {lx.can.own_edit && !lx.can.own_decision && lx.review_status === "imported" && (
                  <div className="alert alert-warn">Это слово правили вы — проверить должен другой проверяющий (правило четырёх глаз).</div>
                )}
                {owner && lx.can.verify && (
                  <div className="alert alert-warn">Если проверите сами, утвердить слово сможет только другой владелец: проверка и утверждение — у разных людей.</div>
                )}
                {(lx.can.verify || lx.can.return) && (
                  <label className={styles.note}>
                    Комментарий <span className="hint">обязателен, если возвращаете</span>
                    <textarea className="field" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}
                      placeholder="Что исправить: например, «значение 7 — повтор значения 2, объединить»" />
                  </label>
                )}
                <div className={styles.buttons}>
                  {lx.review_status === "imported" && (
                    <button type="button" className="btn btn-primary" disabled={busy || !lx.can.verify || flagged.size > 0}
                      onClick={() => act({ action: "verify", note: note.trim() || null }, "Проверено. Слово ждёт утверждения владельцем.")}>
                      Проверено
                    </button>
                  )}
                  {lx.can.return && (
                    <button type="button" className="btn btn-warn" disabled={busy || !note.trim()}
                      onClick={() => act({ action: "return", note: note.trim(), sense_ids: flagged.size ? [...flagged] : undefined },
                        `Возвращено редактору${flagged.size ? ` — значений: ${flagged.size}` : ""}.`)}>
                      Вернуть на доработку{flagged.size ? ` · ${flagged.size} знач.` : ""}
                    </button>
                  )}
                  {owner && lx.review_status === "verified" && (
                    <button type="button" className="btn btn-ok" disabled={busy || !lx.can.approve}
                      onClick={() => act({ action: "approve", note: note.trim() || null }, "Утверждено. Слово попадёт к ученику со следующим релизом контента.")}>
                      Утвердить
                    </button>
                  )}
                </div>
                <span className="hint">{decideHint(lx, owner, flagged.size)}</span>
              </>
            ) : (
              <p className="hint">
                Проверяет проверяющий, утверждает владелец.{lx.can.edit ? "" : " Ваша роль может только просматривать."}
              </p>
            )}
          </div>

          <div className="panel">
            <h2 className={`${styles.blockH} ${styles.panelH}`}>История</h2>
            <History lx={lx} senseNo={senseNo} />
            <p className={`hint ${styles.panelBody}`}>
              <Link href={`/journal?lexeme=${lx.id}&period=all`}>Все решения по слову в журнале</Link>
            </p>
          </div>

          <div className="panel">
            <h2 className={`${styles.blockH} ${styles.panelH}`}>Записи источников · {lx.attestations.length}</h2>
            <ul className={styles.list}>
              {lexemeLevel.map((a) => (
                <li key={a.id}>
                  <span className="src-code">{a.src ? sourceShort(a.src) : "?"}</span>{" "}
                  {a.entry_id ? <Link href={`/sources/entries/${a.entry_id}?lexeme=${lx.id}`}>{a.headword_raw} · {a.location}</Link>
                    : <>{a.headword_raw} · {a.location}</>} — статья-каркас
                </li>
              ))}
              {lexemeLevel.length === 0 && <li className="hint">Статьи-каркаса нет — значения собраны редактором.</li>}
            </ul>
          </div>
        </aside>
      </div>
    </main>
  );
}

function decideHint(lx: DictLexeme, owner: boolean, flagged: number) {
  if (flagged) return "Отмечены значения — слово можно только вернуть.";
  switch (lx.review_status) {
    case "imported": return lx.can.verify ? "Проверьте значения и подтверждения. Можно вернуть отдельные значения." : "Проверить это слово вы не можете.";
    case "needs_review": return "Слово у редактора. После правки оно снова придёт на проверку.";
    case "verified":
      if (!owner) return "Проверено. Утверждает владелец.";
      if (lx.can.own_verify) return "Это слово проверяли вы — утверждает другой человек (правило четырёх глаз).";
      return lx.can.approve ? "Утверждённое слово увидит ученик." : "Утвердить можно, когда нет открытых расхождений.";
    case "approved": return "Утверждено. Правка сохраняется сразу утверждённой.";
    default: return "";
  }
}

function editHint(lx: DictLexeme) {
  switch (lx.review_status) {
    case "needs_review": return "Слово вернули на доработку — исправьте отмеченное, и оно снова уйдёт проверяющему.";
    case "verified": return "Слово проверено. Правка вернёт его проверяющему.";
    case "approved": return "Слово утверждено. Правка сохраняется сразу утверждённой и уходит ученику со следующим словарём.";
    default: return "Переводы, пометы, порядок и объединение значений, варианты.";
  }
}

function AttChip({ a, lexemeId }: { a: DictAttestation; lexemeId: string }) {
  const inner = (
    <>
      <span className="src-code">{a.src ? sourceShort(a.src) : "?"}</span> {a.headword_raw ?? "—"}
      {a.location && <span className="muted"> · {a.location}</span>}
    </>
  );
  // Свидетельство → исходная запись источника (режим «Источник», шаг 2).
  return a.entry_id
    ? <Link className={styles.att} title={`${a.source} — открыть запись`} href={`/sources/entries/${a.entry_id}?lexeme=${lexemeId}`}>{inner}</Link>
    : <span className={styles.att} title={a.source}>{inner}</span>;
}

/** История: действия проверки и правки (ревизии), сгруппированные по человеку и минуте. */
function History({ lx, senseNo }: { lx: DictLexeme; senseNo: Map<string, number> }) {
  type Item = { at: string; who: string; text: string; note?: string | null };
  const items: Item[] = lx.reviews.map((r) => ({
    at: r.created_at,
    who: r.by,
    text: `${REVIEW_ACTIONS[r.action]}${r.in_batch ? " пакетом" : ""}${r.sense_ids?.length ? ` — значения ${r.sense_ids.map((s) => senseNo.get(s)).join(", ")}` : ""}`,
    note: r.note,
  }));
  const groups = new Map<string, DictRevision[]>();
  for (const r of lx.revisions) {
    const k = `${r.by ?? r.actor_type}|${r.changed_at.slice(0, 16)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, revs] of groups) {
    const created = revs.filter((r) => !r.old_value).length;
    const statuses = revs.filter((r) => r.old_value && r.new_value && "review_status" in r.new_value);
    const parts: string[] = [];
    if (created) parts.push(`создано записей: ${created}`);
    if (statuses.length) parts.push(`статус → «${lexemeStatusLabel(statuses[0].new_value!.review_status as never)}» у записей: ${statuses.length}`);
    items.push({ at: revs[0].changed_at, who: k.split("|")[0], text: parts.join("; ") || `правок: ${revs.length}` });
  }
  items.sort((a, b) => a.at.localeCompare(b.at));
  if (!items.length) return <p className={`hint ${styles.panelBody}`}>Истории пока нет.</p>;
  return (
    <ul className={styles.list}>
      {items.map((it, i) => (
        <li key={i}>
          <span className="hint">{formatDate(it.at)} · {it.who}</span>
          <span>{it.text}</span>
          {it.note && <span className="hint">«{it.note}»</span>}
        </li>
      ))}
    </ul>
  );
}
