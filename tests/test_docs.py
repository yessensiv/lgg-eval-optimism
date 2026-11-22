import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis."


def test_make_targets_have_matching_readme_commands():
    recipes = {}
    target = None
    for line in (ROOT / "Makefile").read_text(encoding="utf-8").splitlines():
        rule = re.fullmatch(r"([\w-]+):[^=]*", line)
        if rule:
            target = rule[1]
            recipes[target] = []
        elif line.startswith("\t") and target:
            command = line.strip().replace("$(PYTHON)", "python")
            recipes[target].append(command)

    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    rows = re.findall(r"^\|\s*`make ([\w-]+)`\s*\|([^|]+)\|", readme, re.MULTILINE)
    assert len(rows) == len(dict(rows)), "A Make target has duplicate README rows"
    documented = {name: re.findall(r"`([^`]+)`", cell) for name, cell in rows}
    assert recipes, "No executable targets found in the Makefile"
    assert documented == recipes
    for name, commands in recipes.items():
        assert commands and all(command.startswith("python -m ") for command in commands), name


def test_exact_disclaimer_in_readme_and_visible_dashboard_banner():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    page = (ROOT / "frontend" / "app" / "page.jsx").read_text(encoding="utf-8")
    assert DISCLAIMER in readme
    assert DISCLAIMER in page
    banner = re.search(r'<aside\b[^>]*className="disclaimer-banner"[^>]*>(.*?)</aside>', page, re.S)
    assert banner, "The dashboard must render a disclaimer banner"
    if DISCLAIMER not in banner[1]:
        # Resolve an actual JSX text binding so an unused constant cannot satisfy the contract.
        bindings = re.findall(r"\{\s*(\w+)\s*\}", banner[1])
        assert any(re.search(
            rf"\bconst\s+{name}\s*=\s*[\"']{re.escape(DISCLAIMER)}[\"']", page
        ) for name in bindings)
