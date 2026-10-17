import * as Application from "expo-application";
import { isTrustedUpdateUrl, publicGet } from "./api";

/** Версия этой сборки (app.json → version). */
export const APP_VERSION = Application.nativeApplicationVersion ?? "0.0.0";

/** Сравнение версий вида 1.2.3: отрицательное — a старше b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export interface UpdateInfo { available: boolean; required: boolean; latest: string | null; url: string | null }

/**
 * Обновление — прямой APK с нашего сервера (решение 15). Ниже минимальной версии занятия продолжаются,
 * но синхронизация просит обновиться (`18-stage6-plan.md`, шаг 3).
 */
export async function checkUpdate(): Promise<UpdateInfo> {
  const v = await publicGet<{ latest: string | null; min_supported: string | null; apk_url: string | null }>("/app/version");
  const url = isTrustedUpdateUrl(v.apk_url) ? v.apk_url : null;
  return {
    available: !!v.latest && !!url && compareVersions(APP_VERSION, v.latest) < 0,
    required: !!v.min_supported && compareVersions(APP_VERSION, v.min_supported) < 0,
    latest: v.latest, url,
  };
}
