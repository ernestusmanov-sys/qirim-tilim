"""Фаза 0: выборка разобранных статей в читаемом виде для проверки владельцем.

Берёт JSON из phase0/parsed/<словарь>/ и печатает статьи «исходник → как разобрано».
Выборка детерминированная: заданные заглавия + каждая N-я статья каждого файла.

Запуск: python tools/phase0/review_sample.py [rus-krt] [--every 900]
Результат: phase0/parsed/<словарь>/REVIEW-SAMPLE.md
"""

import argparse
import json
from pathlib import Path

ROOT = Path(r"D:\новая темка") / "phase0" / "parsed"
PICKED = ["аба", "авуч", "агъач", "агъры", "магистраль", "тавра", "абсолютизм", "тарантул", "сардина", "аннексия", "археологический", "баба", "безразличие", "бережливость", "абсолютный",
          "вал", "девушка", "кабельный", "лад"]


def flags(c):
    out = []
    if c.get("alternative"):
        out.append("вариант через «или»")
    if c.get("attribution"):
        out.append("источник: " + c["attribution"])
    if c.get("usage") == "dialect":
        out.append("диалектное")
    if c.get("usage") == "archaic":
        out.append("устаревшее")
    if c.get("bound_form"):
        out.append("основа для сложных слов («…»)")
    if c.get("subsense"):
        out.append(f"подзначение {c['subsense']})")
    return f" _({'; '.join(out)})_" if out else ""


def accent(text, positions):
    for p in sorted(positions, reverse=True):
        text = text[:p + 1] + "\u0301" + text[p + 1:]
    return text


def render_example(ex):
    refs = "".join(f" ↪ «{r['type']}» **{r['target']}**" for r in ex.get("refs", []))
    if "kt_raw" in ex:                                 # крт.→рус.: крымскотатарский пример + русские переводы
        return f"**{accent(ex['kt'], ex.get('kt_stress_positions', []))}** → {'; '.join(ex['ru'])}{refs}"
    kt = "; ".join(accent(c["text"], c["stress_positions"]) + flags(c) for c in ex.get("kt_candidates", [])) or ex["kt"]
    return f"**{ex['ru']}** → {kt}"


def render(p):
    h = p["headword"]
    title = h["display"] + (f" {h['homonym']}" if h["homonym"] else "")
    L = [f"### {title}", "",
         f"`{p['source_file']}`, {p['location']} · статус разбора: **{p['parse_status']}**"
         + (f" · замечания: {', '.join(p['parse_issues'])}" if p["parse_issues"] else "")
         + (f" · пометки: {', '.join(p['parse_notes'])}" if p.get("parse_notes") else ""), "",
         "> " + (p["headword_raw"] + " " + p["body_raw"])[:700].replace("\n", " "), ""]
    if h.get("forms_raw"):
        L.append(f"- формы/пояснение в заглавии: {h['forms_raw']}")
    if h.get("grammar_raw"):
        L.append(f"- грамматика: {h['grammar_raw']}")
    for s in p["senses"]:
        num = f"{s['number']}. " if s["number"] else ""
        lab = f" _[{', '.join(s['labels'])}]_" if s["labels"] else ""
        L.append(f"- **значение {num or '—'}**{lab}")
        for c in s["translations"]:
            if isinstance(c, str):                     # крт.→рус.: переводы — русские строки
                L.append(f"  - {c}")
            else:
                L.append(f"  - {accent(c['text'], c['stress_positions'])}{flags(c)}")
        for v in s.get("kt_variants", []):
            L.append(f"  - вариант заглавия: {v['text']}{flags(v)}")
        for r in s["refs"]:
            L.append(f"  - ↪ отсылка «{r['type']}» → **{r['target']}**")
        for ex in s["examples"]:
            L.append("  - пример: " + render_example(ex))
        for n in s["notes"]:
            L.append(f"  - пояснение: _{n}_")
    for ph in p["phraseology"]:
        L.append("- фразеология: " + render_example(ph))
    L.append("")
    return L


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dictionary", nargs="?", default="rus-krt")
    ap.add_argument("--every", type=int, default=900)
    a = ap.parse_args()
    folder = ROOT / a.dictionary
    out = [f"# Выборка разобранных статей — {a.dictionary}", "",
           "Сверху каждой статьи — исходный текст, ниже — как его разобрал парсер. "
           "Ударение показано знаком над гласной. Всё это кандидаты со статусом `imported`, "
           "не утверждённые данные.", ""]
    for f in sorted(folder.glob("*.json")):
        data = json.loads(f.read_text(encoding="utf-8"))
        chosen = [p for p in data if p["headword"]["lemma"] in PICKED]
        chosen += data[a.every // 2::a.every]
        seen = set()
        for p in chosen:
            if p["ordinal"] not in seen:
                seen.add(p["ordinal"])
                out += render(p)
    (folder / "REVIEW-SAMPLE.md").write_text("\n".join(out), encoding="utf-8")
    print(folder / "REVIEW-SAMPLE.md", sum(1 for l in out if l.startswith("### ")), "статей")


if __name__ == "__main__":
    main()
