// Основы русских заглавий из печатной редакции Русско-крымскотатарского словаря («алгебраическ/ий» →
// «алгебраический» → «алгебраическ»): по ним в Lügat тильда «~ое» раскрывается в «алгебраическое».
// В Lügat заглавия хранятся без косой черты, граница основы и окончания известна только в печатной редакции.
//
//   PG_MODULE=apps/api/node_modules/pg node tools/lugat/ru-stems.js <db-url> <out.json>
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const [, , URL, OUT] = process.argv;
(async () => {
  const c = new Client({ connectionString: URL, ssl: { rejectUnauthorized: true } });
  await c.connect();
  const { rows } = await c.query(
    `SELECT DISTINCT e.headword_raw AS h FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
     JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
     WHERE s.title = 'Русско-крымскотатарский словарь' AND e.headword_raw LIKE '%/%'`);
  await c.end();
  const map = {};
  for (const { h } of rows) {
    const head = h.normalize("NFD").replace(/\u0301/g, "").normalize("NFC").replace(/\s*\(.*$/, "").replace(/\s+\d+\.\s*$/, "").split(",")[0].trim().toLowerCase();
    const m = /^([а-яё-]+)\/([а-яё]*)$/.exec(head);
    if (m) map[m[1] + m[2]] = m[1];
  }
  fs.writeFileSync(OUT, JSON.stringify(map));
  console.log(`основ: ${Object.keys(map).length}`);
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
