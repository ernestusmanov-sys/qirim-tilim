// Частотный список крымскотатарских лемм по ВСЕЙ базе источников владельца (docs/architecture/20-curriculum-plan.md).
//
// - Тексты (учебники, «дерслер», стихи, сказки, этикет, культура речи) — целиком.
// - Словари — только примеры и выражения внутри статьи: заглавное слово статьи не считается (в словаре
//   каждое слово стоит заглавным один раз — это не частотность), «~» в примерах = заглавное слово.
// - Русский и украинский текст отсекается по отрезкам: отрезок (между ; ( ) / – : . и т. п.) идёт в счёт,
//   если крымскотатарских слов в нём больше, чем русских.
// - Лемма словоформы: самое длинное слово словаря, с которого она начинается, если остаток — цепочка
//   аффиксов; у глаголов — основа без -макъ/-мек. Приблизительно: списки ступеней проверяет человек.
//
// Usage: PG_MODULE=apps/api/node_modules/pg node tools/curriculum/freq.js <master-url> <lexicon-url> <out.csv>
//   master-url — база с источниками (src.*); lexicon-url — база со словами (стенд: там весь объём слов).
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const [, , MASTER, LEXICON, OUT] = process.argv;
const TEXT_TYPES = new Set(["lessons", "reading", "textbook", "etiquette", "speech_culture"]);
// Вес источника (корпусная практика): связный текст — живая речь; примеры в общих словарях — подтверждение
// (подобраны под каждое, в том числе редкое, слово); терминология, имена, ойконимы — не для общих ступеней.
const WEIGHT = { lessons: 1, reading: 1, textbook: 1, etiquette: 1, speech_culture: 1,
  general_dictionary: 1 / 3, phraseology: 1 / 3, orthoepic: 1 / 3, thematic: 1 / 3,
  terminology: 0, onomastics: 0 };
const weightOf = (type) => WEIGHT[type] ?? 1 / 3;
const AFFIX = /^(лар|лер|ым|им|ум|юм|м|ынъ|инъ|унъ|юнъ|нъ|ы|и|у|ю|сы|си|ымыз|имиз|ынъыз|инъиз|нынъ|нинъ|гъа|ге|къа|ке|на|не|а|е|я|ны|ни|да|де|та|те|нда|нде|дан|ден|тан|тен|ндан|нден|нен|ман|мен|ды|ди|ты|ти|ду|дю|ту|тю|й|ар|ер|ыр|ир|р|джакъ|джек|аджакъ|еджек|гъан|ген|къан|кен|ма|ме|мадан|меден|ып|ип|са|се|сын|син|мыз|миз|сынъ|синъ|мы|ми|дыр|дир|тыр|тир|джы|джи|чы|чи|лыкъ|лик|лы|ли|сыз|сиз|дже|джа|эди|экен|ят|ет|рлар|рлер|лары|лери|ларны|лерни|ларда|лерде|лардан|лерден|ларгъа|лерге|ларнынъ|лернинъ)+$/;
// Только словоизменение (число, принадлежность, падеж, время и лицо глагола, вопрос): такая форма — то же
// слово. Словообразовательные аффиксы (-джы, -чы, -лыкъ, -лик, -лы, -ли, -сыз, -сиз) дают новое слово.
const INFLECTION = /^(лар|лер|ым|им|ум|юм|м|ынъ|инъ|унъ|юнъ|нъ|ы|и|у|ю|сы|си|ымыз|имиз|ынъыз|инъиз|нынъ|нинъ|гъа|ге|къа|ке|на|не|а|е|я|ны|ни|да|де|та|те|нда|нде|дан|ден|тан|тен|ндан|нден|нен|ды|ди|ты|ти|ду|дю|ту|тю|й|ар|ер|ыр|ир|р|джакъ|джек|аджакъ|еджек|гъан|ген|къан|кен|ма|ме|ып|ип|са|се|сын|син|мыз|миз|сынъ|синъ|мы|ми|дыр|дир|тыр|тир|эди|экен|сун|сюн|ур|юр|мамакъ|мемек)+$/;
// Формы местоимений не сводятся к лемме аффиксами (о → онынъ, мен → манъа): таблица (самоучитель, тема 19).
const PRONOUN_FORMS = new Map(Object.entries({
  онынъ: "о", оны: "о", онъа: "о", ондан: "о", онда: "о", онен: "о",
  меним: "мен", мени: "мен", манъа: "мен", менден: "мен", менде: "мен", мененъ: "мен",
  сенинъ: "сен", сени: "сен", санъа: "сен", сенден: "сен", сенде: "сен",
  бизим: "биз", бизни: "биз", бизге: "биз", бизден: "биз", бизде: "биз", бизлер: "биз",
  сизинъ: "сиз", сизни: "сиз", сизге: "сиз", сизден: "сиз", сизде: "сиз", сизлер: "сиз",
  оларнынъ: "олар", оларны: "олар", оларгъа: "олар", олардан: "олар", оларда: "олар",
  бунынъ: "бу", буны: "бу", бунъа: "бу", бундан: "бу", бунда: "бу", булар: "бу",
  озю: "озь", озюни: "озь", озюне: "озь", озюнинъ: "озь", озюм: "озь", озюнъ: "озь",
}));
// Буквы, которых нет в русском письме, — верный признак крымскотатарского слова.
const KT_MARK = /къ|гъ|нъ|дж/;

(async () => {
  const m = new Client({ connectionString: MASTER, ssl: { rejectUnauthorized: true } });
  const s = new Client({ connectionString: LEXICON, ssl: { rejectUnauthorized: true } });
  await m.connect(); await s.connect();
  const lemmas = new Set((await s.query(
    `SELECT DISTINCT lower(lemma_cyrillic) AS l FROM lang.lexemes WHERE lexeme_kind = 'word' AND lemma_cyrillic !~ '[ ()!?,.]'`)).rows.map((r) => r.l));
  const ruWords = new Set((await s.query(
    `SELECT DISTINCT lower(w) AS t FROM lang.translations, regexp_split_to_table(text, '[^а-яёА-ЯЁ-]+') AS w WHERE length(w) > 0`)).rows.map((r) => r.t));
  const stems = new Map();
  for (const l of lemmas) { const st = l.replace(/(макъ|мек)$/, ""); if (st !== l && st.length >= 2) stems.set(st, l); }
  const entries = await m.query(
    `SELECT s.title, s.content_type, e.headword_raw AS head, e.body_raw AS body
     FROM src.sources s JOIN src.source_files f ON f.source_id = s.id JOIN src.import_batches b ON b.source_file_id = f.id
     JOIN src.source_entries e ON e.import_batch_id = b.id`);
  await m.end(); await s.end();

  const cache = new Map();
  const split = (w) => {
    for (let i = w.length - 1; i >= 2; i--) {
      const head = w.slice(0, i), rest = w.slice(i);
      if (!AFFIX.test(rest)) continue;
      if (lemmas.has(head)) return { lemma: head, rest };
      if (stems.has(head)) return { lemma: stems.get(head), rest, verb: true };
    }
    return null;
  };
  const lemmaOf = (w) => {
    if (cache.has(w)) return cache.get(w);
    let best = PRONOUN_FORMS.get(w) ?? null;
    if (!best && lemmas.has(w)) {
      best = w;
      // Форма, которая сама попала в словарь отдельной записью («балалар», «олгъан»): если это лемма плюс
      // словоизменительный аффикс не короче трёх букв — относим к базовой лемме. Короткий остаток не трогаем:
      // «алма» (яблоко) — не «ал» + «ма», «бала» — не «бал» + «а».
      const s = split(w);
      if (s && s.lemma !== w && s.rest.length >= 3 && INFLECTION.test(s.rest) && (s.verb || s.lemma.length >= 3)) best = s.lemma;
    }
    if (!best) best = split(w)?.lemma ?? null;
    cache.set(w, best);
    return best;
  };
  // Три вида слов. Точно крымскотатарское — особые буквы или сводится к лемме и не встречается в русских
  // переводах. Точно русское — есть в переводах и не сводится ни к одной лемме. Остальное — неоднозначное
  // («ве», «бир», «да», «о», «он»): его решают соседи — идёт в счёт, если отрезок крымскотатарский.
  const kindOf = (w) => {
    if (KT_MARK.test(w)) return "kt";
    const lemma = lemmaOf(w) !== null;
    if (lemma && !ruWords.has(w)) return "kt";
    if (!lemma && ruWords.has(w)) return "ru";
    return lemma ? "both" : "other";
  };

  const freq = new Map();
  let tokens = 0, counted = 0;
  const bySource = new Map();
  for (const e of entries.rows) {
    const w8 = weightOf(e.content_type);
    if (!w8) continue;
    const dict = !TEXT_TYPES.has(e.content_type);
    const headword = String(e.head ?? "").toLowerCase().replace(/́/g, "").match(/[а-яёъь-]+/)?.[0] ?? "";
    let text = String(e.body ?? "");
    if (!dict) text = `${e.head ?? ""} ${text}`;
    else if (headword) text = text.replace(/~/g, headword);
    text = text.toLowerCase().replace(/́/g, "");
    for (const seg of text.split(/[;:()\[\]/«»"„“.!?–—\n]+| - /)) {
      const words = seg.match(/[а-яёъь]+/g) ?? [];
      tokens += words.length;
      const kinds = words.map(kindOf);
      const kt = kinds.filter((k) => k === "kt").length;
      const ru = kinds.filter((k) => k === "ru").length;
      if (kt === 0 || kt <= ru) continue;
      for (const [i, w] of words.entries()) {
        if (kinds[i] !== "kt" && kinds[i] !== "both") continue;
        const l = lemmaOf(w);
        if (!l) continue;
        // В словаре заглавное слово статьи в её же примерах — тоже употребление, но не в заголовке.
        counted++;
        const f = freq.get(l) ?? { n: 0, raw: 0, text: 0, src: new Set(), forms: new Map() };
        f.n += w8; f.raw++; if (!dict) f.text++; f.src.add(e.title); f.forms.set(w, (f.forms.get(w) ?? 0) + 1);
        freq.set(l, f);
        bySource.set(e.title, (bySource.get(e.title) ?? 0) + 1);
      }
    }
  }
  const rows = [...freq].map(([l, f]) => ({ l, n: f.n, raw: f.raw, text: f.text, src: f.src.size, score: f.n * Math.log2(1 + f.src.size),
    forms: [...f.forms].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w).join(" ") })).sort((a, b) => b.score - a.score);
  fs.writeFileSync(OUT, "﻿ранг;лемма;балл;вхождений всего;в связных текстах;источников;формы\n" + rows.map((r, i) =>
    `${i + 1};${r.l};${r.score.toFixed(1)};${r.raw};${r.text};${r.src};${r.forms}`).join("\n"), "utf8");
  // То же для загрузки в базу (tools/curriculum/load.js → lang.word_frequency).
  fs.writeFileSync(OUT.replace(/\.csv$/, ".json"), JSON.stringify(rows.map((r, i) => ({ lemma: r.l, rank: i + 1,
    score: Math.round(r.score * 10) / 10, occurrences: r.raw, text_occurrences: r.text, sources: r.src, forms: r.forms.split(" ").filter(Boolean) }))));
  // Покрытие — по связным текстам: доля живой речи, которую понимает знающий первые N слов.
  const textTotal = rows.reduce((a, r) => a + r.text, 0);
  const cover = (k) => (rows.slice(0, k).reduce((a, r) => a + r.text, 0) / textTotal * 100).toFixed(1);
  console.log(`записей ${entries.rows.length}, слов всего ${tokens}, крымскотатарских в счёте ${counted}, разных лемм ${rows.length}, источников ${bySource.size}`);
  console.log(`покрытие: 100 — ${cover(100)}%, 300 — ${cover(300)}%, 600 — ${cover(600)}%, 1000 — ${cover(1000)}%, 2000 — ${cover(2000)}%, 5000 — ${cover(5000)}%`);
  console.log("по источникам:", [...bySource].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t.slice(0, 40)}: ${n}`).join(" | "));
  console.log(rows.slice(0, 150).map((r, i) => `${i + 1}.${r.l}(${r.raw}/${r.src})`).join(" "));
})().catch((e) => { console.error(e); process.exitCode = 1; });
