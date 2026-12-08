// beat.js — ビート音楽の生成とスケジューラ（研究案 A・C で共通）
// 音はすべて Web Audio で合成するので、テンポを変えても音程は変わらず、著作権の心配もない。
// どの曲も「キックを1拍ごと」に鳴らす（歩くリズムが分かりやすいように）。
// ドラム・ベース・和音・メロディ・残響（リバーブ）・やまびこ（ディレイ）を組み合わせ、8小節ごとに少し展開する。
(function (root) {
  'use strict';

  // 曲のスタイル。prog：4小節のコード（MIDI ノート番号）、root：ベースの音、
  // drums／bass／keys：鳴らし方の種類、lead：メロディを入れるか、swing：裏拍を遅らせる量（0〜0.3）
  const PATTERNS = [
    {
      name: 'ポップ', drums: 'pop', bass: 'pop', keys: 'pad', arp: true, lead: true, swing: 0, seed: 11,
      prog: [[60, 64, 67], [59, 62, 67], [57, 60, 64], [57, 60, 65]], root: [36, 43, 45, 41],
    },
    {
      name: 'ローファイ', drums: 'lofi', bass: 'lofi', keys: 'ep', arp: false, lead: true, swing: 0.16, seed: 23,
      prog: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]], root: [41, 40, 38, 36],
    },
    {
      name: 'ハウス', drums: 'house', bass: 'house', keys: 'stab', arp: false, lead: false, swing: 0, seed: 37,
      prog: [[57, 60, 64, 67], [53, 57, 60, 64], [55, 60, 64], [55, 59, 62]], root: [45, 41, 36, 43],
    },
    {
      name: 'アコースティック', drums: 'soft', bass: 'soft', keys: 'none', arp: true, lead: true, swing: 0.08, seed: 41,
      prog: [[55, 59, 62], [54, 57, 62], [55, 59, 64], [55, 60, 64]], root: [43, 38, 40, 36],
    },
    {
      name: 'ミニマル', drums: 'minimal', bass: 'minimal', keys: 'pad', arp: false, lead: false, swing: 0, seed: 53,
      prog: [[57, 60, 64], [57, 60, 64], [53, 57, 60], [55, 59, 62]], root: [45, 45, 41, 43],
    },
  ];
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // 決まった乱数（毎回同じメロディになるように）
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  // 2小節のメロディの型を作る。8分音符の位置（0〜15）と、和音の何番目の音か
  function makeMotif(seed) {
    const r = rng(seed);
    const notes = [];
    const starts = [0, 3, 4, 6, 8, 10, 11, 12, 14];
    for (const pos of starts) {
      if (pos === 0 || pos === 8 || r() < 0.55) notes.push({ pos: pos, deg: Math.floor(r() * 4), len: r() < 0.3 ? 2 : 1 });
    }
    return notes;
  }

  function makeNoise(ctx) {
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // 残響の元になる音（だんだん小さくなるノイズ）
  function makeImpulse(ctx, sec) {
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  class BeatEngine {
    constructor(ctx, opt) {
      opt = opt || {};
      this.ctx = ctx;
      // 音の通り道：各楽器 → master（音量）→ コンプレッサー → スピーカー
      //                    ↘ 残響・やまびこ → master
      this.out = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : ctx.createGain();
      if (this.out.threshold) { this.out.threshold.value = -14; this.out.ratio.value = 4; this.out.attack.value = 0.003; this.out.release.value = 0.15; }
      // コンプレッサーは自動で音を持ち上げるので、割れないよう最後に少し下げる
      this.final = ctx.createGain(); this.final.gain.value = 0.8;
      this.out.connect(this.final); this.final.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = opt.volume != null ? opt.volume : 0.8;
      this.master.connect(this.out);
      this.revIn = ctx.createGain(); this.revIn.gain.value = 0.22;
      if (ctx.createConvolver) {
        const rev = ctx.createConvolver();
        rev.buffer = makeImpulse(ctx, 1.8);
        this.revIn.connect(rev); rev.connect(this.master);
      }
      this.dlyIn = ctx.createGain(); this.dlyIn.gain.value = 0.22;
      this.dly = ctx.createDelay(2.0); this.dly.delayTime.value = 0.4;
      const fb = ctx.createGain(); fb.gain.value = 0.32;
      const dlf = ctx.createBiquadFilter(); dlf.type = 'lowpass'; dlf.frequency.value = 2500;
      this.dlyIn.connect(this.dly); this.dly.connect(dlf); dlf.connect(fb); fb.connect(this.dly); dlf.connect(this.master);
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

    setPattern(i) {
      this.pattern = PATTERNS[i] || PATTERNS[0];
      this.motif = makeMotif(this.pattern.seed);
    }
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

    // 1拍ぶんの音を予約する。t：拍の頭（AudioContext の時刻）、idx：何拍目か、P：拍の長さ（秒）
    scheduleSounds(t, idx, P) {
      const ctx = this.ctx;
      t = Math.max(t, ctx.currentTime + 0.005);
      const p = this.pattern;
      const b = idx % 4;                         // 小節の中の何拍目か（0〜3）
      const bar = Math.floor(idx / 4);
      const sec = bar % 8;                       // 8小節の中の何小節目か
      const ci = bar % p.prog.length;
      const chord = p.prog[ci], rootN = p.root[ci];
      const off = t + P / 2 + p.swing * P / 2;   // 裏拍（8分の2つ目）
      const s16 = (k) => t + k * P / 4 + (k % 2 ? p.swing * P / 4 : 0);
      if (b === 0) this.dly.delayTime.setValueAtTime(Math.min(1.9, P * 0.75), t); // やまびこは付点8分

      // ---- ドラム（キックは必ず毎拍） ----
      this.kick(t, this.kickLevel * (p.drums === 'lofi' || p.drums === 'soft' ? 0.85 : 1));
      const fill = sec === 7 && b === 3;
      switch (p.drums) {
        case 'pop':
          if (b === 1 || b === 3) this.snare(t, 0.9);
          this.hat(t, 0.5); this.hat(off, 0.3);
          if (fill) { this.hat(s16(1), 0.25); this.hat(s16(3), 0.3); this.snare(s16(3), 0.4); }
          break;
        case 'lofi':
          if (b === 1 || b === 3) this.snare(t, 0.6, true);
          this.hat(t, 0.3); this.hat(off, 0.22);
          if (b === 3 && bar % 2) this.hat(s16(3), 0.15);
          break;
        case 'house':
          if (b === 1 || b === 3) this.clap(t, 0.8);
          this.hat(off, 0.45, true);
          for (let k = 0; k < 4; k++) this.shaker(s16(k), k % 2 ? 0.12 : 0.07);
          break;
        case 'soft':
          if (b === 1 || b === 3) this.rim(t, 0.5);
          for (let k = 0; k < 4; k++) this.shaker(s16(k), k === 2 ? 0.16 : 0.08);
          break;
        default: // minimal
          this.hat(off, 0.35);
          if (b === 3 && bar % 2) this.clap(t, 0.5);
      }

      // ---- ベース ----
      switch (p.bass) {
        case 'pop':
          this.bass(t, rootN, P * 0.45, 0.9);
          if (b === 1 || b === 3) this.bass(off, rootN + 12, P * 0.35, 0.6);
          break;
        case 'lofi':
          if (b === 0) this.bass(t, rootN, P * 1.8, 0.9);
          if (b === 2) this.bass(t, rootN + 7, P * 1.4, 0.75);
          if (b === 3) this.bass(off, rootN + (ci % 2 ? 2 : -1), P * 0.4, 0.5);
          break;
        case 'house':
          this.bass(off, rootN, P * 0.35, 0.95);
          break;
        case 'soft':
          if (b === 0) this.bass(t, rootN, P * 1.8, 0.8);
          if (b === 2) this.bass(t, rootN + 7, P * 1.8, 0.7);
          break;
        default:
          if (b === 0 || b === 2) this.bass(t, rootN, P * 0.9, 0.85);
      }

      // ---- 和音 ----
      switch (p.keys) {
        case 'pad':
          if (b === 0) this.pad(t, chord, P * 4 * 0.97, p.drums === 'minimal' ? 0.035 : 0.045);
          break;
        case 'ep':
          if (b === 0) this.ep(t, chord, P * 1.9, 0.13);
          if (b === 2) this.ep(off, chord, P * 1.2, 0.09);
          break;
        case 'stab':
          if (b === 1 || b === 3) this.stab(off, chord, 0.14);
          if (b === 0 && sec >= 4) this.pad(t, chord, P * 4 * 0.97, 0.025);
          break;
        default:
      }

      // ---- アルペジオ（和音の音を順番に） ----
      if (p.arp && (p.keys === 'none' || sec >= 2)) {
        const up = chord.concat(chord[0] + 12);
        const seq = [0, 1, 2, 3, 2, 1, 0, 2];
        const k0 = b * 2;
        this.pluck(t, up[seq[k0 % 8] % up.length], P * 0.45, p.keys === 'none' ? 0.11 : 0.06);
        this.pluck(off, up[seq[(k0 + 1) % 8] % up.length], P * 0.45, p.keys === 'none' ? 0.09 : 0.05);
      }

      // ---- メロディ（8小節のうち後ろの4小節） ----
      if (p.lead && sec >= 4) {
        const half = (bar % 2) * 8;               // 2小節の型の前半か後半か
        for (const n of this.motif) {
          const pos = n.pos - half;               // この小節の中の 8分の位置（0〜7）
          if (pos < b * 2 || pos >= b * 2 + 2) continue;
          const when = pos % 2 ? off : t;
          const tones = chord.slice(0, 3).map((x) => x + 12);
          const note = tones[n.deg % tones.length] + (n.deg === 3 ? 12 : 0);
          this.lead(when, note, P * 0.5 * n.len * 0.9, 0.1);
        }
      }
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
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.11);
      this.env(g, t, 0.95 * lvl, 0.002, t + 0.34);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.36);
      this.noiseHit(t, 'highpass', 3500, 0.7, 0.12 * lvl, 0.012); // 踏んだ瞬間の「カッ」
    }

    noiseHit(t, type, freq, q, peak, dur, send) {
      const ctx = this.ctx, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = this.noise;
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      this.env(g, t, peak, 0.002, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master);
      if (send) g.connect(this.revIn);
      s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
    }

    snare(t, v, soft) {
      this.noiseHit(t, 'bandpass', soft ? 1400 : 1900, 0.8, 0.42 * v, soft ? 0.2 : 0.16, true);
      const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.06);
      this.env(g, t, 0.25 * v, 0.002, t + 0.09);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.1);
    }

    clap(t, v) {
      for (let i = 0; i < 3; i++) this.noiseHit(t + i * 0.011, 'bandpass', 1500, 0.9, 0.28 * v, 0.03);
      this.noiseHit(t + 0.03, 'bandpass', 1400, 0.8, 0.22 * v, 0.16, true);
    }

    hat(t, v, open) { this.noiseHit(t, 'highpass', open ? 7000 : 8500, 0.7, 0.16 * v, open ? 0.22 : 0.045); }
    shaker(t, v) { this.noiseHit(t, 'bandpass', 6500, 1.2, v * 0.7, 0.05); }

    rim(t, v) {
      const ctx = this.ctx, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = 820;
      f.type = 'bandpass'; f.frequency.value = 1700; f.Q.value = 2;
      this.env(g, t, 0.25 * v, 0.001, t + 0.05);
      o.connect(f); f.connect(g); g.connect(this.master); g.connect(this.revIn);
      o.start(t); o.stop(t + 0.06);
    }

    bass(t, midi, dur, v) {
      const ctx = this.ctx, o = ctx.createOscillator(), sub = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = mtof(midi);
      sub.type = 'sine'; sub.frequency.value = mtof(midi);
      f.type = 'lowpass'; f.Q.value = 3;
      f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(260, t + Math.min(dur, 0.25));
      this.env(g, t, 0.22 * v, 0.008, t + dur);
      o.connect(f); sub.connect(f); f.connect(g); g.connect(this.master);
      o.start(t); sub.start(t); o.stop(t + dur + 0.02); sub.stop(t + dur + 0.02);
    }

    // やわらかい和音（少しずらした2つののこぎり波をこもらせる）
    pad(t, notes, dur, lvl) {
      const ctx = this.ctx, f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = 'lowpass'; f.frequency.value = 1400;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(lvl, t + Math.min(0.35, dur / 3));
      g.gain.setValueAtTime(lvl, t + dur * 0.75);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      f.connect(g); g.connect(this.master); g.connect(this.revIn);
      for (const n of notes) {
        for (const det of [-7, 7]) {
          const o = ctx.createOscillator();
          o.type = 'sawtooth'; o.frequency.value = mtof(n); o.detune.value = det;
          o.connect(f); o.start(t); o.stop(t + dur + 0.02);
        }
      }
    }

    // エレピ風（サイン波＋高い音が早く消える）
    ep(t, notes, dur, lvl) {
      const ctx = this.ctx;
      for (const n of notes) {
        const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), g2 = ctx.createGain();
        o.type = 'sine'; o.frequency.value = mtof(n);
        o2.type = 'sine'; o2.frequency.value = mtof(n) * 4;
        this.env(g, t, lvl, 0.006, t + dur);
        this.env(g2, t, lvl * 0.25, 0.002, t + 0.15);
        o.connect(g); o2.connect(g2); g.connect(this.master); g2.connect(this.master); g.connect(this.revIn);
        o.start(t); o2.start(t); o.stop(t + dur + 0.02); o2.stop(t + 0.17);
      }
    }

    stab(t, notes, lvl) {
      const ctx = this.ctx, f = ctx.createBiquadFilter(), g = ctx.createGain();
      f.type = 'lowpass'; f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(700, t + 0.15);
      this.env(g, t, lvl, 0.003, t + 0.2);
      f.connect(g); g.connect(this.master); g.connect(this.revIn); g.connect(this.dlyIn);
      for (const n of notes) {
        const o = ctx.createOscillator();
        o.type = 'square'; o.frequency.value = mtof(n);
        o.connect(f); o.start(t); o.stop(t + 0.22);
      }
    }

    // はじく音（ギターやハープのような）
    pluck(t, midi, dur, lvl) {
      const ctx = this.ctx, o = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = mtof(midi);
      o2.type = 'sawtooth'; o2.frequency.value = mtof(midi);
      f.type = 'lowpass'; f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(600, t + 0.2);
      this.env(g, t, lvl, 0.003, t + Math.max(0.15, dur));
      o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master); g.connect(this.revIn);
      o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
    }

    lead(t, midi, dur, lvl) {
      const ctx = this.ctx, o = ctx.createOscillator(), vib = ctx.createOscillator(), vg = ctx.createGain(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = mtof(midi);
      vib.frequency.value = 5; vg.gain.value = 3; vib.connect(vg); vg.connect(o.frequency); // 少しだけビブラート
      f.type = 'lowpass'; f.frequency.value = 3000;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(lvl, t + 0.02);
      g.gain.setValueAtTime(lvl, t + dur * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
      o.connect(f); f.connect(g); g.connect(this.master); g.connect(this.dlyIn); g.connect(this.revIn);
      o.start(t); vib.start(t); o.stop(t + dur + 0.1); vib.stop(t + dur + 0.1);
    }
  }

  // 一定のテンポで seconds 秒ぶんを予約する（OfflineAudioContext での書き出し・試聴用）
  function renderInto(ctx, opt) {
    const e = new BeatEngine(ctx, opt);
    const P = 60 / (opt.bpm || 110);
    const n = Math.floor((opt.seconds || 20) / P);
    for (let i = 0; i < n; i++) e.scheduleSounds(0.05 + i * P, (opt.startBeat || 0) + i, P);
    return e;
  }

  const Beat = { BeatEngine: BeatEngine, PATTERNS: PATTERNS, renderInto: renderInto, makeMotif: makeMotif };
  if (typeof module !== 'undefined' && module.exports) module.exports = Beat;
  else root.Beat = Beat;
})(this);
