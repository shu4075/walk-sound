"""シミュレーター（にせの歩行者）で研究案D の試行を最後まで通すテスト。

使い方: python3 build.py && python3 test/test_modeD.py [--shots DIR]
"""
import sys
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

FAST = {"calibMs": 3000, "autoEndMs": 2000}
KEYS = ["stepCount", "climbSec", "cadenceMean", "predErrMean", "predErrAbsMean", "soundOffsetMean", "fallbackCount", "endBy"]


def shot(page, name):
    if SHOTS:
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def run_trial(page, cond, weight):
    page.select_option("#cond", cond)
    page.fill("#simCad", "100")
    page.fill("#simSteps", "30")
    page.evaluate("cfg => window.__ws.setConfig(cfg)", FAST)
    page.click("#start")
    page.wait_for_selector("#run:not(.hidden)")
    assert page.is_visible("#tl"), "着地と足音の線を出す"
    page.wait_for_function("window.__ws.mode && window.__ws.mode.phase === 'climb'", timeout=20000)
    page.wait_for_timeout(4000)
    shot(page, f"runD_{cond}")
    page.wait_for_selector("#survey:not(.hidden)", timeout=60000)
    page.click('.q[data-q="borg"] button[data-v="13"]')
    if weight == "NA":
        page.click('.q[data-q="weight"] button[data-v="NA"]')
    else:
        page.eval_on_selector('.q[data-q="weight"] input', "(r, v) => { r.value = v; r.dispatchEvent(new Event('input')); }", weight)
    for i, v in [(3, 6), (4, 6), (5, 4), (6, 5), (7, 4)]:
        page.click(f'.q[data-q="q{i}"] button[data-v="{v}"]')
    assert page.is_enabled("#submit")
    shot(page, f"surveyD_{cond}")
    page.click("#submit")
    page.wait_for_selector("#done:not(.hidden)")
    shot(page, f"doneD_{cond}")
    return page.evaluate("window.__ws.last")


def main():
    assert HTML.exists(), "先に python3 build.py を実行してください"
    errors = []
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_page(viewport={"width": 420, "height": 900})
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.goto(HTML.as_uri() + "?sim=1&mode=D")
        assert page.evaluate("window.__ws.modeId") == "D"
        assert page.is_visible("#dDb") and not page.is_visible("#pattern")
        assert "合成" in page.inner_text("#dSoundInfo")
        page.click("#dTryLight")  # 試し聞きでエラーが出ない
        shot(page, "setupD")

        # 1) ② ふつう（0ms）：足音は着地ぴったり
        rec = run_trial(page, "normal", 70)
        print("trial1", {k: rec[k] for k in KEYS})
        assert rec["mode"] == "D" and rec["tone"] == "normal" and rec["soundSource"] == "合成"
        assert 28 <= rec["stepCount"] <= 31, rec["stepCount"]
        assert abs(rec["soundOffsetMean"]) < 15, rec["soundOffsetMean"]
        assert rec["predErrAbsMean"] < 30, rec["predErrAbsMean"]
        assert rec["fallbackCount"] <= 3, rec["fallbackCount"]
        assert rec["endBy"] == "auto"
        assert rec["borg"] == 13 and rec["weight"] == 70

        # 2) ⑤ 軽い＋早い（−60ms）：足音は着地より約60ms前。体の重さは「答えない」
        page.click("#nextBtn")
        rec2 = run_trial(page, "lightEarly", "NA")
        print("trial2", {k: rec2[k] for k in KEYS})
        assert rec2["tone"] == "light" and rec2["offsetMs"] == -60
        assert abs(rec2["soundOffsetMean"] + 60) < 15, rec2["soundOffsetMean"]
        assert rec2["weight"] == "NA" and rec2["trial"] == 2

        trials_csv = page.evaluate("window.__ws.trialCSV()")
        logs_csv = page.evaluate("window.__ws.logCSV()")
        assert trials_csv.count("\n") == 3, trials_csv
        assert "\nD,P01,1,step," in logs_csv and "\nD,P01,1,cue," in logs_csv
        print("logs rows", logs_csv.count("\n") - 1)

        page.reload()
        assert page.evaluate("window.__ws.modeId") == "D"
        assert page.inner_text("#trialNo") == "3"
        browser.close()

    assert not errors, errors
    print("\nOK: 研究案D の2試行を最後まで通せた")


if __name__ == "__main__":
    main()
