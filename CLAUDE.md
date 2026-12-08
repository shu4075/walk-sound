# CLAUDE.md — walk-sound の引き継ぎ

作者：しゅう（明治大学 100kw lab、B2）。研究テーマ「歩くスピード × 音」の実験アプリ。
説明やコメントは**やさしい日本語**で書く。決まっていないことは勝手に決めず、作者に聞くか企画書の初期値で進める。

## 企画書（仕様の正）
- `docs/研究案A_気づかないテンポ誘導_企画書.md` — 実装済み（M1〜M5）。M3・M4 は実機確認待ち
- `docs/研究案C_電車に間に合わせる音楽_企画書.md` — 未実装
- `docs/研究案D_足音で階段をラクにする_企画書.md` — 未実装

3つは1つのリポジトリ（このフォルダ）にモードとして入れる。`src/gait.js`・`src/beat.js`・`src/log.js` は共通。

## 作り（守ること）
- **HTML 1つで動く**。`python3 build.py` が `src/` を `build.py` の `ORDER` の順につなげて `dist/walk.html` と `dist/index.html` を作る。新しいファイルは `ORDER` に足す。
- 各 `src/*.js` は `(function (root) { ... })(this)` の形で、ブラウザでは `window.名前`、Node では `module.exports`。**画面に依存しない計算は Node でテストできるようにする**（`gait.js` `tempo.js` `modeA.js` がその例）。
- 時刻はすべて `performance.now()`（ms）。音の予約は `BeatEngine.perfToCtx()` で AudioContext の時刻に直す。
- 音は Web Audio で合成（外部の音源ファイルなし）。研究案Dの足音だけは録音素材を使う予定（`assets/steps/`）。
- テスト用フック：`window.__ws`（`mode`、`setConfig()`、`trialCSV()` など）。`?sim=1` でシミュレーター、`?fast=1` で短縮モード。
- いま `src/app.js` は研究案A専用。C・D を足すときは、設定画面の最初に「モード（A／C／D）」の選択を入れ、進行は `modeC.js`・`modeD.js` に分ける。

## コマンド
```
node test/gait.test.js
node test/tempo.test.js
node test/modeA.test.js
python3 build.py && python3 test/test_modeA.py   # Playwright。Chrome の場所が違えば executable_path を直す
```
全部通ってから次へ進む。

## 次にやること（この順番。A・C・D を全部作り切る）
**実機確認（iPhone）は作者があとでまとめて行う。待たずに次へ進んでよい。** 各段階でテストを全部通し、コミットしてから次へ。

1. **GitHub に上げて GitHub Pages で公開**する（リポジトリ名 `walk-sound`、`dist/` もコミットに含める）。公開 URL を作者に伝える。
2. **モードの切り替え**：設定画面の最初に「モード（A／C／D）」を選べるようにし、`app.js` の研究案A専用の部分を `modeA` 用に分ける。A のテスト（`test_modeA.py`）が通ったままにする。
3. **研究案C**を `docs/研究案C_...企画書.md` の 9章の M1〜M5 の順で作る（`route.js`・`pace.js` から、Node テスト付き。シミュレーターの「にせ GPS」と `test/test_modeC.py` も）。
   - 実験コースのルートはまだ決まっていない。**仮のルート `routes/sample.geojson`**（約500mの折れ線）を入れておき、作者があとで差し替えられるようにする。
4. **研究案D**を `docs/研究案D_...企画書.md` の 9章の M1〜M4 の順で作る（`stepsound.js` の予約時刻の計算から）。
   - 作者の録音した足音はまだない。**Web Audio で合成した仮の足音**（短いノイズ＋低い音のトン）を入れ、`assets/steps/` に WAV を置けばそちらを使うようにしておく。
5. 最後に `python3 build.py` → 全テスト → コミット → GitHub に push（Pages に反映）。README に C・D の使い方と「実機で確認すること」を足し、作者に**完了の報告**（できたこと、仮のままのもの、実機で確かめてほしいこと）をする。

## わかっていること・注意
- claude.ai のアーティファクトでは、モーションセンサーとダウンロードが枠の中で使えないので、実験には使えない。https の自前のページ（GitHub Pages）を使う。
- iPhone の Safari は画面が消えると止まる。Wake Lock＋ロック表示で対応中。
- 同期の実験は有線イヤホン（Bluetooth は遅れが大きい）。
