// Прототип частотного списка крымскотатарских лемм по текстам владельца (библиотека рабочей базы).
// Лемма словоформы: самое длинное слово словаря, с которого она начинается, если остаток похож на цепочку
// аффиксов; у глаголов — основа без -макъ/-мек. Приблизительно: для программы список проверяет человек.
// Usage: node freq.js <master-url> <stand-url> <out.csv>
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const [, , MASTER, STAND, OUT] = process.argv;
const SOURCES = ["lessons", "reading", "textbook", "etiquette", "speech_culture"];
const AFFIX = /^(лар|лер|ым|им|ум|юм|м|ынъ|инъ|унъ|юнъ|нъ|ы|и|у|ю|сы|си|ымыз|имиз|ынъыз|инъиз|нынъ|нинъ|гъа|ге|къа|ке|на|не|а|е|я|ны|ни|да|де|та|те|нда|нде|дан|ден|тан|тен|ндан|нден|нен|ман|мен|ды|ди|ты|ти|ду|дю|ту|тю|й|ар|ер|ыр|ир|р|джакъ|джек|аджакъ|еджек|гъан|ген|къан|кен|ма|ме|мадан|меден|ып|ип|са|се|сын|син|мыз|миз|сынъ|синъ|мы|ми|дыр|дир|тыр|тир|джы|джи|чы|чи|лыкъ|лик|лы|ли|сыз|сиз|дже|джа|эди|экен|ят|ет|рлар|рлер|лары|лери|ларны|лерни|ларда|лерде|лардан|лерден|ларгъа|лерге|ларнынъ|лернинъ)+$/;

(async () => {
  const m = new Client({ connectionString: MASTER, ssl: { rejectUnauthorized: true } });
  const s = new Client({ connectionString: STAND, ssl: { rejectUnauthorized: true } });
  await m.connect(); await s.connect();
  const lex = (await s.query(`SELECT lower(lemma_cyrillic) AS l, min(homonym_index) h FROM lang.lexemes WHERE lexeme_kind = 'word' AND lemma_cyrillic !~ '[ ()!?,.]' GROUP BY 1`)).rows;
  const ru = new Set((await s.query("SELECT DISTINCT lower(text) t FROM lang.translations WHERE text ~ '^[а-яё-]+$'")).rows.map((r) => r.t));
  const lemmas = new Set(lex.map((r) => r.l));
  const stems = new Map();   // основа глагола → лемма
  for (const l of lemmas) { const st = l.replace(/(макъ|мек)$/, ""); if (st !== l && st.length >= 2) stems.set(st, l); }
  const texts = (await m.query(
    `SELECT s.title, coalesce(e.headword_raw,'') || ' ' || coalesce(e.body_raw,'') AS t
     FROM src.sources s JOIN src.source_files f ON f.source_id = s.id JOIN src.import_batches b ON b.source_file_id = f.id
     JOIN src.source_entries e ON e.import_batch_id = b.id WHERE s.content_type = ANY($1)`, [SOURCES])).rows;
  await m.end(); await s.end();

  const freq = new Map();   // лемма → { n, books:Set, forms:Map }
  let tokens = 0, kt = 0;
  const cache = new Map();
  const lemmaOf = (w) => {
    if (cache.has(w)) return cache.get(w);
    let best = null;
    if (lemmas.has(w)) best = w;
    else {
      for (let i = w.length - 1; i >= 2; i--) {
        const head = w.slice(0, i), rest = w.slice(i);
        if (!AFFIX.test(rest)) continue;
        if (lemmas.has(head)) { best = head; break; }
        if (stems.has(head)) { best = stems.get(head); break; }
      }
    }
    // Русское слово (есть среди русских переводов и нет такой крымскотатарской леммы) — не считаем.
    if (best && ru.has(w) && !lemmas.has(w)) best = null;
    cache.set(w, best);
    return best;
  };
  for (const { title, t } of texts) {
    for (const raw of String(t ?? "").toLowerCase().replace(/́/g, "").match(/[а-яёъь]+/g) ?? []) {
      tokens++;
      if (raw.length < 1) continue;
      const l = lemmaOf(raw);
      if (!l) continue;
      kt++;
      const f = freq.get(l) ?? { n: 0, books: new Set(), forms: new Map() };
      f.n++; f.books.add(title); f.forms.set(raw, (f.forms.get(raw) ?? 0) + 1);
      freq.set(l, f);
    }
  }
  const rows = [...freq].map(([l, f]) => ({ l, n: f.n, books: f.books.size, score: f.n * Math.log2(1 + f.books.size),
    forms: [...f.forms].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w).join(" ") }))
    .sort((a, b) => b.score - a.score);
  fs.writeFileSync(OUT, "﻿ранг;лемма;вхождений;книг;формы\n" + rows.map((r, i) => `${i + 1};${r.l};${r.n};${r.books};${r.forms}`).join("\n"), "utf8");
  console.log(`текстов ${texts.length}, слов всего ${tokens}, сведено к крымскотатарским леммам ${kt}, разных лемм ${rows.length}`);
  const cover = (k) => (rows.slice(0, k).reduce((a, r) => a + r.n, 0) / kt * 100).toFixed(1);
  console.log(`покрытие текста: 100 лемм — ${cover(100)}%, 300 — ${cover(300)}%, 600 — ${cover(600)}%, 1000 — ${cover(1000)}%, 2000 — ${cover(2000)}%`);
  console.log(rows.slice(0, 120).map((r, i) => `${i + 1}.${r.l}(${r.n}/${r.books})`).join(" "));
})().catch((e) => { console.error(e); process.exitCode = 1; });
