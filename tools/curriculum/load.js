// Загрузка частотности и начального плана ступеней (0026; 20-curriculum-plan.md).
//
//   PG_MODULE=apps/api/node_modules/pg node tools/curriculum/load.js <db-url> <freq.json> tools/curriculum/first100-draft.txt [--reseed]
//
// 1. lang.word_frequency — заменяется целиком; lang.lexemes.frequency_rank — по тексту леммы.
// 2. content.vocab_plan — заполняется, только если пуст (или --reseed: убирает предложенное, утверждённое не трогает):
//    ступень 1 — черновик первых 100 (группы = темы), ступени 2–6 — по частотности до 300/600/1000/2000/5000.
//    Всё — «предложено»: утверждает владелец (решение 2026-10-18; барьер в базе).
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const [, , URL, FREQ, FIRST100, FLAG] = process.argv;
const TIERS = [100, 300, 600, 1000, 2000, 5000];
// Русские служебные слова и обрывки, просочившиеся из пояснений, — в план не предлагаются (в частотности остаются).
const NOT_KT = new Set(["и", "на", "н", "э", "г", "р", "у", "за", "до", "по", "из", "с", "в", "к", "им", "ре", "ом", "прим", "зан", "мест", "книжн"]);
// Окончания множественного числа, падежей и принадлежности — чтобы узнать словоформу (длинные — первыми).
const SUFFIXES = ["ларымыз", "леримиз", "ларынъ", "леринъ", "ларны", "лерни", "ларда", "лерде", "лардан", "лерден", "ларгъа", "лерге",
  "лары", "лери", "лар", "лер", "нынъ", "нинъ", "нен", "ынен", "инен", "дан", "ден", "тан", "тен", "ында", "инде", "ына", "ине",
  "гъа", "ге", "къа", "ке", "да", "де", "та", "те", "ны", "ни", "сы", "си", "ы", "и", "у", "ю"];

(async () => {
  const rows = JSON.parse(fs.readFileSync(FREQ, "utf8"));
  const c = new Client({ connectionString: URL, ssl: /localhost/.test(URL) ? false : { rejectUnauthorized: true } });
  await c.connect();
  try {
    await c.query("BEGIN");
    const [owner] = (await c.query("SELECT id FROM learn.users WHERE role = 'owner' ORDER BY created_at LIMIT 1")).rows;
    if (owner) await c.query("SELECT set_config('app.actor_type','human',true), set_config('app.actor_id',$1,true)", [owner.id]);
    await c.query("DELETE FROM lang.word_frequency");
    for (let i = 0; i < rows.length; i += 5000) {
      await c.query(
        `INSERT INTO lang.word_frequency(lemma, rank, score, occurrences, text_occurrences, sources, forms)
         SELECT lemma, rank, score, occurrences, text_occurrences, sources, ARRAY(SELECT jsonb_array_elements_text(forms))
         FROM jsonb_to_recordset($1::jsonb) AS x(lemma text, rank int, score real, occurrences int, text_occurrences int, sources int, forms jsonb)`,
        [JSON.stringify(rows.slice(i, i + 5000))]);
    }
    const ranked = await c.query(
      `UPDATE lang.lexemes l SET frequency_rank = f.rank FROM lang.word_frequency f
       WHERE lower(l.lemma_cyrillic) = f.lemma AND l.frequency_rank IS DISTINCT FROM f.rank`);
    console.log(`частотность: ${rows.length} лемм; frequency_rank у слов словаря: ${ranked.rowCount}`);

    const have = (await c.query("SELECT count(*)::int AS n FROM content.vocab_plan")).rows[0].n;
    if (have && FLAG !== "--reseed") {
      console.log(`план уже есть (${have}) — не трогаю (повторное заполнение: --reseed)`);
    } else {
      if (FLAG === "--reseed") await c.query("DELETE FROM content.vocab_plan WHERE status <> 'approved'");
      const taken = new Set((await c.query("SELECT lemma FROM content.vocab_plan")).rows.map((r) => r.lemma));
      const plan = [];
      // Ступень 1 — черновик (группа → тема).
      for (const line of fs.readFileSync(FIRST100, "utf8").trim().split(/\r?\n/)) {
        const [topic, words] = line.split("|");
        for (const w of words.trim().split(/\s+/)) if (!taken.has(w)) { taken.add(w); plan.push({ tier: 1, lemma: w, topic, origin: "topic" }); }
      }
      // Ступени 2–6 — по частотности. Словоформа («балалар», «ерде»), у которой в словаре есть начальная
      // форма, а сама она не заглавное слово, в план не идёт: начальная форма попадёт своей частотностью.
      const dict = new Set((await c.query("SELECT DISTINCT lower(lemma_cyrillic) AS l FROM lang.lexemes WHERE language = 'kt'")).rows.map((r) => r.l));
      const isForm = (w) => !dict.has(w) && SUFFIXES.some((s) => w.length - s.length >= 2 && w.endsWith(s) && dict.has(w.slice(0, -s.length)));
      let tier = 2;
      for (const r of rows) {
        if (tier > TIERS.length) break;
        if (taken.has(r.lemma) || NOT_KT.has(r.lemma) || (r.lemma.length < 2 && r.lemma !== "о") || (dict.size && isForm(r.lemma))) continue;
        if (taken.size >= TIERS[tier - 1]) { tier++; if (tier > TIERS.length) break; }
        taken.add(r.lemma);
        plan.push({ tier, lemma: r.lemma, topic: null, origin: "frequency" });
      }
      const rank = new Map(rows.map((r) => [r.lemma, r.rank]));
      plan.forEach((p) => { p.position = rank.get(p.lemma) ?? 100000; });
      for (let i = 0; i < plan.length; i += 2000) {
        await c.query(
          `INSERT INTO content.vocab_plan(tier, lemma, topic, origin, position, lexeme_id, sense_id)
           SELECT x.tier, x.lemma, x.topic, x.origin, x.position, l.id,
                  (SELECT s.id FROM lang.senses s WHERE s.lexeme_id = l.id ORDER BY (s.review_status = 'approved') DESC, s.sense_order LIMIT 1)
           FROM jsonb_to_recordset($1::jsonb) AS x(tier int, lemma text, topic text, origin text, position int)
           LEFT JOIN LATERAL (SELECT id FROM lang.lexemes WHERE lower(lemma_cyrillic) = x.lemma AND language = 'kt'
                              ORDER BY homonym_index NULLS FIRST LIMIT 1) l ON true
           ON CONFLICT (lemma) DO NOTHING`, [JSON.stringify(plan.slice(i, i + 2000))]);
      }
      const sum = (await c.query(
        `SELECT tier, count(*)::int AS n, count(lexeme_id)::int AS in_dict FROM content.vocab_plan GROUP BY tier ORDER BY tier`)).rows;
      console.log("план:", sum.map((s) => `ступень ${s.tier}: ${s.n} (в словаре ${s.in_dict})`).join("; "));
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error("ОШИБКА:", e.message, e.detail ?? ""); process.exitCode = 1; });
