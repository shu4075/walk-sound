// sim.js — PC 用シミュレーター：自動で歩く「にせの歩行者」
// 自然な歩調から始め、音楽のテンポと拍に follow の強さでついていく（0 ならまったくついていかない）。
// 研究案C 用に、ルートの上を「歩調 × 歩幅」の速さで進む「にせ GPS」（SimGPS）もある。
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

    // ms のあいだ立ち止まる（信号待ちのまね）
    pause(ms) {
      this.pauseUntil = performance.now() + ms;
    }

    // いま歩いているか
    walking() { return this.running && !(this.pauseUntil > performance.now()); }

    loop() {
      if (!this.running) return;
      const now = performance.now();
      if (this.pauseUntil > now) {
        this.next = this.pauseUntil + 60000 / this.cad;
      } else if (now >= this.next) {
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

  // にせ GPS：ルートの上を getSpeed()（m/秒）で進み、intervalMs ごとに位置を返す。noiseM（m）くらい揺らす
  class SimGPS {
    constructor(opt) {
      this.route = opt.route;
      this.getSpeed = opt.getSpeed;
      this.onFix = opt.onFix;
      this.noiseM = opt.noiseM != null ? opt.noiseM : 3;
      this.accuracy = opt.accuracy != null ? opt.accuracy : 5;
      this.intervalMs = opt.intervalMs || 1000;
      this.s = opt.startS || 0;
    }

    start() {
      this.last = performance.now();
      this.emit(this.last);
      this.timer = setInterval(() => {
        const now = performance.now();
        this.s = Math.min(this.route.length + 20, this.s + Math.max(0, this.getSpeed()) * (now - this.last) / 1000);
        this.last = now;
        this.emit(now);
      }, this.intervalMs);
    }

    stop() { clearInterval(this.timer); }

    emit(now) {
      const q = this.route.pointAt(this.s);
      const p = this.route.toLocal(q.lat, q.lon);
      const n = () => (Math.random() - 0.5) * 2 * this.noiseM;
      const r = this.route.toLatLon(p.x + n(), p.y + n());
      this.onFix({ t: now, lat: r.lat, lon: r.lon, accuracy: this.accuracy });
    }
  }

  const Sim = { SimWalker: SimWalker, SimGPS: SimGPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Sim;
  else root.Sim = Sim;
})(this);
