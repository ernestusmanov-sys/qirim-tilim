// Привести словарь проекта к очищенной базе Lügat (dictionary_clean.db, владелец 2026-10-23: «загрузи новую
// базу почищенную»). Обе части — КТ→РУ (разбор tools/lugat/parse.js) и РУ→КТ:
//   статья есть и текст тот же        — ничего;
//   текст изменился                   — новый текст статьи; значения и переводы обновляются на месте (id те же:
//                                       на них ссылаются слова учеников и карточки уроков), лишние — скрыты;
//   статьи нет в очищенной базе       — её значения, переводы и варианты скрыты, слово — если других значений нет;
//   новая статья                      — КТ→РУ: потом import.js --add-new; РУ→КТ — добавляется здесь.
// «Скрыть» — статус needs_review: в пакет словаря приложения идёт только approved; в админке слово видно,
// вернуть — статусом (решение владельца 2026-10-23: «скрыть, не удалять»). Слова из карточек уроков и плана
// словаря не скрываются никогда — они в отчёте.
//
//   node tools/lugat/parse.js dictionary_clean.db kru.json
//   PG_MODULE=apps/api/node_modules/pg node tools/lugat/sync-clean.js <db-url> kru.json dictionary_clean.db [--commit]
// Без --commit — пробный прогон: всё считается и откатывается.
const { Client } = require(process.env.PG_MODULE);
const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");
const crypto = require("crypto");
const [, , URL, JSON_PATH, DB_PATH, FLAG] = process.argv;
const COMMIT = FLAG === "--commit";
const HIDE = "needs_review";
const uuid = () => crypto.randomUUID();
const norm = (s) => (s || "").replace(/[   ­]/g, " ").replace(/\s+/g, " ").trim();
const CHUNK = 2000;

async function bulk(c, sql, rows) {
  let n = 0;
  for (let i = 0; i < rows.length; i += CHUNK) n += (await c.query(sql, [JSON.stringify(rows.slice(i, i + CHUNK))])).rowCount;
  return n;
}
const group = (rows, key) => {
  const m = new Map();
  for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return m;
};

(async () => {
  const clean = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
  const sqlite = new DatabaseSync(DB_PATH, { readOnly: true });
  const ruClean = sqlite.prepare("SELECT id, russian, crimean_tatar FROM words WHERE entry_lang = 'ru' ORDER BY id").all()
    .map((w) => ({ src_id: w.id, head: norm(w.russian), body: norm(w.crimean_tatar) })).filter((w) => w.head && w.body);
  sqlite.close();

  const c = new Client({ connectionString: URL, ssl: /localhost/.test(URL) ? false : { rejectUnauthorized: true } });
  await c.connect();
  const q = async (sql, p) => (await c.query(sql, p)).rows;
  const stats = {};
  const report = { kept_in_lessons: [], lemma_skipped: [] };
  try {
    await c.query("BEGIN");
    const [kt] = await q(`SELECT id FROM src.sources WHERE title LIKE '%(dictionary.db%' AND direction <> 'ru_to_kt' ORDER BY created_at LIMIT 1`);
    const [ru] = await q(`SELECT id FROM src.sources WHERE title LIKE '%(dictionary.db%' AND direction = 'ru_to_kt' ORDER BY created_at LIMIT 1`);
    if (!kt || !ru) throw new Error("в базе нет источников dictionary.db — сначала import.js и import-ru.js");
    const used = new Set((await q(
      `SELECT props->>'lexeme_id' AS id FROM content.lesson_blocks WHERE block_type = 'word_card' AND props ? 'lexeme_id'
       UNION SELECT lexeme_id::text FROM content.vocab_plan WHERE lexeme_id IS NOT NULL`)).map((r) => r.id));

    const entriesOf = (source) => q(
      `SELECT e.id, e.ordinal, e.headword_raw, e.body_raw FROM src.source_entries e
       JOIN src.import_batches b ON b.id = e.import_batch_id JOIN src.source_files f ON f.id = b.source_file_id
       WHERE f.source_id = $1 AND e.location LIKE 'words.id = %'`, [source]);
    const hideRows = { lexemes: new Set(), senses: new Set(), translations: new Set(), variants: new Set() };

    // ================================================================ КТ→РУ
    const ktEntries = await entriesOf(kt.id);
    const att = group(await q(`SELECT source_entry_id AS se, lexeme_id, sense_id, variant_id FROM lang.attestations WHERE source_id = $1`, [kt.id]), "se");
    const senses = new Map((await q(
      `SELECT s.id, s.lexeme_id, s.sense_order, s.review_status FROM lang.senses s JOIN lang.lexemes l ON l.id = s.lexeme_id WHERE l.language = 'kt'`))
      .map((s) => [s.id, s]));
    const trs = group(await q(
      `SELECT t.id, t.sense_id, t.language, t.text, t.kind, t.review_status FROM lang.translations t
       JOIN lang.senses s ON s.id = t.sense_id JOIN lang.lexemes l ON l.id = s.lexeme_id WHERE l.language = 'kt'
       ORDER BY t.sense_id, (t.kind = 'primary') DESC, t.id`), "sense_id");
    const lexemes = new Map((await q(
      `SELECT id, lemma_cyrillic, lexeme_kind, coalesce(homonym_index, 0) AS h, review_status FROM lang.lexemes WHERE language = 'kt'`)).map((l) => [l.id, l]));
    const lexKeys = new Set([...lexemes.values()].map((l) => `${l.lemma_cyrillic}|${l.lexeme_kind}|${l.h}`));
    const maxOrder = new Map();
    for (const s of senses.values()) maxOrder.set(s.lexeme_id, Math.max(maxOrder.get(s.lexeme_id) ?? 0, s.sense_order));

    const byOrdinal = new Map(clean.map((e) => [e.src_id, e]));
    const seUpd = [], senseUpd = [], trUpd = [], trNew = [], senseNew = [], attNew = [], lexUpd = [];
    const show = { senses: new Set(), translations: new Set() };
    stats.kt = { db: ktEntries.length, clean: clean.length, same: 0, changed: 0, removed: 0 };
    const seen = new Set();
    for (const e of ktEntries) {
      seen.add(e.ordinal);
      const n = byOrdinal.get(e.ordinal);
      const a = att.get(e.id) ?? [];
      const lexemeId = a.find((x) => x.lexeme_id)?.lexeme_id;
      const old = a.filter((x) => x.sense_id).map((x) => senses.get(x.sense_id)).filter(Boolean).sort((x, y) => x.sense_order - y.sense_order);
      if (!n) {                                   // статьи нет в очищенной базе — скрыть
        stats.kt.removed++;
        if (lexemeId && used.has(lexemeId)) { report.kept_in_lessons.push(lexemes.get(lexemeId)?.lemma_cyrillic); continue; }
        for (const s of old) { hideRows.senses.add(s.id); for (const t of trs.get(s.id) ?? []) hideRows.translations.add(t.id); }
        for (const x of a) if (x.variant_id) hideRows.variants.add(x.variant_id);
        if (lexemeId) hideRows.lexemes.add(lexemeId);   // слово — если не останется других значений (проверка ниже)
        continue;
      }
      if (norm(n.body_raw) === norm(e.body_raw) && norm(n.headword_raw) === norm(e.headword_raw)) { stats.kt.same++; continue; }
      stats.kt.changed++;
      seUpd.push({ id: e.id, headword_raw: n.headword_raw, body_raw: n.body_raw, parsed: { ...n, body_raw: undefined } });
      const lex = lexemeId && lexemes.get(lexemeId);
      if (lex && lex.lemma_cyrillic !== n.lemma) {
        const kind = /\s/.test(n.lemma) ? "compound" : "word";
        const key = `${n.lemma}|${kind}|${n.homonym_index || 0}`;
        if (!lexKeys.has(key) && n.lemma) { lexUpd.push({ id: lex.id, lemma: n.lemma, kind }); lexKeys.add(key); }
        else report.lemma_skipped.push(`${lex.lemma_cyrillic} → ${n.lemma}`);
      }
      // значения — по порядку на месте; лишние старые скрыть, новые добавить
      n.senses.forEach((ns, i) => {
        let sid;
        if (old[i]) {
          sid = old[i].id;
          senseUpd.push({ id: sid, gloss_ru: ns.gloss_ru, labels_raw: ns.labels, government_kt: ns.government_kt.join(" ") || null });
          show.senses.add(sid);
        } else if (lexemeId) {
          sid = uuid();
          maxOrder.set(lexemeId, (maxOrder.get(lexemeId) ?? 0) + 1);
          senseNew.push({ id: sid, lexeme_id: lexemeId, sense_order: maxOrder.get(lexemeId), gloss_ru: ns.gloss_ru, labels_raw: ns.labels,
            government_kt: ns.government_kt.join(" ") || null });
          attNew.push({ se: e.id, sense_id: sid });
        } else return;
        for (const [lang, list] of [["ru", [...new Set(ns.translations.map((t) => t.text))].map((text) => ({ text, usage: ns.translations.find((t) => t.text === text).usage_labels }))],
                                    ["uk", ns.uk.map((text) => ({ text }))]]) {
          const have = (trs.get(sid) ?? []).filter((t) => t.language === lang);
          list.forEach((t, j) => {
            const kind = j === 0 ? "primary" : "accepted";
            const usage = t.usage ? t.usage.join(" ") : null;
            if (have[j]) {
              if (have[j].text !== t.text || have[j].kind !== kind || have[j].review_status !== "approved") trUpd.push({ id: have[j].id, text: t.text, kind, usage });
              show.translations.add(have[j].id);
            } else trNew.push({ sense_id: sid, language: lang, text: t.text, kind, usage });
          });
          for (const t of have.slice(list.length)) hideRows.translations.add(t.id);
        }
      });
      for (const s of old.slice(n.senses.length)) {
        if (lexemeId && used.has(lexemeId)) continue;
        hideRows.senses.add(s.id);
        for (const t of trs.get(s.id) ?? []) hideRows.translations.add(t.id);
      }
    }
    stats.kt.new = clean.filter((e) => !seen.has(e.src_id)).length;
    for (const id of show.senses) hideRows.senses.delete(id);
    for (const id of show.translations) hideRows.translations.delete(id);
    // слово скрываем, только если у него не остаётся ни одного видимого значения
    for (const id of [...hideRows.lexemes]) {
      const visible = [...senses.values()].some((s) => s.lexeme_id === id && s.review_status === "approved" && !hideRows.senses.has(s.id))
        || senseNew.some((s) => s.lexeme_id === id);
      if (visible) hideRows.lexemes.delete(id);
    }

    stats.kt.source_entries = await bulk(c,
      `UPDATE src.source_entries e SET headword_raw = x.headword_raw, body_raw = x.body_raw, parsed = x.parsed
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, headword_raw text, body_raw text, parsed jsonb) WHERE e.id = x.id`, seUpd);
    stats.kt.lemmas = await bulk(c,
      `UPDATE lang.lexemes l SET lemma_cyrillic = x.lemma, lexeme_kind = x.kind, updated_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lemma text, kind text) WHERE l.id = x.id`, lexUpd);
    stats.kt.senses_updated = await bulk(c,
      `UPDATE lang.senses s SET gloss_ru = x.gloss_ru, labels_raw = nullif(ARRAY(SELECT jsonb_array_elements_text(x.labels_raw)), '{}'),
              government_kt = x.government_kt, review_status = 'approved'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, gloss_ru text, labels_raw jsonb, government_kt text) WHERE s.id = x.id`, senseUpd);
    stats.kt.senses_new = await bulk(c,
      `INSERT INTO lang.senses(id, lexeme_id, sense_order, gloss_ru, labels_raw, government_kt, review_status)
       SELECT id, lexeme_id, sense_order, gloss_ru, nullif(ARRAY(SELECT jsonb_array_elements_text(labels_raw)), '{}'), government_kt, 'approved'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lexeme_id uuid, sense_order int, gloss_ru text, labels_raw jsonb, government_kt text)`, senseNew);
    stats.kt.attestations_new = await bulk(c,
      `INSERT INTO lang.attestations(source_id, source_entry_id, sense_id, attestation_kind, edition_role)
       SELECT '${kt.id}', se, sense_id, 'direct', 'primary' FROM jsonb_to_recordset($1::jsonb) AS x(se uuid, sense_id uuid)`, attNew);
    stats.kt.translations_updated = await bulk(c,
      `UPDATE lang.translations t SET text = x.text, kind = x.kind, usage_label = x.usage, review_status = 'approved'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, text text, kind text, usage text) WHERE t.id = x.id`, trUpd);
    stats.kt.translations_new = await bulk(c,
      `INSERT INTO lang.translations(sense_id, language, text, kind, usage_label, review_status)
       SELECT sense_id, language, text, kind, usage, 'approved'
       FROM jsonb_to_recordset($1::jsonb) AS x(sense_id uuid, language text, text text, kind text, usage text)`, trNew);

    // ================================================================ РУ→КТ: по заглавию (id статей в очищенной базе другие)
    const ruEntries = await entriesOf(ru.id);
    const ruAtt = new Map((await q(`SELECT source_entry_id AS se, lexeme_id FROM lang.attestations WHERE source_id = $1`, [ru.id])).map((r) => [r.se, r.lexeme_id]));
    const pool = group(ruClean.map((w, i) => ({ ...w, i })), "head");
    const taken = new Set();
    const ruUpd = [];
    stats.ru = { db: ruEntries.length, clean: ruClean.length, same: 0, changed: 0, removed: 0, new: 0 };
    // сначала совпадение заглавия и текста, потом — заглавие по порядку
    const unmatched = [];
    for (const e of ruEntries) {
      const cand = (pool.get(norm(e.headword_raw)) ?? []).find((w) => !taken.has(w.i) && w.body === norm(e.body_raw));
      if (cand) { taken.add(cand.i); stats.ru.same++; } else unmatched.push(e);
    }
    for (const e of unmatched) {
      const cand = (pool.get(norm(e.headword_raw)) ?? []).find((w) => !taken.has(w.i));
      if (cand) { taken.add(cand.i); stats.ru.changed++; ruUpd.push({ id: e.id, body_raw: cand.body }); continue; }
      stats.ru.removed++;
      const lexemeId = ruAtt.get(e.id);
      if (lexemeId && !used.has(lexemeId)) hideRows.lexemes.add(lexemeId);
    }
    stats.ru.source_entries = await bulk(c,
      `UPDATE src.source_entries e SET body_raw = x.body_raw FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, body_raw text) WHERE e.id = x.id`, ruUpd);
    const added = ruClean.filter((w, i) => !taken.has(i));
    stats.ru.new = added.length;
    if (added.length) {
      const [file] = await q(`SELECT f.id FROM src.source_files f WHERE f.source_id = $1 ORDER BY f.id LIMIT 1`, [ru.id]);
      const [batch] = await q(`INSERT INTO src.import_batches(source_file_id, status, parser, summary)
                               VALUES ($1, 'preview_ready', 'tools/lugat/sync-clean.js', '{}') RETURNING id`, [file.id]);
      const ruLex = await q(`SELECT lemma_cyrillic, lexeme_kind, max(coalesce(homonym_index, 0)) AS h, count(*) AS n
                             FROM lang.lexemes WHERE language = 'ru' GROUP BY 1, 2`);
      const top = new Map(ruLex.map((r) => [`${r.lemma_cyrillic}|${r.lexeme_kind}`, Math.max(Number(r.h), 1)]));
      const seRows = [], lexRows = [], attRows = [];
      for (const w of added) {
        const kind = /\s/.test(w.head) ? "compound" : "word";
        const k = `${w.head}|${kind}`;
        const h = top.has(k) ? top.get(k) + 1 : null;
        if (h) top.set(k, h); else top.set(k, 1);
        const se = uuid(), lexeme = uuid();
        seRows.push({ id: se, ordinal: w.src_id, headword_raw: w.head, body_raw: w.body, section: w.head[0].toLowerCase(), location: `words.id = ${w.src_id}` });
        lexRows.push({ id: lexeme, lemma: w.head, kind, homonym_index: h });
        attRows.push({ lexeme_id: lexeme, se });
      }
      await bulk(c, `INSERT INTO src.source_entries(id, import_batch_id, ordinal, headword_raw, body_raw, headword_spans, body_spans,
                                                    parse_status, entry_kind, location, section, parsed)
                     SELECT id, '${batch.id}', ordinal, headword_raw, body_raw, '[]', '[]', 'auto_parsed', 'dictionary_entry', location, section, '{}'
                     FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, ordinal int, headword_raw text, body_raw text, location text, section text)`, seRows);
      await bulk(c, `INSERT INTO lang.lexemes(id, language, lemma_cyrillic, lexeme_kind, homonym_index, review_status)
                     SELECT id, 'ru', lemma, kind, homonym_index, 'approved'
                     FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lemma text, kind text, homonym_index int)`, lexRows);
      await bulk(c, `INSERT INTO lang.attestations(source_id, source_entry_id, lexeme_id, attestation_kind, edition_role)
                     SELECT '${ru.id}', se, lexeme_id, 'direct', 'primary' FROM jsonb_to_recordset($1::jsonb) AS x(se uuid, lexeme_id uuid)`, attRows);
      await c.query("UPDATE src.import_batches SET summary = $2 WHERE id = $1", [batch.id, JSON.stringify(stats.ru)]);
    }

    // ================================================================ скрыть
    const hide = async (table, ids) => ids.size ? (await c.query(
      `UPDATE ${table} SET review_status = '${HIDE}' WHERE id = ANY($1::uuid[]) AND review_status = 'approved'`, [[...ids]])).rowCount : 0;
    stats.hidden = {
      lexemes: await hide("lang.lexemes", hideRows.lexemes),
      senses: await hide("lang.senses", hideRows.senses),
      translations: await hide("lang.translations", hideRows.translations),
      variants: await hide("lang.lexeme_variants", hideRows.variants),
    };
    stats.kept_in_lessons = report.kept_in_lessons.length;
    if (COMMIT) await c.query("COMMIT"); else await c.query("ROLLBACK");
    console.log(JSON.stringify(stats, null, 1));
    console.log(COMMIT ? "ЗАПИСАНО" : "пробный прогон — откачено (запись: --commit)");
    if (report.kept_in_lessons.length) console.log("не скрыты (в уроках или плане):", report.kept_in_lessons.join(", "));
    if (report.lemma_skipped.length) console.log("заглавие не изменено (такое слово уже есть):", report.lemma_skipped.join("; "));
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    console.error("ОШИБКА:", e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
