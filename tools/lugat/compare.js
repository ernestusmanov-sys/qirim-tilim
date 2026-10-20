// Сверка dictionary.db (Lügat, редакция владельца) с разобранными словарями владельца в базе проекта.
//
//   PG_MODULE=apps/api/node_modules/pg node tools/lugat/compare.js <db-url> "D:/новая темка/dictionary.db" <out-dir>
//
// Только читает обе базы. Пишет в <out-dir>:
//   kru-compare.json — пакет для вкладки «Сверка с Qırım Tilim» в Lügat: статьи, которых нет в dictionary.db
//                      (добавить), есть только там, и общие с разным текстом;
//   kru-compare.md   — сводка по буквам.
// Сравниваются: крымскотатарско-русская часть (words.entry_lang = 'ct') ↔ КРУ (основная редакция, «в печать
// от Эрнеса» 2017); русско-крымскотатарская (entry_lang = 'ru') ↔ Русско-крымскотатарский словарь.
// С 2026-10-20 (владелец: «сравнение переводов, слов — в Lügat, всё сразу») ещё:
//   остальные словари архива — орфоэпический, фразеология, речевые единицы, термины, тематический: чего нет
//   в Lügat и где текст разный (только в Lügat — не считается: эти словари меньше и не обязаны всё покрывать);
//   «Сверка переводов» (cross.js): КТ→РУ против РУ→КТ внутри Lügat, Lügat против русско-крымскотатарских
//   словарей архива, повторы перевода в значениях.
// Текст статей не правится: в пакет идёт текст источника как есть.
const { Client } = require(process.env.PG_MODULE);
const { DatabaseSync } = require("node:sqlite");
const { stripUk } = require("./strip-uk");
const { expandKt, expandRu } = require("./tilde");
const { crossCheck } = require("./cross");
const fs = require("fs");
const path = require("path");
const [, , URL, SQLITE, OUT] = process.argv;
// Основы русских заглавий печатной редакции (ru-stems.js) — если файл лежит рядом с пакетом сверки.
let RU_STEMS = {};
try { RU_STEMS = JSON.parse(fs.readFileSync(path.join(OUT, "ru-stems.json"), "utf8")); } catch { /* без него — по окончанию */ }

const LUGAT = {
  ct: "SELECT id, crimean_tatar AS head, russian AS body FROM words WHERE entry_lang = 'ct'",
  // В рус.→крт. статьях Lügat заглавие лежит в `russian`, текст — в `crimean_tatar` (10-phase0-findings.md, раздел 6).
  ru: "SELECT id, russian AS head, crimean_tatar AS body FROM words WHERE entry_lang = 'ru'",
};
const ALL = ["missing", "only_lugat", "differ"];
// part — ключ части в пакете (ct, ru — как раньше: по ним хранятся скрытые строки), side — часть Lügat.
const PAIRS = [
  { part: "ct", side: "ct", short: "КРУ 2017", title: "Крымскотатарско-русско-украинский словарь", kinds: ALL },
  { part: "ru", side: "ru", short: "Рус.-крт.", title: "Русско-крымскотатарский словарь", kinds: ALL },
  { part: "ct:orth", side: "ct", short: "Орфоэпический", title: "Орфоэпический словарь крымскотатарского языка", kinds: ["missing"],
    entryKinds: ["orthoepic_entry", "dictionary_entry"] },
  { part: "ct:phras", side: "ct", short: "Фразеология", title: "Крымскотатарско-русский фразеологический словарь", kinds: ["missing", "differ"],
    entryKinds: ["phraseology_entry", "dictionary_entry"] },
  { part: "ct:units", side: "ct", short: "Речевые единицы", title: "Крымскотатарско-русский словарь готовых речевых единиц, не относящихся к фразеологизмам", kinds: ["missing", "differ"] },
  { part: "ct:math", side: "ct", short: "Математика", title: "«Математика» фени боюнджа къырымтатарджа-русча лугъат", kinds: ["missing", "differ"] },
  { part: "ct:relig", side: "ct", short: "Религиозные слова", title: "Религиозные слова, связанные с мусульманским вероучением", kinds: ["missing", "differ"] },
  { part: "ru:term", side: "ru", short: "Терминологический", title: "Терминологический словарь", kinds: ["missing", "differ"] },
  { part: "ru:econ", side: "ru", short: "Экономические термины", title: "Словарь экономических терминов", kinds: ["missing", "differ"] },
  { part: "ru:theme", side: "ru", short: "Тематический", title: "Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты (2011)", kinds: ["missing", "differ"] },
];
// Русско-крымскотатарские словари архива — для «Сверки переводов».
const RU_ARCHIVE = ["Русско-крымскотатарский словарь", "Терминологический словарь", "Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты (2011)"];
const CROSS_KINDS = [["kt_no_back", "КТ→РУ есть, обратного в РУ→КТ нет"], ["ru_no_back", "РУ→КТ есть, в КТ→РУ нет"],
  ["archive", "Пара из словарей архива, в Lügat нет"], ["repeat", "Один перевод в двух значениях"]];

/** Ключ заглавия: нижний регистр, без ударения, номера омонима, грамматики и транскрипции; первая форма. */
function headKey(h) {
  let s = (h || "").normalize("NFD").replace(/\u0301/g, "").normalize("NFC").replace(/[\u00a0\u00ad]/g, " ");
  // В заглавиях из DOCX остаются номер первого значения («аба1 1.») и начало скобки («абдестли (»).
  s = s.replace(/\[[^\]]*\]/g, " ").replace(/\s*\(.*$/, "").replace(/\s+\d+\.\s*$/, "").split(",")[0];
  s = s.replace(/\s+(I{1,3}|IV)\s*$/, "");   // омоним в Lügat римской цифрой: «забор II»
  // «бесчувствен/ый» (основа через косую черту, рус.-крт. К–Я) = «бесчувственный» в Lügat.
  s = s.replace(/\//g, "").replace(/\d+\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();
  return s;
}
const ROMAN = { I: "1", II: "2", III: "3", IV: "4" };
const homonym = (h) => {
  const s = (h || "").replace(/\s*\(.*$/, "").replace(/\s+\d+\.\s*$/, "").trim();
  const r = /\s(I{1,3}|IV)$/.exec(s);
  return r ? ROMAN[r[1]] : (/^[^\d\[]*?(\d)(?:\s|\[|$)/.exec(s) || [])[1] || "";
};
/**
 * Заглавие и текст в виде, как в Lügat: номер первого значения из заглавия — в начало текста
 * («аба1 1.» → «аба1» + «1. …»), начало скобки — тоже («абдестли (» → «абдестли» + «(то же: …»).
 * Сами слова не меняются.
 */
function forLugat(head, body) {
  let h = (head || "").replace(/[ ]/g, " ").trim(), b = (body || "").trim();
  const paren = /\s*\($/.exec(h);
  if (paren) { h = h.slice(0, paren.index).trim(); b = `(${b}`; }
  const num = /\s+(\d+\.)$/.exec(h);
  if (num) { h = h.slice(0, num.index).trim(); b = `${num[1]} ${b}`; }
  return { lugat_head: h, lugat_body: b };
}
const bodyKey = (b) => (b || "").normalize("NFD").replace(/\u0301/g, "").normalize("NFC").replace(/[\u00a0\u00ad]/g, " ").replace(/\s+/g, " ").trim();

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const lite = new DatabaseSync(SQLITE, { readOnly: true });
  const c = new Client({ connectionString: URL, ssl: /localhost/.test(URL) ? false : { rejectUnauthorized: true } });
  await c.connect();
  const pkg = { generated_at: new Date().toISOString(), lugat_file: SQLITE, parts: {} };
  const md = [`# Сверка dictionary.db с базой Qırım Tilim\n\n${new Date().toISOString().slice(0, 10)}. Только чтение обеих баз.\n`];
  try {
    for (const p of PAIRS) {
      const { rows } = await c.query(
        `SELECT e.id, e.headword_raw AS head, e.body_raw AS body, e.location, f.original_name AS file, f.covers
         FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
         JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
         WHERE s.title = $1 AND f.edition_role = 'primary' AND e.entry_kind = ANY($2)
           AND e.parse_status <> 'duplicate' AND e.headword_raw IS NOT NULL
         ORDER BY f.original_name, e.ordinal`, [p.title, p.entryKinds ?? ["dictionary_entry"]]);
      if (!rows.length) { console.log(`${p.part}: «${p.title}» — статей нет, пропускаю`); continue; }
      // Украинская часть печатной редакции КРУ — не нужна (владелец 2026-10-19; в dictionary.db она тоже убрана).
      // И тильда «~» — полным словом, как в dictionary.db (tilde.js).
      for (const e of rows) e.body = p.side === "ru" ? expandRu(e.head, stripUk(e.body), RU_STEMS) : expandKt(e.head, stripUk(e.body));
      const lugat = lite.prepare(LUGAT[p.side]).all();
      const key = (h) => `${headKey(h)}|${homonym(h)}`;
      const byL = new Map();
      for (const w of lugat) byL.set(key(w.head), (byL.get(key(w.head)) || []).concat(w));
      const byP = new Map();
      for (const e of rows) byP.set(key(e.head), (byP.get(key(e.head)) || []).concat(e));
      // Без номера омонима — запасной ключ: «эв» в одном и «эв1» в другом.
      const loose = (m) => { const x = new Map(); for (const [k, v] of m) { const h = k.split("|")[0]; x.set(h, (x.get(h) || []).concat(v)); } return x; };
      const looseL = loose(byL), looseP = loose(byP);

      const missing = [], onlyLugat = [], differ = [];
      const letters = {};
      const bump = (h, f) => { const l = (headKey(h)[0] || "?").toUpperCase(); (letters[l] ??= { missing: 0, only_lugat: 0, differ: 0, same: 0 })[f]++; };
      for (const [k, es] of byP) {
        const ls = byL.get(k) || looseL.get(k.split("|")[0]);
        if (!ls) { for (const e of es) { missing.push({ head: e.head, body: e.body, ...forLugat(e.head, e.body), file: e.file, location: e.location, source_entry_id: e.id }); bump(e.head, "missing"); } continue; }
        const lb = new Set(ls.map((w) => bodyKey(w.body)));
        for (const e of es) {
          if (lb.has(bodyKey(e.body))) bump(e.head, "same");
          else { differ.push({ head: e.head, body: e.body, ...forLugat(e.head, e.body), file: e.file, location: e.location, lugat: ls.map((w) => ({ id: w.id, head: w.head, body: w.body })) }); bump(e.head, "differ"); }
        }
      }
      if (p.kinds.includes("only_lugat")) {
        for (const [k, ws] of byL) if (!byP.has(k) && !looseP.has(k.split("|")[0])) for (const w of ws) { onlyLugat.push({ id: w.id, head: w.head, body: w.body }); bump(w.head, "only_lugat"); }
      }
      if (!p.kinds.includes("differ")) differ.length = 0;
      pkg.parts[p.part] = { side: p.side, title: `${p.side === "ct" ? "КТ → РУ" : "РУ → КТ"} · ${p.short}`, source: p.title, kinds: p.kinds,
        project_entries: rows.length, lugat_entries: lugat.length, missing, only_lugat: onlyLugat, differ };
      md.push(`## ${p.side === "ct" ? "Крымскотатарско-русская часть" : "Русско-крымскотатарская часть"} ↔ «${p.title}»\n`,
        `В проекте ${rows.length}, в dictionary.db ${lugat.length}. Нет в dictionary.db: **${missing.length}**; есть только в dictionary.db: ${onlyLugat.length}; ` +
        `заглавие общее, текст разный: ${differ.length}.\n`, "| Буква | нет в dictionary.db | только в dictionary.db | текст разный | совпало |", "|---|---:|---:|---:|---:|",
        ...Object.entries(letters).sort(([a], [b]) => a.localeCompare(b, "ru")).map(([l, v]) => `| ${l} | ${v.missing} | ${v.only_lugat} | ${v.differ} | ${v.same} |`), "");
      console.log(`${p.part}: проект ${rows.length}, Lügat ${lugat.length}; нет в Lügat ${missing.length}, только в Lügat ${onlyLugat.length}, разный текст ${differ.length}`);
    }
    // ---------------------------------------------------------------- сверка переводов
    const { rows: arch } = await c.query(
      `SELECT e.headword_raw AS head, e.body_raw AS body, e.location, s.title AS source
       FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
       JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
       WHERE s.title = ANY($1) AND f.edition_role = 'primary' AND e.parse_status <> 'duplicate'
         AND e.headword_raw IS NOT NULL AND e.body_raw IS NOT NULL`, [RU_ARCHIVE]);
    for (const a of arch) a.body = expandRu(a.head, stripUk(a.body), RU_STEMS);
    const cross = crossCheck(lite.prepare(LUGAT.ct).all(), lite.prepare(LUGAT.ru).all(), arch);
    pkg.parts.cross = { side: "ct", title: "Сверка переводов", source: "Lügat: КТ→РУ ↔ РУ→КТ; словари архива",
      kinds: CROSS_KINDS.map(([k]) => k), kind_titles: Object.fromEntries(CROSS_KINDS), ...cross };
    md.push("## Сверка переводов\n", ...CROSS_KINDS.map(([k, t]) => `- ${t}: **${cross[k].length}**`), "");
    console.log(`сверка переводов: ${CROSS_KINDS.map(([k]) => `${k} ${cross[k].length}`).join(", ")}`);
  } finally {
    await c.end();
  }
  fs.writeFileSync(path.join(OUT, "kru-compare.json"), JSON.stringify(pkg));
  fs.writeFileSync(path.join(OUT, "kru-compare.md"), md.join("\n"));
})().catch((e) => { console.error("ОШИБКА:", e.message); process.exitCode = 1; });
