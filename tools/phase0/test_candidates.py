"""Регрессионные проверки разбиения на кандидатов (дефекты из docs/architecture/12-import-stage1.md).

Запуск: py -m pytest tools/phase0/test_candidates.py
"""

from parse_krt_rus import join_clause_tails, labels_ru, ru_translations
from parse_rus_krt import detach_groups, kt_candidates


def texts(raw):
    return [c["text"] for c in kt_candidates([(raw, "")])[0]]


def test_closing_paren_of_optional_part_is_kept():
    # было: «дегиль(де» — терялась закрывающая скобка и пробел
    assert "дегиль (де)" in texts("исе, дегиль (де)")


def test_stray_parens_at_edges_are_dropped():
    assert texts(") еуди, Мусеви") == ["еуди", "Мусеви"]
    assert texts("къалмакъ)") == ["къалмакъ"]


def test_glued_variant_group_is_detached():
    # «ашам(или ашав)» без пробела в источнике — всё равно вариант, а не часть слова
    base, groups = detach_groups("ашам(или ашав)")
    assert base == "ашам" and groups == [(4, "или ашав")]


def test_glued_optional_affix_stays_in_word():
    base, groups = detach_groups("хадимлери(нинъ) агъасы")
    assert base == "хадимлери(нинъ) агъасы" and groups == []


def test_letter_subsenses_are_split():
    cands = kt_candidates([("а) бу онынъ агъасы б) бу онынъ къардашы", "")])[0]
    assert [(c["text"], c.get("subsense")) for c in cands] == [("бу онынъ агъасы", "а"), ("бу онынъ къардашы", "б")]


def test_clause_tail_joins_previous_phrase():
    assert join_clause_tails(["моментально", " не успел рот раскрыть", " как"]) == \
        ["моментально", " не успел рот раскрыть, как"]
    assert join_clause_tails(["открыть дверь", " чтобы проветрить"]) == ["открыть дверь, чтобы проветрить"]


def test_one_word_conjunction_lists_are_not_joined():
    assert join_clause_tails(["словно", " будто", " как"]) == ["словно", " будто", " как"]


def test_example_borrows_closing_paren_set_in_plain_type():
    from parse_krt_rus import borrow_edge_parens
    kt, rest = borrow_edge_parens("онынъ бир бакъышы кифает (или етер", [], [(")... достаточно", "")])
    assert kt == "онынъ бир бакъышы кифает (или етер)" and rest == [("... достаточно", "")]
    kt, _ = borrow_edge_parens("меним) ишим бар", [("; (", "")], [])
    assert kt == "(меним) ишим бар"
    kt, _ = borrow_edge_parens("гумфульдеп тюшмек)", [("2. (то же: ", "")], [])
    assert kt == "гумфульдеп тюшмек"
    kt, _ = borrow_edge_parens("яшлары бурчакъ-бурчакъ акъа (", [], [])
    assert kt == "яшлары бурчакъ-бурчакъ акъа"


# Украинский в пометах (утечка, найденная при проверке админки; 13-stage2-plan.md, «Шаг 3»).
I, N = "I", ""


def test_bilingual_italic_label_keeps_only_russian():
    assert labels_ru([("звукоподр. шуму воды / звуконаслідування шуму води, дзюрчання", I)]) == ["звукоподр. шуму воды"]


def test_ukrainian_label_after_slash_in_plain_text_is_dropped():
    # «вигук переляку…» — без і/ї/є/ґ, украинский его выдаёт только место после « / »
    spans = [("межд. испуга, удивления, страдания", I), (" / ", N), ("вигук переляку, подиву, страждання", I)]
    assert labels_ru(spans) == ["межд. испуга, удивления, страдания"]


def test_label_made_only_of_ukrainian_is_dropped_and_parens_do_not_count():
    assert labels_ru([("наслідування кипіння густої маси", I)]) == []
    assert labels_ru([("і", I)]) == []
    # « / » внутри скобок — не начало украинского: «горл/о» и т. п.
    assert labels_ru([("перен.", I), (" (а/б) ", N), ("разг.", I)]) == ["перен.", "разг."]


def test_translation_segment_with_ukrainian_label_gives_clean_russian():
    spans = [("песенный рефрен / пісенний рефрен", I)]
    labels, ru, _, _ = ru_translations(spans)
    assert labels == ["песенный рефрен"]
    assert all("і" not in x for x in ru + labels)


def test_cleaning_labels_never_removes_the_translation_itself():
    # регрессия: очищенная помета совпала с переводом и вырезала его («агъыз», значение 10)
    spans = [("этн. орнаментальный мотив крт. войлочного ковра / орнаментальний мотив крт. повстяного килима", I)]
    labels, ru, _, _ = ru_translations(spans)
    assert ru == ["этн. орнаментальный мотив крт. войлочного ковра"]
    assert labels == ["этн. орнаментальный мотив крт. войлочного ковра"]


def test_bold_sense_number_is_not_part_of_headword():
    # КРУ 2017: номер первого значения набран жирным и прилипал к заглавию — «аба1 1.»
    from parse_krt_rus import detach_sense_number
    head, body = detach_sense_number([("аба", "B"), ("1", "B"), (" 1.", "B")], [(" ткань", "")])
    assert head == [("аба", "B"), ("1", "B")] and body[0] == ("1.", "")
    head, body = detach_sense_number([("ав", "B"), ("1", "B"), (" ", ""), ("1.", "B")], [(" охота", "")])
    assert head == [("ав", "B"), ("1", "B"), (" ", "")] and body[0] == ("1.", "")
    head, _ = detach_sense_number([("аба", "B"), ("2", "B")], [])     # индекс омонима без точки — остаётся
    assert head == [("аба", "B"), ("2", "B")]
