import type { LessonStatus, Snapshot } from "./course";
import { partCount } from "./engine";

/**
 * Путь ученика (`21-learning-redesign.md`): кружок — мини-урок (часть урока курса), в конце темы —
 * «Проверка темы» (перескочить тему, решение владельца 2026-10-23) или, если тема пройдена,
 * «Повторение темы». Сколько частей урока пройдено, хранится на телефоне; урок «пройден» на сервере —
 * после последней части, как раньше.
 */
export type NodeState = "done" | "current" | "open" | "locked";
export interface PartNode { kind: "part"; lessonId: string; lessonTitle: string; part: number; total: number; state: NodeState }
export interface TopicNode { kind: "topic"; mode: "test" | "review" | "locked" }
export interface PathTopic { key: string; level: string; section: string; title: string; goal: string | null; lessonIds: string[]; nodes: Array<PartNode | TopicNode> }

/** Ключ темы для адреса экрана: номера уровня, раздела и темы. */
export const topicKey = (l: number, s: number, t: number) => `${l}-${s}-${t}`;

export function findTopic(snap: Snapshot, key: string) {
  const [l, s, t] = key.split("-").map(Number);
  const lv = snap.levels[l];
  const sc = lv?.sections[s];
  const tp = sc?.topics[t];
  return tp ? { level: lv.code, section: sc.title, topic: tp } : null;
}

export function buildPath(snap: Snapshot, statuses: Map<string, LessonStatus>, partsDone: Record<string, number>): PathTopic[] {
  const out: PathTopic[] = [];
  let current = false;
  snap.levels.forEach((lv, li) => lv.sections.forEach((sc, si) => sc.topics.forEach((tp, ti) => {
    const nodes: PathTopic["nodes"] = [];
    for (const l of tp.lessons) {
      const total = partCount(l);
      const st = statuses.get(l.id) ?? "locked";
      const done = st === "completed" ? total : Math.min(partsDone[l.id] ?? 0, total - 1);
      for (let p = 0; p < total; p++) {
        let state: NodeState = "locked";
        if (p < done) state = "done";
        else if (p === done && (st === "open" || st === "in_progress")) {
          state = current ? "open" : "current";
          current = true;
        }
        nodes.push({ kind: "part", lessonId: l.id, lessonTitle: l.title, part: p, total, state });
      }
    }
    const sts = tp.lessons.map((l) => statuses.get(l.id) ?? "locked");
    const mode = sts.length && sts.every((s) => s === "completed") ? "review" : sts.some((s) => s !== "locked") ? "test" : "locked";
    if (tp.lessons.length) nodes.push({ kind: "topic", mode });
    out.push({ key: topicKey(li, si, ti), level: lv.code, section: sc.title, title: tp.title, goal: tp.goal, lessonIds: tp.lessons.map((l) => l.id), nodes });
  })));
  return out;
}

/** Первый доступный мини-урок — для кнопки «Начать» и прокрутки к нему. */
export function currentNode(path: PathTopic[]): PartNode | null {
  for (const t of path) for (const n of t.nodes) if (n.kind === "part" && n.state === "current") return n;
  return null;
}
