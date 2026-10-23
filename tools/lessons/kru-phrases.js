// Фразы для урока из статей КРУ (владелец 2026-10-19: в конце урока — «показываем фразы со словами»).
//
// В статье пример — одной строкой: «саат модели модель часов» = «саат модели» — «модель часов». Граница
// крымскотатарской и русской части ищется по словарю самого КРУ: слово крымскотатарское, если в нём
// есть къ/гъ/нъ/дж или оно (или его основа) — заглавие КРУ и не встречается в русских переводах; русское —
// если встречается в русских переводах и не заглавие. Фраза годится, если в крымскотатарской части есть
// форма слова урока, частей 2–6 слов и 1–8 слов, без пометок «перен.», «посл.», «погов.» (пословицы
// в первые уроки не берём) и без скобочных вставок посередине.
const KT_MARK = /къ|гъ|нъ|дж/;
const SKIP = /(^|\s)(перен|посл|погов|бран|груб|прост|ирон|шутл|диал|уст|разг|бот|зоол|анат|мед|лингв|линг|грам|тех|хим|физ|мат|муз|воен|юр|спорт|геогр|ист|рел|полит|экон|спец)\./;
const RU_END = /(ая|яя|ое|ее|ые|ие|ий|ый|ого|его|ому|ему|ую|юю|ть|ться|тся|или|ала|ило|ают|яют|ует|ешь|ость|ение|ание|ство|ский|ская|ское|ские|ами|ями|ов|ев)$/;
// Русские служебные слова, которые совпадают с заглавиями КРУ («у», «до», «я», «о», «не»…): на стыке частей
// такое слово начинает русскую часть.
const RU_STOP = new Set("а без бы в во вас вам вы да для до его её ей ему ещё же за и из их к ко ли меня мне мной мы на над нам нас не ни но о об он она они оно от по под при про с сам сама сами само со та так те то тот ты у уже я".split(" "));
const AFFIX = /^(лар|лер|ым|им|ум|юм|м|ынъ|инъ|унъ|юнъ|нъ|ы|и|у|ю|сы|си|ымыз|имиз|ынъыз|инъиз|нынъ|нинъ|гъа|ге|къа|ке|на|не|а|е|я|ны|ни|да|де|та|те|нда|нде|дан|ден|тан|тен|ндан|нден|нен|ды|ди|ты|ти|ду|дю|ту|тю|й|ар|ер|ыр|ир|р|джакъ|джек|гъан|ген|къан|кен|ма|ме|ып|ип|са|се|сын|син|мыз|миз|сынъ|синъ|мы|ми|дыр|дир|тыр|тир|джы|джи|чы|чи|лыкъ|лик|лы|ли|сыз|сиз)+$/;

function makeClassifier(entries) {
  const kt = new Set(), ruCount = new Map();
  for (const e of entries) {
    const l = e.lemma.toLowerCase();
    if (!/\s/.test(l)) kt.add(l);
    kt.add(l.replace(/(макъ|мек)$/, ""));
    for (const s of e.senses) for (const t of s.translations) for (const w of t.text.toLowerCase().match(/[а-яё]+/g) ?? []) ruCount.set(w, (ruCount.get(w) ?? 0) + 1);
  }
  // В переводах КРУ попадаются крымскотатарские слова («олып», «парчасы»): редкое (меньше трёх раз) слово
  // переводов, похожее на крымскотатарскую форму (основа КРУ от 2 букв + аффиксы), русским не считаем.
  const ktForm = (w, min) => { for (let i = w.length - 1; i >= min; i--) if (kt.has(w.slice(0, i)) && AFFIX.test(w.slice(i))) return true; return false; };
  const ru = new Set([...ruCount].filter(([w, n]) => n >= 3 || !ktForm(w, 2)).map(([w]) => w));
  const ktLike = (w) => {
    if (!w) return false;
    if (KT_MARK.test(w)) return true;
    if (ru.has(w) && !kt.has(w)) return false;
    if (kt.has(w)) return true;
    if (RU_END.test(w)) return false;            // «питьевая», «наступили» — русские окончания
    // форма: заглавие КРУ (от 3 букв) + цепочка аффиксов
    for (let i = w.length - 1; i >= 3; i--) if (kt.has(w.slice(0, i)) && AFFIX.test(w.slice(i))) return true;
    return false;
  };
  const ruLike = (w) => ru.has(w) && !KT_MARK.test(w) && !kt.has(w);
  // заимствование: и заглавие КРУ, и частое слово русских переводов («образ», «муфлон»)
  const loan = (w) => kt.has(w) && (ruCount.get(w) ?? 0) >= 5 && !KT_MARK.test(w);
  return { ktLike, ruLike, loan };
}

/** Фразы «kt — ru» из текста статьи с формами слова lemma. */
function phrasesFrom(body, lemma, cls, max = 3) {
  const stem = lemma.toLowerCase().replace(/(макъ|мек)$/, "");
  const out = [];
  for (const raw of String(body ?? "").split(";")) {
    const seg = raw.replace(/^\s*(\d{1,2}\.|<>|[а-д]\))\s*/, "").trim();
    if (!seg || SKIP.test(seg) || /[«»"“”„]/.test(seg) || seg.length > 90) continue;
    const words = seg.split(/\s+/);
    // граница: крымскотатарская часть — слова подряд с начала; русская — остальное, в ней нет крымскотатарских
    // слов и есть хотя бы одно слово из русских переводов КРУ
    const norm = (x) => x.toLowerCase().replace(/[^а-яёъь-]/g, "");
    let cut = 0;
    while (cut < words.length && (cls.ktLike(norm(words[cut])) || /^[(),–-]+$/.test(words[cut]))) cut++;
    // Русское служебное слово на стыке уходит в русскую часть: «оларда у них» → «оларда» — «у них», «шимдиге къадар
    // до сих пор» → «шимдиге къадар» — «до сих пор». Слово со знаком в конце («не о?») — конец крымскотатарской фразы.
    while (cut > 0 && cut < words.length && !/[?!.,:]$/.test(words[cut - 1])
      && (RU_STOP.has(norm(words[cut - 1])) || (cls.loan(norm(words[cut - 1])) && cls.ruLike(norm(words[cut]))))) cut--;
    const rest = words.slice(cut).map(norm).filter(Boolean);
    if (!rest.length || rest.some((x) => cls.ktLike(x) && !RU_STOP.has(x)) || !rest.some((x) => cls.ruLike(x))) continue;
    // первое слово русской части должно быть узнаваемо русским — иначе граница не найдена («эки адам олып вдвоём»:
    // «олып» не узнано, и фраза делилась бы как «эки адам» — «олып вдвоём»)
    if (!cls.ruLike(rest[0]) && !RU_STOP.has(rest[0]) && !RU_END.test(rest[0])) continue;
    if (cut < 2 || cut > 6) continue;
    const kt = words.slice(0, cut).join(" ").replace(/[,:]$/, "");
    const ru = words.slice(cut).join(" ").replace(/[.;,]$/, "").trim();
    const ktWords = kt.toLowerCase().split(/\s+/);
    if (ktWords.some((w) => /^[а-яё]{2,6}\.$/.test(w))) continue;   // помета «астр.», «бот.» в конце
    if (!ktWords.every((w) => cls.ktLike(w.replace(/[^а-яёъь-]/g, "")) || /^[(),-]+$/.test(w))) continue;
    if (!ktWords.some((w) => w.replace(/[^а-яёъь-]/g, "").startsWith(stem.length >= 3 ? stem : lemma.toLowerCase()))) continue;
    const bal = (s) => (s.match(/\(/g) ?? []).length === (s.match(/\)/g) ?? []).length;
    if (ru.split(/\s+/).length > 8 || /[()]/.test(kt) || !ru || !bal(ru) || /^\(/.test(ru)) continue;
    out.push({ kt, ru });
    if (out.length >= max) break;
  }
  return out;
}

module.exports = { makeClassifier, phrasesFrom };
