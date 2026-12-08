"""Playwright で使う Chrome の場所を探す（Mac・Windows・Linux）。

環境変数 CHROME_PATH があればそれを使う。見つからなければ None（Playwright 付属のブラウザを使う）。
"""
import os
from pathlib import Path

CANDIDATES = [
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]


def chrome_path():
    env = os.environ.get("CHROME_PATH")
    if env:
        return env
    for c in CANDIDATES:
        if Path(c).exists():
            return c
    return None


def launch(p):
    return p.chromium.launch(
        executable_path=chrome_path(),
        args=["--autoplay-policy=no-user-gesture-required"],
    )
