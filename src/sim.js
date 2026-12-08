// sim.js — PC 用シミュレーター：自動で歩く「にせの歩行者」
// 自然な歩調から始め、音楽のテンポと拍に follow の強さでついていく（0 ならまったくついていかない）。
(function (root) {
  'use strict';

  class SimWalker {
    constructor(opt) {
      this.cad = opt.cadence || 110;
      this.follow = opt.follow != null ? opt.follow : 0.5;
      this.jitter = opt.jitter != null ? opt.jitter : 8;
      this.onStep = opt.onStep;
      this.getMusic = opt.getMusic; // () => { bpm, beats:[時刻...] } または null
      this.running = false;
    }

    start() {
      this.running = true;
      this.next = performance.now() + 300;
      this.loop();
    }

    stop() {
      this.running = false;
      clearTimeout(this.timer);
    }

    loop() {
      if (!this.running) return;
      const now = performance.now();
      if (now >= this.next) {
        const t = this.next;
        this.onStep(t);
        const mus = this.getMusic && this.getMusic();
        if (mus && mus.bpm > 0) this.cad += this.follow * 0.1 * (mus.bpm - this.cad);
        let p = 60000 / this.cad;
        if (mus && mus.beats && mus.beats.length) {
          const target = t + p;
          let best = null;
          for (const b of mus.beats) if (best === null || Math.abs(b - target) < Math.abs(best - target)) best = b;
          if (best !== null && Math.abs(best - target) < p / 2) p += this.follow * 0.3 * (best - target);
        }
        this.next = Math.max(t + 250, t + p + (Math.random() - 0.5) * 2 * this.jitter);
      }
      this.timer = setTimeout(() => this.loop(), 4);
    }
  }

  const Sim = { SimWalker: SimWalker };
  if (typeof module !== 'undefined' && module.exports) module.exports = Sim;
  else root.Sim = Sim;
})(this);
