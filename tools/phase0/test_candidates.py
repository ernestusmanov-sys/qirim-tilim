"""Регрессионные проверки разбиения на кандидатов (дефекты из docs/architecture/12-import-stage1.md).

Запуск: py -m pytest tools/phase0/test_candidates.py
"""

from parse_krt_rus import join_clause_tails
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
