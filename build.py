"""src/ をまとめて dist/walk.html（配布用）を作る。

使い方: python3 build.py
"""
from pathlib import Path

ROOT = Path(__file__).parent
ORDER = ["gait.js", "tempo.js", "beat.js", "log.js", "latency.js", "modeA.js", "sim.js", "appA.js", "app.js"]


def build() -> Path:
    tpl = (ROOT / "src" / "index.template.html").read_text(encoding="utf-8")
    parts = []
    for name in ORDER:
        code = (ROOT / "src" / name).read_text(encoding="utf-8")
        parts.append(f"// ===== {name} =====\n{code}")
    js = "\n".join(parts).replace("</script", "<\\/script")
    html = tpl.replace("/*SCRIPTS*/", js)
    out = ROOT / "dist" / "walk.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8")
    # GitHub Pages でそのまま開けるように index.html も作る
    (out.parent / "index.html").write_text(html, encoding="utf-8")
    return out


if __name__ == "__main__":
    p = build()
    print(f"built {p} ({p.stat().st_size // 1024} KB)")
