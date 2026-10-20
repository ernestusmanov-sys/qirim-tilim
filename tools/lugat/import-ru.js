// Загрузка русско-крымскотатарской части dictionary.db (words.entry_lang = 'ru') в словарь проекта.
//
//   PG_MODULE=apps/api/node_modules/pg node tools/lugat/import-ru.js <db-url> "D:/новая темка/dictionary.db"
//
// Решение владельца 2026-10-19: база Lügat — 100% достоверная, загружается целиком и сразу «утверждено»,
// без проверки (миграция 0032). Статья РУ→КТ — слово lang.lexemes с language = 'ru' (заглавие — русское
// слово), текст статьи дословно в src.source_entries.body_raw; приложение показывает её как статью словаря
// (пакет — learn/dictionary-packages.service.ts). На значения статьи не делятся: в курс идут только слова КТ→РУ.
// Повторный запуск отказывается: импорт уже есть.
const { Client } = require(process.env.PG_MODULE);
const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");
const crypto = require("crypto");
const [, , URL, DB_PATH] = process.argv;

const NOTE = "Решение владельца 2026-10-19: русско-крымскотатарская часть dictionary.db (Lügat) — достоверна, загружена утверждённой.";
const TITLE = "Русско-крымскотатарский словарь (dictionary.db, редакция владельца)";
const uuid = () => crypto.randomUUID();
const CHUNK = 2000;
const norm = (s) => (s || "").replace(/[\u00a0\u2009\u202f\u00ad]/g, " ").replace(/\s+/g, " ").trim();

async function bulk(c, sql, rows) {
  let n = 0;
  for (let i = 0; i < rows.length; i += CHUNK) n += (await c.query(sql, [JSON.stringify(rows.slice(i, i + CHUNK))])).rowCount;
  return n;
}

(async () => {
  const sqlite = new DatabaseSync(DB_PATH, { readOnly: true });
  const words = sqlite.prepare("SELECT id, russian, crimean_tatar FROM words WHERE entry_lang = 'ru' ORDER BY id").all()
    .map((w) => ({ src_id: w.id, head: norm(w.russian), body: norm(w.crimean_tatar) }))
    .filter((w) => w.head && w.body);
  sqlite.close();
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(DB_PATH)).digest("hex");

  const c = new Client({ connectionString: URL, ssl: /localhost/.test(URL) ? false : { rejectUnauthorized: true } });
  await c.connect();
  try {
    await c.query("BEGIN");
    let [source] = (await c.query("SELECT id FROM src.sources WHERE title = $1", [TITLE])).rows;
    if (!source) {
      [source] = (await c.query(
        `INSERT INTO src.sources(title, kind, direction, content_type, languages, imported_languages, notes, source_role,
                                 rights_status, redistribution_allowed)
         VALUES ($1, 'owner_dictionary', 'ru_to_kt', 'general_dictionary', '{ru,kt}', '{ru,kt}', $2, 'primary', 'granted', true)
         RETURNING id`, [TITLE, NOTE])).rows;
    }
    const done = (await c.query("SELECT count(*)::int AS n FROM lang.attestations WHERE source_id = $1", [source.id])).rows[0].n;
    if (done) throw new Error(`РУ→КТ из dictionary.db уже загружен (${done} записей о происхождении) — повторно не загружаю`);

    let [file] = (await c.query("SELECT id FROM src.source_files WHERE source_id = $1 AND sha256 = $2", [source.id, sha256])).rows;
    if (!file) {
      [file] = (await c.query(
        `INSERT INTO src.source_files(source_id, storage_key, sha256, format, original_name, archive_path, edition_role, covers, notes)
         VALUES ($1, 'archive/dictionary.db', $2, 'sqlite', 'dictionary.db', 'D:\\вайб\\lugat_restored_backup\\data\\dictionary.db', 'primary',
                 'русско-крымскотатарская часть (words.entry_lang = ''ru'')', $3) RETURNING id`, [source.id, sha256, NOTE])).rows;
    }
    const [batch] = (await c.query(
      `INSERT INTO src.import_batches(source_file_id, status, parser, summary)
       VALUES ($1, 'preview_ready', 'tools/lugat/import-ru.js', '{}') RETURNING id`, [file.id])).rows;

    // Одинаковые заглавия — омонимы 1, 2, … (уникальность слова: язык, заглавие, вид, омоним).
    const count = new Map();
    for (const w of words) count.set(w.head, (count.get(w.head) || 0) + 1);
    const seen = new Map();
    const seRows = [], lexRows = [], attRows = [];
    for (const w of words) {
      const n = (seen.get(w.head) || 0) + 1;
      seen.set(w.head, n);
      const se = uuid(), lexeme = uuid();
      seRows.push({ id: se, ordinal: w.src_id, headword_raw: w.head, body_raw: w.body, section: w.head[0].toLowerCase(), location: `words.id = ${w.src_id}` });
      lexRows.push({ id: lexeme, lemma: w.head, kind: /\s/.test(w.head) ? "compound" : "word", homonym_index: count.get(w.head) > 1 ? n : null });
      attRows.push({ lexeme_id: lexeme, se });
    }
    const stats = { entries: words.length };
    stats.source_entries = await bulk(c,
      `INSERT INTO src.source_entries(id, import_batch_id, ordinal, headword_raw, body_raw, headword_spans, body_spans,
                                      parse_status, entry_kind, location, section, parsed)
       SELECT id, '${batch.id}', ordinal, headword_raw, body_raw, '[]', '[]', 'auto_parsed', 'dictionary_entry', location, section, '{}'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, ordinal int, headword_raw text, body_raw text, location text, section text)`, seRows);
    stats.lexemes = await bulk(c,
      `INSERT INTO lang.lexemes(id, language, lemma_cyrillic, lexeme_kind, homonym_index, review_status)
       SELECT id, 'ru', lemma, kind, homonym_index, 'approved'
       FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, lemma text, kind text, homonym_index int)`, lexRows);
    stats.attestations = await bulk(c,
      `INSERT INTO lang.attestations(source_id, source_entry_id, lexeme_id, attestation_kind, edition_role)
       SELECT '${source.id}', se, lexeme_id, 'direct', 'primary'
       FROM jsonb_to_recordset($1::jsonb) AS x(se uuid, lexeme_id uuid)`, attRows);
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
