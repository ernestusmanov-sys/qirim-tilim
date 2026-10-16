"""Проверки правил загрузки, которые не требуют базы."""

from qirim_import.load_phase0 import LIST_NUMBER, Rows, balanced, phrase_key
from qirim_import.sources import classify


def test_phrase_key_ignores_stress_markers_and_punctuation():
    assert phrase_key("агъыз (или авыз) ачмакъ") == phrase_key("агъыз (я да авыз) ачмакъ")
    assert phrase_key("агъы́з") == phrase_key("агъыз")


def test_balanced():
    assert balanced("дегиль (де)")
    assert not balanced("дегиль(де")
    assert not balanced("бирине) ярдым")


def test_list_number_is_stripped_only_at_start():
    assert LIST_NUMBER.sub("", "114. Агъыз арап") == "Агъыз арап"
    assert LIST_NUMBER.sub("", "1) рот") == "рот"
    assert LIST_NUMBER.sub("", "1944 сенеси") == "1944 сенеси"


def test_candidate_flags_unbalanced_parens_and_maps_authority():
    rows = Rows({"К.к.": "kk-id"})
    rows.candidate("sense", "алтун (диал.", "kt", "variant", attribution="Codex Cumanicus", entry_id="entry")
    cand = rows.data["src.lexeme_candidates"][0]
    assert cand[2] == "алтун (диал." and cand[8] == "kk-id"
    assert rows.issue_counter["candidate_unbalanced_parens"] == 1


def test_empty_candidate_is_skipped():
    rows = Rows({})
    rows.candidate("sense", "  12. ", "kt", "translation")
    assert rows.data["src.lexeme_candidates"] == []


def test_classify_follows_owner_editions():
    assert classify("rus-krt", "А.docx").role == "comparison"            # 2014 — сверка с 2026-10-16
    assert classify("rus-krt", "1 том (АБВГД).docx").role == "comparison"
    assert classify("rus-krt-2015", "А.docx").role == "primary"
    assert classify("rus-krt-2015", "Е е Ё ё.docx").covers == "Е, Ё"
    assert classify("rus-krt-2015", "З з.docx").role == "comparison"
    assert classify("rus-krt-2015-perer", "Зз - в печать.docx").parsed == ["rus-krt/2015/Зз - в печать.json"]
    assert classify("lessons-1-99", "Фраз сл копия.docx").source == "phraseology"
    assert classify("phraseology", "рус-крт-укр фраз-1.docx").role == "comparison"
    assert classify("phraseology", "крт-рус-укр фраз-2.docx").parsed == []
    assert classify("lessons-1-99", "Урок 75.docx").role == "comparison"
    assert classify("lessons-1-99", "Объявление в 2 газеты.docx") is None


def test_previous_kru_edition_fills_only_missing_headwords():
    # Решение 2026-10-16: основа — «от Эрнеса»; из предыдущей редакции — только то, чего нет в основной.
    from qirim_import.load_phase0 import head_key, load_kt_ru_dictionary

    def entry(lemma):
        return {"headword_raw": lemma, "body_raw": "", "headword_spans": [], "body_spans": [], "parse_status": "auto_parsed",
                "parse_issues": [], "parse_notes": [], "location": "абзац 1", "senses": [], "phraseology": [],
                "headword": {"lemma": lemma, "homonym": None, "stress_positions": []}}
    assert head_key(entry("батма́къ1")) == head_key(entry("батмакъ")) == "батмакъ"
    rows = Rows({})
    n = load_kt_ru_dictionary(rows, "batch", [entry("батмакъ2"), entry("савлукъ")], primary_keys={"батмакъ"})
    assert n == 1
    e = rows.data["src.source_entries"][0]
    assert e[3] == "савлукъ" and e[7] == "needs_review" and "only_in_previous_edition" in e[13].obj


def test_terminology_2014_is_primary():
    assert classify("terminology-2014", "т.docx").parsed == ["terminology/т.json"]
    assert classify("terminology", "т.docx").role == "comparison"


def test_kru_editions_roles():
    assert classify("krt-rus-ukr-2017", "КРУ - Ч+.docx").role == "primary"
    assert classify("krt-rus-ukr-2017", "КРУ - Ч+.docx").covers == "Ч"
    assert classify("krt-rus-ukr-2017-prev", "КРУ - А.docx").role == "comparison"
    assert classify("krt-rus-ukr", "1 часть.docx").parsed == []
