"""シミュレーター（にせの歩行者＋にせ GPS）で研究案C の試行を到着まで通すテスト。

使い方: python3 build.py && python3 test/test_modeC.py [--shots DIR]
"""
import json
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _chrome import launch  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
HTML = ROOT / "dist" / "walk.html"
SHOTS = None
if "--shots" in sys.argv:
    SHOTS = Path(sys.argv[sys.argv.index("--shots") + 1])
    SHOTS.mkdir(parents=True, exist_ok=True)

# テスト用の短いルート：北へ 60m の直線（ふつうの速さ 1.283m/秒 で約 47秒）
LAT0, LON0 = 35.7058, 139.6658
SHORT = {"type": "Feature", "properties": {"name": "テスト用 60m"},
         "geometry": {"type": "LineString", "coordinates": [[LON0, LAT0], [LON0, LAT0 + 60 / 111194.9]]}}
FAST = {"route": SHORT, "calibMs": 15000, "updateMs": 1000, "warnAfterMs": 3000, "marginSec": 3}
KEYS = ["arrivalErrSec", "onTime", "strideCalibM", "naturalCadence", "bpmMin", "bpmMax", "warnCount", "peekCount", "stoppedSec"]


def shot(page, name):
    if SHOTS:
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def run_trial(page, cond, difficulty, follow, during=None):
    page.select_option("#cond", cond)
    page.select_option("#cDifficulty", difficulty)
    page.fill("#cNatSpeed", str(round(110 * 0.7 / 60, 3)))
    page.fill("#simFollow", str(follow))
    page.fill("#simStride", "0.7")
    page.evaluate("cfg => window.__ws.setConfig(cfg)", FAST)
    page.click("#start")
    page.wait_for_selector("#run:not(.hidden)")
    page.wait_for_function("window.__ws.mode && window.__ws.mode.phase === 'guide'", timeout=30000)
    shot(page, f"runC_{cond}")
    if during:
        during(page)
    page.wait_for_selector("#survey:not(.hidden)", timeout=120000)
    for i, v in enumerate([3, 2, 4, 6, 2, 5, 6], start=1):
        page.click(f'.q[data-q="q{i}"] button[data-v="{v}"]')
    assert page.is_enabled("#submit")
    shot(page, f"surveyC_{cond}")
    page.click("#submit")
    page.wait_for_selector("#done:not(.hidden)")
    shot(page, f"doneC_{cond}")
    return page.evaluate("window.__ws.last")


def main():
    assert HTML.exists(), "先に python3 build.py を実行してください"
    errors = []
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_page(viewport={"width": 420, "height": 900})
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.goto(HTML.as_uri() + "?sim=1")
        page.click('#modes button[data-mode="C"]')
        assert page.evaluate("window.__ws.modeId") == "C"
        assert page.is_visible("#cRoute") and not page.is_visible("#max")
        opts = page.eval_on_selector_all("#cRoute option", "os => os.map(o => o.textContent)")
        assert any("仮のルート" in o for o in opts), opts
        shot(page, "setupC")

        # ルートのファイルを読み込める
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "my_course.geojson"
            f.write_text(json.dumps({**SHORT, "properties": {"name": "読み込んだコース"}}), encoding="utf-8")
            page.set_input_files("#cRouteFile", str(f))
            page.wait_for_function("[...document.querySelectorAll('#cRoute option')].some(o => o.textContent.includes('読み込んだコース'))")

        # 1) ③ 音楽で誘導・ややきつい・よくつられる歩行者 → テンポが上限まで上がり、遅れを1回知らせる
        rec = run_trial(page, "music", "tight", 1.0)
        print("trial1", {k: rec[k] for k in KEYS})
        assert rec["mode"] == "C" and rec["difficulty"] == "ややきつい"
        # テストでは最初の1分を15秒に縮めているので、GPS の揺れで ±0.1m くらいずれる（実際は60秒でもっと正確）
        assert abs(rec["strideCalibM"] - 0.7) < 0.16, rec["strideCalibM"]
        assert rec["bpmMax"] > rec["naturalCadence"] * 1.1, rec
        assert rec["bpmMax"] <= rec["naturalCadence"] * 1.15 + 1e-6, rec
        assert rec["warnCount"] == 1, rec
        assert -10 < rec["arrivalErrSec"] < 10, rec["arrivalErrSec"]
        assert rec["arrivedBy"] == "gps"

        # 2) ② 画面で表示・余裕・つられない歩行者。途中でスマホをのぞき（P）、信号待ち（S）をする
        def during(page):
            assert page.is_visible("#runInfo"), "② では画面に残り時間を出す"
            page.keyboard.press("p")
            time.sleep(2.0)
            page.keyboard.press("s")
            time.sleep(1.0)
        page.click("#nextBtn")
        rec2 = run_trial(page, "screen", "easy", 0.0, during)
        print("trial2", {k: rec2[k] for k in KEYS})
        assert rec2["trial"] == 2
        assert rec2["peekCount"] == 1, rec2
        assert rec2["bpmMin"] == "", "② では音楽を鳴らさない"
        assert rec2["arrivalErrSec"] < -30, rec2["arrivalErrSec"]  # 余裕：約1分前に着く
        assert rec2["stoppedSec"] > 3, rec2["stoppedSec"]

        # CSV（研究案C の分だけ）
        trials_csv = page.evaluate("window.__ws.trialCSV()")
        logs_csv = page.evaluate("window.__ws.logCSV()")
        assert trials_csv.count("\n") == 3, trials_csv
        assert trials_csv.startswith("mode,participant,trial,condId")
        for kind in ["sec", "step", "peek", "arrive", "warn"]:
            assert f"\nC,P01,1,{kind}," in logs_csv or f"\nC,P01,2,{kind}," in logs_csv, kind
        print("logs rows", logs_csv.count("\n") - 1)

        # 開き直しても研究案C のまま、記録も残る
        page.reload()
        assert page.evaluate("window.__ws.modeId") == "C"
        assert page.inner_text("#trialNo") == "3"
        browser.close()

    assert not errors, errors
    print("\nOK: 研究案C の2試行を到着まで通せた")


if __name__ == "__main__":
    main()
