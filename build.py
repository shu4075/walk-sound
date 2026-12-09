"""src/ をまとめて dist/walk.html（配布用）を作る。

使い方: python3 build.py

- src/ の JS を ORDER の順につなげる。新しいファイルは ORDER に足す。
- routes/*.geojson（研究案C のルート）と assets/steps/*.wav など（研究案D の足音）は、
  HTML の中に埋め込む（window.WS_ROUTES・window.WS_STEP_SOUNDS）。HTML 1つで動くようにするため。
"""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).parent
ORDER = [
    "gait.js", "tempo.js", "beat.js", "log.js", "latency.js",
    "route.js", "pace.js", "stepsound.js",
    "modeA.js", "modeC.js", "modeD.js",
    "sim.js",
    "appA.js", "appC.js", "appD.js", "appT.js",
    "app.js",
]
SOUND_TYPES = {".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg"}


def data_js() -> str:
    """ルートと足音の素材を JS の中に入れる"""
    routes = []
    for p in sorted((ROOT / "routes").glob("*.geojson")):
        text = p.read_text(encoding="utf-8")
        json.loads(text)  # 壊れた GeoJSON ならここで止まる
        routes.append({"file": p.name, "geojson": text})
    sounds = []
    steps = ROOT / "assets" / "steps"
    if steps.exists():
        for p in sorted(steps.iterdir()):
            mime = SOUND_TYPES.get(p.suffix.lower())
            if mime:
                b64 = base64.b64encode(p.read_bytes()).decode("ascii")
                sounds.append({"file": p.name, "url": f"data:{mime};base64,{b64}"})
    return (
        "(function (root) {\n"
        f"  root.WS_ROUTES = {json.dumps(routes, ensure_ascii=False)};\n"
        f"  root.WS_STEP_SOUNDS = {json.dumps(sounds)};\n"
        "})(this);"
    )


def build() -> Path:
    tpl = (ROOT / "src" / "index.template.html").read_text(encoding="utf-8")
    parts = [f"// ===== routes・assets（build.py が作る） =====\n{data_js()}"]
    for name in ORDER:
        code = (ROOT / "src" / name).read_text(encoding="utf-8")
        parts.append(f"// ===== {name} =====\n{code}")
    js = "\n".join(parts).replace("</script", "<\\/script")
    html = tpl.replace("/*SCRIPTS*/", js)
    out = ROOT / "dist" / "walk.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8", newline="\n")
    # GitHub Pages でそのまま開けるように index.html も作る
    (out.parent / "index.html").write_text(html, encoding="utf-8", newline="\n")
    return out


if __name__ == "__main__":
    p = build()
    print(f"built {p} ({p.stat().st_size // 1024} KB)")
