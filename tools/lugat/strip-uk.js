// Украинский текст в статьях КРУ («рус. / укр.; …») — убрать (владелец 2026-10-19: «удали украинский язык
// везде. Он обычно после / и до ;»). То же правило, что в Lügat (sync/qirim_compare.py, strip_ukrainian):
// кусок от « / » до «;», «~», «:», номера значения, «<>», «ср.»/«см.»; если в нём есть не украинское (ы, э, ъ,
// ё, «или»), удаляется только часть до последнего слова с і, ї, є, ґ, ’ (в источнике «;» иногда пропущен и
// дальше сразу пример). «кеми/кеме», «-аджагъы /-еджеги» (без пробела после «/») не трогаются.
const CHUNK = /[  ]+\/(?=[  ;]|$)([\s\S]*?)(?=;|~|:|\s\d{1,2}\.\s|\s<>|(?:ср|см)\.|$)/g;
const NOT_UK = /[ыэъёЫЭЪЁ]|(?<![а-яіїєґ])или(?![а-яіїєґ])/;
const UK_WORD = /[^\s]*[іїєґІЇЄҐ’'][^\s]*/g;

function stripUk(text) {
  if (!text || !text.includes("/")) return text;
  const out = text.replace(CHUNK, (all, chunk) => {
    if (!NOT_UK.test(chunk)) return " ";
    let last = null;
    for (const m of chunk.matchAll(UK_WORD)) last = m;
    if (!last) return all;
    const rest = chunk.slice(last.index + last[0].length);
    return rest.replace(/^[ ,]+/, "").trim() ? " " + rest.replace(/^[ ,]+/, "") : "";
  });
  return out.replace(/[  ]{2,}/g, " ").replace(/[  ]+([;:])/g, "$1").trim();
}

module.exports = { stripUk };
