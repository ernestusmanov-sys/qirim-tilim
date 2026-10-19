// 20 тематических уроков по «Мевзулар боюнджа русча-къырымтатарджа окъув лугъаты» С. М. Усеинова, Э. Бекирова
// (2011): тема словаря — урок, слова темы — карточки слов словаря (КРУ, утверждённые), упражнения — из карточек.
// Слово темы берётся, только если оно есть в словаре и у него есть значение с русским переводом; значение —
// то, в переводах которого есть русское заглавие темы, иначе первое. 10–30 слов: самые частые (lang.word_frequency).
// Своих крымскотатарских текстов нет (раздел 42 ТЗ).
//
//   PG_MODULE=apps/api/node_modules/pg node tools/lessons/thematic.js <api> <staff.env> <db темы> <db словаря> [--publish | --draft]
// <db темы> — база, где загружен тематический словарь (src.*); <db словаря> — база того же API.
// Уроки отправляются на проверку; --publish (только стенд): проверяющий проверяет, владелец публикует релиз;
// --draft: остаются черновиками — дальше фразы (add-phrases.js), потом проверка.
const { Client } = require(process.env.PG_MODULE);
const fs = require("fs");
const [, , API, ENV, THEMES_DB, DICT_DB, FLAG] = process.argv;
const env = Object.fromEntries(fs.readFileSync(ENV, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));

const SECTION = "Темы";
const MIN = 10, MAX = 30;
// Тема словаря → название урока и цель. Порядок — от близкого к далёкому.
const THEMES = [
  ["Семья", "Семья", "Могу назвать членов семьи и родственников"],
  ["Человек и периоды его жизни", "Человек и возраст", "Могу сказать о возрасте и периодах жизни"],
  ["Анатомия человека", "Тело человека", "Могу назвать части тела"],
  ["Дом", "Дом", "Могу рассказать о доме"],
  ["Жильё", "Жильё", "Могу назвать комнаты и части жилья"],
  ["Мебель. Обстановка", "Мебель", "Могу назвать мебель и обстановку"],
  ["Посуда. Кухонная утварь", "Посуда", "Могу назвать посуду и кухонную утварь"],
  ["Продукты питания ашайт маллары", "Продукты питания", "Могу назвать продукты и еду"],
  ["Одежда, обувь", "Одежда и обувь", "Могу назвать одежду и обувь"],
  ["Цвета", "Цвета", "Могу назвать цвета"],
  ["Время", "Время", "Могу говорить о времени, днях и месяцах"],
  ["Природа, погода", "Природа и погода", "Могу описать погоду"],
  ["Животные, птицы", "Животные и птицы", "Могу назвать животных и птиц"],
  ["Двор, огород", "Двор и огород", "Могу назвать то, что во дворе и в огороде"],
  ["Город", "Город", "Могу назвать места в городе"],
  ["Торговая. Покупки", "Покупки", "Могу сделать покупку"],
  ["Болезнь и её лечение", "У врача", "Могу сказать, что болит"],
  ["Учебное заведение и учебный процесс", "Учёба", "Могу говорить о школе и учёбе"],
  ["Спорт", "Спорт", "Могу назвать виды спорта"],
  ["Черты характера. Качества", "Характер", "Могу описать характер человека"],
];

async function call(token, method, path, body) {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), "x-qirim-csrf": "1" },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const login = async (who) => (await call(null, "POST", "/auth/staff/login", { email: env[`${who}_EMAIL`], password: env[`${who}_PASSWORD`] })).access_token;
const connect = async (url) => { const c = new Client({ connectionString: url, ssl: /localhost/.test(url) ? false : { rejectUnauthorized: true } }); await c.connect(); return c; };
const clean = (s) => s.replace(/\([^()]*\)/g, " ").replace(/[«»"]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

(async () => {
  if (FLAG === "--publish" && !/test/.test(API)) throw new Error("--publish — только для стенда");
  const tdb = await connect(THEMES_DB);
  const rows = (await tdb.query(
    `SELECT e.section, e.headword_raw, e.parsed FROM src.source_entries e JOIN src.import_batches b ON b.id = e.import_batch_id
     JOIN src.source_files f ON f.id = b.source_file_id JOIN src.sources s ON s.id = f.source_id
     WHERE s.content_type = 'thematic' AND e.section = ANY($1) ORDER BY e.ordinal`, [THEMES.map((t) => t[0])])).rows;
  await tdb.end();

  const db = await connect(DICT_DB);
  // Значение слова: сначала то, где среди переводов есть русское заглавие темы.
  const resolve = async (lemma, ru) => (await db.query(
    `SELECT l.id AS lexeme_id, s.id AS sense_id, l.lemma_cyrillic AS lemma, coalesce(l.frequency_rank, 1000000) AS rank,
            (SELECT string_agg(t2.text, ', ' ORDER BY t2.kind DESC) FROM lang.translations t2
             WHERE t2.sense_id = s.id AND t2.language = 'ru' AND t2.review_status = 'approved') AS ru
     FROM lang.lexemes l JOIN lang.senses s ON s.lexeme_id = l.id AND s.review_status = 'approved'
     WHERE lower(l.lemma_cyrillic) = $1 AND l.language = 'kt' AND l.review_status = 'approved'
       AND EXISTS (SELECT 1 FROM lang.translations t WHERE t.sense_id = s.id AND t.language = 'ru' AND t.review_status = 'approved'
                   AND t.kind IN ('primary', 'accepted'))
     ORDER BY EXISTS (SELECT 1 FROM lang.translations t WHERE t.sense_id = s.id AND t.language = 'ru' AND lower(t.text) = $2) DESC,
              l.homonym_index NULLS FIRST, s.sense_order LIMIT 1`, [lemma, ru])).rows[0] ?? null;

  const lessons = [];
  const report = [];
  for (const [section, title, goal] of THEMES) {
    const seen = new Set(), cards = [];
    let missing = 0;
    for (const r of rows.filter((x) => x.section === section)) {
      const ru = clean(r.headword_raw || "");
      const cands = (r.parsed?.senses ?? []).flatMap((s) => (s.translations ?? []).map((t) => clean(t.text)))
        .flatMap((t) => [t, t.replace(/\(лар\)|\(лер\)/g, "")]).filter((t) => t && t.split(" ").length <= 2);
      let hit = null;
      for (const kt of cands) { hit = await resolve(kt, ru); if (hit) break; }
      if (!hit) { missing++; continue; }
      if (seen.has(hit.lexeme_id)) continue;
      seen.add(hit.lexeme_id);
      cards.push({ ...hit, theme_ru: ru });
    }
    cards.sort((a, b) => a.rank - b.rank);
    const picked = cards.slice(0, MAX);
    report.push(`${title}: в теме ${rows.filter((x) => x.section === section).length}, найдено в словаре ${cards.length}, нет ${missing}, в урок ${picked.length}` +
      (picked.length < MIN ? " — МЕНЬШЕ 10, урок не собирается" : "") + `\n  ${picked.map((c) => `${c.lemma} — ${c.ru}`).join("; ")}`);
    if (picked.length >= MIN) lessons.push({ title, goal, cards: picked });
  }
  await db.end();
  console.log(report.join("\n"));

  const author = await login("AUTHOR");
  const a1 = (await call(author, "GET", "/admin/course")).levels.find((l) => l.code === "A1");
  let sec = a1.sections.find((s) => s.title === SECTION);
  if (!sec) sec = await call(author, "POST", "/admin/course/sections", { level_id: a1.id, title: SECTION });
  const ids = [];
  for (const l of lessons) {
    const have = (sec.topics ?? []).find((x) => x.title === l.title);
    const topic = have ?? await call(author, "POST", "/admin/course/topics", { section_id: sec.id, title: l.title, goal: l.goal });
    const lesson = await call(author, "POST", "/admin/course/lessons", { topic_id: topic.id, title: l.title, goal: l.goal });
    // Порядок урока — как в самоучителе (владелец 2026-10-19; curriculum.service wordLesson): слова списком,
    // карточки, «напишите по-крымскотатарски», «соедините слово и перевод»; фразы — tools/lessons/add-phrases.js.
    const add = (block_type, props) => call(author, "POST", `/admin/lessons/${lesson.id}/blocks`, { block_type, props });
    const exercise = async (exercise_type, title, config) => {
      const e = await call(author, "POST", `/admin/lessons/${lesson.id}/exercises`, { exercise_type });
      await call(author, "PATCH", `/admin/exercises/${e.id}`, { title, config });
    };
    await add("table", { columns: ["Слово", "Перевод"], rows: l.cards.map((c) => [c.lemma, (c.ru ?? "").split(", ").slice(0, 3).join(", ")]) });
    for (const c of l.cards) await add("word_card", { lexeme_id: c.lexeme_id, sense_id: c.sense_id });
    const word = (c) => ({ lexeme_id: c.lexeme_id, sense_id: c.sense_id });
    for (const c of l.cards) await exercise("type_answer", "Напишите по-крымскотатарски", { direction: "ru_to_kt", word: word(c), answers: [] });
    let made = l.cards.length;
    for (let i = 0; i + 3 <= l.cards.length; i += 8) {
      await exercise("match", "Соедините слово и перевод", { pairs: l.cards.slice(i, i + 8).map(word) });
      made++;
    }
    if (FLAG !== "--draft") await call(author, "POST", `/admin/lessons/${lesson.id}/submit`, { note: "По тематическому словарю С. М. Усеинова, Э. Бекирова (2011)" });
    ids.push(lesson.id);
    console.log(`«${l.title}»: слов ${l.cards.length}, упражнений ${made}`);
  }
  if (FLAG === "--publish") {
    const reviewer = await login("REVIEWER");
    for (const id of ids) await call(reviewer, "POST", `/admin/lessons/${id}/approve`, { note: "Стенд" });
    console.log(`проверено уроков: ${ids.length}`);
  }
})().catch((e) => { console.error("ОШИБКА:", e.message); process.exitCode = 1; });
