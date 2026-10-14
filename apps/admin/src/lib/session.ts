"use client";

import { useSyncExternalStore } from "react";
import type { StaffUser } from "./types";

/**
 * Сессия сотрудника: короткий access-токен (20 минут) в sessionStorage этой вкладки.
 * Долгоживущий refresh-токен JavaScript не видит — он в httpOnly-cookie у API, и по нему
 * api.ts тихо получает новый access-токен (истёк, новая вкладка, перезагрузка).
 */
export interface Session {
  token: string;
  expiresAt: number;
  user: StaffUser;
}

const KEY = "qirim.admin.session";
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cached: Session | null = null;
/** Запасное место, если sessionStorage недоступно (приватный режим): сессия живёт до перезагрузки. */
let memoryRaw: string | null = null;

function read(): Session | null {
  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(KEY) ?? memoryRaw;
  } catch {
    raw = memoryRaw;
  }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const s = raw ? (JSON.parse(raw) as Session) : null;
    cached = s && typeof s.token === "string" && s.expiresAt > Date.now() ? s : null;
  } catch {
    cached = null;
  }
  return cached;
}

function emit() {
  for (const l of listeners) l();
}

export function saveSession(s: Session) {
  const raw = JSON.stringify(s);
  try {
    window.sessionStorage.setItem(KEY, raw);
  } catch {
    memoryRaw = raw;
  }
  emit();
}

export function clearSession() {
  memoryRaw = null;
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // хранилище недоступно — достаточно очистить memoryRaw
  }
  emit();
}

export function currentSession(): Session | null {
  return typeof window === "undefined" ? null : read();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** undefined — ещё не знаем (рендер на сервере), null — не вошёл. */
export function useSession(): Session | null | undefined {
  return useSyncExternalStore(subscribe, read, () => undefined);
}
