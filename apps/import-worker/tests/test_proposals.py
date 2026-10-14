"""Правила генератора предложений (без базы)."""

from qirim_import.proposals import Attestation, build, flag_suspicious_text, kt_key, pair_translation, ru_norm


def att(src, kind, ru=None, entry="e1", text="агъыз", status="auto_parsed", location="абзац 1"):
    return Attestation(candidate="c-" + src + (ru or ""), text=text, kind=kind, usage=None, entry=entry,
                       location=location, status=status, src=src, ru=ru, sense=None, labels=[])


KRT = {"headword": {"lemma": "агъыз", "homonym": None, "grammar_raw": "агъзы", "stress_positions": []},
       "senses": [{"number": None, "translations": ["1. рот", "уста"], "labels": [],
                   "kt_variants": [{"text": "авыз", "usage": "dialect"}]},
                  {"number": 2, "translations": ["дуло", "жерло"], "labels": [], "kt_variants": []},
                  {"number": 7, "translations": ["жерло"], "labels": [], "kt_variants": []}]}


def test_normalization():
    assert kt_key("Агъы́з ") == "агъыз"
    assert ru_norm("горл/о") == "горло"
    assert ru_norm("вход 1.") == "вход"
    assert ru_norm("1. рот") == "рот"
    assert ru_norm("перен. горло") == "горло"


def test_skeleton_from_krt_and_attestations_by_russian_word():
    atts = [att("KR", "headword", entry="kr"), att("RK", "translation", "рот", entry="rk1"),
            att("RK", "translation", "дуло 1", entry="rk2"), att("RK", "translation", "ротовой", entry="rk3")]
    g = build("агъыз", atts, {"kr": KRT}, {})
    assert g["tier"] == "A" and g["lexeme_kind"] == "word"
    senses = g["proposal"]["lexemes"][0]["senses"]
    assert senses[0]["ru"] == ["рот", "уста"]                       # номер «1.» отрезан
    assert [a["ru"] for a in senses[0]["attestations"]] == ["рот"]
    assert [a["ru"] for a in senses[1]["attestations"]] == ["дуло 1"]
    assert [a["ru"] for a in g["proposal"]["unmapped"]] == ["ротовой"]
    assert g["confirmed_senses"] == 2 and g["total_senses"] == 3
    assert "duplicate_sense" in g["issues"] and "unmapped_attestations" in g["issues"]
    assert g["proposal"]["lexemes"][0]["variants"] == [{"text": "авыз", "usage": "dialect"}]


def test_krt_only_is_tier_b_and_clean():
    krt = {"headword": {"lemma": "агъланмакъ"}, "senses": [{"translations": ["сетовать"], "kt_variants": []}]}
    g = build("агъланмакъ", [att("KR", "headword", entry="kr", text="агъланмакъ")], {"kr": krt}, {})
    assert g["tier"] == "B" and g["issues"] == [] and g["status"] == "pending"


def test_without_krt_entry_no_new_senses_are_invented():
    g = build("агъзаки", [att("RK", "translation", "устный", text="агъзаки"),
                          att("TS", "translation", "вербальный", entry="ts", text="агъзаки")], {}, {})
    assert g["tier"] == "C" and g["proposal"]["lexemes"] == [] and "no_skeleton" in g["issues"]


def test_single_source_multiword_is_translation_only():
    g = build("балта агъзы", [att("RK", "translation", "лезвие", text="балта агъзы")], {}, {})
    assert g["tier"] == "E" and g["status"] == "translation_only"


def test_homonyms_are_never_clean():
    a1 = {"headword": {"lemma": "агъа", "homonym": "1"}, "senses": [{"translations": ["брат"], "kt_variants": []}]}
    a2 = {"headword": {"lemma": "агъа", "homonym": "2"}, "senses": [{"translations": ["господин"], "kt_variants": []}]}
    g = build("агъа", [att("KR", "headword", entry="a1", text="агъа"), att("KR", "headword", entry="a2", text="агъа")],
              {"a1": a1, "a2": a2}, {})
    assert g["homonyms"] == 2 and "homonyms" in g["issues"]


def test_lesson_pair_translation():
    assert pair_translation([{"kt": "агъыз", "ru": "рот"}, {"kt": "бурун", "ru": "нос"}], "агъыз") == "рот"
    assert pair_translation([{"kt": ["Мераба"], "ru": "Привет"}], "мераба") == "Привет"


def _krt(labels, translations=("рефрен",)):
    return {"headword": {"lemma": "алай", "homonym": None, "grammar_raw": None, "stress_positions": []},
            "senses": [{"number": None, "translations": list(translations), "labels": labels, "kt_variants": []}]}


def _group(krt):
    return flag_suspicious_text(build("алай", [att("KR", "headword", entry="kr", text="алай")], {"kr": krt}, {}))


def test_ukrainian_in_labels_makes_group_unclean_without_changing_text():
    g = _group(_krt(["песенный рефрен / пісенний рефрен"]))
    assert g["issues"] == ["label_ukrainian"]
    assert g["proposal"]["lexemes"][0]["senses"][0]["labels"] == ["песенный рефрен / пісенний рефрен"]   # не правим
    # отдельная украинская помета без « / » и украинский без особых букв, но через « / »
    assert _group(_krt(["наслідування кипіння густої маси"]))["issues"] == ["label_ukrainian"]
    assert _group(_krt(["сорт груш / сорт груш"]))["issues"] == ["label_ukrainian"]


def test_long_label_is_flagged_for_the_card():
    long_ru = "крылатый конь, который согласно мусульманской легенде перенёс Мухаммеда из Мекки"
    assert _group(_krt([long_ru]))["issues"] == ["long_label"]
    both = _group(_krt(["этн. орнаментальный мотив крт. войлочного ковра / орнаментальний мотив крт. повстяного килима"]))
    assert both["issues"] == ["label_ukrainian", "long_label"]


def test_ukrainian_letter_in_translation_is_flagged_but_ordinary_labels_are_clean():
    assert _group(_krt([], ["ставить точку на «і»"]))["issues"] == ["translation_ukrainian"]
    assert _group(_krt(["уст.", "перен."], ["рефрен"]))["issues"] == []
