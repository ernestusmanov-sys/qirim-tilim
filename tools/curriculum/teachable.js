// Что из статьи КРУ годится в урок и какое значение брать (2026-10-19, замечание владельца про «эр — каждый»).
//
// Значение «слабое», если у него нет русского перевода (отсылка «см. …», «гл. имена от …», «отриц. от …»)
// или оно с пометой говора, устаревшее, книжное — или такой пометой начинается вся статья («кель1 — диал.
// 1. парша …»: парсер пишет помету статьи не в значения). Слово «слабое», если слабые все его значения во
// всех статьях: тогда оно не забирает себе формы другого слова при подсчёте частотности («кельди» — от
// «кельмек», а не «кель» — «парша») и не идёт в урок.
//
// Из годных значений берётся лучшее по баллу, а не первое (в КРУ омонимы и значения идут не по частоте:
// «о1» — «ах», «о2» — «он»; «козь» — первым «слезоточивый»):
//   • перевод совпадает с подсказкой — русским заглавием тематического словаря или значением, указанным в
//     черновике ступени 1 («о=он»);
//   • обратная проверка: в русско-крымскотатарской части словаря на этот русский перевод есть статья, где
//     среди переводов — это крымскотатарское слово («гора» → «дагъ»; «невоспитанный» → не «дагъ»);
//   • специальные пометы (межд., зоол., астр., бот., перен., …) — ниже;
//   • при равенстве — меньший номер омонима и значения.
const WEAK_LABEL = /^(диал|уст|устар|книжн|Степ|степ|юж|К\.к|Ускутск|арх|старин|Бахчисарайск|Ялтинск|Евпаторийск|Алупкинск|Судакск|Керч)/;
const WEAK_BODY = /^\s*(диал|уст|устар|книжн|Степ\.|юж\.|К\.к\.|Ускутск|Бахчисарайск|Ялтинск|Евпаторийск)/;
const SPECIAL_LABEL = /^(межд|звукоподр|зоол|бот|астр|ист|рел|мус|перен|мед|хим|физ|мат|тех|муз|анат|лингв|грам|воен|спорт|мин|геогр|этн|лит|поэт|прост|ирон|бран|шутл|презр|пренебр|детск|дет)/;
const UK = /[іїєґ]/i;

const senseWeak = (e, s) => !s.translations.length || WEAK_BODY.test(e.body_raw ?? "") || (s.labels ?? []).some((l) => WEAK_LABEL.test(l))
  || s.translations.every((t) => UK.test(t.text));
const cleanRu = (t) => t.toLowerCase().replace(/\([^()]*\)/g, " ").replace(/[«»"]/g, "").replace(/\s+/g, " ").trim();

/**
 * По разбору КРУ (tools/lugat/parse.js): для каждой леммы (нижний регистр) — омонимы по порядку, у каждого
 * значения по порядку (sense_order как при загрузке: значения статей одного омонима подряд).
 */
function teachMap(entries) {
  const lex = new Map();   // «лемма|омоним» → { lemma, homonym, senses: [{ order, weak, special, ru: [] }] }
  for (const e of entries) {
    const key = `${e.lemma}|${e.homonym_index ?? ""}`;
    const l = lex.get(key) ?? { lemma: e.lemma, homonym: e.homonym_index ?? null, senses: [] };
    for (const s of e.senses) {
      l.senses.push({ order: l.senses.length + 1, weak: senseWeak(e, s), special: (s.labels ?? []).some((x) => SPECIAL_LABEL.test(x)),
        ru: s.translations.map((t) => cleanRu(t.text)).filter((t) => t && !UK.test(t)) });
    }
    lex.set(key, l);
  }
  const byLemma = new Map();
  for (const l of lex.values()) {
    const k = l.lemma.toLowerCase();
    byLemma.set(k, (byLemma.get(k) ?? []).concat(l));
  }
  for (const list of byLemma.values()) list.sort((a, b) => (a.homonym ?? 0) - (b.homonym ?? 0));
  return byLemma;
}

/**
 * Русско-крымскотатарская часть (dictionary.db, words.entry_lang = 'ru'): русское заглавие → крымскотатарские
 * слова статьи. Для обратной проверки значения.
 */
function ruBackMap(rows) {
  const m = new Map();
  for (const r of rows) {
    const head = cleanRu(String(r.head ?? "").replace(/[́\d]/g, "").replace(/\//g, "").split(",")[0]);
    if (!head) continue;
    const kt = new Set(String(r.body ?? "").toLowerCase().replace(/́/g, "").match(/[а-яёъь]+(?:-[а-яёъь]+)?/g) ?? []);
    m.set(head, new Set([...(m.get(head) ?? []), ...kt]));
  }
  return m;
}

/**
 * Лучшее годное значение: { homonym, order, ru } или null (слово слабое).
 * hints — русские слова-подсказки (заглавие темы, значение из черновика); ruBack — ruBackMap.
 */
function teachable(byLemma, lemma, { hints = [], ruBack = null } = {}) {
  const lw = lemma.toLowerCase();
  const stem = lw.replace(/(макъ|мек)$/, "");
  const hint = new Set(hints.map(cleanRu).filter(Boolean));
  // По отдельным словам тоже: в теме «белый цвет», в значении — «белый».
  const hintWords = new Set([...hint].flatMap((h) => h.split(/[ ,]+/)).filter((w) => w.length >= 3));
  let best = null;
  for (const l of byLemma.get(lw) ?? []) {
    for (const s of l.senses) {
      if (s.weak) continue;
      let score = 0, hinted = false;
      if (s.ru.some((t) => hint.has(t) || [...hint].some((h) => t.split(/[ ,]+/).includes(h)))) { score += 10; hinted = true; }
      else if (s.ru.some((t) => t.split(/[ ,]+/).some((w) => hintWords.has(w)))) { score += 7; hinted = true; }
      if (ruBack && s.ru.some((t) => { const k = ruBack.get(t); return k && (k.has(lw) || (stem.length >= 2 && [...k].some((w) => w === stem || w === lw))); })) score += 6;
      if (s.special) score -= 4;
      if (l.lemma !== lw) score -= 20;   // «Адам», «Къырым» с большой буквы — только если строчного слова нет
      score -= (l.homonym ?? 1) * 0.3 + s.order * 0.2;
      if (!best || score > best.score) best = { homonym: l.homonym, order: s.order, ru: s.ru[0] ?? null, score, hinted };
    }
  }
  return best;
}

module.exports = { teachMap, teachable, ruBackMap };
