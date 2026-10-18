// Загрузка КРУ из dictionary.db (разбор tools/lugat/parse.js) в словарь проекта.
//
//   node tools/lugat/parse.js "D:/новая темка/dictionary.db" lugat.json
//   PG_MODULE=apps/api/node_modules/pg node tools/lugat/import.js <db-url> lugat.json "D:/новая темка/dictionary.db" [--add-new]
//
// Решение владельца 2026-10-18 (09-owner-decisions.md): dictionary.db — КРУ, обработанный владельцем,
// вычитанный и изданный; это основа словаря во всём проекте. Загрузчик кладёт статьи со статусом
// «импортировано» и ничего не утверждает: утверждает владелец сам, в «Источниках» — кнопкой
// «Утвердить источник целиком» (POST /admin/sources/:id/approve-import). Текст статьи хранится
// дословно в src.source_entries.body_raw.
//
// Ничего не удаляет. Слово, которое уже есть в базе (из очереди разбора), получает значения из КРУ,
// а расхождение уходит редактору (lang.conflicts). Две статьи КРУ с одним заглавием — одно слово,
// значения обеих, и тоже расхождение редактору. Повторный запуск отказывается: импорт уже есть.
// --add-new — дозагрузка: только статьи dictionary.db (words.id), которых среди уже загруженных нет, — например,
// 1 587 статей КТ→РУ, восстановленных в Lügat 2026-10-18 (sync/restore_kt_entries.py). Загруженное не трогает.
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const crypto = require("crypto");
const { execSync } = require("child_process");
const [, , URL, JSON_PATH, DB_PATH, FLAG] = process.argv;
const ADD_NEW = FLAG === "--add-new";

const NOTE = "Решение владельца 2026-10-18: КРУ из dictionary.db — обработан владельцем, вычитан и издан; принят основой словаря.";
const uuid = () => crypto.randomUUID();
const CHUNK = 2000;

async function bulk(c, sql, rows) {
  let n = 0;
  for (let i = 0; i < rows.length; i += CHUNK) n += (await c.query(sql, [JSON.stringify(rows.slice(i, i + CHUNK))])).rowCount;
  return n;
}

(async () => {
  let entries = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(DB_PATH)).digest("hex");
  let parserVersion = null;
  try { parserVersion = execSync("git log -1 --format=%h -- tools/lugat/parse.js", { encoding: "utf8" }).trim() || null; } catch { /* вне репозитория */ }

  const c = new Client({ connectionString: URL, ssl: /localhost/.test(URL) ? false : { rejectUnauthorized: true } });
  await c.connect();
  try {
    await c.query("BEGIN");

    // ---------------------------------------------------------------- источник, файл, пакет импорта
    let [source] = (await c.query(
      "SELECT id FROM src.sources WHERE kind = 'secondary_db' OR title LIKE 'dictionary.db%' OR title LIKE '%(dictionary.db%' ORDER BY created_at LIMIT 1")).rows;
    const sourceFields = ["Крымскотатарско-русско-украинский словарь (dictionary.db, редакция владельца)", NOTE];
    if (source) {
      await c.query(
        `UPDATE src.sources SET title = $2, kind = 'owner_dictionary', content_type = 'general_dictionary',
                languages = '{kt,ru,uk}', imported_languages = '{kt,ru,uk}', notes = $3
         WHERE id = $1`, [source.id, ...sourceFields]);
    } else {
      [source] = (await c.query(
        `INSERT INTO src.sources(title, kind, direction, content_type, languages, imported_languages, notes)
         VALUES ($1, 'owner_dictionary', 'multilingual', 'general_dictionary', '{kt,ru,uk}', '{kt,ru,uk}', $2) RETURNING id`, sourceFields)).rows;
    }
    const done = (await c.query("SELECT count(*)::int AS n FROM lang.attestations WHERE source_id = $1", [source.id])).rows[0].n;
    if (done && !ADD_NEW) throw new Error(`КРУ из dictionary.db уже импортирован (${done} записей о происхождении) — повторно не загружаю (дозагрузка новых статей: --add-new)`);
    if (ADD_NEW) {
      const have = new Set((await c.query(
        `SELECT e.ordinal FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
         JOIN src.source_files f ON f.id = b.source_file_id WHERE f.source_id = $1 AND e.location LIKE 'words.id = %'`, [source.id])).rows.map((r) => r.ordinal));
      const before = entries.length;
      entries = entries.filter((e) => !have.has(e.src_id));
      console.log(`дозагрузка: статей в файле ${before}, уже загружено ${have.size}, новых ${entries.length}`);
      if (!entries.length) throw new Error("новых статей нет");
    }

    let [file] = (await c.query("SELECT id FROM src.source_files WHERE source_id = $1 AND sha256 = $2", [source.id, sha256])).rows;
    if (!file) {
      [file] = (await c.query(
        `INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, archive_path, edition_role, covers, notes)
         VALUES ($1, 'archive/dictionary.db', $2, 'sqlite', 'dictionary.db', 'D:\\новая темка\\dictionary.db', 'primary',
                 'крымскотатарско-русская часть (words.entry_lang = ''ct''); буквы Л в базе нет', $3) RETURNING id`,
        [source.id, sha256, NOTE])).rows;
    }
    const stats = { entries: entries.length };
    const [batch] = (await c.query(
      `INSERT INTO src.import_batches(source_file_id, status, parser, parser_version, summary)
       VALUES ($1, 'preview_ready', 'tools/lugat/parse.js', $2, '{}') RETURNING id`, [file.id, parserVersion])).rows;

    // ---------------------------------------------------------------- слова: склейка одинаковых заглавий
    const existing = new Map((await c.query(
      `SELECT id, lemma_cyrillic, lexeme_kind, coalesce(homonym_index, 0) AS h, review_status,
              (SELECT coalesce(max(sense_order), 0) FROM lang.senses s WHERE s.lexeme_id = l.id) AS max_order
       FROM lang.lexemes l WHERE language = 'kt'`)).rows.map((r) => [`${r.lemma_cyrillic}|${r.lexeme_kind}|${r.h}`, r]));
    const lex = new Map();   // ключ → { id, lemma, kind, homonym_index, grammar, entries[], existing? }
    const seRows = [];
    for (const e of entries) {
      e.se_id = uuid();
      seRows.push({ id: e.se_id, ordinal: e.src_id, headword_raw: e.headword_raw, body_raw: e.body_raw, section: (e.lemma[0] || "").toLowerCase(),
        location: `words.id = ${e.src_id}`, parsed: { ...e, body_raw: undefined, se_id: undefined } });
      const kind = /\s/.test(e.lemma) ? "compound" : "word";
      const key = `${e.lemma}|${kind}|${e.homonym_index || 0}`;
      let l = lex.get(key);
      if (!l) {
        const ex = existing.get(key);
        l = { id: ex ? ex.id : uuid(), lemma: e.lemma, kind, homonym_index: e.homonym_index, grammar: e.grammar.join(" ") || null,
              entries: [], existing: ex || null, order: ex ? ex.max_order : 0 };
        lex.set(key, l);
      }
      l.entries.push(e);
    }

    stats.source_entries = await bulk(c,
      `INSERT INTO src.source_entries(id, import_batch_id, ordinal, headword_raw, body_raw, headword_spans, body_spans,
                                      parse_status, entry_kind, location, section, parsed)
       SELECT id, '${batch.id}', ordinal, headword_raw, body_raw, '[]', '[]', 'auto_parsed', 'dictionary_entry', location, section, parsed
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, ordinal int, headword_raw text, body_raw text, location text, section text, parsed jsonb)`, seRows);

    const lexRows = [], senseRows = [], trRows = [], varRows = [], attRows = [], conflictRows = [];
    for (const l of lex.values()) {
      if (!l.existing) lexRows.push({ id: l.id, lemma: l.lemma, kind: l.kind, homonym_index: l.homonym_index, grammar_note: l.grammar });
      else conflictRows.push({ lexeme_id: l.id, description:
        `Слово уже было в работе (статус «${l.existing.review_status}», разбор из очереди). Добавлены значения из КРУ dictionary.db; ` +
        "решить, оставить ли прежние значения." });
      if (l.entries.length > 1) conflictRows.push({ lexeme_id: l.id, description:
        `В dictionary.db ${l.entries.length} статьи с этим заглавием (${l.entries.map((e) => `«${e.headword_raw}»`).join(", ")}); ` +
        "значения сведены в одно слово — проверить, не омонимы ли это." });
      const seenVar = new Set([l.lemma]);
      for (const e of l.entries) {
        attRows.push({ lexeme_id: l.id, sense_id: null, variant_id: null, se: e.se_id });
        for (const v of e.variants) {
          if (seenVar.has(v.text)) continue;
          seenVar.add(v.text);
          const id = uuid();
          varRows.push({ id, lexeme_id: l.id, text: v.text, kind: v.kind });
          attRows.push({ lexeme_id: null, sense_id: null, variant_id: id, se: e.se_id });
        }
        for (const s of e.senses) {
          const id = uuid();
          senseRows.push({ id, lexeme_id: l.id, sense_order: ++l.order, gloss_ru: s.gloss_ru,
            labels_raw: s.labels, government_kt: s.government_kt.join(" ") || null });
          attRows.push({ lexeme_id: null, sense_id: id, variant_id: null, se: e.se_id });
          const seenTr = new Set();
          for (const t of s.translations) {
            if (seenTr.has(t.text)) continue;
            seenTr.add(t.text);
            trRows.push({ sense_id: id, language: "ru", text: t.text, kind: seenTr.size === 1 ? "primary" : "accepted",
              usage_label: t.usage_labels ? t.usage_labels.join(" ") : null });
          }
          s.uk.forEach((t, i) => trRows.push({ sense_id: id, language: "uk", text: t, kind: i === 0 ? "primary" : "accepted", usage_label: null }));
        }
      }
    }

    stats.lexemes_new = await bulk(c,
      `INSERT INTO lang.lexemes(id, language, lemma_cyrillic, lexeme_kind, homonym_index, grammar_note, review_status)
       SELECT id, 'kt', lemma, kind, homonym_index, grammar_note, 'imported'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lemma text, kind text, homonym_index int, grammar_note text)`, lexRows);
    stats.lexemes_existing = [...lex.values()].filter((l) => l.existing).length;
    stats.senses = await bulk(c,
      `INSERT INTO lang.senses(id, lexeme_id, sense_order, gloss_ru, labels_raw, government_kt, review_status)
       SELECT id, lexeme_id, sense_order, gloss_ru, nullif(ARRAY(SELECT jsonb_array_elements_text(labels_raw)), '{}'), government_kt, 'imported'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lexeme_id uuid, sense_order int, gloss_ru text, labels_raw jsonb, government_kt text)`, senseRows);
    stats.translations = await bulk(c,
      `INSERT INTO lang.translations(sense_id, language, text, kind, usage_label, review_status)
       SELECT sense_id, language, text, kind, usage_label, 'imported'
       FROM jsonb_to_recordset($1::jsonb) AS x(sense_id uuid, language text, text text, kind text, usage_label text)`, trRows);
    stats.variants = await bulk(c,
      `INSERT INTO lang.lexeme_variants(id, lexeme_id, text, variant_kind, review_status)
       SELECT id, lexeme_id, text, kind, 'imported'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lexeme_id uuid, text text, kind text)`, varRows);
    stats.attestations = await bulk(c,
      `INSERT INTO lang.attestations(source_id, source_entry_id, lexeme_id, sense_id, variant_id, attestation_kind, edition_role)
       SELECT '${source.id}', se, lexeme_id, sense_id, variant_id, 'direct', 'primary'
       FROM jsonb_to_recordset($1::jsonb) AS x(se uuid, lexeme_id uuid, sense_id uuid, variant_id uuid)`, attRows);

    // ---------------------------------------------------------------- отсылки «см.», «ср.», «ант.», «отриц. от»
    const byLemma = new Map();
    // При дозагрузке отсылка может вести на слово, загруженное раньше.
    if (ADD_NEW) for (const r of existing.values()) if (![...lex.values()].some((l) => l.id === r.id)) {
      const k = r.lemma_cyrillic.toLowerCase();
      byLemma.set(k, (byLemma.get(k) || []).concat({ id: r.id, lemma: r.lemma_cyrillic, homonym_index: r.h || null }));
    }
    for (const l of lex.values()) {
      const k = l.lemma.toLowerCase();
      byLemma.set(k, (byLemma.get(k) || []).concat(l));
    }
    const relSeen = new Set(), relRows = [];
    let unresolved = 0;
    for (const l of lex.values()) {
      for (const e of l.entries) {
        for (const r of [...e.lexeme_relations, ...e.senses.flatMap((s) => s.relations)]) {
          const m = /^(.*?)(\d)?$/.exec(r.target.replace(/[.;:]$/, "").trim());
          const cands = (byLemma.get(m[1].trim().toLowerCase()) || []).filter((x) => !m[2] || x.homonym_index === +m[2]);
          if (cands.length !== 1) { unresolved++; continue; }
          const to = cands[0];
          const key = `${l.id}|${to.id}|${r.relation}`;
          if (to.id === l.id || relSeen.has(key)) continue;
          relSeen.add(key);
          relRows.push({ from: l.id, to: to.id, relation: r.relation, raw: r.raw });
        }
      }
    }
    stats.relations = await bulk(c,
      `INSERT INTO lang.lexeme_relations(from_lexeme_id, to_lexeme_id, relation, relation_raw, review_status)
       SELECT "from", "to", relation, raw, 'imported'
       FROM jsonb_to_recordset($1::jsonb) AS x("from" uuid, "to" uuid, relation text, raw text)
       ON CONFLICT DO NOTHING`, relRows);
    stats.relations_unresolved = unresolved;

    stats.conflicts = await bulk(c,
      `INSERT INTO lang.conflicts(lexeme_id, description) SELECT lexeme_id, description
       FROM jsonb_to_recordset($1::jsonb) AS x(lexeme_id uuid, description text)`, conflictRows);
    await c.query("UPDATE src.import_batches SET summary = $2 WHERE id = $1", [batch.id, JSON.stringify(stats)]);
    await c.query("COMMIT");
    console.log(JSON.stringify(stats));
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();
