// Сверка переводов (владелец 2026-10-20: «фишку с сравнением переводов, слов — в Lügat, всё сразу»; то, что
// в Qırım Tilim было «Расхождениями»). Только находит — ничего не исправляет; решает владелец в Lügat.
//
// Виды:
//   kt_no_back  — в КТ→РУ «X» переводится как «Y», а в РУ→КТ статье «Y» слова «X» нет;
//   ru_no_back  — в РУ→КТ «Y» переводится как «X», а в КТ→РУ статье «X» перевода «Y» нет;
//   archive     — в русско-крымскотатарских словарях архива «Y» — «X», а в Lügat этой пары нет ни в одной части;
//   repeat      — в КТ→РУ статье один перевод в двух значениях.
// Пара считается найденной, если слово встречается в тексте статьи целиком (не только в разобранных переводах):
// так не попадают переводы, которые есть в примерах или пояснениях.
const { parseEntry } = require("./parse");

const LETTER = "а-яёА-ЯЁa-zA-Z";
const clean = (s) => (s || "").normalize("NFD").replace(/́/g, "").normalize("NFC").replace(/[ ­]/g, " ")
  .replace(/\s+/g, " ").trim().toLowerCase();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Слово (или сочетание) целиком в тексте: \b в JS не видит кириллицу — граница задана явно. */
const mentions = (text, w) => new RegExp(`(^|[^${LETTER}])${escape(w)}($|[^${LETTER}])`).test(text);
/** Заглавие без номера омонима и пометок: «эв1» → «эв», «забор II» → «забор». */
const headKey = (h) => clean(h).replace(/\s*\(.*$/, "").replace(/\s+(i{1,3}|iv)$/, "").replace(/\d+$/, "").split(",")[0]
  .replace(/\//g, "").trim();   // «определ/ить» (основа через косую черту в рус.-крт.) = «определить»
/** Скобки целиком, и вложенные: «(диал. кесертке, к(у)шефла)». */
const noParens = (s) => { let t = s, prev; do { prev = t; t = t.replace(/\([^()]*\)/g, " "); } while (t !== prev); return t; };
// Значения с этими пометами в обратную проверку не идут: в другой части словаря их обычно и не повторяют.
const MARGINAL = /^(диал|уст|детск|прост|сев|южн|степ|ускутск|карасубазарск|бран|груб|шутл)/;
const MARGINAL_IN = /(^|[^а-яё])(диал|уст|детск|прост|бран|груб)\./;
const single = (w) => /^[а-яё][а-яё-]*[а-яё]$/.test(w);

/** Первый перевод каждого значения РУ→КТ статьи («1. къайыкъ, сандал; 2. …» → къайыкъ, …): дальше синонимы и оттенки. */
function firstChunks(body) {
  return noParens(clean(body)).split(/(?:^|\s)\d{1,2}\.\s/).map((sense) => chunks(sense)[0]).filter(Boolean);
}

/** Части текста РУ→КТ статьи, похожие на отдельный перевод: без скобок, пометок, номеров значений. */
function chunks(body) {
  return noParens(clean(body)).split(/[;,:]|\s\d{1,2}\.\s|^\d{1,2}\.\s|\s[а-д]\)\s/)
    .map((c) => c.replace(/^(\s*[а-яё]{1,8}\.)+\s*/, "").replace(/[.«»"]/g, "").trim()).filter(Boolean);
}

/**
 * ct — статьи КТ→РУ Lügat [{id, head, body}], ru — РУ→КТ [{id, head, body}], archive — статьи русско-
 * крымскотатарских словарей архива [{head, body, source, location}]. Возвращает { kt_no_back, ru_no_back, archive, repeat }.
 */
function crossCheck(ct, ru, archive) {
  const ctBy = new Map(), ruBy = new Map();
  for (const w of ct) { const k = headKey(w.head); if (k) ctBy.set(k, (ctBy.get(k) || []).concat(w)); }
  for (const w of ru) { const k = headKey(w.head); if (k) ruBy.set(k, (ruBy.get(k) || []).concat(w)); }
  const low = new Map([...ct, ...ru].map((w) => [w, clean(w.body)]));
  const said = (entries, w) => entries.some((e) => mentions(low.get(e), w));
  // Текст статьи — для панели просмотра; длинные обрезаются (пакет и так большой), правка — по id в карточке.
  const view = (e) => ({ id: e.id, head: e.head, body: e.body.length > 1200 ? `${e.body.slice(0, 1200)} …` : e.body });
  const out = { kt_no_back: [], ru_no_back: [], archive: [], repeat: [] };

  for (const w of ct) {
    const X = headKey(w.head);
    if (!single(X)) continue;
    const e = parseEntry({ id: w.id, crimean_tatar: w.head, russian: w.body });
    const seen = new Map();
    e.senses.forEach((s, i) => {
      for (const t of s.translations) {
        const Y = clean(t.text);
        if (seen.has(Y) && seen.get(Y) !== i + 1) {
          out.repeat.push({ id: w.id, head: w.head, body: `«${t.text}» — в значениях ${seen.get(Y)} и ${i + 1}`, lugat: [view(w)] });
        }
        if (!seen.has(Y)) seen.set(Y, i + 1);
      }
      // Обратная проверка — по первому переводу значения: дальше обычно оттенки и синонимы.
      const Y = clean(s.translations[0]?.text);
      // Помета может стоять и после перевода: «мать, мама (сев. диал.)».
      const senseText = clean([...s.labels, ...s.translations.flatMap((t) => [t.text, ...(t.usage_labels ?? [])])].join(" "));
      const marginal = s.labels.some((l) => MARGINAL.test(clean(l))) || MARGINAL.test(clean(w.body)) || MARGINAL_IN.test(senseText);
      const back = !marginal && Y !== X && single(Y) && ruBy.get(Y);
      if (back && !said(back, X)) {
        out.kt_no_back.push({ id: w.id, head: w.head, body: `«${X}» → «${Y}»; в РУ→КТ статье «${Y}» слова «${X}» нет`,
          lugat: [view(w), ...back.map(view)],
          // Для кнопки «Дописать обратный перевод» в Lügat: что и в какие статьи какой части.
          fix: { side: "ru", add: X, ids: back.map((e) => e.id) } });
      }
    });
  }

  for (const w of ru) {
    const Y = headKey(w.head);
    if (!single(Y)) continue;
    const seen = new Set();
    for (const X of firstChunks(w.body)) {
      const there = !seen.has(X) && X !== Y && ctBy.get(X);
      seen.add(X);
      if (there && !said(there, Y)) {
        out.ru_no_back.push({ id: w.id, head: w.head, body: `«${Y}» → «${X}»; в КТ→РУ статье «${X}» перевода «${Y}» нет`,
          lugat: [view(w), ...there.map(view)], fix: { side: "ct", add: Y, ids: there.map((e) => e.id) } });
      }
    }
  }

  const pair = new Set();
  for (const a of archive) {
    const Y = headKey(a.head);
    if (!single(Y)) continue;
    for (const X of chunks(a.body)) {
      const there = ctBy.get(X);
      if (!there || X === Y || pair.has(`${X}|${Y}`)) continue;
      pair.add(`${X}|${Y}`);
      const ruY = ruBy.get(Y) || [];
      if (said(there, Y) || said(ruY, X)) continue;
      out.archive.push({ head: there[0].head, body: `${a.source}: «${Y}» — «${X}»; в Lügat этой пары нет`,
        file: a.source, location: a.location, source_text: `${a.head}\n\n${a.body}`, lugat: [...there.map(view), ...ruY.map(view)] });
    }
  }
  return out;
}

module.exports = { crossCheck, chunks, mentions, headKey };
