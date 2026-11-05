"use client";

import { clearSession, currentSession, saveSession } from "./session";
import type {
  BatchResult, BlockType, ExerciseGrade, ExerciseResponse, ExerciseType, MediaItem, MediaMeta, ReleaseItem, ReleasePreview, InsertAs, LibraryDetail, LibraryListItem, LibrarySummary, ConflictDetail, CourseTree, GrammarTopic, LessonDetail, ConflictPage, ConflictSummary, DecisionInput, DecisionResult, DictLexeme, DictPage, DictSummary,
  EditInput, GroupCard, JournalPage, ResolveInput, SourceEntryView, SourceItem, SourceLegalInput, LexemeHit, LoginResponse,
  QueuePage, ReviewInput, SummaryRow, LearnerDetail, LearnerFilter, LearnerPage, StaffRole, StaffRow,
} from "./types";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body: unknown) {
    super(message);
  }
}

/** Сообщение NestJS: строка, массив строк (валидация) или объект с message. */
function messageOf(body: unknown, status: number): string {
  if (body && typeof body === "object" && "message" in body) {
    const m = (body as { message: unknown }).message;
    // Ошибка проверки (apps/api/src/validation.ts): называем поля, иначе редактору не понять, что не так.
    const issues = (body as { issues?: Array<{ path: string; message: string }> }).issues;
    // Схемы блоков и упражнений отдают issues строками (первая — уже в message) — их не расписываем.
    if (typeof m === "string" && Array.isArray(issues) && issues.length && typeof issues[0] === "object") {
      return `${m}: ${issues.slice(0, 5).map((i) => `${i.path} — ${i.message}`).join("; ")}`;
    }
    if (typeof m === "string") return m;
    if (Array.isArray(m)) return m.join("; ");
    if (m && typeof m === "object" && "message" in m) return String((m as { message: unknown }).message);
  }
  if (status === 0) return "API недоступен — проверьте, что сервер запущен";
  return `Ошибка ${status}`;
}

/** Заголовок защиты от подделки запроса: без него API не примет refresh-cookie (auth.controller.ts). */
const CSRF = { "x-qirim-csrf": "1" };

async function send(path: string, init: RequestInit, token: string | null) {
  const headers = new Headers(init.headers);
  // FormData (загрузка файла) — тип с границей частей ставит сам браузер.
  if (init.body && typeof init.body === "string") headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new ApiError(0, messageOf(null, 0), null);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body };
}

/** Файл медиа для показа в админке: с токеном (обычный <img src> его не передаст) — как blob: URL. */
export async function mediaObjectUrl(id: string): Promise<string> {
  const get = (token: string | null) => fetch(`${API_URL}/admin/media/${encodeURIComponent(id)}/file`, {
    headers: token ? { authorization: `Bearer ${token}` } : {}, cache: "no-store" });
  let res = await get(currentSession()?.token ?? null);
  if (res.status === 401 && (await refreshSession())) res = await get(currentSession()?.token ?? null);
  if (!res.ok) throw new ApiError(res.status, messageOf(null, res.status), null);
  return URL.createObjectURL(await res.blob());
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = currentSession();
  let { res, body } = await send(path, init, session?.token ?? null);
  if (res.status === 401 && session) {
    // access-токен истёк: тихо обновляем по refresh-cookie и повторяем запрос один раз.
    if (await refreshSession()) {
      ({ res, body } = await send(path, init, currentSession()?.token ?? null));
    }
    // Не вышло — Shell увидит пустую сессию и отправит на вход с возвратом на ту же страницу.
    if (res.status === 401) clearSession();
  }
  if (!res.ok) {
    // ConflictException с объектом кладёт поля прямо в тело (message, existing_lexeme_id).
    throw new ApiError(res.status, messageOf(body, res.status), body);
  }
  return body as T;
}

let refreshing: Promise<boolean> | null = null;

/**
 * Новая пара токенов по httpOnly-cookie (сам refresh-токен JavaScript не видит). Один запрос на
 * вкладку одновременно, а между вкладками — по очереди через Web Locks: иначе две вкладки
 * предъявили бы одну cookie и сервер счёл бы вторую попытку кражей.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    const run = async () => {
      const { res, body } = await send("/auth/refresh", { method: "POST", credentials: "include", headers: CSRF }, null);
      if (!res.ok) return false;
      const r = body as Omit<LoginResponse, "refresh_token">;
      saveSession({ token: r.access_token, expiresAt: Date.now() + r.expires_in * 1000, user: r.user });
      return true;
    };
    try {
      const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
      return locks ? await locks.request("qirim-admin-refresh", run) : await run();
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Постоянный id этого браузера: у каждого устройства свой refresh-токен (повторный вход отзывает прежний). */
function deviceId(): string {
  const KEY = "qirim.admin.device";
  try {
    let id = window.localStorage.getItem(KEY);
    if (!id) {
      id = `web-${crypto.randomUUID()}`;
      window.localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return "web-admin";
  }
}

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export async function login(email: string, password: string) {
  // credentials: include — чтобы браузер сохранил httpOnly-cookie с refresh-токеном.
  const r = await request<LoginResponse>("/auth/staff/login", {
    method: "POST", credentials: "include", headers: CSRF, body: JSON.stringify({ email, password, device_id: deviceId() }),
  });
  saveSession({ token: r.access_token, expiresAt: Date.now() + r.expires_in * 1000, user: r.user });
  return r.user;
}

/** Выход: сервер отзывает refresh-токен и стирает cookie; локальную сессию чистим в любом случае. */
export async function logout() {
  try {
    await send("/auth/logout", { method: "POST", credentials: "include", headers: CSRF }, null);
  } finally {
    clearSession();
  }
}

export interface QueueFilters {
  tier?: string;
  status?: string;
  clean?: string;
  source?: string;
  letter?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export const api = {
  summary: () => request<SummaryRow[]>("/admin/review/summary"),
  groups: (f: QueueFilters) => request<QueuePage>(`/admin/review/groups${qs({ ...f })}`),
  group: (id: string) => request<GroupCard>(`/admin/review/groups/${encodeURIComponent(id)}`),
  decide: (id: string, d: DecisionInput) =>
    request<DecisionResult>(`/admin/review/groups/${encodeURIComponent(id)}/decision`, { method: "POST", body: JSON.stringify(d) }),
  batchConfirm: (groupIds: string[]) =>
    request<BatchResult>("/admin/review/batch-confirm", { method: "POST", body: JSON.stringify({ group_ids: groupIds }) }),
  lexemes: (q: string) => request<LexemeHit[]>(`/admin/lexemes${qs({ q })}`),

  // «Словарь» — этап 3, шаг 1
  dictSummary: () => request<DictSummary>("/admin/dictionary/summary"),
  dictList: (f: DictFilters) => request<DictPage>(`/admin/dictionary/lexemes${qs({ ...f })}`),
  dictLexeme: (id: string) => request<DictLexeme>(`/admin/dictionary/lexemes/${encodeURIComponent(id)}`),
  dictReview: (id: string, body: ReviewInput) =>
    request<{ status: string }>(`/admin/dictionary/lexemes/${encodeURIComponent(id)}/review`, { method: "POST", body: JSON.stringify(body) }),
  dictEdit: (id: string, body: EditInput) =>
    request<{ changed: number; status: string }>(`/admin/dictionary/lexemes/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  course: () => request<CourseTree>("/admin/course"),
  lesson: (id: string) => request<LessonDetail>(`/admin/lessons/${encodeURIComponent(id)}`),
  blockAdd: (lessonId: string, body: { block_type: BlockType; props?: unknown; position?: number }) =>
    request<{ id: string }>(`/admin/lessons/${encodeURIComponent(lessonId)}/blocks`, { method: "POST", body: JSON.stringify(body) }),
  blockPatch: (id: string, props: unknown) =>
    request<{ changed: number }>(`/admin/lesson-blocks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ props }) }),
  blockDelete: (id: string) => request<{ deleted: boolean }>(`/admin/lesson-blocks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  exerciseCreate: (lessonId: string, body: { exercise_type: ExerciseType; title?: string; config?: unknown; position?: number }) =>
    request<{ id: string; block_id: string }>(`/admin/lessons/${encodeURIComponent(lessonId)}/exercises`, { method: "POST", body: JSON.stringify(body) }),
  exercisesFromWords: (lessonId: string) =>
    request<{ created: number; ids: string[] }>(`/admin/lessons/${encodeURIComponent(lessonId)}/exercises/from-words`, { method: "POST" }),
  exercisePatch: (id: string, body: { title?: string; config?: unknown }) =>
    request<{ changed: number }>(`/admin/exercises/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  exerciseCheck: (id: string, response: ExerciseResponse) =>
    request<ExerciseGrade>(`/admin/exercises/${encodeURIComponent(id)}/check`, { method: "POST", body: JSON.stringify(response) }),
  blockMove: (id: string, position: number) =>
    request<{ order: number }>(`/admin/lesson-blocks/${encodeURIComponent(id)}/move`, { method: "POST", body: JSON.stringify({ position }) }),
  grammar: () => request<GrammarTopic[]>("/admin/grammar"),
  mediaList: (kind?: string) => request<MediaItem[]>(`/admin/media${qs({ kind })}`),
  mediaGet: (id: string) => request<MediaItem & { used_in: Array<{ id: string; title: string; status: string }> }>(`/admin/media/${encodeURIComponent(id)}`),
  mediaUpload: (file: File, meta: MediaMeta) => {
    const fd = new FormData();
    fd.append("file", file);
    for (const [k, v] of Object.entries(meta)) if (v !== null && v !== undefined && v !== "") fd.append(k, String(v));
    return request<{ id: string; kind: string; problems: string[] }>("/admin/media", { method: "POST", body: fd });
  },
  mediaLink: (url: string, meta: MediaMeta) =>
    request<{ id: string; kind: string; problems: string[] }>("/admin/media/link", { method: "POST", body: JSON.stringify({ ...meta, external_url: url }) }),
  mediaPatch: (id: string, meta: MediaMeta) =>
    request<{ changed: number; lessons_back_to_draft?: number }>(`/admin/media/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(meta) }),
  lessonAction: (id: string, action: "submit" | "approve" | "return", note?: string | null) =>
    request<{ status: string }>(`/admin/lessons/${encodeURIComponent(id)}/${action}`, { method: "POST", body: JSON.stringify({ note: note ?? null }) }),
  releasePreview: () => request<ReleasePreview>("/admin/releases/preview"),
  releases: () => request<ReleaseItem[]>("/admin/releases"),
  releasePublish: (note: string | null) =>
    request<{ version: number; lessons: number }>("/admin/releases", { method: "POST", body: JSON.stringify({ note }) }),
  librarySummary: () => request<LibrarySummary>("/admin/library/summary"),
  libraryList: (f: { material?: string; type?: string; q?: string; limit?: number; offset?: number }) =>
    request<{ total: number; items: LibraryListItem[] }>(`/admin/library${qs({ ...f })}`),
  libraryItem: (id: string) => request<LibraryDetail>(`/admin/library/${encodeURIComponent(id)}`),
  libraryInsert: (id: string, body: { lesson_id: string; as: InsertAs; position?: number }) =>
    request<{ block_id: string; truncated: number }>(`/admin/library/${encodeURIComponent(id)}/insert`, { method: "POST", body: JSON.stringify(body) }),
  grammarCreate: (body: { title: string; explanation_md?: string; examples?: Array<{ kt: string; ru: string }> }) =>
    request<{ id: string }>("/admin/grammar", { method: "POST", body: JSON.stringify(body) }),
  courseCreate: (kind: "sections" | "topics" | "lessons", body: Record<string, unknown>) =>
    request<{ id: string }>(`/admin/course/${kind}`, { method: "POST", body: JSON.stringify(body) }),
  coursePatch: (kind: "sections" | "topics" | "lessons", id: string, body: Record<string, unknown>) =>
    request<{ changed: number }>(`/admin/course/${kind}/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  courseMove: (kind: "sections" | "topics" | "lessons", id: string, body: Record<string, unknown>) =>
    request<{ order: number }>(`/admin/course/${kind}/${encodeURIComponent(id)}/move`, { method: "POST", body: JSON.stringify(body) }),
  courseDelete: (kind: "sections" | "topics", id: string) =>
    request<{ deleted: boolean }>(`/admin/course/${kind}/${encodeURIComponent(id)}`, { method: "DELETE" }),
  lessonCopy: (id: string) => request<{ id: string; blocks: number }>(`/admin/course/lessons/${encodeURIComponent(id)}/copy`, { method: "POST" }),
  journal: (f: { actor?: string; action?: string; lexeme?: string; period?: string; limit?: number; offset?: number }) =>
    request<JournalPage>(`/admin/journal${qs({ ...f })}`),
  learners: (f: { q?: string; filter?: LearnerFilter; offset?: number; limit?: number }) =>
    request<LearnerPage>(`/admin/users/learners${qs({ ...f })}`),
  learner: (id: string) => request<LearnerDetail>(`/admin/users/learners/${encodeURIComponent(id)}`),
  deleteLearner: (id: string, confirm_email: string) =>
    request<void>(`/admin/users/learners/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify({ confirm_email }) }),
  staff: () => request<{ items: StaffRow[] }>("/admin/users/staff"),
  inviteStaff: (body: { email: string; display_name: string; role: StaffRole }) =>
    request<{ id: string; password: string }>("/admin/users/staff", { method: "POST", body: JSON.stringify(body) }),
  setStaffRole: (id: string, role: StaffRole) =>
    request<void>(`/admin/users/staff/${encodeURIComponent(id)}/role`, { method: "PATCH", body: JSON.stringify({ role }) }),
  blockUser: (id: string, reason?: string) =>
    request<void>(`/admin/users/${encodeURIComponent(id)}/block`, { method: "POST", body: JSON.stringify({ reason: reason || undefined }) }),
  unblockUser: (id: string) => request<void>(`/admin/users/${encodeURIComponent(id)}/unblock`, { method: "POST" }),
  signOutUser: (id: string) => request<void>(`/admin/users/${encodeURIComponent(id)}/sign-out`, { method: "POST" }),
  temporaryPassword: (id: string) =>
    request<{ password: string }>(`/admin/users/${encodeURIComponent(id)}/temporary-password`, { method: "POST" }),
  changeOwnPassword: (current_password: string, new_password: string) =>
    request<void>("/auth/staff/password", { method: "POST", body: JSON.stringify({ current_password, new_password }) }),
  journalActors: () => request<Array<{ id: string; name: string; role: string }>>("/admin/journal/actors"),
  sources: () => request<{ items: SourceItem[] }>("/admin/sources"),
  sourceLegal: (id: string, body: SourceLegalInput) =>
    request<{ changed: number }>(`/admin/sources/${encodeURIComponent(id)}/legal`, { method: "PUT", body: JSON.stringify(body) }),
  sourceApproveImport: (id: string, body: { confirm_title: string; limit?: number }) =>
    request<{ lexemes: number; senses: number; translations: number; variants: number; relations: number; remaining: number; held: number }>(
      `/admin/sources/${encodeURIComponent(id)}/approve-import`, { method: "POST", body: JSON.stringify(body) }),
  sourceEntry: (id: string) => request<SourceEntryView>(`/admin/source-entries/${encodeURIComponent(id)}`),
  conflictSummary: () => request<ConflictSummary>("/admin/conflicts/summary"),
  conflictList: (f: { status?: string; rule?: string; lexeme_id?: string; limit?: number; offset?: number }) =>
    request<ConflictPage>(`/admin/conflicts${qs({ ...f })}`),
  conflict: (id: string) => request<ConflictDetail>(`/admin/conflicts/${encodeURIComponent(id)}`),
  conflictResolve: (id: string, body: ResolveInput) =>
    request<{ status: string; resolution: string; lexeme_status: string; changed?: boolean }>(
      `/admin/conflicts/${encodeURIComponent(id)}/resolve`, { method: "POST", body: JSON.stringify(body) }),
  // «Программа» — словарные ступени (20-curriculum-plan.md)
  curriculumSummary: () => request<CurriculumSummary>("/admin/curriculum/summary"),
  curriculumWords: (f: CurriculumFilters) => request<{ total: number; items: PlanWord[] }>(`/admin/curriculum/words${qs({ ...f })}`),
  curriculumCandidates: (f: { q?: string; limit?: number; offset?: number }) =>
    request<PlanCandidate[]>(`/admin/curriculum/candidates${qs({ ...f })}`),
  curriculumAdd: (body: { lemma: string; tier: number; topic?: string | null }) =>
    request<{ id: string; tier: number }>("/admin/curriculum/words", { method: "POST", body: JSON.stringify(body) }),
  curriculumPatch: (id: string, body: { tier?: number; topic?: string | null; sense_id?: string | null; status?: "proposed" | "removed" }) =>
    request<{ id: string; tier: number; status: string }>(`/admin/curriculum/words/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  curriculumLessonDrafts: (tier: number) =>
    request<{ lessons: number; words: number; waiting: number }>(`/admin/curriculum/tiers/${tier}/lesson-drafts`, { method: "POST" }),
  curriculumApprove: (ids: string[]) =>
    request<{ approved: number; skipped: number }>("/admin/curriculum/approve", { method: "POST", body: JSON.stringify({ ids }) }),
  dictBatchApprove: (ids: string[]) =>
    request<{ approved: number; failed: number; results: Array<{ lexeme_id: string; ok: boolean; error?: string }> }>(
      "/admin/dictionary/batch-approve", { method: "POST", body: JSON.stringify({ lexeme_ids: ids }) }),
};

export interface CurriculumFilters {
  tier?: string;
  status?: string;
  dict?: string;
  q?: string;
  limit?: number;
  offset?: number;
}
export interface CurriculumTier {
  tier: number; total: number; target: number; cefr: string; approved: number; removed: number;
  dictionary: { none: number; imported: number; verified: number; approved: number };
}
export interface CurriculumSummary { frequency_computed_at: string | null; tiers: CurriculumTier[] }
export interface PlanWord {
  id: string; tier: number; lemma: string; topic: string | null; status: "proposed" | "approved" | "removed"; origin: string;
  note: string | null; position: number; sense_id: string | null; decided_at: string | null; decided_by: string | null;
  rank: number | null; sources: number | null; text_occurrences: number | null; forms: string[] | null;
  lexeme_id: string | null; homonym_index: number | null; lexeme_status: string | null; lexeme_suggested: boolean;
  senses: Array<{ id: string; order: number; status: string; ru: string | null }>;
}
export interface PlanCandidate {
  lemma: string; rank: number; sources: number; text_occurrences: number; forms: string[]; lexeme_id: string | null; lexeme_status: string | null;
}

export interface DictFilters {
  status?: string;
  kind?: string;
  source?: string;
  letter?: string;
  q?: string;
  limit?: number;
  offset?: number;
}
