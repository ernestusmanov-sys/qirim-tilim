// Пересобрать фразы уроков из статей КРУ (блоки «примеры», которые добавил add-phrases.js) — после правки деления
// фразы на крымскотатарскую и русскую часть (kru-phrases.js) или после обновления словаря (sync-clean.js).
// Владелец 2026-10-23: «там где ошибки неправильно определены словосочетания».
// Фразы считаются заново тем же правилом, что в add-phrases.js; блок без фраз удаляется. Готовый урок после
// правки снова отмечается готовым; релиз публикует владелец (--publish).
//
//   PG_MODULE=apps/api/node_modules/pg node tools/lessons/redo-phrases.js <api> <staff.env> <db-url> <kru.json> [--commit] [--publish]
// Без --commit — только отчёт: что изменится.
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const { makeClassifier, phrasesFrom } = require("./kru-phrases");
const [, , API, ENV, DB, KRU, ...flags] = process.argv;
const COMMIT = flags.includes("--commit");
const PUBLISH = flags.includes("--publish");
const LABEL = "Крымскотатарско-русский словарь (КРУ, редакция владельца), статьи:";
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
  const blocks = (await db.query(
    `SELECT b.id, b.lesson_id, b.props, l.title, l.status,
            (SELECT json_agg(json_build_object('lexeme_id', x.id, 'lemma', x.lemma_cyrillic) ORDER BY w."order")
               FROM content.lesson_blocks w JOIN lang.lexemes x ON x.id::text = w.props->>'lexeme_id'
              WHERE w.lesson_id = b.lesson_id AND w.block_type = 'word_card') AS words
     FROM content.lesson_blocks b JOIN content.lessons l ON l.id = b.lesson_id
     WHERE b.block_type = 'example' AND b.props->'source'->>'label' LIKE $1 ORDER BY l.title`, [LABEL + "%"])).rows;
  const articles = async (lexemeId) => (await db.query(
    `SELECT e.id, e.body_raw FROM lang.attestations a JOIN src.source_entries e ON e.id = a.source_entry_id
     JOIN src.sources s ON s.id = a.source_id
     WHERE a.lexeme_id = $1 AND s.kind = 'owner_dictionary' AND e.body_raw IS NOT NULL ORDER BY e.ordinal`, [lexemeId])).rows;

  const plan = [];
  for (const b of blocks) {
    const items = [], seen = new Set(), from = [];
    for (const w of b.words ?? []) {
      for (const a of await articles(w.lexeme_id)) {
        const ph = phrasesFrom(a.body_raw, w.lemma, cls, 2).filter((p) => !seen.has(p.kt));
        if (!ph.length) continue;
        for (const p of ph) { seen.add(p.kt); items.push(p); }
        from.push({ id: a.id, lemma: w.lemma });
        break;
      }
      if (items.length >= 8) break;
    }
    const next = items.slice(0, 8);
    const old = b.props.items ?? [];
    if (JSON.stringify(old) === JSON.stringify(next)) continue;
    plan.push({ b, next, from });
    const gone = old.filter((p) => !next.some((n) => n.kt === p.kt && n.ru === p.ru));
    const came = next.filter((p) => !old.some((n) => n.kt === p.kt && n.ru === p.ru));
    console.log(`«${b.title}»${next.length ? "" : " — блок будет удалён"}`);
    for (const p of gone) console.log(`   − ${p.kt} | ${p.ru}`);
    for (const p of came) console.log(`   + ${p.kt} | ${p.ru}`);
  }
  await db.end();
  console.log(`\nблоков фраз из КРУ: ${blocks.length}; меняется: ${plan.length}`);
  if (!COMMIT) { console.log("пробный прогон — ничего не записано (запись: --commit)"); return; }

  const author = (await call(null, "POST", "/auth/staff/login", { email: env.AUTHOR_EMAIL, password: env.AUTHOR_PASSWORD })).access_token;
  const resubmit = new Set();
  for (const { b, next, from } of plan) {
    if (next.length) {
      await call(author, "PATCH", `/admin/lesson-blocks/${b.id}`, { props: { ...b.props, items: next,
        source: { kind: "source_entry", ref: from[0].id, label: `${LABEL} ${from.map((f) => f.lemma).join(", ")}`.slice(0, 500) } } });
    } else {
      await call(author, "DELETE", `/admin/lesson-blocks/${b.id}`);
    }
    if (b.status === "reviewed" || b.status === "in_review") resubmit.add(b.lesson_id);
  }
  for (const id of resubmit) await call(author, "POST", `/admin/lessons/${id}/submit`, { note: "Фразы из КРУ пересобраны (деление фразы исправлено)" });
  console.log(`записано: блоков ${plan.length}, уроков снова готово ${resubmit.size}`);
  if (PUBLISH) {
    const owner = (await call(null, "POST", "/auth/staff/login", { email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD })).access_token;
    const r = await call(owner, "POST", "/admin/releases", { note: "Словарь — очищенная база Lügat; фразы уроков пересобраны" });
    console.log("релиз:", JSON.stringify(r).slice(0, 300));
  }
})().catch((e) => { console.error("ОШИБКА:", e.message); process.exitCode = 1; });
