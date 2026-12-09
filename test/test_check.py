"""測定の確認モード：にせの加速度（本物と同じ着地の見つけ方を通る）で歩数が合うかを確かめるテスト。

使い方: python3 build.py && python3 test/test_check.py [--shots DIR]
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


def shot(page, name):
    if SHOTS:
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def main():
    assert HTML.exists(), "先に python3 build.py を実行してください"
    errors = []
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_page(viewport={"width": 420, "height": 900})
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.goto(HTML.as_uri() + "?sim=1&mode=T")
        assert page.evaluate("window.__ws.modeId") == "T"
        page.select_option("#cond", "arm")
        page.fill("#simCad", "110")
        page.click("#start")
        page.wait_for_selector("#run:not(.hidden)")
        assert page.is_visible("#tl")
        page.wait_for_timeout(15000)  # 15秒歩く
        shot(page, "runT")
        page.click("#finishBtn")
        page.wait_for_selector("#survey:not(.hidden)")
        true_steps = page.evaluate("window.__ws.run.record({}).simTrueSteps")
        found = page.evaluate("window.__ws.run.record({}).stepCount")
        print("本当の歩数", true_steps, "見つけた歩数", found)
        page.fill('.q[data-q="manualCount"] input', str(true_steps))
        page.click('.q[data-q="beepSync"] button[data-v="6"]')
        page.click('.q[data-q="beepLate"] button[data-v="2"]')
        assert page.is_enabled("#submit")
        page.click("#submit")
        page.wait_for_selector("#done:not(.hidden)")
        shot(page, "doneT")
        rec = page.evaluate("window.__ws.last")
        print({k: rec[k] for k in ["stepCount", "manualCount", "countErrPct", "cadenceMedian", "intervalCvPct", "sampleHz", "condLabel"]})
        assert 25 <= true_steps <= 30, true_steps
        assert abs(rec["stepCount"] - true_steps) <= 2, (rec["stepCount"], true_steps)
        assert abs(rec["countErrPct"]) < 8, rec["countErrPct"]
        assert abs(rec["cadenceMedian"] - 110) < 3, rec["cadenceMedian"]
        assert rec["sampleHz"] > 40, rec["sampleHz"]
        assert rec["condLabel"] == "腕バンド"
        logs = page.evaluate("window.__ws.logCSV()")
        assert logs.startswith("mode,participant,trial,type,t,interval")
        n_acc = logs.count("\nT,P01,1,acc,")
        n_step = logs.count("\nT,P01,1,step,")
        print("加速度の行", n_acc, "着地の行", n_step)
        assert n_acc > 600 and n_step == rec["stepCount"]

        # 「答えない」でも保存できる
        page.click("#nextBtn")
        page.uncheck("#tBeep")
        page.click("#start")
        page.wait_for_timeout(3000)
        page.keyboard.press("e")
        page.wait_for_selector("#survey:not(.hidden)")
        assert page.locator('.q[data-q="beepSync"]').count() == 0
        page.click('.q[data-q="manualCount"] button[data-v="NA"]')
        page.click("#submit")
        page.wait_for_selector("#done:not(.hidden)")
        assert page.evaluate("window.__ws.last.countErrPct") == ""
        browser.close()

    assert not errors, errors
    print("\nOK: 測定の確認モードで、にせの加速度から歩数を数えられた")


if __name__ == "__main__":
    main()
