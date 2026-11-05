"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import styles from "./users.module.css";

/** Окно поверх страницы: Escape и щелчок мимо — закрыть. */
function Dialog({ title, onClose, onSubmit, children }: {
  title: string; onClose(): void; onSubmit?(e: FormEvent<HTMLFormElement>): void; children: ReactNode;
}) {
  return (
    <div className={styles.backdrop} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <form className={`panel ${styles.dialog}`} role="dialog" aria-modal="true" aria-label={title}
        onSubmit={(e) => { e.preventDefault(); onSubmit?.(e); }}>
        <h2 className={styles.h2}>{title}</h2>
        {children}
      </form>
    </div>
  );
}

/** Действие с подтверждением (и, если нужно, полем): блокировка, выход везде, временный пароль, удаление. */
export function ConfirmDialog({ title, text, submit, danger, field, mustMatch, onConfirm, onClose }: {
  title: string; text: ReactNode; submit: string; danger?: boolean;
  /** Необязательное поле (причина блокировки) или обязательное (почта для удаления — mustMatch). */
  field?: { label: string; placeholder?: string };
  mustMatch?: string;
  onConfirm(value: string): Promise<void>; onClose(): void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const blocked = mustMatch !== undefined && value.trim().toLowerCase() !== mustMatch.toLowerCase();

  async function go() {
    if (blocked) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(value.trim());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось");
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose} onSubmit={go}>
      <div className={danger ? "alert alert-warn" : "hint"}>{text}</div>
      {field && (
        <label className={styles.field}>
          <span>{field.label}</span>
          <input className="field" value={value} maxLength={300} placeholder={field.placeholder} autoFocus
            onChange={(e) => setValue(e.target.value)} />
        </label>
      )}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className={styles.dialogBtns}>
        <button type="submit" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={busy || blocked}>{submit}</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
      </div>
    </Dialog>
  );
}

/** Временный пароль — показывается один раз (решение владельца 2, 5). */
export function PasswordDialog({ who, password, onClose }: { who: string; password: string; onClose(): void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog title="Временный пароль" onClose={onClose} onSubmit={onClose}>
      <p className="hint" style={{ margin: 0 }}>
        Для {who}. Показывается <b>один раз</b> — передайте его человеку. При первом входе он задаст свой пароль.
      </p>
      <div className={styles.password}>{password}</div>
      <div className={styles.dialogBtns}>
        <button type="button" className="btn" onClick={() => {
          navigator.clipboard?.writeText(password).then(() => setCopied(true), () => setCopied(false));
        }}>{copied ? "Скопировано" : "Скопировать"}</button>
        <span className={styles.spacer} />
        <button type="submit" className="btn btn-primary" autoFocus>Готово</button>
      </div>
    </Dialog>
  );
}

export function FormDialog({ title, submit, fields, onSubmit, onClose }: {
  title: string; submit: string;
  fields: Array<{ key: string; label: string; type?: string; options?: Array<{ value: string; label: string }> }>;
  onSubmit(values: Record<string, string>): Promise<void>; onClose(): void;
}) {
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(fields.map((f) => [f.key, f.options?.[0]?.value ?? ""])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = fields.some((f) => !values[f.key]?.trim());

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось");
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose} onSubmit={go}>
      {fields.map((f, i) => (
        <label key={f.key} className={styles.field}>
          <span>{f.label}</span>
          {f.options
            ? <select className="field" value={values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            : <input className="field" type={f.type ?? "text"} value={values[f.key]} maxLength={254} autoFocus={i === 0}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />}
        </label>
      ))}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <div className={styles.dialogBtns}>
        <button type="submit" className="btn btn-primary" disabled={busy || missing}>{submit}</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
      </div>
    </Dialog>
  );
}
