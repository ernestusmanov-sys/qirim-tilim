import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";

/**
 * Клиент API. access-токен живёт в памяти (20 минут), refresh-токен — в защищённом хранилище
 * (Android Keystore). На 401 токен обновляется один раз — одним запросом на все параллельные
 * (сервер считает повтор заменённого refresh-токена кражей и отзывает вход).
 */

/** Адрес API: при сборке — EXPO_PUBLIC_API_URL; эмулятор Android видит компьютер как 10.0.2.2. */
/** HTTP без шифрования — только в тестовой сборке (QT_ALLOW_HTTP=1, app.config.js). */
export const ALLOW_HTTP = Constants.expoConfig?.extra?.allowHttp === true;
// `||`, не `??`: пустая переменная сборки приходит пустой строкой.
export const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL || (ALLOW_HTTP ? "http://10.0.2.2:3000" : "");

/** Адрес API годится: https, а http — только в тестовой сборке. Пустая строка — адрес не задан. */
export function apiUrlProblem(url: string): string | null {
  if (!url) return "Адрес сервера не задан";
  let u: URL;
  try { u = new URL(url); } catch { return "Это не адрес сервера"; }
  if (u.protocol === "https:") return null;
  if (u.protocol === "http:" && ALLOW_HTTP) return null;
  return "Нужен адрес https://";
}

/**
 * Ссылка на обновление — только https и только с того же сервера, что и API (ревью безопасности
 * e9bbe3d): подменённый ответ /app/version не уведёт ученика за чужим APK. В тестовой сборке с http —
 * тот же хост.
 */
export function isTrustedUpdateUrl(url: string | null): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    const api = new URL(baseUrl);
    return u.host === api.host && (u.protocol === "https:" || (ALLOW_HTTP && u.protocol === "http:"));
  } catch {
    return false;
  }
}

const REFRESH_KEY = "qt.refresh";
const DEVICE_KEY = "qt.device";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
/** Сети нет или сервер не ответил — для офлайна это обычное состояние, не ошибка. */
export class OfflineError extends Error {}

let baseUrl = DEFAULT_API_URL;
let access: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSignedOut: (() => void) | null = null;

export function setBaseUrl(url: string) {
  const clean = url.trim().replace(/\/+$/, "");
  const problem = apiUrlProblem(clean);
  if (problem) throw new Error(problem);
  baseUrl = clean;
}
export function getBaseUrl() {
  return baseUrl;
}
/** Что делать, когда вход пропал совсем (refresh-токен отозван или истёк). */
export function setSignedOutHandler(fn: () => void) {
  onSignedOut = fn;
}

/** Постоянный id этого устройства: один вход — одно устройство (learn.devices). */
export async function deviceId(): Promise<string> {
  let id = await SecureStore.getItemAsync(DEVICE_KEY);
  if (!id) {
    id = `android-${Crypto.randomUUID()}`;
    await SecureStore.setItemAsync(DEVICE_KEY, id);
  }
  return id;
}

export async function hasSession() {
  return !!(await SecureStore.getItemAsync(REFRESH_KEY));
}

/** must_change_password — вход по временному паролю из админки: сначала задать свой (API 0034). */
interface Tokens { access_token: string; refresh_token: string; user: { id: string; name: string; must_change_password?: boolean } }

async function store(t: Tokens) {
  access = t.access_token;
  await SecureStore.setItemAsync(REFRESH_KEY, t.refresh_token);
}

async function raw(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  if (apiUrlProblem(baseUrl)) throw new OfflineError("Адрес сервера не задан");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30_000);
  try {
    return await fetch(`${baseUrl}${path}`, { ...init, signal: ctrl.signal });
  } catch {
    throw new OfflineError("Нет связи с сервером");
  } finally {
    clearTimeout(timer);
  }
}

async function message(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return Array.isArray(body.message) ? body.message.join("; ") : String(body.message ?? res.statusText);
  } catch {
    return res.statusText || `Ошибка ${res.status}`;
  }
}

async function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const token = await SecureStore.getItemAsync(REFRESH_KEY);
      if (!token) return false;
      const res = await raw("/auth/refresh", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: token }) });
      if (res.status === 401) {
        await SecureStore.deleteItemAsync(REFRESH_KEY);
        access = null;
        onSignedOut?.();
        return false;
      }
      if (!res.ok) throw new ApiError(res.status, await message(res));
      await store(await res.json());
      return true;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Запрос с входом ученика. Ответ 304 — `null` (у приложения уже эта версия). */
export async function api<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {}):
  Promise<{ data: T | null; headers: Headers }> {
  const go = () => raw(path, {
    method: init.method ?? "GET",
    headers: { ...(init.body !== undefined && { "Content-Type": "application/json" }), ...init.headers,
      ...(access && { Authorization: `Bearer ${access}` }) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    timeoutMs: init.timeoutMs,
  });
  if (!access) await refresh();
  let res = await go();
  if (res.status === 401 && (await refresh())) res = await go();
  if (res.status === 304) return { data: null, headers: res.headers };
  if (!res.ok) throw new ApiError(res.status, await message(res));
  return { data: res.status === 204 ? null : ((await res.json()) as T), headers: res.headers };
}

/**
 * Скачать файл с входом ученика прямо на диск — сетью телефона, без разбора в JS (словарь базой SQLite).
 * Сжатый ответ (Content-Encoding: gzip) сеть распаковывает сама. Ответ 304 — false (эта версия уже есть).
 */
export async function download(path: string, dest: File, headers: Record<string, string> = {}): Promise<boolean> {
  if (apiUrlProblem(baseUrl)) throw new OfflineError("Адрес сервера не задан");
  if (!access) await refresh();
  for (let attempt = 0; ; attempt++) {
    try {
      await File.downloadFileAsync(`${baseUrl}${path}`, dest,
        { headers: { ...headers, ...(access && { Authorization: `Bearer ${access}` }) }, idempotent: true });
      return true;
    } catch (e) {
      // Ошибку HTTP модуль отдаёт текстом: «… response has status: 304».
      const status = Number(/status:\s*(\d{3})/.exec(String(e))?.[1] ?? 0);
      if (status === 304) return false;
      if (status === 401 && attempt === 0 && (await refresh())) continue;
      if (status) throw new ApiError(status, `Ошибка ${status}`);
      throw new OfflineError("Нет связи с сервером");
    }
  }
}

/** Вход или регистрация ученика. */
export async function signIn(mode: "login" | "register", form: { email: string; password: string; display_name?: string }) {
  const res = await raw(`/auth/${mode}`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...form, device_id: await deviceId() }) });
  if (!res.ok) throw new ApiError(res.status, await message(res));
  const t = (await res.json()) as Tokens;
  await store(t);
  return t.user;
}

export async function signOut() {
  const token = await SecureStore.getItemAsync(REFRESH_KEY);
  access = null;
  await SecureStore.deleteItemAsync(REFRESH_KEY);
  if (token) {
    // Отзыв на сервере — по возможности; без сети вход и так пропал с устройства.
    await raw("/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: token }), timeoutMs: 5000 }).catch(() => undefined);
  }
}

/** Запрос без входа (версия приложения). */
export async function publicGet<T>(path: string): Promise<T> {
  const res = await raw(path, { timeoutMs: 10_000 });
  if (!res.ok) throw new ApiError(res.status, await message(res));
  return (await res.json()) as T;
}
