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
    assert classify("rus-krt", "А.docx").role == "primary"
    assert classify("rus-krt", "1 том (АБВГД).docx").role == "comparison"
    assert classify("lessons-1-99", "Фраз сл копия.docx").source == "phraseology"
    assert classify("phraseology", "рус-крт-укр фраз-1.docx").role == "comparison"
    assert classify("phraseology", "крт-рус-укр фраз-2.docx").parsed == []
    assert classify("lessons-1-99", "Урок 75.docx").role == "comparison"
    assert classify("lessons-1-99", "Объявление в 2 газеты.docx") is None
