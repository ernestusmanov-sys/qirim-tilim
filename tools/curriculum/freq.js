// Частотный список крымскотатарских лемм по ВСЕЙ базе источников владельца (docs/architecture/20-curriculum-plan.md).
//
// - Тексты (учебники, «дерслер», стихи, сказки, этикет, культура речи) — целиком.
// - Словари — только примеры и выражения внутри статьи: заглавное слово статьи не считается (в словаре
//   каждое слово стоит заглавным один раз — это не частотность), «~» в примерах = заглавное слово.
// - Русский и украинский текст отсекается по отрезкам: отрезок (между ; ( ) / – : . и т. п.) идёт в счёт,
//   если крымскотатарских слов в нём больше, чем русских.
// - Лемма словоформы: самое длинное слово словаря, с которого она начинается, если остаток — цепочка
//   аффиксов; у глаголов — основа без -макъ/-мек. Приблизительно: списки ступеней проверяет человек.
// - Сочетания (2026-10-19, замечание владельца: «эр — каждый» в первом уроке, а в словаре «эркес»):
//   • два слова подряд, слитно дающие слово словаря, — это слово («эр кес» → «эркес»);
//   • устойчивое сочетание из статьи КРУ («эр кунь», «эр бир», «эр вакъыт» — отрезок статьи, который
//     начинается заглавным словом) считается сочетанием, а не употреблением первого слова. Сочетания идут
//     отдельным списком (…-phrases.csv), в частотность слов не входят.
// - Русское слово, которое механически режется на лемму и аффиксы («ветер» = «ве» + «тер»), — русское.
//
// Usage: PG_MODULE=apps/api/node_modules/pg node tools/curriculum/freq.js <master-url> <lexicon-url> <out.csv> [kru.json]
//   master-url — база с источниками (src.*); lexicon-url — база со словами (стенд: там весь объём слов);
//   kru.json — разбор КРУ (tools/lugat/parse.js), из него берутся сочетания.
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const { teachMap, teachable } = require("./teachable");
const [, , MASTER, LEXICON, OUT, KRU] = process.argv;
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

  // Сочетания из статей КРУ: первое слово → набор «первое второе» (и «первое второе третье»).
  const phrases = new Map();
  const joins = new Set();   // слитные слова, на которые КРУ отсылает с раздельного написания
  // Слова, у которых в КРУ нет ни одного годного значения (teachable.js): форм они себе не забирают.
  const weak = new Set();
  if (KRU) {
    const kru = JSON.parse(fs.readFileSync(KRU, "utf8"));
    const tm = teachMap(kru);
    for (const l of tm.keys()) if (!teachable(tm, l)) weak.add(l);
    for (const e of kru) {
      const head = e.lemma.toLowerCase();
      if (/\s/.test(head)) continue;
      for (const seg of String(e.body_raw ?? "").toLowerCase().replace(/́/g, "").replace(/~/g, head).split(/[;]/)) {
        const m = seg.trim().match(/^([а-яёъь]+)\s+([а-яёъь]+)(?:\s+([а-яёъь]+))?/);
        if (!m || m[1] !== head) continue;
        const ref = seg.trim().match(/^([а-яёъь]+)\s+([а-яёъь]+)\s+см\.\s+([а-яёъь]+)/);
        if (ref && ref[3] === ref[1] + ref[2]) { joins.add(ref[3]); continue; }   // «эр кес см. эркес»
        const add = (k) => phrases.set(head, (phrases.get(head) ?? new Set()).add(k));
        add(`${m[1]} ${m[2]}`);
        if (m[3]) add(`${m[1]} ${m[2]} ${m[3]}`);
      }
    }
  }
  const phraseFreq = new Map();
  const cache = new Map();
  // Разбор словоформы: все пары «лемма или основа глагола + цепочка аффиксов», лучшая — по баллу. Раньше
  // бралась самая длинная голова: «балалар» = «балала(макъ)» + «р», «тилинде» = «тилин(мек)» + «де».
  // Именное окончание (мн. число, падеж, принадлежность) — за имя, глагольное (причастие, время, деепр.) — за
  // глагол; при равенстве — разбор с более длинным словоизменительным окончанием («бала» + «лар»).
  const NOUN_END = /^(мы|ми|лар|лер|нынъ|нинъ|ынъ|инъ|ны|ни|гъа|ге|къа|ке|на|не|да|де|та|те|нда|нде|дан|ден|тан|тен|ндан|нден|нен|ым|им|ум|юм|ы|и|у|ю|сы|си|мыз|миз|ымыз|имиз|ынъыз|инъиз|дыр|дир|тыр|тир)/;
  const VERB_END = /^(мы|ми|гъан|ген|къан|кен|ды|ди|ты|ти|ду|дю|ту|тю|ып|ип|уп|юп|джакъ|джек|аджакъ|еджек|ма|ме|май|мей|са|се|сын|син|сун|сюн|ар|ер|ыр|ир|ур|юр|а|е|я|й|макъ|мек|мамакъ|мемек)/;
  // Окончание целиком глагольное (деепричастие, причастие, прошедшее, условное, повелительное) — «кел-ип».
  const VERB_ONLY = /^(ып|ип|уп|юп|гъан|ген|къан|кен|ды|ди|ты|ти|дым|дим|тым|тим|джакъ|джек|аджакъ|еджек|са|се|сам|сем|сын|син|сун|сюн|май|мей|а|е|й|ар|ер|ыр|ир|ур|юр|айым|ейим)$/;
  const parses = (w) => {
    const out = [];
    for (let i = w.length - 1; i >= 2; i--) {
      const head = w.slice(0, i), rest = w.slice(i);
      if (!AFFIX.test(rest)) continue;
      if (lemmas.has(head)) out.push({ lemma: head, head, rest, verb: false });
      else if (lemmas.has(head + "ь")) out.push({ lemma: head + "ь", head, rest, verb: false });   // «тиль» → «тилинде»
      if (stems.has(head)) out.push({ lemma: stems.get(head), head, rest, verb: true });
      else if (stems.has(head + "ь")) out.push({ lemma: stems.get(head + "ь"), head, rest, verb: true });   // «кель(мек)» → «келип»
    }
    // Длина — совпавшей с формой части (у глагола — основы без -макъ: «ада(макъ)» короче, чем «адам»).
    // При равной основе имя и глагол решает окончание; при равенстве — имя (оно в списке раньше).
    for (const p of out) {
      const infl = INFLECTION.test(p.rest);
      p.score = (infl ? 4 : 0) + ((p.verb ? VERB_END : NOUN_END).test(p.rest) ? 3 : 0) + (p.verb && VERB_ONLY.test(p.rest) ? 2 : 0) + (infl ? p.rest.length : 0) * 0.2
        + Math.min(p.head.length, 8) * 1.0 - (p.head.length <= 2 && p.rest.length >= 3 && !infl ? 5 : 0);
    }
    const good = out.filter((p) => !weak.has(p.lemma));
    return (good.length ? good : out).sort((a, b) => b.score - a.score);
  };
  const split = (w) => parses(w)[0] ?? null;
  // Словарь — заглавное слово само по себе, и это не форма другого слова: в нём оставляем. Форма, которая
  // сама попала в словарь отдельной записью («балалар», «олгъан», «олды»), — к своей лемме, если окончание
  // — множественное число или глагольное (падежное — нет: «башкъа» — «другой», не «голове»).
  // (-ды/-ди и -ыр/-ур не берём: «энди» — «теперь», не «энмек» + «ди»; «азыр» — «готовый», не «аз(макъ)» + «ыр».)
  const FORM_END = /^(лар|лер|лары|лери|ларны|лерни|ларда|лерде|гъан|ген|къан|кен|ып|ип|джакъ|джек|май|мей|сын|син|сун|сюн)$/;
  const lemmaOf = (w) => {
    if (cache.has(w)) return cache.get(w);
    let best = PRONOUN_FORMS.get(w) ?? null;
    if (!best && stems.has(w) && !lemmas.has(w)) best = stems.get(w);   // «отур», «кель» — повелительное = основа
    if (!best && lemmas.has(w)) {
      best = w;
      const ps = parses(w);
      // Множественное число — к имени, глагольное окончание — к глаголу.
      const s = ps.find((p) => p.lemma !== w && FORM_END.test(p.rest) && (/^(лар|лер)/.test(p.rest) ? !p.verb && p.lemma.length >= 3 : p.verb));
      if (s) best = s.lemma;
      // Заглавное слово без годного значения («этме» — диал. «сумка», «ол» — уст. «он») — форма другого
      // слова, если она разбирается: «этме» = «эт(мек)» + «ме», «ол» = «ол(макъ)».
      else if (weak.has(w)) best = (stems.has(w) ? stems.get(w) : null) ?? ps.find((p) => !weak.has(p.lemma))?.lemma ?? w;
    }
    if (!best) best = split(w)?.lemma ?? null;
    cache.set(w, best);
    return best;
  };
  // Русские окончания у слова, которого в словаре нет («великая», «веет»), — русское слово.
  const RU_END = /(ая|яя|ое|ее|ые|ие|ий|ый|ого|его|ому|ему|ую|юю|ться|тся|ть|ешь|ость|ение|ание|ство|ский|ская|ское|ские|ует|еет)$/;
  // Три вида слов. Точно крымскотатарское — особые буквы или сводится к лемме и не встречается в русских
  // переводах. Точно русское — есть в переводах и не сводится ни к одной лемме. Остальное — неоднозначное
  // («ве», «бир», «да», «о», «он»): его решают соседи — идёт в счёт, если отрезок крымскотатарский.
  const kindOf = (w) => {
    if (KT_MARK.test(w)) return "kt";
    // Русское слово, которое лишь режется на лемму и аффиксы («ветер», «великий»), — русское.
    if (ruWords.has(w) && !lemmas.has(w) && !PRONOUN_FORMS.has(w)) return "ru";
    if (!lemmas.has(w) && !stems.has(w) && RU_END.test(w)) return "ru";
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
      // Словарные пометы «ласк. от …», «отриц. от …», «мн. от …»: русское «от» в начале отрезка — не слово.
      if (dict && words[0] === "от") words.shift();
      tokens += words.length;
      const kinds = words.map(kindOf);
      const kt = kinds.filter((k) => k === "kt").length;
      const ru = kinds.filter((k) => k === "ru").length;
      if (kt === 0 || kt <= ru) continue;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (kinds[i] !== "kt" && kinds[i] !== "both") continue;
        let l = lemmaOf(w);
        // «эр кес» → «эркес»: два слова подряд, слитно — слово словаря.
        const next = words[i + 1];
        if (next && kinds[i + 1] !== "ru") {
          // Слитное слово должно захватить второе слово целиком, кроме словоизменительного окончания:
          // «эр кес(нинъ)» → «эркес»; «я да» — не «яд» + «а».
          const joined = lemmaOf(w + next);
          const tail = joined ? (w + next).slice(joined.length) : null;
          if (joined && joins.has(joined) && (w + next).startsWith(joined) && joined.length >= w.length + 2 && (!tail || INFLECTION.test(tail))) { l = joined; i++; }
          else {
            // Устойчивое сочетание из статьи КРУ — в список сочетаний, не в частотность первого слова.
            const set = phrases.get(w) ?? (l ? phrases.get(l) : null);
            const three = words[i + 2] ? `${w} ${next} ${words[i + 2]}` : null;
            const key = set && ((three && set.has(three) && three) || (set.has(`${w} ${next}`) && `${w} ${next}`));
            if (key) {
              const pf = phraseFreq.get(key) ?? { n: 0, src: new Set() };
              pf.n += w8; pf.src.add(e.title); phraseFreq.set(key, pf);
              i += key.split(" ").length - 1;
              continue;
            }
          }
        }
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
  const ph = [...phraseFreq].map(([k, f]) => ({ k, n: f.n, src: f.src.size, score: f.n * Math.log2(1 + f.src.size) })).sort((a, b) => b.score - a.score);
  fs.writeFileSync(OUT.replace(/\.csv$/, "-phrases.csv"), "﻿ранг;сочетание;балл;источников\n" +
    ph.map((r, i) => `${i + 1};${r.k};${r.score.toFixed(1)};${r.src}`).join("\n"), "utf8");
  console.log(`сочетаний из КРУ: ${[...phrases.values()].reduce((a, x) => a + x.size, 0)}, встретилось в текстах: ${ph.length}; первые: ${ph.slice(0, 25).map((r) => r.k).join(", ")}`);
  // Покрытие — по связным текстам: доля живой речи, которую понимает знающий первые N слов.
  const textTotal = rows.reduce((a, r) => a + r.text, 0);
  const cover = (k) => (rows.slice(0, k).reduce((a, r) => a + r.text, 0) / textTotal * 100).toFixed(1);
  console.log(`записей ${entries.rows.length}, слов всего ${tokens}, крымскотатарских в счёте ${counted}, разных лемм ${rows.length}, источников ${bySource.size}`);
  console.log(`покрытие: 100 — ${cover(100)}%, 300 — ${cover(300)}%, 600 — ${cover(600)}%, 1000 — ${cover(1000)}%, 2000 — ${cover(2000)}%, 5000 — ${cover(5000)}%`);
  console.log("по источникам:", [...bySource].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t.slice(0, 40)}: ${n}`).join(" | "));
  console.log(rows.slice(0, 150).map((r, i) => `${i + 1}.${r.l}(${r.raw}/${r.src})`).join(" "));
})().catch((e) => { console.error(e); process.exitCode = 1; });
