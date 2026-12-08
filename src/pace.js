// pace.js — 必要な速さと目標の歩調、テンポの決め方（研究案C の企画書 4章）
// 画面に依存しないので Node でもテストできる。
(function (root) {
  'use strict';

  const DEFAULTS = {
    marginSec: 30,      // 余裕（この秒数だけ早めに着くように誘導する）
    updateMs: 10000,    // テンポを見直す間隔
    maxStepPct: 2,      // 1回の見直しで変えてよい最大の幅（%）
    minRatio: 0.9,      // テンポの範囲：自然な歩調の 0.9〜1.15 倍
    maxRatio: 1.15,
    warnAfterMs: 30000, // 上限に張りついたままこの時間たったら、遅れの予測を1回知らせる
  };

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

  // 必要な速さ（m/秒）= 残りの距離 ÷ (残り時間 − 余裕)。時間がもうないときは Infinity
  function requiredSpeed(remainM, timeLeftSec, marginSec) {
    const t = timeLeftSec - (marginSec || 0);
    if (remainM <= 0) return 0;
    if (t <= 0) return Infinity;
    return remainM / t;
  }

  // 速さ（m/秒）と歩幅（m）→ 歩調（歩/分）
  const cadenceFor = (speed, stride) => speed / stride * 60;
  // 歩調（歩/分）と歩幅（m）→ 速さ（m/秒）
  const speedFor = (cadence, stride) => cadence * stride / 60;

  // このまま歩くと何秒早く着くか（プラス＝早い、マイナス＝遅い）
  function slackSec(remainM, timeLeftSec, speed) {
    if (remainM <= 0) return timeLeftSec;
    if (!(speed > 0)) return -Infinity;
    return timeLeftSec - remainM / speed;
  }

  // 歩幅の推定：最初の1分は平均（GPS の速さの合計 ÷ 歩調の合計）、そのあとは少しずつ更新
  class StrideEstimator {
    constructor(opt) {
      opt = opt || {};
      this.alpha = opt.alpha != null ? opt.alpha : 0.1;
      this.min = opt.min != null ? opt.min : 0.3;
      this.max = opt.max != null ? opt.max : 1.2;
      this.sumV = 0; this.sumF = 0; this.n = 0;
      this.value = NaN;
      this.locked = false;
    }

    // speed（m/秒）と cadence（歩/分）の組を1つ入れる。歩いていないときは入れない
    add(speed, cadence) {
      if (!(speed > 0.2) || !(cadence > 40)) return;
      const f = cadence / 60;
      if (!this.locked) {
        this.sumV += speed; this.sumF += f; this.n++;
        this.value = clamp(this.sumV / this.sumF, this.min, this.max);
      } else {
        this.value = clamp(this.value + this.alpha * (speed / f - this.value), this.min, this.max);
      }
    }

    // 最初の1分が終わったら呼ぶ（以後は少しずつ更新）。value を渡すと、その値から始める
    lock(value) {
      if (value != null && isFinite(value)) this.value = clamp(value, this.min, this.max);
      this.locked = true;
    }
  }

  // テンポを決める。update() は updateMs ごとに呼ぶ
  class PaceController {
    constructor(cfg, naturalCadence, startBpm) {
      this.cfg = Object.assign({}, DEFAULTS, cfg || {});
      this.natural = naturalCadence;
      this.bpm = startBpm || naturalCadence;
      this.lo = this.natural * this.cfg.minRatio;
      this.hi = this.natural * this.cfg.maxRatio;
      this.capSince = null;
      this.warned = false;
    }

    // s = { remainM, timeLeftSec, stride, stopped }
    // 返り値：{ bpm, target（目標の歩調、範囲の制限の前）, vreq, capped, warn（null か {delaySec}） }
    update(now, s) {
      const c = this.cfg;
      const vreq = requiredSpeed(s.remainM, s.timeLeftSec, c.marginSec);
      const target = cadenceFor(vreq, s.stride);
      let warn = null;
      if (s.stopped) {
        // 止まっている間（信号待ちなど）はテンポを変えない。上限に張りついた時間は、歩き出してから数え直す
        if (this.capSince !== null) this.capSince = now;
        return { bpm: this.bpm, target: target, vreq: vreq, capped: false, warn: null, stopped: true };
      }
      const want = clamp(isFinite(target) ? target : this.hi, this.lo, this.hi);
      const step = this.bpm * c.maxStepPct / 100;
      this.bpm = clamp(want, this.bpm - step, this.bpm + step);
      // 上限に張りついている：テンポが上限で、目標はもっと上
      const capped = this.bpm >= this.hi - 1e-9 && !(target <= this.hi);
      if (capped) {
        if (this.capSince === null) this.capSince = now;
        if (!this.warned && now - this.capSince >= c.warnAfterMs) {
          this.warned = true;
          // 上限のテンポ（＝歩調）で歩いたときの遅れ。余裕は入れない
          const v = speedFor(this.hi, s.stride);
          warn = { delaySec: Math.max(0, -slackSec(s.remainM, s.timeLeftSec, v)) };
        }
      } else {
        this.capSince = null;
      }
      return { bpm: this.bpm, target: target, vreq: vreq, capped: capped, warn: warn, stopped: false };
    }
  }

  const Pace = { DEFAULTS, requiredSpeed, cadenceFor, speedFor, slackSec, StrideEstimator, PaceController, clamp };
  if (typeof module !== 'undefined' && module.exports) module.exports = Pace;
  else root.Pace = Pace;
})(this);
