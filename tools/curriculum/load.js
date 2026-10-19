// Загрузка частотности и начального плана ступеней (0026; 20-curriculum-plan.md).
//
//   PG_MODULE=apps/api/node_modules/pg node tools/curriculum/load.js <db-url> <freq.json> tools/curriculum/first100-draft.txt \
//       [--reseed | --reseed-all] [--kru=lugat.json] [--themes-db=<url базы с тематическим словарём>] [--ru-db=dictionary.db]
//
// 1. lang.word_frequency — заменяется целиком; lang.lexemes.frequency_rank — по тексту леммы.
// 2. content.vocab_plan — заполняется, только если пуст (или --reseed: убирает предложенное, утверждённое не трогает;
//    --reseed-all — только стенд: убирает всё):
//    ступень 1 — черновик первых 100 (группы = темы), ступени 2–6 — по частотности до 300/600/1000/2000/5000.
//    Всё — «предложено»: утверждает владелец (решение 2026-10-18; барьер в базе).
// --kru (2026-10-19, по замечанию владельца «эр — каждый, а в словаре эркес»): по разбору КРУ (teachable.js)
//    в план не идут слова без годного значения (только отсылка, говор, устаревшее), а у слова выбираются
//    омоним и значение — первое годное. Без --kru — как раньше: первый омоним, первое значение.
// --themes-db: тема слова ступеней 2–6 — раздел тематического словаря С. М. Усеинова, Э. Бекирова (2011), где
//    оно есть; иначе — группа по КРУ: глаголы, признаки, служебные слова, предметы и понятия. Раньше тема была
//    пустой, и уроки ступени назывались «Слова ступени 2 (1)». Тема, в которую на ступени попало меньше 4 слов,
//    вливается в группу по КРУ — чтобы не было уроков из одного-двух слов.
// --ru-db: русско-крымскотатарская часть dictionary.db — для выбора значения обратной проверкой (teachable.js).
// Значение: подсказка — русское заглавие тематического словаря или значение из черновика («о=он»).
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const { teachMap, teachable, ruBackMap } = require("./teachable");
const [, , URL, FREQ, FIRST100, ...REST] = process.argv;
const opt = (k) => REST.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? null;
const FLAG = REST.find((a) => a === "--reseed" || a === "--reseed-all") ?? null;
const TIERS = [100, 300, 600, 1000, 2000, 5000];
// Русские служебные слова и обрывки, просочившиеся из пояснений, — в план не предлагаются (в частотности остаются).
const NOT_KT = new Set(["и", "на", "н", "э", "г", "р", "у", "за", "до", "по", "из", "с", "в", "к", "им", "ре", "ом", "прим", "зан", "мест", "книжн"]);
// Окончания множественного числа, падежей и принадлежности — чтобы узнать словоформу (длинные — первыми).
const SUFFIXES = ["ларымыз", "леримиз", "ларынъ", "леринъ", "ларны", "лерни", "ларда", "лерде", "лардан", "лерден", "ларгъа", "лерге",
  "лары", "лери", "лар", "лер", "нынъ", "нинъ", "нен", "ынен", "инен", "дан", "ден", "тан", "тен", "ында", "инде", "ына", "ине",
  "гъа", "ге", "къа", "ке", "да", "де", "та", "те", "ны", "ни", "сы", "си", "ы", "и", "у", "ю"];
// Названия разделов тематического словаря для урока (как в tools/lessons/thematic.js) и порядок: от близкого к далёкому.
const THEME_TITLES = {
  "Семья": "Семья", "Человек и периоды его жизни": "Человек и возраст", "Анатомия человека": "Тело человека", "Дом": "Дом",
  "Жильё": "Жильё", "Мебель. Обстановка": "Мебель", "Посуда. Кухонная утварь": "Посуда", "Продукты питания ашайт маллары": "Продукты питания",
  "Одежда, обувь": "Одежда и обувь", "Цвета": "Цвета", "Время": "Время", "Природа, погода": "Природа и погода",
  "Животные, птицы": "Животные и птицы", "Двор, огород": "Двор и огород", "Город": "Город", "Торговая. Покупки": "Покупки",
  "Болезнь и её лечение": "У врача", "Учебное заведение и учебный процесс": "Учёба", "Спорт": "Спорт",
  "Черты характера. Качества": "Характер", "Отношения людей": "Отношения людей", "Эмоционально-субъективный мир человека": "Чувства",
  "Внешние чувства": "Органы чувств", "Праздники. Вечера": "Праздники", "Отдых": "Отдых", "Язык": "Язык", "Меры измерения": "Меры",
  "Домашняя утварь": "Домашняя утварь", "Небо": "Небо", "Явления природы": "Явления природы", "Растения": "Растения",
  "Поверхность земли": "Земля и вода", "Место проживания": "Место жительства", "Сфера обслуживания": "Услуги",
  "Работа на заводе и в учреждениях": "Работа", "Интеллект": "Ум и знание",
};
const THEME_ORDER = Object.keys(THEME_TITLES);
const themeTitle = (s) => THEME_TITLES[s] ?? s.split(/\s+[–-]\s+/)[0].trim();
const clean = (s) => s.replace(/\([^()]*\)/g, " ").replace(/[«»"]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const FUNCTION_RU = /^(и|а|но|же|тоже|даже|ещё|уже|только|лишь|вот|вон|на|так|такой|этот|тот|это|то|всё|весь|все|каждый|никто|ничто|некто|нечто|кто-то|что-то|сам|там|тут|здесь|сюда|туда|где|куда|откуда|когда|тогда|теперь|сейчас|потом|прежде|раньше|перед|после|против|около|вместе|для|как|словно|будто|если|чтобы|потому|поэтому|будет|было|был|пусть|оказывается|всего|самый|очень|немного|больше|меньше|можно|нельзя|надо|нужно|да|нет|не)(\s|,|$)/;

/** Группа слова по КРУ, когда в тематическом словаре его нет. */
function posGroup(entries) {
  const e = entries[0];
  const labels = entries.flatMap((x) => x.senses.flatMap((s) => s.labels ?? [])).join(" ");
  const body = entries.map((x) => x.body_raw ?? "").join(" ");
  const ru = entries.flatMap((x) => x.senses.flatMap((s) => s.translations.map((t) => t.text))).slice(0, 3);
  // Глагол — по крымскотатарскому слову: «-ть» в русском переводе бывает и у имени («внутренняя часть»);
  // первым — перевод глагола может начинаться со служебного слова («и перен. поднимать»).
  if (/(макъ|мек)$/.test(e.lemma)) return "Глаголы";
  if (/(^|\s)(част|союз|мест|послелог|межд|предлог|модальн|вводн|связк)\./.test(`${labels} ${body.slice(0, 40)}`)) return "Служебные слова";
  // Перевод — служебное слово, местоимение, наречие места и времени, связка («эди» — был, «экен» — оказывается).
  if (ru.length && FUNCTION_RU.test(ru[0])) return "Служебные слова";
  if (/^(\(от гл\.|гл\.|глаг)/.test(body.trim())) return "Служебные слова";
  if (ru.length && ru.every((t) => /(ый|ий|ой|ая|ое|ые)(\s|,|$)/.test(t) || /^(очень|много|мало|быстро|хорошо|плохо|долго|рано|поздно)/.test(t))) return "Признаки";
  return "Предметы и понятия";
}

(async () => {
  const rows = JSON.parse(fs.readFileSync(FREQ, "utf8"));
  const kru = opt("kru") ? JSON.parse(fs.readFileSync(opt("kru"), "utf8")) : null;
  const tm = kru ? teachMap(kru) : null;
  const kruBy = new Map();
  if (kru) for (const e of kru) kruBy.set(e.lemma.toLowerCase(), (kruBy.get(e.lemma.toLowerCase()) ?? []).concat(e));
  // Тематический словарь: лемма → раздел → русские заглавия, под которыми она стоит («кок»: «Цвета» — «голубой»,
  // «Небо» — «небо»). Слово идёт в тему, только если у него есть значение с заглавием этой темы, и берётся
  // именно это значение; иначе — в группу по КРУ со своим лучшим значением («ала» в «Семье» — «тётя», а в КРУ
  // у «ала» такого значения нет).
  const themeOf = new Map();
  if (opt("themes-db")) {
    const t = new Client({ connectionString: opt("themes-db"), ssl: { rejectUnauthorized: true } });
    await t.connect();
    const th = (await t.query(
      `SELECT e.section, e.parsed FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
       JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
       WHERE s.content_type = 'thematic' ORDER BY e.ordinal`)).rows;
    await t.end();
    for (const r of th) {
      for (const tr of (r.parsed?.senses ?? []).flatMap((s) => s.translations ?? [])) {
        for (const kt of [clean(tr.text), clean(tr.text).replace(/\(лар\)|\(лер\)/g, "")]) {
          if (!kt || kt.split(" ").length > 2) continue;
          const secs = themeOf.get(kt) ?? new Map();
          const head = clean(r.parsed?.headword?.lemma ?? "");
          if (head) secs.set(r.section, new Set([...(secs.get(r.section) ?? []), head]));
          themeOf.set(kt, secs);
        }
      }
    }
  }
  const sectionsOf = (lemma) => [...(themeOf.get(lemma) ?? new Map())]
    .sort(([a], [b]) => ((THEME_ORDER.indexOf(a) + 1) || 99) - ((THEME_ORDER.indexOf(b) + 1) || 99));

  let ruBack = null;
  if (opt("ru-db")) {
    const { DatabaseSync } = require("node:sqlite");
    const lite = new DatabaseSync(opt("ru-db"), { readOnly: true });
    ruBack = ruBackMap(lite.prepare("SELECT russian AS head, crimean_tatar AS body FROM words WHERE entry_lang = 'ru'").all());
    lite.close();
  }

  const c = new Client({ connectionString: URL, ssl: /localhost/.test(URL) ? false : { rejectUnauthorized: true } });
  await c.connect();
  try {
    if (FLAG === "--reseed-all" && !/test/.test((await c.query("SELECT current_database() AS d")).rows[0].d)) {
      throw new Error("--reseed-all — только для стенда (база *test*)");
    }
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
    await c.query("UPDATE lang.lexemes SET frequency_rank = NULL WHERE frequency_rank IS NOT NULL");
    const ranked = await c.query(
      `UPDATE lang.lexemes l SET frequency_rank = f.rank FROM lang.word_frequency f
       WHERE lower(l.lemma_cyrillic) = f.lemma AND l.frequency_rank IS DISTINCT FROM f.rank`);
    console.log(`частотность: ${rows.length} лемм; frequency_rank у слов словаря: ${ranked.rowCount}`);

    const have = (await c.query("SELECT count(*)::int AS n FROM content.vocab_plan")).rows[0].n;
    if (have && !FLAG) {
      console.log(`план уже есть (${have}) — не трогаю (повторное заполнение: --reseed)`);
    } else {
      if (FLAG === "--reseed") await c.query("DELETE FROM content.vocab_plan WHERE status <> 'approved'");
      if (FLAG === "--reseed-all") await c.query("DELETE FROM content.vocab_plan");
      const taken = new Set((await c.query("SELECT lemma FROM content.vocab_plan")).rows.map((r) => r.lemma));
      const plan = [], skipped = { weak: [], negative: [], form: [] };
      const pick = (lemma, hints = []) => (tm ? teachable(tm, lemma, { hints, ruBack }) : { homonym: undefined, order: undefined });
      // Тема и значение вместе: первая по порядку тема, с заглавием которой совпало значение (teachable.js,
      // hinted); иначе — лучшее значение без темы и группа по КРУ.
      const placeOf = (lemma) => {
        for (const [section, heads] of sectionsOf(lemma)) {
          const t = pick(lemma, [...heads]);
          if (t?.hinted) return { t, topic: themeTitle(section) };
        }
        const t = pick(lemma);
        return { t, topic: t && kruBy.has(lemma) ? posGroup(kruBy.get(lemma)) : null };
      };
      // Ступень 1 — черновик (группа → тема).
      for (const line of fs.readFileSync(FIRST100, "utf8").trim().split(/\r?\n/)) {
        const [topic, words] = line.split("|");
        // «о=он» — слово и нужное значение (подсказка для выбора омонима и значения; пробел — «_»).
        for (const item of words.trim().split(/\s+/)) {
          const [w, ru] = item.split("=");
          if (taken.has(w)) continue;
          const t = pick(w, ru ? [ru.replace(/_/g, " ")] : []);
          if (tm && !t && kruBy.has(w)) { skipped.weak.push(w); continue; }
          taken.add(w); plan.push({ tier: 1, lemma: w, topic, origin: "topic", homonym: t?.homonym, sense_order: t?.order });
        }
      }
      // Ступени 2–6 — по частотности. Словоформа («балалар», «ерде»), у которой в словаре есть начальная
      // форма, а сама она не заглавное слово, в план не идёт: начальная форма попадёт своей частотностью.
      const dict = new Set((await c.query("SELECT DISTINCT lower(lemma_cyrillic) AS l FROM lang.lexemes WHERE language = 'kt'")).rows.map((r) => r.l));
      const isForm = (w) => !dict.has(w) && SUFFIXES.some((s) => w.length - s.length >= 2 && w.endsWith(s) && dict.has(w.slice(0, -s.length)));
      // Отрицательный глагол при положительном в словаре («олмамакъ», «оламамакъ», «бильмемек») — не отдельное слово.
      const isNegative = (w) => { const m = /^(.+?)(?:а|е)?(?:ма|ме)(макъ|мек)$/.exec(w); return !!m && (dict.has(m[1] + "макъ") || dict.has(m[1] + "мек")); };
      let tier = 2;
      for (const r of rows) {
        if (tier > TIERS.length) break;
        if (taken.has(r.lemma) || NOT_KT.has(r.lemma) || (r.lemma.length < 2 && r.lemma !== "о")) continue;
        if (dict.size && isForm(r.lemma)) { skipped.form.push(r.lemma); continue; }
        if (isNegative(r.lemma)) { skipped.negative.push(r.lemma); continue; }
        const { t, topic } = placeOf(r.lemma);
        if (tm && !t) { skipped.weak.push(r.lemma); continue; }
        if (taken.size >= TIERS[tier - 1]) { tier++; if (tier > TIERS.length) break; }
        taken.add(r.lemma);
        plan.push({ tier, lemma: r.lemma, topic, origin: "frequency", homonym: t?.homonym, sense_order: t?.order });
      }
      // Тема, в которую на ступени попало меньше 4 слов, — в группу по КРУ.
      for (let t = 2; t <= TIERS.length; t++) {
        const count = new Map();
        for (const p of plan) if (p.tier === t) count.set(p.topic, (count.get(p.topic) ?? 0) + 1);
        for (const p of plan) if (p.tier === t && (count.get(p.topic) ?? 0) < 4 && kruBy.has(p.lemma)) p.topic = posGroup(kruBy.get(p.lemma));
      }
      const rank = new Map(rows.map((r) => [r.lemma, r.rank]));
      plan.forEach((p) => { p.position = rank.get(p.lemma) ?? 100000; });
      for (let i = 0; i < plan.length; i += 2000) {
        await c.query(
          `INSERT INTO content.vocab_plan(tier, lemma, topic, origin, position, lexeme_id, sense_id)
           SELECT x.tier, x.lemma, x.topic, x.origin, x.position, l.id,
                  (SELECT s.id FROM lang.senses s WHERE s.lexeme_id = l.id
                   ORDER BY (s.sense_order = x.sense_order) DESC NULLS LAST, (s.review_status = 'approved') DESC, s.sense_order LIMIT 1)
           FROM jsonb_to_recordset($1::jsonb) AS x(tier int, lemma text, topic text, origin text, position int, homonym int, sense_order int)
           LEFT JOIN LATERAL (SELECT id FROM lang.lexemes WHERE lower(lemma_cyrillic) = x.lemma AND language = 'kt'
                              -- точное написание первым: «адам», а не «Адам» (имя собственное)
                              ORDER BY (lemma_cyrillic = x.lemma) DESC, (homonym_index IS NOT DISTINCT FROM x.homonym) DESC,
                                       homonym_index NULLS FIRST LIMIT 1) l ON true
           ON CONFLICT (lemma) DO NOTHING`, [JSON.stringify(plan.slice(i, i + 2000))]);
      }
      const sum = (await c.query(
        `SELECT tier, count(*)::int AS n, count(lexeme_id)::int AS in_dict, count(DISTINCT topic)::int AS topics FROM content.vocab_plan GROUP BY tier ORDER BY tier`)).rows;
      console.log("план:", sum.map((s) => `ступень ${s.tier}: ${s.n} (в словаре ${s.in_dict}, тем ${s.topics})`).join("; "));
      console.log(`не взято: без годного значения ${skipped.weak.length} (${skipped.weak.slice(0, 30).join(", ")}); ` +
        `отрицательные глаголы ${skipped.negative.length} (${skipped.negative.slice(0, 15).join(", ")}); словоформы ${skipped.form.length}`);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error("ОШИБКА:", e.message, e.detail ?? ""); process.exitCode = 1; });
