// Последний шаг урока слов — фразы со словами урока (владелец 2026-10-19; порядок урока — curriculum.service
// wordLesson): из статей КРУ (текст с полными словами, tools/lugat/tilde.js) по kru-phrases.js. Берутся
// уроки-черновики с карточками слов и без блока «примеры»; на слово — до 2 фраз, на урок — до 8.
//
//   PG_MODULE=apps/api/node_modules/pg node tools/lessons/add-phrases.js <api> <staff.env> <db-url> <kru.json>
// kru.json — разбор КРУ (tools/lugat/parse.js): по нему узнаются крымскотатарские и русские слова.
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const { makeClassifier, phrasesFrom } = require("./kru-phrases");
const [, , API, ENV, DB, KRU] = process.argv;
const env = Object.fromEntries(fs.readFileSync(ENV, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));

async function call(token, method, path, body) {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), "x-qirim-csrf": "1" },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

(async () => {
  const cls = makeClassifier(JSON.parse(fs.readFileSync(KRU, "utf8")));
  const db = new Client({ connectionString: DB, ssl: /localhost/.test(DB) ? false : { rejectUnauthorized: true } });
  await db.connect();
  const lessons = (await db.query(
    `SELECT l.id, l.title,
            json_agg(json_build_object('lexeme_id', x.id, 'lemma', x.lemma_cyrillic) ORDER BY b."order") AS words
     FROM content.lessons l JOIN content.lesson_blocks b ON b.lesson_id = l.id AND b.block_type = 'word_card'
     JOIN lang.lexemes x ON x.id::text = b.props->>'lexeme_id'
     WHERE l.status = 'draft' AND NOT EXISTS (SELECT 1 FROM content.lesson_blocks e WHERE e.lesson_id = l.id AND e.block_type = 'example')
     GROUP BY l.id, l.title ORDER BY l.title`)).rows;
  const articles = async (lexemeId) => (await db.query(
    `SELECT e.id, e.body_raw FROM lang.attestations a JOIN src.source_entries e ON e.id = a.source_entry_id
     JOIN src.sources s ON s.id = a.source_id
     WHERE a.lexeme_id = $1 AND s.kind = 'owner_dictionary' AND e.body_raw IS NOT NULL ORDER BY e.ordinal`, [lexemeId])).rows;
  const author = (await call(null, "POST", "/auth/staff/login", { email: env.AUTHOR_EMAIL, password: env.AUTHOR_PASSWORD })).access_token;
  let added = 0, empty = 0;
  for (const l of lessons) {
    const items = [], seen = new Set(), from = [];
    for (const w of l.words) {
      for (const a of await articles(w.lexeme_id)) {
        const ph = phrasesFrom(a.body_raw, w.lemma, cls, 2).filter((p) => !seen.has(p.kt));
        if (!ph.length) continue;
        for (const p of ph) { seen.add(p.kt); items.push(p); }
        from.push({ id: a.id, lemma: w.lemma });
        break;
      }
      if (items.length >= 8) break;
    }
    if (!items.length) { empty++; continue; }
    await call(author, "POST", `/admin/lessons/${l.id}/blocks`, { block_type: "example", props: { items: items.slice(0, 8),
      source: { kind: "source_entry", ref: from[0].id,
        label: `Крымскотатарско-русский словарь (КРУ, редакция владельца), статьи: ${from.map((f) => f.lemma).join(", ")}`.slice(0, 500) } } });
    added++;
  }
  await db.end();
  console.log(`уроков-черновиков со словами: ${lessons.length}; фразы добавлены: ${added}; без фраз: ${empty}`);
})().catch((e) => { console.error("ОШИБКА:", e.message); process.exitCode = 1; });
