// gait.js — 歩調の検出と次の着地の予測（研究案 A・C・D で共通）
// ブラウザでは window.Gait、Node では module.exports で使える。
(function (root) {
  'use strict';

  function median(arr) {
    if (!arr.length) return NaN;
    const s = arr.slice().sort((a, b) => a - b);
    const n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }

  class GaitDetector {
    constructor(opt) {
      opt = opt || {};
      this.minInterval = opt.minInterval != null ? opt.minInterval : 250; // ms：着地と着地の最小間隔
      this.maxInterval = opt.maxInterval != null ? opt.maxInterval : 1500; // ms：これより長いと「止まった」とみなし履歴を捨てる
      this.historySize = opt.historySize != null ? opt.historySize : 8;   // 歩調は直近8歩の間隔の中央値
      this.lpHz = opt.lpHz != null ? opt.lpHz : 5;                        // ローパスの目安（Hz）
      this.hpTau = opt.hpTau != null ? opt.hpTau : 1.0;                   // 重力を取り除くための時定数（秒）
      this.minPeak = opt.minPeak != null ? opt.minPeak : 0.6;             // m/s^2：これより小さい山は着地とみなさない
      this.reset();
    }

    reset() {
      this.lastT = null;
      this.grav = 0;
      this.lp = 0;
      this.win = [];          // 直近3点 [t, 値]
      this.peakAvg = 1.5;     // 山の高さの平均（しきい値を自動で合わせる）
      this.lastStep = null;   // 最後の着地の時刻（ms）
      this.intervals = [];    // 直近の着地の間隔（ms）
      this.steps = [];        // 直近の着地の時刻（最大64）
    }

    // 加速度（重力込み、m/s^2）を1サンプル入れる。着地を見つけたら {t, cadence} を返す。
    push(t, ax, ay, az) {
      const m = Math.sqrt(ax * ax + ay * ay + az * az);
      if (this.lastT === null) { this.lastT = t; this.grav = m; this.lp = 0; return null; }
      const dt = Math.max(1, t - this.lastT) / 1000;
      this.lastT = t;
      // 重力（ゆっくり変わる成分）を引く
      this.grav += (dt / (this.hpTau + dt)) * (m - this.grav);
      const x = m - this.grav;
      // ローパス
      const rc = 1 / (2 * Math.PI * this.lpHz);
      this.lp += (dt / (rc + dt)) * (x - this.lp);

      this.win.push([t, this.lp]);
      if (this.win.length > 3) this.win.shift();
      if (this.win.length < 3) return null;
      const a = this.win[0], b = this.win[1], c = this.win[2];
      if (b[1] > a[1] && b[1] >= c[1]) {
        const thr = Math.max(this.minPeak, 0.4 * this.peakAvg);
        const med = median(this.intervals);
        const minI = isNaN(med) ? this.minInterval : Math.max(this.minInterval, 0.6 * med);
        if (b[1] > thr && (this.lastStep === null || b[0] - this.lastStep >= minI)) {
          this.peakAvg += 0.2 * (b[1] - this.peakAvg);
          return this.addStep(b[0]);
        }
      }
      return null;
    }

    // 着地を直接入れる（シミュレーターや、別の方法で着地を出すとき用）
    addStep(t) {
      if (this.lastStep !== null) {
        const iv = t - this.lastStep;
        if (iv > this.maxInterval) {
          this.intervals = [];
        } else if (iv > 0) {
          this.intervals.push(iv);
          if (this.intervals.length > this.historySize) this.intervals.shift();
        }
      }
      this.lastStep = t;
      this.steps.push(t);
      if (this.steps.length > 64) this.steps.shift();
      return { t: t, cadence: this.cadence() };
    }

    // 直近の着地の間隔（ms）。分からなければ NaN
    period() {
      return this.intervals.length >= 4 ? median(this.intervals) : NaN;
    }

    // 歩調（歩/分）。分からない・止まっているときは 0
    cadence(now) {
      const p = this.period();
      if (isNaN(p)) return 0;
      if (now != null && this.lastStep !== null && now - this.lastStep > 2 * p + 500) return 0;
      return 60000 / p;
    }

    // 次の着地の予測時刻（ms）。now を渡すと、now より半周期以上過去にならない値を返す
    predictNext(now) {
      const p = this.period();
      if (isNaN(p) || this.lastStep === null) return null;
      let t = this.lastStep + p;
      if (now != null) while (t < now - p / 2) t += p;
      return t;
    }
  }

  const Gait = { GaitDetector: GaitDetector, median: median };
  if (typeof module !== 'undefined' && module.exports) module.exports = Gait;
  else root.Gait = Gait;
})(this);
