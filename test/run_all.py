"""テストを全部まとめて流す。

使い方: python3 test/run_all.py
（build.py → Node のテスト → Playwright のテスト の順。1つでも失敗したら止まる）
"""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")
env = dict(os.environ, PYTHONIOENCODING="utf-8")


def run(cmd):
    print("$", " ".join(cmd), flush=True)
    r = subprocess.run(cmd, cwd=ROOT, env=env)
    if r.returncode:
        print("失敗:", " ".join(cmd))
        sys.exit(r.returncode)


run([sys.executable, "build.py"])
for f in sorted((ROOT / "test").glob("*.test.js")):
    run(["node", str(f.relative_to(ROOT))])
for f in sorted((ROOT / "test").glob("test_*.py")):
    run([sys.executable, str(f.relative_to(ROOT))])
print("\n全部のテストが通った")
