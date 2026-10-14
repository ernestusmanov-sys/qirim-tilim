"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useReducer, useState, type Dispatch, type ReactNode } from "react";
import { Shell } from "@/components/shell";
import { filtersFrom } from "@/app/queue-screen";
import { api, ApiError } from "@/lib/api";
import {
  createDecision, draftReducer, hasUkrainian, initialDraft, labelProblem, mergeDecision, problems, resolvedSenses, RU_SEPARATOR, senseRu,
  VARIANT_LABELS, type Draft, type LexemeDraft, type SenseDraft,
} from "@/lib/draft";
import {
  canDecide, formatNumber, issueLabel, kindLabel, sourceShort, statusLabel, tierLetter, TIERS,
} from "@/lib/labels";
import type { Session } from "@/lib/session";
import type { Attestation, DecisionInput, GroupCard, LexemeHit, SourceEntry } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import styles from "./card.module.css";

export function CardScreen() {
  return <Shell>{(session) => <Card session={session} />}</Shell>;
}

type Flash = { kind: "ok" | "error" | "warn"; text: string; existingLexemeId?: string } | null;

function Card({ session }: { session: Session }) {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const card = useApi(`group:${id}`, () => api.group(id));
  const g = card.data && card.data.id === id ? card.data : undefined;
  // Сообщение о решении живёт здесь: после решения CardBody перемонтируется с новой версией группы.
  const [flash, setFlashFor] = useState<{ id: string; flash: Flash } | null>(null);

  if (card.error) {
    return (
      <main className={styles.main}>
        <Breadcrumb params={params} title="Ошибка" />
        <p className="alert alert-error">{card.error.message}</p>
      </main>
    );
  }
  if (!g) return <p className="loading">Загрузка карточки…</p>;
  // key: новая группа или новая версия той же группы (после решения) — черновик начинается заново.
  return (
    <CardBody
      key={`${g.id}:${g.status}:${g.decisions.length}`}
      g={g}
      session={session}
      reload={card.reload}
      flash={flash?.id === g.id ? flash.flash : null}
      setFlash={(f) => setFlashFor({ id: g.id, flash: f })}
    />
  );
}

function CardBody({
  g, session, reload, flash, setFlash,
}: { g: GroupCard; session: Session; reload: () => void; flash: Flash; setFlash: (f: Flash) => void }) {
  const params = useSearchParams();
  const router = useRouter();
  const [draft, dispatch] = useReducer(draftReducer, g, initialDraft);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTarget, setMergeTarget] = useState<LexemeHit | null>(null);

  const open = g.status === "pending" || g.status === "postponed";
  const editable = open && canDecide(session.user.role);
  const unmapped = g.proposal.unmapped;
  const issues = problems(draft, unmapped);
  const included = draft.lexemes.filter((l) => l.include);
  const senseCount = included.reduce((n, lx) => n + resolvedSenses(draft, lx, unmapped).filter((s) => s.include).length, 0);
  const entries = useMemo(() => new Map(g.entries.map((e) => [e.id, e])), [g.entries]);
  const skeleton = g.proposal.lexemes[0];

  const similar = useApi(`similar:${g.display}`, () => api.lexemes(g.display));
  const exact = (similar.data ?? []).filter((l) => l.lemma === g.display);

  const pos = Number(params.get("pos") ?? NaN);
  const nav = useNav(params, pos, g.id);

  async function send(input: DecisionInput, done: string) {
    setBusy(true);
    setFlash(null);
    try {
      await api.decide(g.id, input);
      setFlash({ kind: "ok", text: done });
      reload();
      nav.reload();
    } catch (e) {
      const body = e instanceof ApiError ? (e.body as { existing_lexeme_id?: string } | null) : null;
      setFlash({
        kind: "error",
        text: e instanceof Error ? e.message : "Не удалось сохранить решение",
        existingLexemeId: body?.existing_lexeme_id,
      });
    } finally {
      setBusy(false);
    }
  }

  const lemmaText = included.map((l) => l.lemma).join(", ") || g.display;

  return (
    <main className={styles.main}>
      <Breadcrumb params={params} title={g.display} tier={g.tier}>
        {nav.data && (
          <span className={styles.navLinks}>
            {nav.data.prev && <Link href={nav.data.prev}>← предыдущая</Link>}
            {nav.data.label && <span className="muted">{nav.data.label}</span>}
            {nav.data.next && <Link href={nav.data.next}>следующая →</Link>}
          </span>
        )}
      </Breadcrumb>

      <section className={`panel ${styles.head}`}>
        <div className={styles.headMain}>
          <div className={styles.badges}>
            <span className={`badge tier-${g.tier}`}>
              Уровень {tierLetter(g.tier)} · {g.source_count} {plural(g.source_count, "источник", "источника", "источников")}
            </span>
            <span className="badge">{kindLabel(g.lexeme_kind)}</span>
            {g.issues.length > 0 && <span className="badge badge-warn">{g.issues.length} {plural(g.issues.length, "замечание", "замечания", "замечаний")}</span>}
            {!open && <span className="badge tier-A">{statusLabel(g.status)}</span>}
            {g.status === "postponed" && <span className="badge">отложено</span>}
          </div>
          <h1 className={styles.title}>{g.display}</h1>
          {skeleton && (
            <div className={styles.sub}>
              {skeleton.variants.length > 0 && (
                <>
                  Варианты: <b>{skeleton.variants.map((v) => v.text).join(", ")}</b>{" "}
                </>
              )}
              <span className="muted">— из КР, {skeleton.location}</span>
            </div>
          )}
        </div>
        <div className={styles.headStats}>
          <div>
            Похожие слова в словаре:{" "}
            <b>{similar.loading ? "…" : exact.length ? exact.map((l) => l.lemma + (l.homonym_index ? ` ${l.homonym_index}` : "")).join(", ") : "нет"}</b>
          </div>
          <div>
            Каркас значений: <b>{skeleton ? `КР, ${g.total_senses} ${plural(g.total_senses, "значение", "значения", "значений")}` : "нет — собирает редактор"}</b>
          </div>
          <div>
            Подтверждено другими источниками: <b>{g.total_senses ? `${g.confirmed_senses} из ${g.total_senses}` : "—"}</b>
          </div>
        </div>
      </section>

      {g.issues.length > 0 && (
        <div className="alert alert-warn">
          {g.issues.map(issueLabel).join(" · ")}
        </div>
      )}
      {!canDecide(session.user.role) && (
        <p className="alert alert-warn">Ваша роль может только просматривать очередь — решения принимают редактор, проверяющий и владелец.</p>
      )}

      <div className={styles.layout}>
        <section className={styles.content}>
          {draft.lexemes.map((lx) => (
            <LexemeBlock
              key={lx.key}
              lx={lx}
              draft={draft}
              unmapped={unmapped}
              many={draft.lexemes.length > 1}
              editable={editable}
              dispatch={dispatch}
            />
          ))}

          {unmapped.length > 0 && (
            <>
              <h2 className={styles.h2}>Не разложено автоматически</h2>
              <p className={styles.lead}>
                Правило не нашло подходящего значения. Отнесите свидетельство к значению, создайте из него новое или оставьте
                без привязки.
              </p>
              <div className={`panel ${styles.unmapped}`}>
                {unmapped.map((a) => (
                  <UnmappedRow key={a.candidate} a={a} draft={draft} editable={editable} dispatch={dispatch} entry={entries.get(a.entry)} />
                ))}
              </div>
            </>
          )}

          {g.phrases.length > 0 && (
            <>
              <h2 className={styles.h2}>Фразы со словом</h2>
              <p className={styles.lead}>Фразеологизмы решаются отдельно (уровень Ф), после решения привязываются к этому слову.</p>
              <div className={styles.phrases}>
                {g.phrases.map((p) => (
                  <Link key={p.id} href={`/groups/${p.id}`} className={styles.phrase}>
                    <b>{p.display}</b> <span className={`badge tier-${p.tier}`}>{tierLetter(p.tier)}</span>{" "}
                    {p.status !== "pending" && <span className="hint">{statusLabel(p.status)}</span>}
                  </Link>
                ))}
              </div>
            </>
          )}

          {g.decisions.length > 0 && (
            <>
              <h2 className={styles.h2}>Журнал решений</h2>
              <ul className={`panel ${styles.history}`}>
                {g.decisions.map((d) => (
                  <li key={d.id}>
                    <b>{ACTIONS[d.action]}</b>
                    {d.in_batch && " (пакетом)"} · {d.decided_by} · {new Date(d.decided_at).toLocaleString("ru-RU")}
                    {d.note && <div className="hint">{d.note}</div>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <aside className={styles.sources}>
          <h2 className={styles.h2First}>Источники</h2>
          {g.entries.length === 0 && <p className="hint">Записей источников нет.</p>}
          {sortEntries(g.entries, skeleton?.entry ?? null).map((e) => (
            <EntryCard key={e.id} e={e} />
          ))}
        </aside>
      </div>

      <section className={`panel ${styles.actions}`}>
        {flash && (
          <div className={`alert alert-${flash.kind}`} role="status">
            {flash.text}
            {flash.existingLexemeId && editable && (
              <>
                {" "}
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => {
                    setMergeOpen(true);
                    setMergeTarget({ id: flash.existingLexemeId!, lemma: lemmaText, lexeme_kind: g.lexeme_kind, homonym_index: null, review_status: "", translations: null });
                  }}
                >
                  Объединить с этим словом
                </button>
              </>
            )}
            {flash.kind === "ok" && nav.data?.next && (
              <>
                {" "}
                <button type="button" className="btn btn-sm btn-primary" onClick={() => router.push(nav.data!.next!)}>
                  Следующая группа →
                </button>
              </>
            )}
          </div>
        )}

        {editable ? (
          <>
            {issues.length > 0 && (
              <ul className={styles.problems}>
                {issues.map((p) => (
                  <li key={p.text}>{p.text}</li>
                ))}
              </ul>
            )}
            <label className={styles.note}>
              Комментарий к решению (попадёт в журнал)
              <textarea className="field" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className={styles.buttons}>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={busy || issues.length > 0}
                onClick={() => send(createDecision(draft, unmapped, note), `Слово «${lemmaText}» создано со статусом «импортировано».`)}
              >
                Создать {included.length > 1 ? `слова (${included.length})` : `слово «${lemmaText}»`} · {senseCount}{" "}
                {plural(senseCount, "значение", "значения", "значений")}
              </button>
              <button type="button" className="btn btn-secondary btn-lg" disabled={busy} onClick={() => setMergeOpen((o) => !o)}>
                Объединить с существующим…
              </button>
              <button
                type="button"
                className="btn btn-lg"
                disabled={busy || g.status === "postponed"}
                onClick={() => send({ action: "postpone", note: note.trim() || null }, "Группа отложена.")}
              >
                Отложить
              </button>
              <button
                type="button"
                className="btn btn-danger btn-lg"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Отклонить группу «${g.display}»? Ни одно слово не будет создано.`)) {
                    send({ action: "reject", note: note.trim() || null }, "Группа отклонена.");
                  }
                }}
              >
                Отклонить
              </button>
            </div>
            {mergeOpen && (
              <MergePanel
                initial={g.display}
                target={mergeTarget}
                onTarget={setMergeTarget}
                busy={busy}
                onMerge={(t) => {
                  try {
                    send(mergeDecision(draft, unmapped, t.id, note), `Значения добавлены к слову «${t.lemma}».`);
                  } catch (e) {
                    setFlash({ kind: "error", text: (e as Error).message });
                  }
                }}
              />
            )}
            <p className="hint">
              Решение попадёт в журнал: кто, когда, на основании каких записей. Слово получит статус «импортировано»;
              утверждает проверяющий. Все {g.candidate_count} {plural(g.candidate_count, "свидетельство", "свидетельства", "свидетельств")} остаются
              привязанными к источникам.
            </p>
          </>
        ) : (
          !flash && <p className="hint">Группа {open ? "доступна только для просмотра" : `закрыта: ${statusLabel(g.status).toLowerCase()}`}.</p>
        )}
      </section>
    </main>
  );
}

const ACTIONS = { create: "Создано слово", merge: "Объединено", postpone: "Отложено", reject: "Отклонено" } as const;

function Breadcrumb({
  params, title, tier, children,
}: { params: URLSearchParams; title: string; tier?: GroupCard["tier"]; children?: ReactNode }) {
  const back = new URLSearchParams(params.toString());
  const pos = Number(back.get("pos"));
  back.delete("pos");
  if (Number.isFinite(pos) && pos >= 50) back.set("page", String(Math.floor(pos / 50)));
  const s = back.toString();
  const tierName = tier ? TIERS.find((t) => t.code === tier)?.letter : null;
  return (
    <div className={styles.crumbs}>
      <Link href={s ? `/?${s}` : "/"}>Очередь</Link>
      {tierName && <> › уровень {tierName}</>} › {title}
      {children}
    </div>
  );
}

/** Соседи по очереди с теми же фильтрами: позиция pos приходит из таблицы. */
function useNav(params: URLSearchParams, pos: number, currentId: string) {
  const filters = filtersFrom(params);
  const valid = Number.isFinite(pos) && pos >= 0;
  const offset = valid ? Math.max(0, pos - 1) : 0;
  const res = useApi(valid ? `nav:${params.toString()}` : null, () => api.groups({ ...filters, limit: 3, offset }));
  const href = (id: string, p: number) => {
    const q = new URLSearchParams(params.toString());
    q.set("pos", String(p));
    return `/groups/${id}?${q.toString()}`;
  };
  let data: { prev?: string; next?: string; label?: string } | undefined;
  if (res.data) {
    const items = res.data.items;
    const at = (p: number) => items[p - offset];
    const idx = items.findIndex((x) => x.id === currentId);
    if (idx >= 0) {
      const p = offset + idx;
      data = {
        prev: p > 0 && at(p - 1) ? href(at(p - 1).id, p - 1) : undefined,
        next: at(p + 1) ? href(at(p + 1).id, p + 1) : undefined,
        label: `${formatNumber(p + 1)} из ${formatNumber(res.data.total)}`,
      };
    } else {
      // Группа ушла из выборки (по ней приняли решение) — на её место встала следующая.
      data = {
        prev: pos > 0 && at(pos - 1) ? href(at(pos - 1).id, pos - 1) : undefined,
        next: at(pos) ? href(at(pos).id, pos) : undefined,
        label: `осталось ${formatNumber(res.data.total)}`,
      };
    }
  }
  return { data, reload: res.reload };
}

function LexemeBlock({
  lx, draft, unmapped, many, editable, dispatch,
}: {
  lx: LexemeDraft; draft: Draft; unmapped: Attestation[]; many: boolean; editable: boolean;
  dispatch: Dispatch<Parameters<typeof draftReducer>[1]>;
}) {
  const senses = resolvedSenses(draft, lx, unmapped);
  const [newSense, setNewSense] = useState("");
  return (
    <div className={lx.include ? styles.lexeme : `${styles.lexeme} ${styles.excluded}`}>
      {many ? (
        <div className={styles.lexHead}>
          <label className={styles.inline}>
            <input
              type="checkbox"
              checked={lx.include}
              disabled={!editable}
              onChange={(e) => dispatch({ type: "lexeme", lex: lx.key, include: e.target.checked })}
            />
            <span className={styles.h2Inline}>{lx.lemma}</span>
          </label>
          <label className={styles.inline}>
            омоним №
            <input
              className={`field ${styles.num}`}
              type="number"
              min={1}
              max={20}
              value={lx.homonym_index ?? ""}
              disabled={!editable}
              onChange={(e) => dispatch({ type: "lexeme", lex: lx.key, homonym_index: e.target.value ? Number(e.target.value) : null })}
            />
          </label>
          {lx.location && <span className="hint">КР, {lx.location}</span>}
        </div>
      ) : (
        <h2 className={styles.h2First}>Значения</h2>
      )}
      <p className={styles.lead}>
        Подтверждение — русское слово из другого словаря, которое переводится как «{lx.lemma}» и совпало с переводом
        значения. Снимите галочку, чтобы не переносить значение в словарь.
      </p>

      {lx.variants.length > 0 && (
        <div className={styles.variants}>
          {lx.variants.map((v, i) => (
            <label key={`${v.text}-${i}`} className={styles.variant}>
              <input
                type="checkbox"
                checked={v.include}
                disabled={!editable || !lx.include}
                onChange={(e) => dispatch({ type: "variant", lex: lx.key, index: i, include: e.target.checked })}
              />
              <b>{v.text}</b> <span className="hint">{VARIANT_LABELS[v.kind]}</span>
            </label>
          ))}
        </div>
      )}

      <div className="panel">
        {senses.length === 0 && <p className={styles.empty}>Значений нет — добавьте ниже или отнесите неразложенные свидетельства.</p>}
        {senses.map((s, i) => (
          <SenseRow
            key={s.key}
            s={s}
            n={i + 1}
            dup={lx.duplicates.filter((d) => senseRu(s).includes(d))}
            editable={editable && lx.include}
            fromUnmapped={!lx.senses.some((x) => x.key === s.key)}
            onInclude={(v) => dispatch({ type: "sense", lex: lx.key, sense: s.key, include: v })}
            onRu={(v) => dispatch({ type: "sense", lex: lx.key, sense: s.key, ruText: v })}
            onRemove={() => dispatch({ type: "removeSense", lex: lx.key, sense: s.key })}
            onRemoveLabel={(index) => dispatch({ type: "removeLabel", lex: lx.key, sense: s.key, index })}
          />
        ))}
      </div>

      {editable && lx.include && (
        <form
          className={styles.addSense}
          onSubmit={(e) => {
            e.preventDefault();
            dispatch({ type: "addSense", lex: lx.key, ruText: newSense });
            setNewSense("");
          }}
        >
          <input
            className="field"
            placeholder="Новое значение: переводы через «;»"
            value={newSense}
            maxLength={500}
            onChange={(e) => setNewSense(e.target.value)}
          />
          <button type="submit" className="btn" disabled={!newSense.trim()}>
            Добавить значение
          </button>
        </form>
      )}
    </div>
  );
}

function SenseRow({
  s, n, dup, editable, fromUnmapped, onInclude, onRu, onRemove, onRemoveLabel,
}: {
  s: SenseDraft; n: number; dup: string[]; editable: boolean; fromUnmapped: boolean;
  onInclude: (v: boolean) => void; onRu: (v: string | null) => void; onRemove: () => void; onRemoveLabel: (i: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const ru = senseRu(s);
  const warn = dup.length > 0;
  return (
    <div className={`${styles.sense} ${warn ? styles.senseWarn : ""} ${s.include ? "" : styles.senseOff}`}>
      <input
        type="checkbox"
        checked={s.include}
        disabled={!editable || fromUnmapped}
        onChange={(e) => onInclude(e.target.checked)}
        aria-label={`Включить значение ${n}`}
        className={styles.senseCheck}
      />
      <div className={styles.senseNum}>{n}</div>
      <div className={styles.senseBody}>
        {editing ? (
          <input
            className="field"
            autoFocus
            defaultValue={ru.join(RU_SEPARATOR)}
            onBlur={(e) => {
              onRu(e.target.value);
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setEditing(false);
            }}
            aria-label={`Переводы значения ${n} через точку с запятой`}
          />
        ) : (
          <div className={styles.senseRu}>
            {s.labels.map((l, i) => (
              <span key={`${i}-${l}`} className={labelProblem(l) ? styles.labelLong : styles.label}>
                {l}
                {editable && !fromUnmapped && (
                  <button type="button" className={styles.labelX} onClick={() => onRemoveLabel(i)} aria-label={`Убрать помету «${l.slice(0, 30)}»`}>
                    ×
                  </button>
                )}
              </span>
            ))}
            {ru.join(", ") || <span className="muted">нет перевода</span>}
            {s.ruText !== null && <span className="badge badge-warn">изменено</span>}
            {s.added && !fromUnmapped && <span className="badge">добавлено</span>}
            {fromUnmapped && <span className="badge">из неразложенного</span>}
          </div>
        )}
        <div className={styles.atts}>
          {s.attestations.map((a) => (
            <span key={a.candidate} className={styles.att}>
              <span className="src-code">{sourceShort(a.src)}</span> {a.ru} <span className="muted">· {a.location}</span>
            </span>
          ))}
          {s.attestations.length === 0 && !s.added && <span className="hint">Других подтверждений нет — только КР</span>}
        </div>
        {warn && <div className={styles.warnText}>Перевод «{dup.join("», «")}» есть и в другом значении — возможно, повтор.</div>}
        {ru.some(hasUkrainian) && (
          <div className={styles.warnText}>В переводе украинские буквы — проверьте, не попала ли украинская часть статьи.</div>
        )}
      </div>
      {editable && !fromUnmapped && (
        <div className={styles.senseTools}>
          {!editing && (
            <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
              Изменить
            </button>
          )}
          {s.ruText !== null && !editing && (
            <button type="button" className="btn btn-sm" onClick={() => onRu(null)}>
              Вернуть
            </button>
          )}
          {s.added && (
            <button type="button" className="btn btn-sm btn-danger" onClick={onRemove}>
              Убрать
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function UnmappedRow({
  a, draft, editable, dispatch, entry,
}: {
  a: Attestation; draft: Draft; editable: boolean; entry?: SourceEntry;
  dispatch: Dispatch<Parameters<typeof draftReducer>[1]>;
}) {
  const value = draft.assignments[a.candidate] ?? "";
  const included = draft.lexemes.filter((l) => l.include);
  return (
    <div className={styles.unmappedRow}>
      <div className={styles.unmappedText}>
        <span className="src-code">{sourceShort(a.src)}</span> <b>{a.ru}</b> · {a.location}
        {entry && (
          <div className={styles.entryLine}>
            {entry.headword_raw} — {entry.body_raw.length > 160 ? `${entry.body_raw.slice(0, 160)}…` : entry.body_raw}
          </div>
        )}
      </div>
      <label className={styles.inline}>
        Значение
        <select
          className={`field ${styles.select}`}
          value={value}
          disabled={!editable}
          onChange={(e) => dispatch({ type: "assign", candidate: a.candidate, target: e.target.value })}
        >
          <option value="">не привязывать</option>
          {included.map((lx) => (
            <optgroup key={lx.key} label={included.length > 1 ? `${lx.lemma}${lx.homonym_index ? ` ${lx.homonym_index}` : ""}` : "значения"}>
              {lx.senses.map((s, i) => (
                <option key={s.key} value={`${lx.key}/${s.key}`}>
                  {i + 1}. {senseRu(s).join(", ").slice(0, 60)}
                </option>
              ))}
              <option value={`${lx.key}/+`}>+ новое значение «{a.ru}»</option>
            </optgroup>
          ))}
        </select>
      </label>
    </div>
  );
}

function MergePanel({
  initial, target, onTarget, busy, onMerge,
}: { initial: string; target: LexemeHit | null; onTarget: (t: LexemeHit | null) => void; busy: boolean; onMerge: (t: LexemeHit) => void }) {
  const [q, setQ] = useState(initial);
  const [query, setQuery] = useState(initial);
  const hits = useApi(query.trim() ? `lex:${query.trim()}` : null, () => api.lexemes(query.trim()));
  return (
    <div className={styles.merge}>
      <form
        className={styles.addSense}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q);
        }}
      >
        <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Слово в словаре" aria-label="Найти слово в словаре" />
        <button type="submit" className="btn">
          Найти
        </button>
      </form>
      {hits.loading && <p className="hint">Поиск…</p>}
      {hits.error && <p className="alert alert-error">{hits.error.message}</p>}
      {hits.data && hits.data.length === 0 && <p className="hint">В словаре пока нет похожих слов — объединять не с чем.</p>}
      {hits.data && hits.data.length > 0 && (
        <ul className={styles.hits}>
          {hits.data.map((h) => (
            <li key={h.id}>
              <label className={styles.inline}>
                <input type="radio" name="merge-target" checked={target?.id === h.id} onChange={() => onTarget(h)} />
                <b>{h.lemma}</b>
                {h.homonym_index ? ` ${h.homonym_index}` : ""} <span className="hint">{kindLabel(h.lexeme_kind)} · {h.review_status}</span>
                <span className="muted"> — {h.translations ?? "без переводов"}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {target && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onMerge(target)}>
          Добавить значения к «{target.lemma}»
        </button>
      )}
    </div>
  );
}

function EntryCard({ e }: { e: SourceEntry }) {
  const [full, setFull] = useState(false);
  const long = e.body_raw.length > 320;
  const year = e.edition_date ? new Date(e.edition_date).getFullYear() : null;
  return (
    <article className={`panel ${styles.entry}`}>
      <div className={styles.entryMeta}>
        <span>
          <b>{e.source}</b>
          {year ? ` · ${year}` : ""}
          {e.covers ? `, ${e.covers}` : ""}
        </span>
        <span>{e.location}</span>
      </div>
      <div className={styles.entryHead}>
        Заглавие: <b>{e.headword_raw}</b>
        {e.parse_status !== "auto_parsed" && <span className="badge badge-warn">{e.parse_status === "needs_review" ? "проверить" : e.parse_status}</span>}
      </div>
      <p className={styles.entryBody}>{full || !long ? e.body_raw : `${e.body_raw.slice(0, 320)}…`}</p>
      {long && (
        <button type="button" className={styles.linkBtn} onClick={() => setFull((f) => !f)}>
          {full ? "Свернуть" : "Открыть запись целиком"}
        </button>
      )}
    </article>
  );
}

/** Сначала статья-каркас КР, потом остальные по источнику и месту. */
function sortEntries(entries: SourceEntry[], skeletonId: string | null) {
  return [...entries].sort((a, b) => {
    if (a.id === skeletonId) return -1;
    if (b.id === skeletonId) return 1;
    return a.source.localeCompare(b.source, "ru") || a.location.localeCompare(b.location, "ru", { numeric: true });
  });
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
