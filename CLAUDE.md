# CLAUDE.md — walk-sound の引き継ぎ

作者：しゅう（明治大学 100kw lab、B2）。研究テーマ「歩くスピード × 音」の実験アプリ。
説明やコメントは**やさしい日本語**で書く。決まっていないことは勝手に決めず、作者に聞くか企画書の初期値で進める。

## 企画書（仕様の正）
- `docs/研究案A_気づかないテンポ誘導_企画書.md` — 実装済み（M1〜M5）。M3・M4 は実機確認待ち
- `docs/研究案A2_音楽と足音で歩く速さを誘導_企画書.md` — A の発展（2026-12-08 に作者と決めた方向）。誘導の音（音楽／自分の足音／両方）× 主体感。M1 済、M2 から実機
- `docs/研究案C_電車に間に合わせる音楽_企画書.md` — 実装済み（M1〜M5）。M4 は実機確認待ち。ルートは仮
- 測定の確認（モード T、`src/appT.js`）— 企画書なし。歩数・歩調が正しく測れているかを実機で確かめる道具
- `docs/研究案D_足音で階段をラクにする_企画書.md` — 実装済み（M1〜M4）。M3 は実機と録音待ち。足音は合成の仮

公開ページ：https://shu4075.github.io/walk-sound/ （GitHub `shu4075/walk-sound`。`main` に push すると `.github/workflows/pages.yml` が `dist/` を公開する）

3つは1つのリポジトリ（このフォルダ）にモードとして入れる。`src/gait.js`・`src/beat.js`・`src/log.js` は共通。

## 作り（守ること）
- **HTML 1つで動く**。`python3 build.py` が `src/` を `build.py` の `ORDER` の順につなげて `dist/walk.html` と `dist/index.html` を作る。新しいファイルは `ORDER` に足す。
- 各 `src/*.js` は `(function (root) { ... })(this)` の形で、ブラウザでは `window.名前`、Node では `module.exports`。**画面に依存しない計算は Node でテストできるようにする**（`gait.js` `tempo.js` `route.js` `pace.js` `stepsound.js` `modeA/C/D.js` がその例）。
- 時刻はすべて `performance.now()`（ms）。音の予約は `BeatEngine.perfToCtx()`（D は `StepSound.perfToCtx()`）で AudioContext の時刻に直す。
- 音は Web Audio で合成（外部の音源ファイルなし）。研究案Dの足音だけは `assets/steps/` に録音を置けばそちらを使う。`routes/*.geojson` と `assets/steps/` は `build.py` が HTML に埋め込む（`window.WS_ROUTES`・`window.WS_STEP_SOUNDS`）。
- 画面：`src/app.js` が共通の外枠。モードごとの画面は `appA.js`・`appC.js`・`appD.js` が `window.WSModes.A/C/D` に登録する（条件、アンケート、CSV の列、`start()` が返す run オブジェクト）。HTML の部品は `class="m-A m-C"` のように、見せるモードを書く。
- 記録は全モード同じ場所（localStorage）に `mode` 付きで入れる。試行番号と CSV はモードごと。
- テスト用フック：`window.__ws`（`mode`（進行のオブジェクト）、`modeId`、`setMode()`、`setConfig()`、`trialCSV()` など）。`?sim=1` でシミュレーター、`?fast=1` で短縮モード、`?mode=C` でモード。C の `setConfig({route: GeoJSON})` でルートを差し替えられる。

## コマンド
```
python3 test/run_all.py   # build.py → Node のテスト全部（test/*.test.js）→ Playwright 全部（test/test_*.py）
```
Windows で Python がないとき：`uv run --no-project --with playwright python test/run_all.py`。Chrome は `test/_chrome.py` が探す（`CHROME_PATH` で指定も可）。
全部通ってから次へ進む。

## 次にやること
1〜5（公開、モードの切り替え、研究案C・D の実装、README）は 2026-12-08 に完了。
- 作者の iPhone での確認待ち（README の「実機で確認すること」）。結果を聞いて直す。
- 2026-12-09：「測定の確認」モード（`appT.js`）と、A の GPS の速さ・歩幅（`route.js` の `PathTracker`）を追加。作者の iPhone で歩数が合うかを最初に確かめてもらう。
- A2：屋内で使うなら「距離の分かる区間を通った時刻」の記録も要る（未作成。作者に確認してから）。
- 実験コースが決まったら `routes/` を差し替え、録音した足音を `assets/steps/` に入れる。
- 各研究案の実験版（条件の順番の自動決定など）は、企画書の未決事項を作者に確かめてから。

## わかっていること・注意
- claude.ai のアーティファクトでは、モーションセンサーとダウンロードが枠の中で使えないので、実験には使えない。https の自前のページ（GitHub Pages）を使う。
- iPhone の Safari は画面が消えると止まる。Wake Lock＋ロック表示で対応中。
- 同期の実験は有線イヤホン（Bluetooth は遅れが大きい）。
