// Разбор крымскотатарско-русской части dictionary.db (КРУ в редакции владельца) в слова, значения и переводы.
//
//   node tools/lugat/parse.js "D:/новая темка/dictionary.db" <out.json> [report.txt]
//
// Решение владельца 2026-10-18 (09-owner-decisions.md): dictionary.db — основа словаря проекта.
// Текст статьи сохраняется дословно (body_raw); разбор только раскладывает его по полям и ничего
// не исправляет. Что разбор не понял — остаётся в тексте статьи и попадает в отчёт.
//
// Внимание: \b в регулярных выражениях JS не видит границ кириллических слов — границы заданы явно.
const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");

const norm = (s) => (s || "").replace(/[\u00a0\u2009\u202f\u00ad]/g, " ").replace(/\s+/g, " ").trim();
// Крымскотатарский текст: «къ», «гъ», «нъ», «дж» в русском не встречаются (кроме редких заимствований).
const isKt = (s) => /[кгнКГН]ъ|дж|Дж/.test(s);
// Для отдельного перевода — только «ъ»: «дж» есть в русских заимствованиях (азербайджанец, бюджет).
const isKtWord = (s) => /[кгнКГН]ъ/.test(s);
// Украинский текст: і, ї, є, ґ (в части статей «і» набрана латинской i).
const isUk = (s) => /[іїєґІЇЄҐ’]|[а-яё]i|i[а-яё]/.test(s);

/** Делит строку по разделителю только на верхнем уровне (вне скобок и кавычек). */
function splitTop(s, sep) {
  const out = []; let depth = 0, q = 0, cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(" || ch === "[") depth++;
    else if ((ch === ")" || ch === "]") && depth > 0) depth--;
    else if (ch === "«" || ch === "“") q++;
    else if ((ch === "»" || ch === "”") && q > 0) q--;
    if (depth === 0 && q === 0 && s.startsWith(sep, i)) { out.push(cur); cur = ""; i += sep.length - 1; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** Закрывающая скобка для s[0] === "(", или -1, если скобка не закрыта. */
function closeParen(s) {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") d++;
    else if (s[i] === ")" && --d === 0) return i;
  }
  return -1;
}

const B = "(?=[.:,\\s]|$)";   // граница кириллического слова
// Пометы перед вариантами в скобках: «(диал. X)», «(уст. X)», «(Степ. X)», «(то же: X)».
const VARIANT_KIND = [
  [new RegExp(`^(диал|Степ|степ|юж|Ускутск|Алупкинск|Бахчисарайск|Ялтинск|Евпаторийск|Судакск|Керченск|Керч|сев|К\\.к|И\\.Г|Б\\.Ч)${B}`), "dialect"],
  [new RegExp(`^уст${B}`), "archaic"],
  [new RegExp(`^(разг|прост|лакъ)${B}`), "colloquial"],
  [new RegExp(`^то же${B}`), "alternative"],
];
const LABEL_TOKEN = /^(?:[А-ЯЁа-яё][а-яё\-]{0,13}\.,?|К\.к\.|И\.Г\.|Б\.Ч\.)$/;
const NOT_LABEL = /^(т\.|и\.|др\.|пр\.|см\.|ср\.)$/;
const VARIANT_ITEM = "[^\\s,;()~]+(?:\\s*\\(\\d\\))?";
// Список вариантов в начале скобки: «(диал. къоншу, къонъшу; уст. месали» — для незакрытых скобок.
const VARIANT_HEAD = new RegExp(`^\\(((?:(?:[А-ЯЁа-яё]+\\.\\s*)+${VARIANT_ITEM}(?:,\\s*${VARIANT_ITEM})*)(?:;\\s*(?:[А-ЯЁа-яё]+\\.\\s*)+${VARIANT_ITEM}(?:,\\s*${VARIANT_ITEM})*)*)`);

/** «диал. къоншу, къонъшу; уст. месали» → варианты; null, если это не список вариантов. */
function variantList(inner) {
  const res = [];
  for (const chunk of splitTop(inner, ";")) {
    const toks = norm(chunk).replace(/^то же:?/, "то.же:").split(" ");
    const labels = [];
    while (toks.length && (LABEL_TOKEN.test(toks[0]) || toks[0] === "то.же:")) labels.push(toks.shift().replace("то.же:", "то же").replace(/,$/, ""));
    if (!labels.length) return null;
    const kind = (VARIANT_KIND.find(([re]) => re.test(labels[0])) || [, null])[1];
    if (!kind) return null;
    for (const item of splitTop(toks.join(" "), ",")) {
      const t = norm(item.replace(/\(\d\)/g, ""));
      if (!t) continue;
      if (t.split(" ").length > 3 || /[~()]/.test(t)) return null;
      res.push({ text: t, kind, labels });
    }
  }
  return res.length ? res : null;
}

/**
 * Скобки в начале статьи или значения: варианты, аффикс «(-ги)», управление «(не?)», формы «(куню, кунни)».
 * Незакрытая скобка (в источнике бывает: «(уст. ата (1) отец; …») закрывается после списка вариантов.
 */
function takeLead(text, acc) {
  let s = norm(text);
  for (;;) {
    if (!s.startsWith("(")) return s;
    let end, inner;
    const vh = VARIANT_HEAD.exec(s);
    // Незакрытой скобка считается, только если закрывающей нет вовсе: список вариантов из нескольких слов
    // («(диал. тынъламыкъ, къулакъ салмакъ) слушать», «(уст. москов, прост. къазакъ) русский») — закрытая
    // скобка, иначе перевод за ней пропадал (949 статей без значений до 2026-10-19).
    // Закрывающая может найтись далеко и чужая — «а)» в «… къардашы а) родной брат моего отца»: если
    // внутри «скобки» уже идут отрезки статьи через «;» и это не список вариантов, скобка не закрыта.
    // Признак — «~» (примеры статьи) или длинный кусок; «(диал. Аве; эва) воздух» — обычная закрытая скобка.
    const close = closeParen(s);
    const inside = close < 0 ? "" : s.slice(1, close);
    const unclosed = close < 0 || ((inside.includes("~") || (inside.length > 120 && inside.includes(";"))) && !variantList(norm(inside)));
    if (vh && unclosed && !/^\s*\)/.test(s.slice(vh[0].length)) && variantList(vh[1])) {
      inner = vh[1]; end = vh[0].length - 1;
      acc.issues.push("unclosed_paren_fixed");
    } else {
      end = closeParen(s);
      if (end < 0) { acc.issues.push("unclosed_paren"); return s; }
      inner = s.slice(1, end);
    }
    inner = norm(inner);
    let rest = norm(s.slice(end + 1));
    if (/^(диал|уст|разг)\.$/.test(inner)) {
      // «(диал. ) эльма бот. яблоко» — вариант стоит за скобкой.
      const m = /^([^\s,;()]+)\s*/.exec(rest);
      if (m && !LABEL_TOKEN.test(m[1])) { acc.variants.push({ text: m[1], kind: inner.startsWith("уст") ? "archaic" : inner.startsWith("разг") ? "colloquial" : "dialect", labels: [inner] }); rest = rest.slice(m[0].length); acc.issues.push("variant_outside_paren"); }
    } else if (/^-/.test(inner)) acc.grammar.push(`(${inner})`);
    else if (/^[а-яё ,]+\?(,\s*[а-яё ]+\?)*$/i.test(inner)) acc.government_kt.push(`(${inner})`);
    else {
      const v = variantList(inner);
      if (v) acc.variants.push(...v);
      else if (isKt(inner) || /^[^\s.]+(,\s*[^\s.]+)*$/.test(inner)) acc.grammar.push(`(${inner})`);
      else acc.notes.push(`(${inner})`);
    }
    s = rest;
  }
}

/** Делит текст статьи на значения «1. … 2. …» (номера по порядку, вне скобок). */
function splitSenses(body) {
  const marks = []; let depth = 0, q = 0, expect = 1;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "(") depth++; else if (ch === ")" && depth > 0) depth--;
    else if (ch === "«" || ch === "“") q++; else if ((ch === "»" || ch === "”") && q > 0) q--;
    if (depth || q) continue;
    if (i > 0 && !/[\s;:.]/.test(body[i - 1])) continue;
    const m = /^(\d{1,2})\.\s/.exec(body.slice(i));
    if (!m) continue;
    const n = +m[1];
    if (n === expect || (marks.length === 0 && n === 2)) { marks.push({ n, at: i, len: m[0].length }); expect = n + 1; }
  }
  if (!marks.length) return { pre: "", parts: [body] };
  const parts = marks.map((m, k) => body.slice(m.at + m.len, k + 1 < marks.length ? marks[k + 1].at : body.length));
  const pre = norm(body.slice(0, marks[0].at)).replace(/[;,]$/, "");
  // «уст. отец; 2. предок» — первое значение без номера.
  if (marks[0].n === 2 && pre) return { pre: "", parts: [pre, ...parts] };
  return { pre, parts };
}

// Отсылки: «см. X», «то же, что X», «отриц. от X», «гл. имена от X», «вз.-совм. от X».
const REF = /^(см\.|то же, что|(?:(?:гл|глаг|отр|отриц|стр|страд|понуд|пов|повел|возвр\.-страд|возвр|взаимн|вз\.-совм|совм|прич|деепр|ласк|уменьш|сокр|разг|ув|увел)\.?(?:\s*(?:имена|имя|форма|ф\.))?)\s+от)\s*(.*)$/;
const REL_KIND = (raw) => raw === "см." ? "see" : raw === "то же, что" ? "same_as" : "derived_from";
const MULTI_LABEL = /^(в разн(ом|ых|\.)? знач\.|в знач\.|в роли [а-яё]+\.?( [а-яё]+\.)?|в сочет\.( с [а-яё]+\.?)?|в обращ\.|соед\. союз|союз|частица|послелог|предлог)\s+/;

/** Пометы в начале фрагмента: «бот.», «перен. разг.», «в разном знач.», «союз». */
function takeLabels(seg) {
  const labels = []; let s = seg;
  for (;;) {
    const mm = MULTI_LABEL.exec(s);
    if (mm) { labels.push(mm[1]); s = s.slice(mm[0].length); continue; }
    const m = /^(\S+)\s+/.exec(s);
    if (m && LABEL_TOKEN.test(m[1]) && !NOT_LABEL.test(m[1])) { labels.push(m[1].replace(/,$/, "")); s = s.slice(m[0].length); continue; }
    return { labels, rest: s };
  }
}

const words = (s) => norm(s.replace(/\([^()]*\)/g, " ")).split(" ").filter(Boolean);

function parseSense(text, entry) {
  const acc = { variants: entry.variants, grammar: entry.grammar, government_kt: [], notes: [], issues: entry.issues };
  let s = takeLead(text.replace(/^\d\)\s*/, ""), acc).replace(/^:\s*/, "");
  const sense = { labels: [], translations: [], uk: [], government_kt: acc.government_kt, notes: acc.notes, relations: [], gloss_ru: null };
  // Пометы перед отсылкой: «степ. диал., Керч., см. X».
  let lead = { labels: [], rest: s };
  let ref = REF.exec(s);
  if (!ref) { lead = takeLabels(s); ref = REF.exec(lead.rest); }
  if (ref) {
    sense.labels.push(...lead.labels);
    sense.gloss_ru = norm(splitTop(s, ";")[0].split(/\s\/\s/)[0]);
    const target = norm(ref[2]).split(/[;,]/)[0].replace(/\s*\(.*$/, "").trim();
    if (target) sense.relations.push({ relation: REL_KIND(ref[1]), raw: ref[1], target });
    // «отриц. от язмакъ1; не писать» — после отсылки могут идти переводы.
    s = splitTop(lead.rest, ";").slice(1).join(";");
    if (!s.trim()) return sense;
  }
  const lemmaRe = entry.lemma.length >= 2
    ? new RegExp(`(^|[\\s(«“"-])${entry.lemma.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[\\s,.!?:;)»”"-]|$)`, "i") : null;
  // Пример с формой заглавного слова: «баарь кельди пришла весна», «(онынъ) ери его место».
  const stem = (/(макъ|мек)$/.test(entry.lemma) ? entry.lemma.replace(/(макъ|мек)$/, "") : entry.lemma).toLowerCase();
  const hasForm = (item) => stem.length >= 2 && words(item).length > 1 && norm(item).toLowerCase().split(/[\s()]+/).some((w) => w.startsWith(stem));
  let sawUk = false;
  seg: for (const raw of splitTop(s, ";")) {
    const seg = norm(raw);
    if (!seg) continue;
    const rel = /^(ср\.|см\.|ант\.|синон\.)\s*(.*)$/.exec(seg);
    if (rel) {
      for (const t of splitTop(rel[2], ",")) {
        const target = norm(t).replace(/\s*\(\d\)$/, "");
        if (target && target.split(" ").length <= 3) sense.relations.push({ relation: rel[1] === "ант." ? "antonym" : rel[1] === "синон." ? "synonym" : rel[1] === "см." ? "see" : "compare", raw: rel[1], target });
      }
      if (sense.translations.length || sense.gloss_ru) break; // после «ср.» переводов уже нет — дальше примеры
      sense.gloss_ru = seg;   // статья из одной отсылки «ср. томбул»
      continue;
    }
    // «санитар; санитарный / санiтар; санiтарний» — после украинской части продолжение тоже украинское.
    if (sawUk && !seg.includes(" / ")) break;
    if (/^(<>|–|-|«|“|"|„)/.test(seg) || /^в сост\. терм\./.test(seg)) break;
    let { labels, rest } = takeLabels(seg);
    rest = rest.replace(/^\d\)\s*/, "");
    // «кимден?, неден? сетовать», «Къайда?, Не ерде? (диал. арамакъ) искать» — управление, затем варианты в скобках.
    const gov = /^((?:[а-яё]+(?:\s[а-яё]+)?\?,?\s*)+)/i.exec(rest);
    if (gov) { sense.government_kt.push(gov[1].trim().replace(/,$/, "")); rest = takeLead(rest.slice(gov[0].length), acc); }
    const parts = splitTop(rest, " / ");
    if (parts.length > 1) sawUk = true;
    const items = splitTop(parts[0], ",");
    let first = true;
    for (let item of items) {
      const sub = /^[а-д]\)\s*/.test(norm(item));
      item = norm(item).replace(/^[а-д]\)\s*/, "");
      if (!first || sub) { const l = takeLabels(item); if (l.labels.length) { labels = l.labels; item = l.rest; } }
      item = item.replace(/\s+(см|ср)\.\s.*$/, "").replace(/\s*<>.*$/, "").replace(/[.:;]$/, "").trim();
      if (!item) continue;
      // Пример или пояснение, а не перевод: «~», крымскотатарский текст, заглавное слово, «а) … б)», «!», «?».
      if (/~/.test(item) || isKtWord(item.replace(/\([^()]*\)/g, "")) || isUk(item) || (lemmaRe && lemmaRe.test(item) && words(item).length > 1) || hasForm(item)
          || /(^|\s)[а-д]\)\s/.test(item) || (/[!?]/.test(item) && words(item).length > 1)) break seg;
      if (words(item).length > 5) {
        if (!sense.translations.length && !sense.gloss_ru) { sense.gloss_ru = item; first = false; continue; }
        break seg;
      }
      if (first && !sense.translations.length) sense.labels.push(...labels);
      sense.translations.push(labels.length && sense.translations.length && !first ? { text: item, usage_labels: labels } : { text: item });
      first = false;
    }
    if (parts.length > 1) sense.uk.push(...splitTop(parts.slice(1).join(" / "), ",").map(norm).filter(Boolean));
  }
  return sense;
}

function parseHead(h) {
  let s = norm(h); const out = { lemma: null, homonym_index: null, grammar: [], transcription: null, head_variants: [] };
  let m = /^(.*?)\s*\[([^\]]*)\]\s*$/.exec(s); if (m) { s = m[1]; out.transcription = m[2]; }
  m = /^(.*?)\s+\(([^)]*)\)\s*$/.exec(s); if (m) { s = m[1]; out.grammar.push(`(${m[2]})`); }
  // «абаданлашма, абаданлашув» — несколько форм в заглавии: первая — лемма, остальные — варианты.
  const forms = s.split(/\s*,\s*/).filter(Boolean);
  s = forms[0] || s;
  out.head_variants = forms.slice(1).map((f) => f.replace(/\d$/, ""));
  m = /^(.*\D)(\d)$/.exec(s); if (m) { s = m[1]; out.homonym_index = +m[2]; }
  out.lemma = norm(s);
  return out;
}

// «диал.см. X», «ист.алабей» — в источнике потерян пробел после пометы.
const fixGlue = (t) => t.replace(/(^|[\s(,;])([а-яё]{2,9}\.)(?=[а-яёА-ЯЁ])/g, "$1$2 ");

function parseEntry(r) {
  const head = parseHead(r.crimean_tatar);
  const entry = { src_id: r.id, headword_raw: r.crimean_tatar, body_raw: r.russian, ...head, issues: [], lexeme_relations: [], notes: [],
    variants: head.head_variants.map((t) => ({ text: t, kind: "alternative", labels: [] })) };
  delete entry.head_variants;
  const acc = { variants: entry.variants, grammar: entry.grammar, government_kt: [], notes: entry.notes, issues: entry.issues };
  const body = takeLead(fixGlue(r.russian), acc);
  let { pre, parts } = splitSenses(body);
  // «см. 1. ардават; 2. ардала» — отсылка на каждое значение.
  if (pre === "см.") { parts = parts.map((p) => "см. " + p); pre = ""; }
  if (pre) {
    const l = REF.test(pre) ? { labels: [], rest: pre } : takeLabels(pre);
    const ref = REF.exec(l.rest);
    if (ref) entry.lexeme_relations.push({ relation: REL_KIND(ref[1]), raw: ref[1], target: norm(ref[2]).split(/[;,]/)[0].trim() });
    entry.lead_labels = l.labels;
  }
  entry.senses = parts.map((p) => parseSense(p, entry)).filter((s) => s.translations.length || s.gloss_ru);
  if (entry.lead_labels?.length) for (const s of entry.senses) s.labels.unshift(...entry.lead_labels);
  if (!/^[А-ЯЁа-яё]/.test(entry.lemma)) entry.issues.push("lemma_not_cyrillic");
  if (!entry.senses.length) entry.issues.push("no_senses");
  return entry;
}

module.exports = { parseEntry, splitTop, norm };

if (require.main === module) {
  const [, , DB, OUT, REPORT] = process.argv;
  const db = new DatabaseSync(DB, { readOnly: true });
  const rows = db.prepare("SELECT id, crimean_tatar, russian FROM words WHERE entry_lang = 'ct' ORDER BY id").all();
  const entries = rows.map(parseEntry);
  const stats = { entries: entries.length, senses: 0, translations: 0, ref_only: 0, issues: {} };
  for (const e of entries) {
    const nt = e.senses.reduce((a, s) => a + s.translations.length, 0);
    stats.senses += e.senses.length; stats.translations += nt;
    if (!nt && e.senses.length) stats.ref_only++;
    for (const i of e.issues) stats.issues[i] = (stats.issues[i] || 0) + 1;
  }
  fs.writeFileSync(OUT, JSON.stringify(entries));
  console.log(JSON.stringify(stats));
  if (REPORT) {
    const show = (e) => `${e.headword_raw}\n  | ${e.body_raw.slice(0, 220)}\n  → ${e.senses.map((s, i) => `${i + 1}) [${s.labels.join(" ")}] ${s.translations.map((t) => t.text).join(" | ")}${s.gloss_ru ? " {" + s.gloss_ru + "}" : ""}`).join("  ")}`
      + (e.variants.length ? `\n  вар: ${e.variants.map((v) => v.kind + ":" + v.text).join(", ")}` : "") + (e.grammar.length ? `  грам: ${e.grammar.join(" ")}` : "") + (e.issues.length ? `  !${e.issues.join(",")}` : "");
    const base = ["бала", "баба", "ата", "алма", "копек", "эв", "бир", "китап", "ана", "иш", "кунь", "бар", "о", "сен", "мен", "бу", "ве", "мектеп", "окъумакъ", "язмакъ", "кельмек", "этмек", "олмакъ", "сув", "селям", "маса", "къыз", "огълан", "ер", "йыл", "санитар", "абдест", "аборотланмакъ", "джинабет"];
    const out = ["== базовые слова", ...entries.filter((e) => base.includes(e.lemma)).map(show),
      "== без значений", ...entries.filter((e) => e.issues.includes("no_senses")).slice(0, 60).map(show),
      "== случайные", ...entries.filter((_, i) => i % 701 === 0).map(show)];
    fs.writeFileSync(REPORT, out.join("\n"));
  }
}
