// Тильда «~» → заглавное слово (владелец 2026-10-19: «заменим тильду и сделаем примеры полные»). То же правило,
// что в Lügat (sync/qirim_compare.py: expand_kt, expand_ru):
//   КТ→РУ: «~» — лемма заглавия без номера омонима; «~ы», «~лар» — с окончанием; чередование из заглавия
//   («азырлыкъ (-гъы)») перед гласной — «азырлыгъы»;
//   РУ→КТ: основа — до косой черты в заглавии («алгебраическ/ий»), иначе ru-stems.json, иначе по окончанию;
//   «~» без окончания — всё слово; у слов на «-ь» перед «ю» мягкий знак остаётся («ночью»).
//   В начале цитаты («…) — с большой буквы.
const VOWEL = "аеёиоуыэюя";
const ALT = { гъ: "къ", г: "к", б: "п", дж: "ч", д: "т" };

function ktHead(head) {
  const gram = new RegExp(`\\(-\\s*(гъ|г|б|дж|д)[${VOWEL}]`).exec(head ?? "");
  let h = (head ?? "").split(",")[0].replace(/\([^)]*\)|\[[^\]]*\]/g, " ").trim();
  h = h.replace(/\s+\d+\.\s*$/, "").replace(/(\d+|\s*(I{1,3}|IV))$/, "").trim();
  const alt = gram && h.endsWith(ALT[gram[1]]) ? [ALT[gram[1]], gram[1]] : null;
  return { lemma: h, alt };
}

const cap = (text, at, w) => {
  const before = text.slice(0, at).trimEnd();
  return (!before || "«“\"„".includes(before.at(-1))) && w ? w[0].toUpperCase() + w.slice(1) : w;
};

function expandKt(head, body) {
  if (!body || !body.includes("~")) return body;
  const { lemma, alt } = ktHead(head);
  if (!lemma) return body;
  return body.replace(/~([а-яёъь]*)/g, (m, suf, at, s) => {
    const w = suf && alt && VOWEL.includes(suf[0]) ? lemma.slice(0, -alt[0].length) + alt[1] : lemma;
    return cap(s, at, w + suf);
  });
}

const RU_END = ["ться", "тись", "ий", "ый", "ой", "ая", "яя", "ое", "ее", "ые", "ие",
  "ать", "ять", "еть", "ить", "оть", "уть", "ыть", "ти", "чь", "а", "я", "о", "е", "ь", "й", "ы", "и"];
const VERB_T = new Set(["ать", "ять", "еть", "ить", "оть", "уть", "ыть"]);

function ruWord(head) {
  return (head ?? "").split(",")[0].replace(/\([^)]*\)|\[[^\]]*\]/g, " ").trim().replace(/\s+\d+\.?$|\d+$/, "").trim();
}

function ruStem(head, stems = {}) {
  const raw = ruWord(head).toLowerCase();
  const slash = /^([а-яё-]+)\/([а-яё]*)$/.exec(raw);
  if (slash) return slash[1];
  if (stems[raw]) return stems[raw];
  for (const e of RU_END) if (raw.endsWith(e) && raw.length - e.length >= 2) return VERB_T.has(e) ? raw.slice(0, -2) : raw.slice(0, -e.length);
  return raw;
}

function expandRu(head, body, stems = {}) {
  if (!body || !body.includes("~")) return body;
  const word = ruWord(head).replace(/\//g, "");
  const stem = ruStem(head, stems);
  return body.replace(/~([а-яё]*)/g, (m, suf, at, s) => {
    let st = stem;
    if (suf.startsWith("ю") && word.toLowerCase().endsWith("ь") && st === word.toLowerCase().slice(0, -1)) st += "ь";
    return cap(s, at, suf ? st + suf : word);
  });
}

module.exports = { expandKt, expandRu, ruStem };
