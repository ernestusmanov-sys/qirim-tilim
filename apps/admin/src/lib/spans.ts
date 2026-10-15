/**
 * Запись источника «как в оригинале» (режим «Источник», этап 3, шаг 2): спаны разбора Фазы 0 —
 * kind "" (обычный), "B" (жирный — крымскотатарский текст), "I" (курсив — пометы), "BI".
 * Украинская часть статей крт.-рус.-укр. — от « / » до следующего жирного (то же правило, что
 * отсекает её в парсере, tools/phase0/parse_krt_rus.py): в словарь не переносится, показывается серым.
 */

export interface Span { kind: string; text: string }
export interface Segment { text: string; bold: boolean; italic: boolean; sup: boolean; ukrainian: boolean }

export function segments(spans: Span[] | null | undefined, markUkrainian: boolean): Segment[] {
  const out: Segment[] = [];
  let ukr = false;
  for (const s of spans ?? []) {
    const kind = (s.kind ?? "").toUpperCase();
    const bold = kind.includes("B"), italic = kind.includes("I"), sup = kind.includes("S");
    if (bold) ukr = false;
    const parts = markUkrainian && !bold ? s.text.split(/(?<= )\/(?= )/) : [s.text];
    parts.forEach((text, i) => {
      if (i > 0) {
        push(out, { text: "/", bold, italic, sup, ukrainian: false });
        ukr = true;
      }
      if (text) push(out, { text, bold, italic, sup, ukrainian: ukr && !bold });
    });
  }
  return out;
}

/** Соседние куски с одинаковым оформлением склеиваются — меньше элементов на странице. */
function push(out: Segment[], s: Segment) {
  const last = out[out.length - 1];
  if (last && last.bold === s.bold && last.italic === s.italic && last.sup === s.sup && last.ukrainian === s.ukrainian) last.text += s.text;
  else out.push(s);
}

/** Есть ли у записи украинская часть (для подписи под записью). */
export const hasUkrainianPart = (segs: Segment[]) => segs.some((s) => s.ukrainian && s.text.trim());
