"""シミュレーター（自動で歩くにせの歩行者）で研究案Aの1試行を最後まで通すテスト。

使い方: python3 build.py && python3 test/test_modeA.py [--shots DIR]
"""
import sys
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


def shot(page, name):
    if SHOTS:
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=True)


def run_trial(page, cond_id, follow, cfg, cue="music"):
    page.select_option("#cond", cond_id)
    page.select_option("#aCue", cue)
    page.fill("#simFollow", str(follow))
    page.evaluate("cfg => window.__ws.setConfig(cfg)", cfg)
    page.click("#start")
    page.wait_for_selector("#run:not(.hidden)")
    # 同期まで進んだら「気づいた」を1回押す（ランプ中に押したいので少し待つ）
    page.wait_for_function("window.__ws.mode && window.__ws.mode.phase === 'ramp'", timeout=60000)
    time.sleep(1.0)
    page.keyboard.press("n")
    shot(page, f"run_{cond_id}")
    page.wait_for_selector("#survey:not(.hidden)", timeout=120000)
    shot(page, "survey_empty")
    # アンケート：はい → 上がった、残りは 5,3,6,2
    page.click('.q[data-q="q1"] button[data-v="はい"]')
    page.click('.q[data-q="q1dir"] button[data-v="上がった"]')
    for qid, v in [("q2", 5), ("q3", 3), ("q4", 6), ("q5", 2), ("q6", 5)]:
        page.click(f'.q[data-q="{qid}"] button[data-v="{v}"]')
    # q7（足音は自分の足音に聞こえたか）は、足音で誘導した試行だけ
    has_q7 = page.locator('.q[data-q="q7"]').count() > 0
    assert has_q7 == (cue != "music"), (cue, has_q7)
    if has_q7:
        page.click('.q[data-q="q7"] button[data-v="6"]')
    assert page.is_enabled("#submit")
    shot(page, "survey_filled")
    page.click("#submit")
    page.wait_for_selector("#done:not(.hidden)")
    shot(page, f"done_{cond_id}")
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
        shot(page, "setup")

        fast = {"calibMs": 3000, "syncMs": 6000, "rampMaxMs": 8000, "holdMs": 5000, "baseWindowMs": 4000}

        # 1) よくつられる歩行者・上げる（8秒で +8%）→ ついてきた割合が大きい
        rec = run_trial(page, "up2", 1.0, {**fast, "cond": {"rate": 60}})
        print("trial1", {k: rec[k] for k in ["baseBpm", "tempoChangePct", "cadenceChangePct", "followRatio", "syncR", "noticeCount"]})
        assert 95 < rec["baseBpm"] < 125, rec["baseBpm"]
        assert 7 < rec["tempoChangePct"] < 9, rec["tempoChangePct"]
        assert rec["followRatio"] > 0.4, rec["followRatio"]
        assert rec["syncR"] > 0.8, rec["syncR"]
        assert rec["noticeCount"] == 1 and rec["firstNoticePhase"] == "ramp"
        assert rec["q1"] == "はい" and rec["q1dir"] == "上がった" and rec["q2"] == 5

        # 2) つられない歩行者・下げる → ついてきた割合が小さい
        page.click("#nextBtn")
        rec2 = run_trial(page, "dn2", 0.0, {**fast, "cond": {"rate": 60}})
        print("trial2", {k: rec2[k] for k in ["baseBpm", "tempoChangePct", "cadenceChangePct", "followRatio", "trial"]})
        assert -9 < rec2["tempoChangePct"] < -7, rec2["tempoChangePct"]
        assert abs(rec2["followRatio"]) < 0.35, rec2["followRatio"]
        assert rec2["trial"] == 2

        # 3) 自分の足音で誘導・よくつられる歩行者 → 音楽と同じように歩調がついてくる
        page.click("#nextBtn")
        rec3 = run_trial(page, "up2", 1.0, {**fast, "cond": {"rate": 60}}, cue="steps")
        print("trial3", {k: rec3[k] for k in ["cue", "baseBpm", "tempoChangePct", "followRatio", "syncR", "q7", "soundSource"]})
        assert rec3["cue"] == "自分の足音" and rec3["q7"] == 6 and rec3["pattern"] == ""
        assert rec3["soundSource"] == "合成"
        assert rec3["syncR"] > 0.8, rec3["syncR"]
        assert rec3["followRatio"] > 0.4, rec3["followRatio"]
        assert rec["cue"] == "音楽" and rec["q6"] == 5
        assert rec["gps"] == 0

        # 4) GPS で歩く速さ：よくつられる歩行者（歩幅は一定）→ 速さは歩調と同じだけ上がり、歩幅は変わらない
        page.click("#nextBtn")
        page.check("#aGps")
        page.fill("#simStride", "0.75")
        page.fill("#max", "15")
        rec4 = run_trial(page, "up2", 1.0, {**fast, "syncMs": 30000, "rampMaxMs": 10000, "holdMs": 30000, "cond": {"rate": 120}})
        keys = ["cadenceChangePct", "syncSpeed", "holdSpeed", "speedChangePct", "syncStride", "holdStride", "strideChangePct", "gpsFixes"]
        print("trial4", {k: rec4[k] for k in keys})
        assert rec4["gps"] == 1 and rec4["gpsFixes"] > 30
        assert 0.6 < rec4["syncSpeed"] < 1.8 and 0.55 < rec4["syncStride"] < 0.95, rec4
        assert rec4["cadenceChangePct"] > 8, rec4["cadenceChangePct"]
        assert abs(rec4["speedChangePct"] - rec4["cadenceChangePct"]) < 12, rec4  # にせ GPS は ±3m 揺れる。30秒の区間だと速さに ±5% くらいの誤差
        assert abs(rec4["strideChangePct"]) < 12, rec4["strideChangePct"]

        # CSV
        trials_csv = page.evaluate("window.__ws.trialCSV()")
        logs_csv = page.evaluate("window.__ws.logCSV()")
        assert trials_csv.count("\n") == 5, trials_csv  # 見出し＋4行
        assert "notice" in logs_csv and "step" in logs_csv and "beat" in logs_csv and ",gps," in logs_csv
        print("logs rows", logs_csv.count("\n") - 1)

        # ページを開き直しても記録が残っている
        page.reload()
        assert page.evaluate("window.__ws.data().trials.length") == 4
        assert page.inner_text("#trialNo") == "5"
        browser.close()

    assert not errors, errors
    print("\nOK: 研究案A の4試行（音楽2・足音1・GPS 1）を最後まで通せた")


if __name__ == "__main__":
    main()
