// latency.js — 音が出るまでの遅れ（出力の遅れ）の設定と、実測を助ける道具
// 実測のしかた：スマホを机に置いて叩く → すぐに「カッ」と鳴らす。叩いた音とイヤホンの音を別のスマホで一緒に録音し、時間の差を見る。
(function (root) {
  'use strict';

  // この端末（ブラウザ）が知らせている出力の遅れ（ms）。目安で、実測のほうが正しい
  function reportedLatencyMs(ctx) {
    if (!ctx) return NaN;
    return ((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000;
  }

  // 加速度の急な変化（机を叩いた）を見つける。Node でもテストできる形
  class TapDetector {
    constructor(opt) {
      opt = opt || {};
      this.threshold = opt.threshold != null ? opt.threshold : 3; // m/s^2：前のサンプルとの差
      this.refractoryMs = opt.refractoryMs != null ? opt.refractoryMs : 300;
      this.prev = null;
      this.lastHit = -Infinity;
    }

    // 叩いたと判断したら true
    push(t, ax, ay, az) {
      const m = Math.sqrt(ax * ax + ay * ay + az * az);
      const p = this.prev;
      this.prev = m;
      if (p === null) return false;
      if (Math.abs(m - p) >= this.threshold && t - this.lastHit >= this.refractoryMs) {
        this.lastHit = t;
        return true;
      }
      return false;
    }
  }

  // ブラウザ用：叩いたらすぐにクリック音を鳴らす
  class TapTester {
    constructor(ctx, opt) {
      this.ctx = ctx;
      this.onHit = (opt && opt.onHit) || function () {};
      this.det = new TapDetector(opt);
      this.listener = (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null) return;
        if (this.det.push(performance.now(), a.x, a.y, a.z)) this.hit('motion');
      };
    }

    start() { root.addEventListener('devicemotion', this.listener); }
    stop() { root.removeEventListener('devicemotion', this.listener); }

    hit(src) {
      const ctx = this.ctx, t = ctx.currentTime;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = 2000;
      g.gain.setValueAtTime(0.6, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + 0.04);
      this.onHit(src);
    }
  }

  const Latency = { reportedLatencyMs: reportedLatencyMs, TapDetector: TapDetector, TapTester: TapTester };
  if (typeof module !== 'undefined' && module.exports) module.exports = Latency;
  else root.Latency = Latency;
})(this);
