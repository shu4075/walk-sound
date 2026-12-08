// beat.js — ビート音楽の生成とスケジューラ（研究案 A・C で共通）
// 音はすべて Web Audio で合成するので、テンポを変えても音程は変わらず、著作権の心配もない。
(function (root) {
  'use strict';

  // 4小節のコード進行（MIDI ノート番号）。clap：2・4拍の手拍子、pad：和音の音量
  const PATTERNS = [
    { name: 'ポップ',   prog: [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]], clap: true,  pad: 0.05 },
    { name: 'ミニマル', prog: [[45, 48, 52], [45, 48, 52], [41, 45, 48], [43, 47, 50]], clap: false, pad: 0.03 },
    { name: '明るい',   prog: [[41, 45, 48], [43, 47, 50], [40, 43, 47], [45, 48, 52]], clap: true,  pad: 0.06 },
  ];
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function makeNoise(ctx) {
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  class BeatEngine {
    constructor(ctx, opt) {
      opt = opt || {};
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = opt.volume != null ? opt.volume : 0.8;
      this.master.connect(ctx.destination);
      this.noise = makeNoise(ctx);
      this.setPattern(opt.pattern || 0);
      this.kickLevel = opt.kickLevel != null ? opt.kickLevel : 1;
      this.extraLatencyMs = opt.extraLatencyMs || 0; // 実測した出力の遅れ（ms）
      this.lookaheadMs = 150;
      this.running = false;
      this.idx = 0;
      this.next = null;
      this.recent = [];           // 予約したビートの時刻（未来の分も含む、最大16）
      this.getNextBeat = (t) => t + 500;
      this.onBeat = null;
    }

    setPattern(i) { this.pattern = PATTERNS[i] || PATTERNS[0]; }
    setVolume(v) { this.master.gain.value = v; }

    // performance.now() の時刻を、音が実際に耳に届く AudioContext の時刻に直す
    perfToCtx(perfMs) {
      const ctx = this.ctx;
      let t = null;
      if (ctx.getOutputTimestamp) {
        const ts = ctx.getOutputTimestamp();
        if (ts && ts.performanceTime > 0) t = ts.contextTime + (perfMs - ts.performanceTime) / 1000;
      }
      if (t === null) {
        const lat = ctx.outputLatency || ctx.baseLatency || 0;
        t = ctx.currentTime + (perfMs - performance.now()) / 1000 - lat;
      }
      return t - this.extraLatencyMs / 1000;
    }

    start(firstBeatPerf) {
      this.stop();
      this.idx = 0;
      this.next = firstBeatPerf;
      this.running = true;
      this.timer = setInterval(() => this.tick(), 25);
      this.tick();
    }

    stop() {
      this.running = false;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    }

    tick() {
      if (!this.running) return;
      const now = performance.now();
      let guard = 0;
      while (this.running && this.next < now + this.lookaheadMs && guard++ < 16) {
        const t = this.next;
        const nb = this.getNextBeat(t, this.idx);
        const periodS = Math.max(0.2, (nb - t) / 1000);
        if (t >= now - 5) this.scheduleSounds(this.perfToCtx(t), this.idx, periodS);
        this.recent.push(t);
        if (this.recent.length > 16) this.recent.shift();
        if (this.onBeat) this.onBeat(t, this.idx);
        this.idx++;
        this.next = nb;
      }
    }

    scheduleSounds(t, idx, period) {
      const ctx = this.ctx;
      t = Math.max(t, ctx.currentTime + 0.005);
      const p = this.pattern;
      const beatInBar = idx % 4;
      const chord = p.prog[Math.floor(idx / 4) % p.prog.length];
      this.kick(t, this.kickLevel);
      this.hat(t + period / 2);
      if (p.clap && (beatInBar === 1 || beatInBar === 3)) this.clap(t);
      if (beatInBar === 0 || beatInBar === 2) this.bass(t, chord[0] - 12, period * 0.9);
      if (beatInBar === 0 && p.pad > 0) this.pad(t, chord.map((n) => n + 12), period * 4 * 0.95, p.pad);
    }

    env(g, t, peak, attack, end) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
    }

    kick(t, lvl) {
      if (lvl <= 0) return;
      const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      this.env(g, t, 0.9 * lvl, 0.003, t + 0.3);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.32);
    }

    noiseHit(t, type, freq, q, peak, dur) {
      const ctx = this.ctx, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = this.noise;
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      this.env(g, t, peak, 0.002, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master);
      s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
    }

    hat(t) { this.noiseHit(t, 'highpass', 7000, 0.7, 0.15, 0.05); }
    clap(t) { this.noiseHit(t, 'bandpass', 1500, 0.8, 0.3, 0.14); }

    bass(t, midi, dur) {
      const ctx = this.ctx, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = mtof(midi);
      f.type = 'lowpass'; f.frequency.value = 500;
      this.env(g, t, 0.25, 0.01, t + dur);
      o.connect(f); f.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + dur + 0.02);
    }

    pad(t, notes, dur, lvl) {
      const ctx = this.ctx;
      for (const n of notes) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = mtof(n);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(lvl, t + 0.08);
        g.gain.setValueAtTime(lvl, t + dur * 0.7);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + dur + 0.02);
      }
    }
  }

  const Beat = { BeatEngine: BeatEngine, PATTERNS: PATTERNS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Beat;
  else root.Beat = Beat;
})(this);
