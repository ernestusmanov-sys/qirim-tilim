// 10 стартовых уроков A0 на тестовом стенде — по «Самоучителю крымскотатарского (крымского) языка»
// С. М. Усеинова (2014). Крымскотатарский текст — дословно из книги (с подписью источника); карточки —
// слова словарей владельца, значение выбирается по переводу из книги; русские пояснения — пересказ книги.
// Своих крымскотатарских фраз нет (раздел 42 ТЗ).
// Usage: node starter-lessons.js <api> <staff.env> <db-url>
const { Client } = require(process.env.PG_MODULE);
const [, , API, ENV, DB] = process.argv;
const env = Object.fromEntries(require("fs").readFileSync(ENV, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));

const BOOK = "Самоучитель крымскотатарского (крымского) языка, С. М. Усеинов (2014)";
const src = (theme) => ({ kind: "library", ref: "1e2cfbb1-78c4-4519-b8bf-9641fbdac864", label: `${BOOK}, тема ${theme}` });
const ex = (kt, ru) => ({ kt, ru });
const turn = (speaker, kt, ru) => ({ speaker, kt, ru });

const TOPICS = [
  { title: "Приветствие и знакомство", goal: "Могу поздороваться, назвать себя и попрощаться" },
  { title: "Кто это? Что это?", goal: "Могу спросить и сказать, кто или что это" },
  { title: "Звуки языка", goal: "Могу произнести особые звуки къ, гъ, нъ, дж" },
  { title: "Счёт", goal: "Могу считать до десяти" },
  { title: "Вокруг нас", goal: "Могу сказать, что где есть, и назвать цвета" },
];

const LESSONS = [
  { topic: 0, title: "Селям алейкум!", goal: "Могу поздороваться и спросить, как дела", theme: 1,
    text: "Первые фразы крымскотатарского — приветствия. «Селям алейкум!» — основное приветствие; отвечают: «Алейкум селям!». Слово «алейкум» читается «алейким». «Мераба(нъыз)!» — тоже приветствие; его не говорят только тогда, когда приходят к кому-то домой: тогда — только «Селям алейкум!». На прощание: «Эйиликлерде корюшейик!» — до встречи. Автор самоучителя предупреждает: калька «Корюшкендже!» не нужна, а турецкое «Корюшмек узьре!» речи крымских татар не свойственно.",
    blocks: [{ type: "dialogue", turns: [turn("", "Селям алейкум!", "Здравствуй(те)!"), turn("", "Алейкум селям!", "Здравствуй(те)!"),
      turn("", "Яхшысынъмы (яхшысынъызмы)?", "Как поживаешь (поживаете)?"), turn("", "Шукюр, яхшым(ыз).", "Слава Аллаху, ничего.")] },
      { type: "example", items: [ex("Мераба(нъыз)!", "Здравствуй(те)!"), ex("Эйиликлерде корюшейик!", "До встречи!")] }],
    words: [["селям", "привет"]],
    translate: [
      ["Здравствуйте!", [["primary", "Селям алейкум!"], ["accepted", "Мерабанъыз!"], ["accepted", "Мераба!"]]],
      ["Как поживаешь?", [["primary", "Яхшысынъмы?"]]],
      ["До встречи!", [["primary", "Эйиликлерде корюшейик!"], ["rejected", "Корюшкендже!", "Это калька — в самоучителе советуют говорить «Эйиликлерде корюшейик!»"],
        ["rejected", "Корюшмек узьре!", "Турецкое выражение, речи крымских татар не свойственно"]]],
    ] },
  { topic: 0, title: "Сенинъ адынъ не?", goal: "Могу назвать себя и спросить имя", theme: 7,
    text: "Как спросить имя и ответить. «Дегиль» — отрицание «не»; оно употребляется только рядом с другим словом: «Бу Сетмер дегиль» — это не Сетмер.",
    blocks: [{ type: "dialogue", turns: [turn("", "Сенинъ адынъ не?", "Как тебя зовут?"), turn("", "Меним адым Мустафа.", "Меня зовут Мустафа."),
      turn("", "Я сенинъ адынъ не?", "А как тебя зовут?"), turn("", "Меним адым Кемал.", "Меня зовут Кемал."),
      turn("", "Я онынъ ады не?", "А как звать его?"), turn("", "Онынъ ады Селим.", "А его звать Селим."),
      turn("", "Бу Сетмерми?", "Это Сетмер?"), turn("", "Ёкъ, бу Сетмер дегиль, бу Айдер.", "Нет, это не Сетмер, это Айдер.")] },
      { type: "example", items: [ex("керек – керек дегиль", "надо – не надо"), ex("чокъ – чокъ дегиль", "много – не много"),
        ex("Бу огълан дегиль, бу – къыз.", "Это не мальчик, это девочка."), ex("Бу эв балабан дегиль, бу эв уфакъ.", "Этот дом не большой, этот дом маленький.")] }],
    words: [["ад", "имя"], ["огълан", "мальчик"], ["къыз", "девочка"], ["балабан", "большой"], ["уфакъ", "маленький"]] },
  { topic: 0, title: "Добрый день и до свидания", goal: "Могу поприветствовать в разное время дня и попрощаться", theme: "4 и 8",
    text: "Приветствия по времени дня и прощания из разговорников самоучителя. Обратите внимание: «до свидания» говорят по-разному — уходящий и остающийся. На «Геджелер хайыр!» (спокойной ночи) отвечают «Хайыргъа къаршы!».",
    blocks: [{ type: "example", items: [ex("Селям!", "Привет!"), ex("Саба шерифинъ хайырлы олсун!", "Доброе утро! (одному человеку)"),
      ex("Куньдюз шерифинъ хайырлы олсун!", "Добрый день! (одному человеку)"), ex("Акъшам шерифинъ хайырлы олсун!", "Добрый вечер! (одному человеку)"),
      ex("Хош кельдинъ(из)!", "Добро пожаловать!"), ex("Ишлеринъ насыл?", "Как дела?"), ex("Сагълыгъынъ насыл?", "Как (твоё) здоровье?")], source: src(4) },
      { type: "example", items: [ex("Сагълыкънен къал(ынъыз)!", "До свидания! (уходящий остающемуся)"), ex("Сагълыкънен бар(ынъыз)!", "До свидания! (остающийся уходящему)"),
        ex("Ярынгъадже!", "До завтра!"), ex("Геджелер хайыр!", "Спокойной ночи!"), ex("Хайыргъа къаршы!", "(ответ на «Спокойной ночи!»)"),
        ex("Огъурлы ёллар олсун!", "Счастливого пути!")], source: src(8) }],
    words: [],
    translate: [
      ["Добро пожаловать!", [["primary", "Хош кельдинъиз!"], ["accepted", "Хош кельдинъ!"]]],
      ["Как дела?", [["primary", "Ишлеринъ насыл?"]]],
      ["До завтра!", [["primary", "Ярынгъадже!"]]],
      ["Спокойной ночи!", [["primary", "Геджелер хайыр!"]]],
    ] },
  { topic: 1, title: "Бу ким? Бу не?", goal: "Могу спросить «кто это?» и «что это?»", theme: 2,
    text: "«Ким?» — кто? «Не?» — что? «Бу» — это, «о» — он, она, оно, тот. В отличие от русского, о животных спрашивают не «кто это?», а «что это?» — «Бу не?». «Ким?» — только о человеке.",
    blocks: [{ type: "example", items: [ex("Бу ким? (или Ким бу?)", "Это кто? (или Кто это?)"), ex("Бу не? (или Не бу?)", "Что это?"),
      ex("Бу ким? – Бу адам. Бу оджа. Бу талебе.", "Кто это? – Это человек. Это учитель. Это ученик."),
      ex("Бу не? – Бу китап. Бу дефтер. Бу сыныф.", "Что это? – Это книга. Это тетрадь. Это класс."),
      ex("Я бу не? – Бу эв.", "А это что? – Это дом.")] }],
    words: [["адам", "человек"], ["оджа", "учитель"], ["талебе", "ученик"], ["китап", "книга"], ["дефтер", "тетрадь"], ["эв", "дом"]] },
  { topic: 1, title: "Мен, сен, о", goal: "Могу сказать «я», «ты», «он», «мы», «вы», «они»", theme: 3,
    text: "Личные местоимения и союз «ве» — «и».",
    blocks: [{ type: "example", items: [ex("мен ве сен", "я и ты"), ex("сен ве мен", "ты и я"), ex("о ве мен", "он и я"),
      ex("мен ве сиз", "я и вы"), ex("сен ве биз", "ты и мы"), ex("мен ве олар", "я и они")] }],
    words: [["мен", "я"], ["сен", "ты"], ["о", "он"], ["биз", "мы"], ["сиз", "вы"], ["олар", "они"]] },
  { topic: 2, title: "Къ, гъ, нъ, дж", goal: "Могу узнать и произнести звуки къ, гъ, нъ, дж", theme: 3,
    text: "В крымскотатарском алфавите 37 букв; четыре буквосочетания — гъ, къ, нъ, дж — обозначают особые звуки. «Дж» произносится слитно, как один звук. «Гъ» напоминает украинское «г». «Къ» похоже на «кх» в слове «Вакх»; если трудно — можно произносить как «х». «Нъ» бывает только в середине или в конце слова: его произносят задней частью языка, касаясь нёба; тренируйтесь: «дын» — «дынъ».",
    blocks: [{ type: "example", items: [ex("оджа", "учитель"), ex("джан", "душа"), ex("дагъ", "гора, лес"), ex("ягъмур", "дождь"), ex("багъча", "сад"),
      ex("къар", "снег"), ex("вакъыт", "время"), ex("къайыкъ", "лодка"), ex("янъы", "новый"), ex("манъа", "мне")] }],
    words: [["джан", "душа"], ["дагъ", "гора"], ["ягъмур", "дождь"], ["багъча", "сад"], ["къар", "снег"], ["вакъыт", "время"], ["янъы", "новый"]] },
  { topic: 3, title: "Животные и счёт до пяти", goal: "Могу назвать домашних животных и посчитать до пяти", theme: 3,
    text: "С числом существительное не принимает множественного числа: «эки тай» — два жеребёнка (а не «эки тайлар»). О животных спрашивают «Бу не?» — что это?",
    blocks: [{ type: "example", items: [ex("бир ат", "одна лошадь"), ex("эки тай", "два жеребёнка"), ex("учь копек", "три собаки"),
      ex("дёрт сыгъыр", "четыре коровы"), ex("беш къой ве учь эчки", "пять овец и три козы"), ex("Бу не? – Бу ат.", "Кто это? – Это лошадь.")] }],
    words: [["ат", "лошадь"], ["тай", "жеребёнок"], ["копек", "собака"], ["сыгъыр", "корова"], ["къой", "овца"], ["эчки", "коза"],
      ["бир", "один"], ["эки", "два"], ["учь", "три"], ["дёрт", "четыре"], ["беш", "пять"]] },
  { topic: 3, title: "Числа до десяти", goal: "Могу считать до десяти и сказать «первый», «второй»", theme: 7,
    text: "Порядковые числительные образуются аффиксом -инджи (-нджи, -юнджи, -ынджы): бир — биринджи (первый), эки — экинджи (второй).",
    blocks: [{ type: "example", items: [ex("алты", "шесть"), ex("еди", "семь"), ex("секиз", "восемь"), ex("докъуз", "девять"), ex("он", "десять"),
      ex("бир эв – биринджи эв", "один дом – первый дом"), ex("эки терек – экинджи терек", "два дерева – второе дерево"),
      ex("Мында бир къой ве эки къозу бар.", "Здесь одна овца и два барашка (есть).")] }],
    words: [["алты", "шесть"], ["еди", "семь"], ["секиз", "восемь"], ["докъуз", "девять"], ["он", "десять"], ["биринджи", "первый"], ["экинджи", "второй"]] },
  { topic: 4, title: "Анда не бар?", goal: "Могу спросить и сказать, что где есть", theme: 4,
    text: "«Бар» — есть, имеется; «ёкъ» — нет, отсутствует. «Анда» — там, «мында» — здесь.",
    blocks: [{ type: "example", items: [ex("Анда не бар?", "Что там есть?"), ex("Анда не ёкъ?", "Чего там нет?"), ex("Анда ким бар?", "Кто там есть?"),
      ex("Бу керек. – Бу керекмей.", "Это надо. – Это не нужно."), ex("Анда эв бар. Анда бала бар.", "Там (есть) дом. Там (есть) ребёнок.")] },
      { type: "example", items: [ex("бар – ёкъ", "есть – нет"), ex("чокъ – аз", "много – мало"), ex("эрте – кеч", "рано – поздно"), ex("тез – яваш", "быстро – медленно")] }],
    words: [["бар", "есть"], ["ёкъ", "нет"], ["чокъ", "много"], ["аз", "мало"], ["эрте", "рано"], ["кеч", "поздно"], ["анда", "там"], ["мында", "здесь"]] },
  { topic: 4, title: "Цвета", goal: "Могу назвать цвета", theme: 8,
    text: "Основные цвета. У некоторых два слова: «беяз» или «акъ» — белый, «къара» или «сия» — чёрный. Усиление: «бем-беяз» — белоснежный, «къап-къара» — чёрный-пречёрный.",
    blocks: [{ type: "example", items: [ex("беяз къар", "белый снег"), ex("къара комюр", "чёрный уголь"), ex("мавы кок", "синее небо"),
      ex("сары япракъ", "жёлтый лист"), ex("къырмызы байракъ", "красное знамя")] }],
    words: [["беяз", "белый"], ["къара", "чёрный"], ["сары", "жёлтый"], ["ешиль", "зелёный"], ["мавы", "синий"], ["къырмызы", "красный"]] },
];

async function call(token, method, path, body) {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), "x-qirim-csrf": "1" },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const login = async (who) => (await call(null, "POST", "/auth/staff/login", { email: env[`${who}_EMAIL`], password: env[`${who}_PASSWORD`] })).access_token;

(async () => {
  const db = new Client({ connectionString: DB, ssl: { rejectUnauthorized: true } });
  await db.connect();
  const resolve = async (lemma, ru) => (await db.query(
    `SELECT l.id AS lexeme_id, s.id AS sense_id, l.homonym_index,
            (SELECT string_agg(t2.text, ', ' ORDER BY t2.kind DESC) FROM lang.translations t2 WHERE t2.sense_id = s.id AND t2.language = 'ru') AS ru
     FROM lang.lexemes l JOIN lang.senses s ON s.lexeme_id = l.id JOIN lang.translations t ON t.sense_id = s.id AND t.language = 'ru'
     WHERE l.lemma_cyrillic = $1 AND lower(t.text) = lower($2) AND l.review_status = 'approved' AND s.review_status = 'approved'
     ORDER BY (t.kind = 'primary') DESC, l.homonym_index NULLS FIRST, s.sense_order LIMIT 1`, [lemma, ru])).rows[0] ?? null;
  const report = [];
  for (const l of LESSONS) {
    l.cards = [];
    for (const [lemma, ru] of l.words) {
      const r = await resolve(lemma, ru);
      report.push(`${l.title} | ${lemma} — ${ru} | ${r ? `${r.homonym_index ? `омоним ${r.homonym_index}; ` : ""}в словаре: ${r.ru}` : "в словаре нет значения с этим переводом — карточки нет"}`);
      if (r) l.cards.push({ ...r, lemma, book_ru: ru });   // в списке слов урока — перевод из книги
    }
  }
  await db.end();

  const author = await login("AUTHOR");
  const tree = await call(author, "GET", "/admin/course");
  const a0 = tree.levels.find((l) => l.code === "A0");
  let section = a0.sections.find((s) => s.title === "Первые слова");
  if (!section) section = await call(author, "POST", "/admin/course/sections", { level_id: a0.id, title: "Первые слова" });
  const topicIds = [];
  for (const t of TOPICS) {
    const have = (section.topics ?? []).find((x) => x.title === t.title);
    topicIds.push((have ?? await call(author, "POST", "/admin/course/topics", { section_id: section.id, title: t.title, goal: t.goal })).id);
  }
  const ids = [];
  for (const l of LESSONS) {
    const lesson = await call(author, "POST", "/admin/course/lessons", { topic_id: topicIds[l.topic], title: l.title, goal: l.goal });
    const add = (block_type, props) => call(author, "POST", `/admin/lessons/${lesson.id}/blocks`, { block_type, props });
    // Порядок урока (владелец 2026-10-19, как в самоучителе): пояснение; слова урока списком; карточки;
    // «напишите по-крымскотатарски»; «соедините слово и перевод»; фразы из книги (диалоги, примеры); перевод фраз.
    await add("text", { ru: l.text, source: src(l.theme) });
    const exercise = async (exercise_type, title, config) => {
      const e = await call(author, "POST", `/admin/lessons/${lesson.id}/exercises`, { exercise_type });
      await call(author, "PATCH", `/admin/exercises/${e.id}`, { title, config });
    };
    let made = 0;
    if (l.cards.length) {
      await add("table", { columns: ["Слово", "Перевод"], rows: l.cards.map((c) => [c.lemma, c.book_ru]), source: src(l.theme) });
      for (const c of l.cards) await add("word_card", { lexeme_id: c.lexeme_id, sense_id: c.sense_id });
      const word = (c) => ({ lexeme_id: c.lexeme_id, sense_id: c.sense_id });
      for (const c of l.cards) { await exercise("type_answer", "Напишите по-крымскотатарски", { direction: "ru_to_kt", word: word(c), answers: [] }); made++; }
      if (l.cards.length >= 3) { await exercise("match", "Соедините слово и перевод", { pairs: l.cards.slice(0, 8).map(word) }); made++; }
    }
    for (const b of l.blocks) {
      if (b.type === "dialogue") await add("dialogue", { turns: b.turns, source: b.source ?? src(l.theme) });
      else await add("example", { items: b.items, source: b.source ?? src(l.theme) });
    }
    for (const [ru, answers] of l.translate ?? []) {
      const e = await call(author, "POST", `/admin/lessons/${lesson.id}/exercises`, { exercise_type: "translate" });
      await call(author, "PATCH", `/admin/exercises/${e.id}`, { title: "Переведите на крымскотатарский",
        config: { direction: "ru_to_kt", source: ru, answers: answers.map(([kind, value, hint]) => ({ kind, value, ...(hint && { hint }) })) } });
      made++;
    }
    await call(author, "POST", `/admin/lessons/${lesson.id}/submit`, { note: `По самоучителю, тема ${l.theme}` });
    ids.push(lesson.id);
    console.log(`«${l.title}»: карточек ${l.cards.length}, упражнений ${made}`);
  }
  // Порядок тем в разделе: Приветствие → Кто это? → Семья → Звуки → Счёт → Вокруг нас.
  const order = ["Приветствие и знакомство", "Кто это? Что это?", "Семья", "Звуки языка", "Счёт", "Вокруг нас"];
  const fresh = (await call(author, "GET", "/admin/course")).levels.find((x) => x.code === "A0").sections.find((s) => s.id === section.id);
  for (const [i, name] of order.entries()) {
    const t = fresh.topics.find((x) => x.title === name);
    if (t) await call(author, "POST", `/admin/course/topics/${t.id}/move`, { section_id: section.id, position: i });
  }
  // Только стенд: проверка и публикация.
  const reviewer = await login("REVIEWER");
  for (const id of ids) await call(reviewer, "POST", `/admin/lessons/${id}/approve`, { note: "Стенд" });
  const owner = await login("OWNER");
  const rel = await call(owner, "POST", "/admin/releases", { note: "Стенд: 10 стартовых уроков по самоучителю С. М. Усеинова" });
  console.log("релиз", rel.version, "уроков", rel.lessons, "задержано", rel.held);
  console.log("\n" + report.join("\n"));
})().catch((e) => { console.error("ОШИБКА:", e.message); process.exitCode = 1; });
